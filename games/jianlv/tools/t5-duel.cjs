// 人机对战自动测试：走 UI 进入「人机对战」设置页 → 选对手/境界/场地 → 开打；
// 机器人按拍应招（可调漏招率）、趁对手收势与空档合拍出剑（拍点有变化，偶尔半拍切分），打完三局两胜；
// 截图设置页 / 局中 HUD / 每局胜负 / 结算页，打印每局结果、对手攻防统计与报错。
// 用法: DIST=dist-duel SHOTS=/tmp/duel node tools/t5-duel.cjs <对手 lin|xiao|liu|random> <境界 1-3 | 2,3 | all> <漏招率> <标签> [场地 bamboo|snow|moon|court] [每场最长秒数] [宽] [高]
//   境界写 all：同一页面里依次打 初窥 → 登堂 → 入化 三场（第二场起经结算页「换个对手」回到设置页）。
// 环境变量：HPMUL=0.5 按比例缩短对手气血（只用于快速验证流程）；AGAIN=1 最后一场结算后点「再战」并验证暂停 / 退出；
//          SD=45 机器人出手时机误差（毫秒，正态标准差）；NOSHOT=1 不截局中图；
//          FAST=0 每帧都渲染 3D（默认只在截图前后渲染，省 CPU，使对局以接近真实帧率运行）。
// 注：无头 SwiftShader 帧率很低，主循环把每帧 dt 截到 0.05s 会让走位慢于真实时间；机器人在 update 里按真实时间补步，
//     使对局节奏与真实 60fps 时一致（只影响测试，不改游戏代码）。
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const root = process.env.DIST || require('path').join(__dirname, '..', 'dist');
const PORT = 20000 + Math.floor(Math.random() * 20000);
const srv = http.createServer((q, s) => { let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, d) => { if (e) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); s.end(d); }); }).listen(PORT);
const OUT = (process.env.SHOTS || '/tmp/jl-shots') + '/'; fs.mkdirSync(OUT, { recursive: true });
const rival = process.argv[2] || 'lin';
const levelArg = process.argv[3] || '2';
const levels = levelArg === 'all' ? [1, 2, 3] : levelArg.split(',').map(Number);
const miss = +(process.argv[4] || 0.12);
const tag0 = process.argv[5] || `duel-${rival}-${levelArg}`;
const arena = process.argv[6] || 'bamboo';
const maxSec = +(process.argv[7] || 480);
const W = +(process.argv[8] || 1100), H = +(process.argv[9] || 680);
const HPMUL = +(process.env.HPMUL || 1);
const SD = +(process.env.SD || 45);
const NOSHOT = !!process.env.NOSHOT;
const FAST = process.env.FAST !== '0'; // 默认只在截图时渲染 3D（省 CPU，让对局以接近真实帧率运行）

// ---------- 页面内的机器人（字符串注入） ----------
function installBot(miss, HPMUL, SD, FAST) {
  const app = window.__jl;
  const g0 = app.game;
  if (FAST) { const r0 = g0.render.bind(g0); g0.render = (r) => { if (window.__renderOn) r0(r); }; }
  if (HPMUL !== 1) { g0.boss.maxHp = Math.round(g0.boss.maxHp * HPMUL); g0.boss.hp = g0.boss.maxHp; }
  const bot = (window.__bot = { g: g0, log: [], res: {}, frames: 0, atk: 0, half: 0, swing: 0, land: 0, nextAtk: 0, lastBeat: -1, db: 0, lastIn: { parry: -1e9, dodge: -1e9, atk: -1e9 } });
  const orig = g0.update.bind(g0);
  let lastReal = performance.now();
  g0.update = (rdt) => {
    bot.frames++;
    const now = performance.now();
    let real = Math.min(0.5, (now - lastReal) / 1000);
    lastReal = now;
    try { step(); } catch (e) { console.error('BOT', e.message); }
    // 补步：让模拟时间跟上真实时间（低帧率无头环境）
    orig(Math.min(0.05, real));
    real -= 0.05;
    while (real > 0.001) { orig(Math.min(0.05, real)); real -= 0.05; }
  };
  const gauss = () => Math.sqrt(-2 * Math.log(1 - Math.random())) * Math.cos(2 * Math.PI * Math.random());
  const pick = (a) => a[Math.floor(Math.random() * a.length)];
  function step() {
    const g = app.game; if (!g || g !== bot.g || g.over) return;
    const now = performance.now();
    const bt = g.c.at(now);
    const bd = g.c.bd;
    const B = g.boss, P = g.p;
    g.lockOn = true;
    // 应招：看到预警后按拍反应，有一定漏招率
    for (const m of B.moves) {
      if (m.done) { if (m.res && !m._logged) { m._logged = 1; bot.res[m.res] = (bot.res[m.res] || 0) + 1; } continue; }
      if (m.cancel || m._bot) continue;
      let target = m.hit;
      if (m.resp === 'jump') target = m.hit - 0.12 / bd;
      if (bt >= target - 0.6) {
        m._bot = 1;
        if (Math.random() < miss) { m._skip = 1; continue; }
        const ms = now + (target - bt) * bd * 1000 + gauss() * SD;
        // 低帧率下两次按键可能落在同一帧：按“计划按下的时刻”而不是本帧时刻来算按键冷却
        const L = bot.lastIn;
        if (m.resp === 'parry') { if (ms - L.parry >= 160) P.lastParry = -9; L.parry = ms; g.onParry(ms); }
        else if (m.resp === 'dodge') { if (ms - L.dodge >= 420) { P.lastDodge = -9; P.dodgeT = 0; } L.dodge = ms; g.onDodge(ms); }
        else g.onJump(ms);
      }
    }
    const d = g.distToBoss();
    const pend = B.moves.filter((m) => !m.done && !m.cancel);
    const recovering = B.state === 'attack' && !pend.length;
    const open = recovering || B.state === 'stagger' || B.state === 'idle';
    app.keys.KeyW = g.fightOn && !P.dead && B.state !== 'down' && d > (open ? 2.5 : 3.1);
    app.keys.KeyS = g.fightOn && d < 1.9;
    if (g.between) return;
    if (B.state === 'stagger' && d < 3.4 && !bot.db) { bot.db = 1; setTimeout(() => (bot.db = 0), 400); g.onAttack(now); return; }
    // 下一个半拍
    const ih = Math.ceil(bt * 2) / 2;
    if (ih === bot.lastBeat || (ih - bt) * bd > 0.25) return;
    bot.lastBeat = ih;
    const half = ih % 1 !== 0;
    const busy = pend.some((m) => Math.abs(m.hit - ih) < 0.6);
    const busyL = pend.some((m) => m.hit - bt < 2.5);
    const tms = now + (ih - bt) * bd * 1000 + gauss() * SD;
    if (P.hp < 40 && P.gourds > 0 && !busyL && (d > 4 || B.state === 'down')) return g.onHeal();
    if (P.qi >= 100 && !busy && d > 2) return g.onUlt();
    if (d > 4.5 && P.qi >= 50 && !busy && !half && Math.random() < 0.4) return g.onQi(tms);
    if (busy || d > 3.5 || P.posture > 80 || ih < bot.nextAtk) return;
    // 出剑节奏：收势破绽时连斩；平时节奏多变（整拍 / 隔拍 / 半拍切分）
    if (half && !(recovering && Math.random() < 0.35) && Math.random() > 0.2) return;
    if (!recovering && !half && Math.random() < 0.3) return;
    bot.atk++;
    if (half) bot.half++;
    const s0 = P.lastSlash;
    if (tms - bot.lastIn.atk >= 260) P.lastSlash = -9;
    bot.lastIn.atk = tms;
    g.onAttack(tms);
    if (P.lastSlash === -9) P.lastSlash = s0;
    else if (P.lastSlash !== s0) bot.swing++;
    bot.nextAtk = ih + (recovering ? pick([0.5, 1, 1]) : pick([1, 1, 1.5, 2, 2.5]));
  }
}

(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const pg = await b.newPage({ viewport: { width: W, height: H } });
  const errs = [];
  pg.on('pageerror', (e) => errs.push('PAGEERR: ' + e.message + '\n' + (e.stack || '').slice(0, 800)));
  pg.on('console', (m) => { if (m.type() === 'error' || (m.type() === 'warning' && !/GL Driver|GPU stall/.test(m.text()))) errs.push(m.type() + ': ' + m.text().slice(0, 300)); });
  await pg.goto(`http://localhost:${PORT}/?hq`, { waitUntil: 'load' });
  await pg.waitForFunction(() => window.__jl && !window.__jl.loading, null, { timeout: 120000 }); // 等加载器跑完
  await pg.waitForTimeout(1500);
  await pg.mouse.click(W / 2, H / 2);
  await pg.waitForTimeout(900);
  const shotG = async (file) => { try { await pg.evaluate(() => (window.__renderOn = true)); await pg.waitForTimeout(350); await pg.screenshot({ path: file, timeout: 90000 }); } catch (e) { console.log('screenshot failed', e.message.split('\n')[0]); } await pg.evaluate(() => (window.__renderOn = false)); };
  const vis = () => pg.evaluate(() => [...document.querySelectorAll('section.scr')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => e.id).join(','));
  await pg.evaluate(() => window.__jl.goDuel());
  await pg.waitForTimeout(700);
  const summary = [];
  for (let li = 0; li < levels.length; li++) {
    const level = levels[li];
    const tag = levels.length > 1 ? `${tag0}-L${level}` : tag0;
    await pg.click(`#d-rivals [data-r="${rival}"]`);
    await pg.click(`#d-levels [data-l="${level}"]`);
    await pg.click(`#d-arenas [data-a="${arena}"]`);
    await pg.waitForTimeout(500);
    console.log(`==== 境界 ${level}  setup screen:`, await vis());
    if (li === 0) await pg.screenshot({ path: OUT + `${tag}-setup.png` });
    await pg.click('#d-go');
    await pg.waitForTimeout(300);
    console.log('after start:', await vis(), await pg.evaluate(() => { const g = window.__jl.game; return g && JSON.stringify({ duel: g.duel, rival: g.boss.def.name, hp: g.boss.maxHp, bpm: g.c.bpm, D: g.D.name }); }));
    await pg.evaluate(`(${installBot.toString()})(${miss}, ${HPMUL}, ${SD}, ${FAST})`);
    const t0 = Date.now();
    let shot = 0, lastLog = 0, nRounds = 0, ended = false, last = null;
    while (Date.now() - t0 < maxSec * 1000) {
      await pg.waitForTimeout(400);
      const el = (Date.now() - t0) / 1000;
      const s = await pg.evaluate(() => {
        const app = window.__jl; const g = app.game;
        if (!g) return { state: app.state };
        const B = g.boss, P = g.p, bot = window.__bot;
        const fr = bot.frames; bot.frames = 0;
        return { state: app.state, scr: app.screen, b: +g.b.toFixed(1), fps: fr, round: g.round, score: g.score.join(':'), between: g.between,
          rival: `${B.state}${B.act ? '/' + B.act.type : ''}${B.recovering ? '/rec' : ''} hp${B.hp.toFixed(0)}/${B.maxHp} post${B.posture.toFixed(0)}/${B.maxPosture} qi${B.qi.toFixed(0)} read${B.read.toFixed(2)} d${g.distToBoss().toFixed(1)}`,
          p: `hp${P.hp.toFixed(0)} st${P.st.toFixed(0)} qi${P.qi.toFixed(0)} post${P.posture.toFixed(0)} gd${P.gourds}${P.dead ? ' DEAD' : ''}`,
          rounds: g.dstats.rounds, ds: g.dstats, res: bot.res, atk: bot.atk, swing: bot.swing, half: bot.half, over: g.over, bpm: g.c.bpm,
          stats: { onBeat: g.stats.onBeat, beatTotal: g.stats.beatTotal, perfect: g.stats.perfect, db: g.stats.deathblows, hits: g.stats.hits, qiHits: g.stats.qiHits, ults: g.stats.ults } };
      });
      last = s;
      if (el - lastLog > 8) { lastLog = el; console.log(el.toFixed(0) + 's', JSON.stringify({ b: s.b, fps: (s.fps / 0.4).toFixed(0), r: s.round, sc: s.score, rival: s.rival, p: s.p })); }
      if (s.rounds && s.rounds.length > nRounds) {
        nRounds = s.rounds.length;
        const r = s.rounds[nRounds - 1];
        console.log(`ROUND ${nRounds}: ${r.w === 'p' ? '玩家胜' : '对手胜'} 用时 ${r.t.toFixed(1)}s  比分 ${s.score}  ${s.rival} | ${s.p}`);
        console.log(`   ds=${JSON.stringify({ rp: s.ds.rivalParries, re: s.ds.rivalEvades, rd: s.ds.rivalDeflects, ex: s.ds.execs, ru: s.ds.rivalUlts, hh: s.ds.halfHits })} res=${JSON.stringify(s.res)} atk=${s.atk} swing=${s.swing} st=${JSON.stringify(s.stats)}`);
        await pg.waitForTimeout(500);
        await shotG(OUT + `${tag}-ko${nRounds}.png`);
      }
      if (!NOSHOT && el > 12 + shot * 25 && !s.between && s.state === 'play' && shot < 4) { await shotG(OUT + `${tag}-f${shot}.png`); shot++; }
      if (s.scr === 'dres') {
        await pg.waitForTimeout(1200);
        await shotG(OUT + `${tag}-result.png`);
        console.log('END', JSON.stringify({ score: s.score, rounds: s.rounds.map((r) => r.w + Math.round(r.t)), stats: s.stats, time: el.toFixed(0) }));
        console.log('result text:', await pg.evaluate(() => ['dr-sub', 'dr-big', 'dr-line', 'dr-rounds', 'dr-stats'].map((i) => document.getElementById(i)?.innerText.replace(/\n/g, ' ')).join(' | ')));
        summary.push(`境界${level}: ${s.score} 局时 ${s.rounds.map((r) => r.w + Math.round(r.t) + 's').join(' ')}  合拍 ${s.stats.onBeat}/${s.stats.beatTotal} 绝杀${s.stats.db} 受创${s.stats.hits} 对手格${s.ds.rivalParries} 闪${s.ds.rivalEvades} 拨${s.ds.rivalDeflects} 绝杀你${s.ds.execs} 绝技${s.ds.rivalUlts}`);
        ended = true;
        break;
      }
    }
    if (!ended) { console.log('TIMEOUT (match not finished)', JSON.stringify(last)); summary.push(`境界${level}: TIMEOUT ${last && last.score}`); await shotG(OUT + `${tag}-timeout.png`); break; }
    if (li < levels.length - 1) {
      await pg.click('#dr-change');
      await pg.waitForTimeout(900);
    }
  }
  console.log('visible screens:', await vis());
  if (process.env.AGAIN) {
    await pg.click('#dr-again');
    await pg.waitForTimeout(2500);
    console.log('after 再战:', await vis(), await pg.evaluate(() => { const g = window.__jl.game; return g && JSON.stringify({ score: g.score, round: g.round, b: g.b.toFixed(1), hud: document.getElementById('hud').className }); }));
    await pg.keyboard.press('Escape');
    await pg.waitForTimeout(800);
    console.log('after esc:', await vis());
    await pg.click('#p-quit');
    await pg.waitForTimeout(1200);
    console.log('after quit:', await vis(), await pg.evaluate(() => document.getElementById('hud').className));
    await pg.evaluate(() => window.__jl.goDuel());
    await pg.waitForTimeout(800);
    await pg.screenshot({ path: OUT + `${tag0}-setup2.png` });
  }
  console.log('SUMMARY\n  ' + summary.join('\n  '));
  console.log(errs.slice(0, 20).join('\n'));
  await b.close(); srv.close();
})();
