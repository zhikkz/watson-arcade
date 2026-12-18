const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const root = process.env.DIST || require('path').join(__dirname, '..', 'dist');
const PORT = 20000 + Math.floor(Math.random() * 20000);
const srv = http.createServer((q, s) => { let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, d) => { if (e) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); s.end(d); }); }).listen(PORT);
const OUT = (process.env.SHOTS || '/tmp/jl-shots') + '/'; require('fs').mkdirSync(OUT, { recursive: true });
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const pg = await b.newPage({ viewport: { width: 1100, height: 680 } });
  await pg.addInitScript(() => { if (!localStorage.getItem('jianlv.v1')) localStorage.setItem('jianlv.v1', JSON.stringify({ PR: { tutAsked: true } })); }); // 跳过首次「先学基本功？」提示
  const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR: ' + e.message + '\n' + (e.stack || '').slice(0, 600)));
  pg.on('console', m => { if (m.type() === 'error') errs.push(m.type() + ': ' + m.text().slice(0, 300)); });
  await pg.goto(`http://localhost:${PORT}/?hq`, { waitUntil: 'load' });
  await pg.waitForFunction(() => window.__jl && !window.__jl.loading, null, { timeout: 120000 }); // 等加载器跑完
  await pg.waitForTimeout(1500);
  await pg.mouse.click(640, 380);
  await pg.waitForTimeout(800);
  const vis = () => pg.evaluate(() => [...document.querySelectorAll('section.scr')].filter(e => getComputedStyle(e).display !== 'none' && getComputedStyle(e).opacity !== '0').map(e => e.id).join(','));
  // death
  await pg.evaluate(() => window.__jl.startStage(window.__dbg.STAGES[1]));
  await pg.waitForTimeout(9000);
  await pg.evaluate(() => { const g = window.__jl.game; g.p.hp = 1; g.hurt(50, false); });
  await pg.waitForTimeout(9000);
  console.log('after death:', await vis(), await pg.evaluate(() => { const a = window.__jl, g = a.game; return JSON.stringify({ st: a.state, over: g.over, overT: g.overT, shown: g.overShown, cls: document.getElementById('s-death').className, disp: getComputedStyle(document.getElementById('s-death')).display, last: a.last, b: g.b }); }));
  await pg.screenshot({ path: OUT + 'death.png' });
  // retry button
  await pg.click('#d-retry').catch(e => console.log('no retry', e.message));
  await pg.waitForTimeout(4000);
  console.log('after retry:', await vis(), await pg.evaluate(() => window.__jl.game && window.__jl.game.b.toFixed(1)));
  // pause
  await pg.keyboard.press('Escape');
  await pg.waitForTimeout(1200);
  console.log('after esc:', await vis());
  await pg.screenshot({ path: OUT + 'pause.png' });
  await pg.click('#p-resume').catch(e => console.log('no resume', e.message));
  await pg.waitForTimeout(1500);
  console.log('after resume:', await vis());
  // win
  await pg.waitForTimeout(6000);
  await pg.evaluate(() => { const g = window.__jl.game; g.stats.onBeat = 40; g.stats.beatTotal = 46; g.stats.perfect = 20; g.stats.parries = 28; g.boss.hp = 10; g.boss.breakPosture(); });
  await pg.waitForTimeout(600);
  await pg.evaluate(() => { const g = window.__jl.game; g.deathblow(); });
  await pg.waitForTimeout(12000);
  console.log('after win:', await vis());
  await pg.screenshot({ path: OUT + 'result.png' });
  await pg.click('#r-quit').catch(e => console.log('no quit', e.message));
  await pg.waitForTimeout(2500);
  console.log('after quit:', await vis());
  await pg.click('[data-go="stages"]').catch(e => console.log('no stages btn', e.message));
  await pg.waitForTimeout(1500);
  await pg.screenshot({ path: OUT + 'stages.png' });
  console.log(errs.slice(0, 20).join('\n'));
  await b.close(); srv.close();
})();
