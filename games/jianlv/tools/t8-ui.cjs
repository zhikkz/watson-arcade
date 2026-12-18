// 界面 / HUD 截图巡检（ui 代理用）：菜单各页、局内 HUD（冻结帧、可控状态）、暂停 / 死亡 / 结算、人机对战设置 / HUD / 结算。
// 用法: DIST=dist-ui SHOTS=/tmp/ui node tools/t8-ui.cjs [宽] [高] [部分 menus,hud,over,duel]
// 每个菜单页会打印内容是否溢出（需要滚动）。
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const root = process.env.DIST || require('path').join(__dirname, '..', 'dist');
const PORT = 20000 + Math.floor(Math.random() * 20000);
const srv = http.createServer((q, s) => { let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, d) => { if (e) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); s.end(d); }); }).listen(PORT);
const OUT = (process.env.SHOTS || '/tmp/jl-shots') + '/'; fs.mkdirSync(OUT, { recursive: true });
const W = +(process.argv[2] || 1280), H = +(process.argv[3] || 720);
const PARTS = (process.argv[4] || 'menus,hud,over,duel').split(',');
const tag = `${W}x${H}`;
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const pg = await b.newPage({ viewport: { width: W, height: H } });
  await pg.addInitScript(() => { if (!localStorage.getItem('jianlv.v1')) localStorage.setItem('jianlv.v1', JSON.stringify({ PR: { tutAsked: true } })); }); // 跳过首次「先学基本功？」提示
  const errs = [];
  pg.on('console', (m) => { if (m.type() === 'error') errs.push(m.type() + ': ' + m.text().slice(0, 300)); });
  pg.on('pageerror', (e) => errs.push('PAGEERR: ' + e.message + '\n' + (e.stack || '').slice(0, 600)));
  const shot = async (n) => { await pg.screenshot({ path: `${OUT}${tag}-${n}.png`, timeout: 120000 }).catch((e) => console.log('shot fail', n, e.message.split('\n')[0])); };
  const over = (id) => pg.evaluate((id) => { const s = document.getElementById(id); const p = s.querySelector('.panel') || s; return `${id}: scroll ${s.scrollHeight}/${s.clientHeight}${s.scrollHeight > s.clientHeight + 2 ? ' OVERFLOW' : ''}`; }, id);
  await pg.goto(`http://localhost:${PORT}/?hq`, { waitUntil: 'load' });
  await pg.waitForFunction(() => window.__jl && !window.__jl.loading, null, { timeout: 120000 }); // 等加载器跑完
  await pg.waitForTimeout(2600);
  if (PARTS.includes('menus')) await shot('01-splash');
  await pg.mouse.click(W / 2, H / 2);
  await pg.waitForTimeout(1800);
  if (PARTS.includes('menus')) {
    await shot('02-title');
    await pg.hover('[data-go=duel]');
    await pg.waitForTimeout(450);
    await shot('02b-title-hover');
    for (const [go, id] of [['stages', 's-stages'], ['duel', 's-duel'], ['help', 's-help'], ['settings', 's-settings']]) {
      await pg.click(`#s-title [data-go=${go}]`);
      await pg.waitForTimeout(500);
      if (go === 'stages') await pg.hover('#cards .card[data-i="1"]').catch(() => {});
      if (go === 'duel') await pg.hover('#d-rivals [data-r="xiao"]').catch(() => {});
      await pg.waitForTimeout(250);
      await shot('03-' + go);
      console.log(await over(id));
      if (go === 'settings') await pg.click('#setBack');
      else await pg.click(`#${id} [data-go=title]`);
      await pg.waitForTimeout(300);
    }
  }
  // 局内 HUD：冻结主循环后手动摆状态
  const freezeSetup = async (duel) => {
    await pg.evaluate((duel) => {
      const app = window.__jl;
      return duel ? app.startDuel({ rival: 'xiao', level: 2, arena: 'snow' }) : app.startStage(window.__dbg.STAGES[0]);
    }, duel);
    await pg.waitForTimeout(duel ? 6000 : 4000);
    await pg.evaluate(() => {
      const app = window.__jl;
      app.state = 'frozen';
      window.__hudShot = (o) => {
        const g = app.game, h = g.hud, B = g.boss, P = g.p;
        const b = g.b;
        if (o.moves) B.moves = o.moves.map((m) => Object.assign({ kind: 'slashR', lead: 2, done: false, cancel: false, spawned: true, first: false }, m, { hit: b + m.at }));
        if (o.hp != null) P.hp = P.maxHp * o.hp;
        if (o.st != null) P.st = o.st;
        if (o.qi != null) P.qi = o.qi;
        if (o.gourds != null) P.gourds = o.gourds;
        if (o.bhp != null) B.hp = B.maxHp * o.bhp;
        if (o.post != null) B.posture = B.maxPosture * o.post;
        if (o.ppost != null) P.posture = o.ppost;
        if (o.stagger) B.state = 'stagger';
        if (o.combo != null) { P.combo = o.combo; h.combo(o.combo); }
        if (o.judges) { h.judges.length = 0; for (const j of o.judges) h.judge(j[0], j[1], j[2]); }
        if (o.dmg) h.bossDmg(o.dmg);
        if (g.dh) { if (o.score) g.score = o.score; if (o.round != null) g.round = o.round; if (o.rqi != null) B.qi = o.rqi; g.dh.pips(); g.dh.update(); }
        h.hpLag = o.hpLag || h.hpLag;
        for (let i = 0; i < (o.steps || 3); i++) h.update(g, o.dt || 0.04);
        g.render(app.renderer);
      };
    });
  };
  if (PARTS.includes('hud')) {
    await freezeSetup(false);
    await pg.evaluate(() => window.__hudShot({ hp: 0.62, hpLag: 0.8, st: 48, qi: 100, gourds: 2, bhp: 0.58, post: 0.78, combo: 12, dmg: 46, judges: [['绝·弹', '#ffd257']], moves: [{ resp: 'parry', at: 0.18 }, { resp: 'dodge', at: 1.0, kind: 'thrust' }, { resp: 'jump', at: 2.0, kind: 'sweep' }, { resp: 'parry', at: 2.5 }], steps: 2, dt: 0.04 }));
    await pg.waitForTimeout(400);
    await shot('10-hud-a');
    await pg.evaluate(() => window.__hudShot({ hp: 0.24, st: 8, qi: 40, gourds: 0, bhp: 0.3, post: 0.25, combo: 37, judges: [['合', 'rgba(255,240,200,0.55)'], ['见切', '#ff7a5a']], moves: [{ resp: 'dodge', at: 0.45, kind: 'thrust' }, { resp: 'jump', at: 1.45, kind: 'sweep' }, { resp: 'parry', at: -0.1, done: true, res: 'perfect' }], steps: 3, dt: 0.035 }));
    await pg.waitForTimeout(400);
    await shot('11-hud-b');
    await pg.evaluate(() => window.__hudShot({ hp: 0.9, st: 100, qi: 60, gourds: 3, bhp: 0.12, post: 1, stagger: true, combo: 5, judges: [['失', '#8a8a8a', '早']], moves: [], steps: 3, dt: 0.03 }));
    await pg.waitForTimeout(400);
    await shot('12-hud-c');
    // 真实运行几秒看动态
    await pg.evaluate(() => { window.__jl.state = 'play'; });
    await pg.waitForTimeout(3500);
    await shot('13-hud-live');
    if (PARTS.includes('over')) {
      await pg.evaluate(() => { const a = window.__jl; a.pause(); });
      await pg.waitForTimeout(700);
      await shot('20-pause');
      await pg.evaluate(() => { const a = window.__jl; a.state = 'frozen'; a.onDeath(a.game); });
      await pg.waitForTimeout(900);
      await shot('21-death');
      console.log(await over('s-death'));
      await pg.evaluate(() => { const a = window.__jl, g = a.game; Object.assign(g.stats, { onBeat: 40, beatTotal: 46, perfect: 20, parries: 28, maxCombo: 31, deathblows: 2, hits: 3, time: 143 }); a.onWin(g); });
      await pg.waitForTimeout(900);
      await shot('22-result');
      console.log(await over('s-result'));
      await pg.evaluate(() => window.__jl.toTitle());
      await pg.waitForTimeout(1000);
    }
  }
  if (PARTS.includes('duel')) {
    await freezeSetup(true);
    await pg.evaluate(() => window.__hudShot({ hp: 0.7, st: 70, qi: 55, gourds: 1, bhp: 0.64, post: 0.5, ppost: 62, rqi: 100, score: [1, 0], round: 1, combo: 4, judges: [['看破', '#f0c060', '节奏被看穿']], moves: [{ resp: 'parry', at: 0.6 }, { resp: 'parry', at: 1.6 }, { resp: 'jump', at: 2.6, kind: 'sweep' }], steps: 2, dt: 0.05 }));
    await pg.waitForTimeout(400);
    await shot('30-duel-hud');
    await pg.evaluate(() => { const a = window.__jl, g = a.game; g.score = [2, 1]; g.dstats.rounds = [{ w: 'p', t: 61 }, { w: 'r', t: 48 }, { w: 'p', t: 77 }]; Object.assign(g.stats, { onBeat: 40, beatTotal: 52, perfect: 14, deathblows: 1, hits: 6 }); a.onDuelEnd(g); });
    await pg.waitForTimeout(900);
    await shot('31-duel-win');
    console.log(await over('s-dres'));
    await pg.evaluate(() => { const a = window.__jl, g = a.game; g.score = [0, 2]; g.dstats.rounds = [{ w: 'r', t: 61 }, { w: 'r', t: 48 }]; a.onDuelEnd(g); });
    await pg.waitForTimeout(700);
    await shot('32-duel-lose');
  }
  console.log(errs.filter((e) => !/GPU stall|GL Driver/.test(e)).slice(0, 20).join('\n') || 'no errors');
  await b.close(); srv.close();
})();
