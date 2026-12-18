const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const root = process.env.DIST || require('path').join(__dirname, '..', 'dist');
const PORT = 20000 + Math.floor(Math.random() * 20000);
const srv = http.createServer((q, s) => { let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, d) => { if (e) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); s.end(d); }); }).listen(PORT);
const OUT = (process.env.SHOTS || '/tmp/jl-shots') + '/'; require('fs').mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const pg = await b.newPage({ viewport: { width: 1280, height: 720 } });
  await pg.addInitScript(() => { if (!localStorage.getItem('jianlv.v1')) localStorage.setItem('jianlv.v1', JSON.stringify({ PR: { tutAsked: true } })); }); // 跳过首次「先学基本功？」提示
  const errs = [];
  pg.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text()); });
  pg.on('pageerror', e => errs.push('PAGEERR: ' + e.message + '\n' + e.stack));
  await pg.goto(`http://localhost:${PORT}/?hq`, { waitUntil: 'load' });
  await pg.waitForFunction(() => window.__jl && !window.__jl.loading, null, { timeout: 120000 }); // 等加载器跑完
  await pg.waitForTimeout(3000);
  await pg.screenshot({ path: OUT + '01-splash.png' });
  await pg.mouse.click(640, 360);
  await pg.waitForTimeout(2500);
  await pg.screenshot({ path: OUT + '02-title.png' });
  await pg.click('[data-go=stages]');
  await pg.waitForTimeout(600);
  await pg.screenshot({ path: OUT + '03-stages.png' });
  await pg.click('.card[data-i="0"]');
  await pg.waitForTimeout(2500);
  await pg.screenshot({ path: OUT + '04-game.png' });
  const info = await pg.evaluate(() => { const a = window.__jl; const g = a.game; return { state: a.state, b: g && g.b, ctx: a.audio.ctx && a.audio.ctx.state, fallback: a.fallback, locked: a.locked, boss: g && g.boss.state }; });
  console.log(JSON.stringify(info));
  await pg.waitForTimeout(5000);
  await pg.screenshot({ path: OUT + '05-fight.png' });
  const info2 = await pg.evaluate(() => { const g = window.__jl.game; return { b: g.b, boss: g.boss.state, moves: g.boss.moves.map(m => m.kind + '@' + m.hit.toFixed(1) + (m.done ? ':' + m.res : '')), hp: g.p.hp, fps: 0 }; });
  console.log(JSON.stringify(info2));
  console.log(errs.slice(0, 30).join('\n'));
  await b.close(); srv.close();
})();
