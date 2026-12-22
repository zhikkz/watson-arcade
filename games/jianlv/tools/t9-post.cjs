// 后期检查：进关后暂停在真实对局画面（含第一人称手剑），拍 后期开 / 关 对比、侧视角、受击 / 弹反 / 绝杀 反馈，并测帧率
// 用法: DIST=dist-post SHOTS=/tmp/post node tools/t9-post.cjs <0|1|2|-1|duel:<场地>|title> [high|low] [标签] [宽] [高]
//   SHOTS 目录下生成 <标签>-on.png / -off.png / -side.png / -side-off.png / -hurt.png / -perf.png / -kill.png
//   VIEWS=on,off,side,hurt,perf,kill 可只拍其中几张；WAIT=秒 控制开局后等待多久再暂停（默认 4）
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const root = process.env.DIST || require('path').join(__dirname, '..', 'dist');
const PORT = 20000 + Math.floor(Math.random() * 20000);
const srv = http.createServer((q, s) => { let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, d) => { if (e) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); s.end(d); }); }).listen(PORT);
const OUT = (process.env.SHOTS || '/tmp/post') + '/'; fs.mkdirSync(OUT, { recursive: true });
const which = process.argv[2] || '0';
const quality = process.argv[3] || 'high';
const tag = process.argv[4] || ('p' + which.replace(':', '-') + '-' + quality);
const W = +(process.argv[5] || 1280), H = +(process.argv[6] || 720);
const VIEWS = (process.env.VIEWS || 'on,off,side,side-off,hurt,perf,kill').split(',');
const WAIT = +(process.env.WAIT || 4) * 1000;
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const pg = await b.newPage({ viewport: { width: W, height: H } });
  pg.setDefaultTimeout(180000);
  const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR: ' + e.message + '\n' + (e.stack || '').slice(0, 800)));
  pg.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall/.test(m.text())) errs.push(m.type() + ': ' + m.text().slice(0, 300)); });
  await pg.goto(`http://localhost:${PORT}/?hq`, { waitUntil: 'load' });
  await pg.waitForFunction(() => window.__jl && !window.__jl.loading, null, { timeout: 120000 }); // 等加载器跑完
  await pg.waitForTimeout(1500);
  await pg.mouse.click(W / 2, H / 2);
  await pg.waitForTimeout(1200);
  await pg.evaluate((q) => { window.__jl.S.quality = q; }, quality);
  const frames = (n) => pg.evaluate((n) => new Promise((res) => { let k = 0; const f = () => (++k >= n ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
  // 无头渲染很慢：截图前等够 3 帧，确保参数已生效
  const shot = async (name) => { await frames(3); await pg.screenshot({ path: OUT + tag + '-' + name + '.png' }); };
  const fps = async (ms) => pg.evaluate(async (ms) => { const f0 = performance.now(); let n = 0; await new Promise((res) => { const tick = () => { n++; if (performance.now() - f0 < ms) requestAnimationFrame(tick); else res(); }; requestAnimationFrame(tick); }); const r = window.__jl.renderer; return { fps: (n / (ms / 1000)).toFixed(1), calls: r.info.render.calls, tris: r.info.render.triangles }; }, ms);
  if (which === 'title') {
    await pg.waitForTimeout(2500);
    await shot('title');
    await pg.evaluate(() => document.querySelectorAll('.scr').forEach((s) => (s.style.visibility = 'hidden')));
    await pg.waitForTimeout(800);
    await shot('title-bare');
    console.log('ON', JSON.stringify(await fps(2500)));
    await pg.evaluate(() => (window.__jl.post.enabled = false));
    await pg.waitForTimeout(800);
    await shot('title-off');
    console.log('OFF', JSON.stringify(await fps(2500)));
  } else {
    if (which.startsWith('duel:')) {
      await pg.evaluate(() => window.__jl.goDuel());
      await pg.waitForTimeout(600);
      await pg.click(`#d-arenas [data-a="${which.split(':')[1]}"]`);
      await pg.waitForTimeout(300);
      await pg.click('#d-go');
    } else {
      await pg.evaluate((w) => { const i = +w; window.__jl.startStage(i < 0 ? window.__dbg.TUTORIAL : window.__dbg.STAGES[i]); }, which);
    }
    await pg.waitForTimeout(WAIT);
    await pg.evaluate(() => {
      const app = window.__jl;
      app.state = 'pause';
      document.querySelectorAll('.scr').forEach((s) => (s.style.visibility = 'hidden'));
      app.hud.show?.(false);
      document.querySelectorAll('.hud, #hud, #lockhint, #hudc, canvas:not(#gl)').forEach((e) => (e.style.display = 'none'));
    });
    await pg.waitForTimeout(600);
    const P = (fn, a) => pg.evaluate(fn, a);
    for (const v of VIEWS) {
      if (v === 'on') { await pg.waitForTimeout(300); await shot('on'); }
      if (v === 'off') { await P(() => (window.__jl.post.enabled = false)); await pg.waitForTimeout(700); await shot('off'); await P(() => (window.__jl.post.enabled = true)); await pg.waitForTimeout(400); }
      if (v === 'side' || v === 'side-off') {
        await P(() => { const g = window.__jl.game; g.camera.position.set(-6.5, 1.7, 3.5); g.camera.lookAt(1.5, 1.3, -4); window.__jl.post.enabled = true; });
        if (v === 'side-off') await P(() => (window.__jl.post.enabled = false));
        await pg.waitForTimeout(800); await shot(v);
        await P(() => (window.__jl.post.enabled = true));
      }
      if (v === 'hurt' || v === 'perf' || v === 'kill') {
        await P((v) => { const p = window.__jl.post; p.hold = true; p.hurt = 0; p.perf = 0; p.killT = 9; if (v === 'hurt') p.hurt = 0.85; if (v === 'perf') { p.pulse('perfect'); p.perf = 0.55; } if (v === 'kill') p.killT = 0.3; }, v);
        await pg.waitForTimeout(700); await shot(v);
        await P(() => { const p = window.__jl.post; p.hold = false; p.hurt = 0; p.perf = 0; p.killT = 9; });
      }
    }
    await P(() => { const g = window.__jl.game; g.update(0.016); });
    console.log('ON ', JSON.stringify(await fps(2500)));
    await P(() => (window.__jl.post.enabled = false));
    console.log('OFF', JSON.stringify(await fps(2500)));
  }
  console.log(errs.slice(0, 30).join('\n'));
  await b.close(); srv.close();
})();
