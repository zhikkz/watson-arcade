const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const root = process.env.DIST || require('path').join(__dirname, '..', 'dist');
const PORT = 20000 + Math.floor(Math.random() * 20000);
const srv = http.createServer((q, s) => { let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, d) => { if (e) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); s.end(d); }); }).listen(PORT);
const OUT = (process.env.SHOTS || '/tmp/jl-shots') + '/'; require('fs').mkdirSync(OUT, { recursive: true });
const stageIdx = +(process.argv[2] || 0);
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const pg = await b.newPage({ viewport: { width: 900, height: 600 } });
  const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR: ' + e.message));
  pg.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
  await pg.goto(`http://localhost:${PORT}/?hq`, { waitUntil: 'load' });
  await pg.waitForFunction(() => window.__jl && !window.__jl.loading, null, { timeout: 120000 }); // 等加载器跑完
  await pg.waitForTimeout(1500);
  await pg.mouse.click(450, 300);
  await pg.waitForTimeout(800);
  await pg.evaluate((i) => window.__jl.startStage(window.__dbg.STAGES[i]), stageIdx);
  await pg.waitForTimeout(1500);
  await pg.screenshot({ path: OUT + 'vm.png' });
  const poses = ['idle','guard','windR','slashR','windL','slashL','windO','chop','windT','thrust','windS','sweep','windThrow','throw','windCast','cast','stagger','down'];
  for (const p of poses) {
    await pg.evaluate((p) => { const g = window.__jl.game; g.boss.dbgPose = p; g.boss.yaw = 0; g.boss.pos.set(0,0,-5); g.p.pos.set(2.6, 0, -2.4); g.p.yaw = Math.atan2(2.6, 2.6); g.p.pitch = -0.12; g.hud.show(false); }, p);
    await pg.waitForTimeout(400);
    await pg.screenshot({ path: OUT + 'pose-' + p + '.png', clip: { x: 300, y: 80, width: 300, height: 400 } });
  }
  console.log(errs.join('\n'));
  await b.close(); srv.close();
})();
