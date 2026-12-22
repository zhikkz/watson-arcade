// 测试脚本共用：起静态服务器、开无头浏览器、塞进指定存档。
// DIST=构建目录（默认 ../dist）  SHOTS=截图目录（默认 /tmp/jl-shots）
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const root = process.env.DIST || path.join(__dirname, '..', 'dist');
const TYPES = { '.js': 'text/javascript', '.html': 'text/html; charset=utf-8', '.woff2': 'font/woff2' };
exports.SH = (process.env.SHOTS || '/tmp/jl-shots') + '/';
fs.mkdirSync(exports.SH, { recursive: true });
const srv = http.createServer((q, s) => {
  let p = path.join(root, decodeURIComponent(q.url.split('?')[0]));
  if (p.endsWith('/')) p += 'index.html';
  fs.readFile(p, (e, d) => {
    if (e) return s.writeHead(q.url === '/favicon.ico' ? 204 : 404).end();
    s.writeHead(200, { 'Content-Type': TYPES[path.extname(p)] || 'application/octet-stream' });
    s.end(d);
  });
});
// camp 为 null 表示全新存档。o: { w, h, q 画质, hq 关闭自动降画质, diff 难度 }
exports.open = async (camp, o = {}) => {
  await new Promise((r) => srv.listen(0, r));
  const br = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const pg = await br.newPage({ viewport: { width: o.w || 1280, height: o.h || 720 } });
  const errs = [];
  pg.on('pageerror', (e) => errs.push('PAGEERR ' + e.message + '\n' + (e.stack || '').split('\n').slice(1, 5).join('\n')));
  pg.on('console', (m) => {
    if (m.type() === 'error') errs.push('console ' + m.text().slice(0, 300));
  });
  const save = { S: { quality: o.q || 'low', diff: o.diff || 'normal', music: 0, sfx: 0 }, PR: { best: {}, tut: true, camp } };
  await pg.addInitScript((d) => localStorage.getItem('jianlv.v1') || localStorage.setItem('jianlv.v1', d), JSON.stringify(save));
  await pg.goto(`http://127.0.0.1:${srv.address().port}/index.html${o.hq ? '?hq' : ''}`);
  await pg.waitForFunction(() => window.__jl && !window.__jl.loading, null, { timeout: 90000 });
  const close = async () => {
    await br.close();
    srv.close();
  };
  return { br, pg, errs, close };
};
// 造一份主线存档；doneTo('2-2') = 打到 2-2 之前，doneTo('all') = 全部通关
const MAIN = ['0', '1-1', '1-2', '1-3', '2-1', '2-2', '2-3', '3-1', '3-2', '3-3', '4-1', '4-2'];
exports.MAIN = MAIN;
exports.camp = (o = {}) => ({ v: 1, gold: 500, owned: ['jian', 'feidao', 'nu', 'dao', 'lihua', 'gong', 'chong', 'qin'], load: { m: 'jian', a: 'feidao', b: 'nu' }, lv: {}, up: {}, done: {}, choice: {}, end: null, seen: {}, met: {}, endless: 0, spent: 0, ...o });
exports.doneTo = (id) => {
  const d = {};
  for (const m of MAIN) {
    if (m === id) break;
    d[m] = { seals: [true, false, true], n: 1, best: 100 };
  }
  return d;
};
// 断言：失败记下来，最后以非零码退出
let bad = 0;
exports.check = (name, ok, extra = '') => {
  console.log(`${ok ? '  ok ' : 'FAIL '} ${name} ${ok ? '' : extra}`);
  if (!ok) bad++;
};
exports.finish = async (ctx) => {
  exports.check('页面无报错', !ctx.errs.length, '\n' + [...new Set(ctx.errs)].slice(0, 6).join('\n'));
  await ctx.close();
  process.exit(bad ? 1 : 0);
};
