const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const root = process.env.DIST || require('path').join(__dirname, '..', 'dist');
const PORT = 20000 + Math.floor(Math.random() * 20000);
const srv = http.createServer((q, s) => { let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, d) => { if (e) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); s.end(d); }); }).listen(PORT);
const OUT = (process.env.SHOTS || '/tmp/jl-shots') + '/'; require('fs').mkdirSync(OUT, { recursive: true });
const stageIdx = +(process.argv[2] || 0);   // -1 = tutorial
const dur = +(process.argv[3] || 40);
const miss = +(process.argv[4] || 0.15);
const tag = process.argv[5] || ('s' + stageIdx);
const W = +(process.argv[6] || 900), H = +(process.argv[7] || 600);
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const pg = await b.newPage({ viewport: { width: W, height: H } });
  const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR: ' + e.message + '\n' + (e.stack || '').slice(0, 600)));
  pg.on('console', m => { if (m.type() === 'error' || m.type() === 'warning') errs.push(m.type() + ': ' + m.text().slice(0, 300)); });
  await pg.goto(`http://localhost:${PORT}/?hq`, { waitUntil: 'load' });
  await pg.waitForFunction(() => window.__jl && !window.__jl.loading, null, { timeout: 120000 }); // 等加载器跑完
  await pg.waitForTimeout(1500);
  await pg.mouse.click(W / 2, H / 2);
  await pg.waitForTimeout(800);
  await pg.evaluate(async ([i, miss]) => {
    const st = i < 0 ? window.__dbg.TUTORIAL : window.__dbg.STAGES[i];
    await window.__jl.startStage(st);
    const app = window.__jl;
    window.__bot = { log: [], res: {} };
    let lastBeat = -1;
    const g0 = app.game; const orig = g0.update.bind(g0);
    window.__bot.frames = 0;
    g0.update = (rdt) => { window.__bot.frames++; try { bot(); } catch (e) { console.error('BOT', e.message); } orig(rdt); };
    function bot() {
      const g = app.game; if (!g || g.over) return;
      const now = performance.now();
      const bt = g.c.at(now);
      const bd = g.c.bd;
      const B = g.boss, P = g.p;
      g.lockOn = true;
      for (const m of B.moves) {
        if (m.done) { if (m.res && !m._logged) { m._logged = 1; window.__bot.res[m.res] = (window.__bot.res[m.res] || 0) + 1; if (m.res === 'hit') window.__bot.log.push(`HIT ${m.kind}/${m.resp} hit@${m.hit} bot=${m._bot}${m._skip ? ' skipped' : ''} call@${m._call && m._call.toFixed(3)} st${P.st.toFixed(0)} heal${P.healT.toFixed(2)} brk${P.broken} parries=${JSON.stringify(P.parries.slice(-3))} dodges=${JSON.stringify(P.dodges.slice(-2))}`); } continue; }
        if (m.cancel || m._bot) continue;
        let target = m.hit;
        if (m.resp === 'jump') target = m.hit - 0.12 / bd;
        if (bt >= target - 0.3) {
          m._bot = 1;
          if (Math.random() < miss) { m._skip = 1; continue; }
          m._call = bt;
          const ms = now + (target - bt) * bd * 1000;
          if (m.resp === 'parry') g.onParry(ms);
          else if (m.resp === 'dodge') g.onDodge(ms);
          else g.onJump(ms);
        }
      }
      const d = g.distToBoss();
      app.keys.KeyW = d > 2.4 && g.fightOn && !P.dead;
      if (B.state === 'stagger' && d < 3.2 && !window.__bot.db) { window.__bot.db = 1; setTimeout(() => window.__bot.db = 0, 400); g.onAttack(now); return; }
      const ib = Math.round(bt);
      if (ib !== lastBeat && Math.abs(bt - ib) < 0.12) {
        lastBeat = ib;
        if (!g.fightOn && !g.tut) return;
        const busy = B.moves.some(m => !m.done && !m.cancel && Math.abs(m.hit - bt) < 0.7);
        const busyL = B.moves.some(m => !m.done && !m.cancel && m.hit - bt < 2.5);
        if (g.tut) {
          const step = g.tutStep;
          window.__bot.step = step;
          if (step === 5 && P.qi >= 25) { g.onQi(now + (ib - bt) * bd * 1000); return; }
          if (step === 7 && !busyL) { g.onHeal(); return; }
          if (step === 8 && P.qi >= 100) { g.onUlt(); return; }
        }
        if (P.hp < 45 && P.gourds > 0 && !busyL) g.onHeal();
        else if (P.qi >= 100 && !busy) g.onUlt();
        else if (d < 3.2 && !busy) g.onAttack(now + (ib - bt) * bd * 1000);
        else if (d > 4.5 && P.qi >= 25 && !busy && Math.random() < 0.3) g.onQi(now + (ib - bt) * bd * 1000);
      }
    }
  }, [stageIdx, miss]);
  const t0 = Date.now();
  let shot = 0;
  let lastLog = 0;
  while (Date.now() - t0 < dur * 1000) {
    await pg.waitForTimeout(500);
    const el = (Date.now() - t0) / 1000;
    const s = await pg.evaluate(() => {
      const app = window.__jl; const g = app.game;
      const scr = [...document.querySelectorAll('.screen.on, .screen.show, section.on')].map(e => e.id).join(',');
      if (!g) return { scr };
      const B = g.boss, P = g.p;
      const fr = window.__bot.frames; window.__bot.frames = 0; return { scr, b: +g.b.toFixed(2), frames: fr, boss: `${B.state} hp${B.hp.toFixed(0)}/${B.maxHp} post${B.posture.toFixed(0)} ph${B.phase} d${g.distToBoss().toFixed(1)}`, p: `hp${P.hp.toFixed(0)} st${P.st.toFixed(0)} qi${P.qi.toFixed(0)} gd${P.gourds} ${P.dead ? 'DEAD' : ''}`, over: g.over, step: g.tutStep, res: JSON.stringify(window.__bot.res), bpm: g.c.bpm };
    });
    if (el - lastLog > 3) { lastLog = el; console.log(el.toFixed(0) + 's', JSON.stringify(s)); }
    if (el > 6 + shot * 7) { await pg.screenshot({ path: OUT + `${tag}-f${shot}.png` }); shot++; }
    if (s.over || !s.b && s.scr && /death|result/.test(s.scr)) { await pg.waitForTimeout(3500); await pg.screenshot({ path: OUT + `${tag}-end.png` }); console.log('END', JSON.stringify(s)); break; }
  }
  const fin = await pg.evaluate(() => [...document.querySelectorAll('[id^=s-]')].filter(e => getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden').map(e => e.id).join(','));
  console.log('visible screens:', fin);
  console.log((await pg.evaluate(() => window.__bot.log)).join('\n'));
  await pg.screenshot({ path: OUT + `${tag}-last.png` });
  console.log(errs.slice(0, 20).join('\n'));
  await b.close(); srv.close();
})();
