// 主线自动试玩：机器人用准星打真靶，时间快进、不渲染，一关一两秒。用来验证剧本能跑完、看难度与收入。
// 用法: node tools/t3.cjs <关卡,关卡…> [每关局数] [水平 0..1] [兵器 近身,左手,右手] [旗标]
//   旗标可连写: easy|hard 难度  up 半满修行  f1..f3 兵器淬炼  help 有同门助阵  brk 抉择选第二项
//              rush 潜行关直接硬闯  idle 潜行关站着不动  log 打印各阶段用时
//   例: node tools/t3.cjs 1-1,2-1,4-2 3 0.6 jian,feidao,nu help
// 输出: 胜负 / 用时 / 余血 / 命中率 / 弹反 / 三印 / 场上同时最多敌人 等。水平 0.5 约等于普通玩家。
const L = require('./lib.cjs');
const [lv, runs = '2', skill = '0.6', load = 'jian,feidao,', flags = ''] = process.argv.slice(2);
(async () => {
  const [m, a, b] = load.split(',');
  const up = flags.includes('up') ? { hp: 2, gourd: 1, qi: 1, eye: 2, foot: 1, luck: 1 } : {};
  const lvn = +(flags.match(/f(\d)/) || [0, 0])[1];
  const lvs = {}; for (const w of [m, a, b]) if (w) lvs[w] = lvn;
  const { pg, errs, close } = await L.open(L.camp({ done: L.doneTo('all'), up, lv: lvs, load: { m, a: a || null, b: b || null }, choice: flags.includes('help') ? { lin: 'spare', xiao: 'spare', liu: 'spare' } : {} }), { diff: (flags.match(/easy|hard/) || ['normal'])[0] });
  const out = await pg.evaluate(async ({ lv, runs, skill, flags }) => {
    const app = __jl; const real = performance.now.bind(performance);
    let T = real(); performance.now = () => T;
    app.loop = () => {}; // 停真实循环
    const noop = () => {};
    const node = { connect: noop, gain: {} };
    const au = new Proxy({}, { get: (t, k) => (k === 'ctx' ? { currentTime: T / 1000, state: 'running', suspend: noop, resume: () => Promise.resolve() } : k === 'T' ? T / 1000 : k === 'time' ? (ms) => (ms ?? T) / 1000 : k === 'g' ? () => node : k === 'init' ? () => Promise.resolve() : noop) });
    app.audio = au; app.cond.e = au; app.cond.pump = noop;
    const st0 = app.cond.setTempo; app.cond.setTempo = function (x) { this.step = Math.ceil(this.now() * 4); st0.call(this, x); };
    app.hud.drawLevel = noop; app.lock = noop;
    const res = [];
    const start = real();
    for (const id of lv.split(',')) for (let r = 0; r < +runs; r++) {
      let ended = null;
      app.openTalk = (l, cb) => { const q = l.find((x) => x.q); app._cb = () => cb(q ? q.o[flags.includes('brk') ? 1 : 0][1] : undefined); };
      app.onLevelEnd = (g, win) => { ended = win ? 'WIN' : 'LOSE'; };
      const lvl = __dbg.levelById(id);
      app.state = 'title';
      app.loading = false;
      app.warm = async () => {};
      await app.startStage({ ...lvl, level: true });
      const g = app.game; g.render = noop;
      const sk = +skill;
      const V3 = g.p.pos.constructor;
      const cnt = { arr: 0, thr: 0, bomb: 0, near: 0, liveSec: 0 }; { const f = g.fireArrow.bind(g); g.fireArrow = (...a) => (cnt.arr++, f(...a)); const pt = g.threats.push.bind(g.threats); const r0 = g.reserve.bind(g); g.reserve = (...a) => (cnt.thr++, r0(...a)); const tb = g.throwBomb.bind(g); g.throwBomb = (m) => (cnt.bomb++, tb(m)); }
      const bot = mkBot(g, app, sk, V3, id);
      const t0 = T; let fr = 0; let hpMin = 1e9; let maxMob = 0; const log = []; let lastObj = '';
      while (!ended && T - t0 < 6 * 60e3 && real() - start < 85e3) {
        T += 1000 / 60; fr++;
        if (app._cb) { const c = app._cb; app._cb = null; c(); }
        bot(1 / 60);
        g.update(1 / 60);
        hpMin = Math.min(hpMin, g.p.hp); maxMob = Math.max(maxMob, g.mobs.length); cnt.liveSec += g.mobsAlive() / 60;
        if (g.obj.t !== lastObj) { lastObj = g.obj.t; log.push(Math.round((T - t0) / 1000) + 's ' + lastObj); }
      }
      const s = g.stats;
      res.push({ id, ended, cnt: JSON.stringify(cnt), t: Math.round((T - t0) / 1000), hp: Math.round(g.p.hp), taken: Math.round(s.taken), gourds: g.p.gourds, gold: g.gold, kills: s.kills, heads: s.heads, acc: +(s.shotHits / Math.max(1, s.shots)).toFixed(2), parry: s.parries, weak: s.weak, db: s.deathblows, falls: s.falls, shards: s.shards, alarms: s.alarms, silent: s.silent, waves: s.waves, score: s.score, cart: s.cart, fail: g.failText, seals: lvl.seals.map(([, f]) => +!!f({ ...s, time: (T - t0) / 1000 })).join(''), maxMob, ms: Math.round((real() - start) / fr * 100) / 100, obj: g.obj.t + '|' + g.obj.p, log: flags.includes('log') ? log.join(' / ') : undefined, bossHp: g.boss.none ? undefined : Math.round(g.boss.hp) });
      if (real() - start > 84e3) break;
    }
    return res;
    function mkBot(g, app, sk, V3, id) {
      let aimH = true, tgt = null, ex = 0, ey = 0, et = 0, side = 1, st = 0, react = 0, seq = null, path = null, pi = 0, seen = new Set(), jumpCd = 0, hold = 0;
      const eye = new V3(), p = new V3();
      if (g.bells) { let rec = []; g.bells.forEach((b, i) => { const r = b.ring; b.ring = (c, q) => { if (c === 0xffd070) { rec.push(i); seq = rec; } r(c, q); }; }); g._resetSeq = () => { rec = []; seq = null; }; }
      let lastO = ''; const lp = new Map();
      return (dt) => {
        const P = g.p; const k = (app.keys = {});
        if (P.dead || g.over) return;
        const b = g.b; if (g.bells) { const t = g.obj.t[0]; if (t === '听' && lastO !== '听') g._resetSeq(); lastO = t; const mm = /· (\d+) \//.exec(g.obj.p); g._k = mm ? +mm[1] : 0; }
        // 防守
        for (const m of [...g.threats, ...g.boss.moves]) {
          if (m.done || m.cancel || m.resp === 'none' || seen.has(m)) continue;
          if (b >= m.hit - 0.05) { seen.add(m); if (Math.random() < 0.35 + 0.6 * sk) { if (m.resp === 'parry') { const s = m.src ? m.src.pos : g.boss.pos; if (Math.random() < 0.8) { const y = Math.atan2(-(s.x - P.pos.x), -(s.z - P.pos.z)); if (Math.abs(Math.atan2(Math.sin(y - P.yaw), Math.cos(y - P.yaw))) > 1.2) P.yaw = y; } g.onParry(T); } else if (m.resp === 'dodge') g.onDodge(T); else g.onJump(T); } }
        }
        for (const a of g.arrows) if (a.state === 'touch' && !a.tried) { a.tried = 1; if (Math.random() < 0.2 + 0.55 * sk) g.onParry(T); }
        if (P.hp < P.maxHp * 0.45 && P.gourds > 0) g.onHeal();
        if (P.qi >= 100) g.onUlt(); else if (P.qi > 60 && g.mobsAlive() > 2) g.onQi();
        // 选目标
        g.eye(eye);
        et -= dt;
        const list = [];
        const sneak = g.sneaking && !g.alarmed;
        for (const t of g.targets) if (t.alive) {
          if (t.kind === 'ward') list.push([t.pos, 1]);
          else if (t.kind === 'lantern' && t.col !== 'white') { const o = lp.get(t) || { x: t.pos.x, y: t.pos.y, vx: 0, vy: 0 }; o.vx = (t.pos.x - o.x) / dt; o.vy = (t.pos.y - o.y) / dt; o.x = t.pos.x; o.y = t.pos.y; lp.set(t, o); const D = t.pos.distanceTo(eye) / 50; list.push([new V3(t.pos.x + o.vx * D, t.pos.y + o.vy * D, t.pos.z), 5 - (t.col === 'gold' ? 3 : 0) + D * 3 + Math.abs(Math.atan2(-(t.pos.x - eye.x), -(t.pos.z - eye.z)) - P.yaw) * 4]); }
          else if (t.kind === 'dummy') list.push([p.set(t.pos.x, t.pos.y + 0.48, t.pos.z).clone(), 6]);
          else if (t.kind === 'bell' && t.cb && seq && seq.length && /射响/.test(g.obj.t) && t.idx === seq[g._k || 0]) list.push([t.pos, 2, t]);
        }
        for (const m of g.mobs) if (m.alive && (!sneak || (!flags.includes('rush') && m.pos.distanceTo(P.pos) < 15 && g.los(eye, m.chest(new V3()))))) { const d = m.pos.distanceTo(P.pos); list.push([new V3(m.pos.x, m.head, m.pos.z), 10 + d * 0.4 - (m.type === 'gong' ? 4 : 0) - (m === (tgt && tgt.m) ? 3 : 0), null, m]); }
        const B = g.boss;
        if (B.alive && g.fightOn && !g.bossHide && !B.warded) list.push([B.weakM.visible ? B.weakP : B.headP, 8 - (B.weakM.visible ? 4 : 0) - (B.state === 'stagger' ? 9 : 0)]);
        list.sort((a, c) => a[1] - c[1]);
        const L = list[0];
        if (L) {
          if (!tgt || tgt.pos.distanceTo(L[0]) > 1.5) { react = 0.5 - 0.25 * sk; aimH = Math.random() < 0.2 + 0.5 * sk; }
          tgt = { pos: L[0].clone(), m: L[3], bell: L[2] };
          if (et <= 0) { et = 0.12 + Math.random() * 0.2; const s = (0.085 - 0.06 * sk); if (Math.random() < 0.4) aimH = Math.random() < 0.2 + 0.5 * sk; ex = (Math.random() + Math.random() + Math.random() - 1.5) * s; ey = (Math.random() + Math.random() + Math.random() - 1.5) * s * 0.8; }
          const w = g.w; let q = tgt.pos.clone(); if (tgt.m && !aimH) q.y -= 0.5 * tgt.m.scale; const D = q.distanceTo(eye);
          const sp = w.speed ? (w.charge ? w.fullSpeed : w.speed) : 999;
          if (tgt.m) q.addScaledVector(tgt.m.vel, (D / sp) * sk);
          q.y += 0.5 * (w.grav || 0) * (D / sp) ** 2;
          const y = Math.atan2(-(q.x - eye.x), -(q.z - eye.z)) + ex, pt = Math.atan2(q.y - eye.y, Math.hypot(q.x - eye.x, q.z - eye.z)) + ey;
          const dy = Math.atan2(Math.sin(y - P.yaw), Math.cos(y - P.yaw)), mv = (2 + 3.5 * sk) * dt;
          P.yaw += Math.max(-mv, Math.min(mv, dy)); P.pitch += Math.max(-mv, Math.min(mv, pt - P.pitch));
          react -= dt;
          const close = D < 3.6 && !tgt.bell;
          const rng = g.slots[1] ? 1 : 0;
          if ((close || (B.state === 'stagger' && D < 5)) && Math.random() < 0.05 && g.cur !== 0) g.onSlot(0);
          else if (!close && g.cur === 0 && !(id === '0' && /长剑/.test(g.obj.t))) g.onSlot(rng);
          else if (g.wst.reloadT > 0.4 && g.slots[2] && g.cur !== 2 && g.ws[g.slots[2]].ammo !== 0 && Math.random() < 0.03) g.onSlot(2);
          if (react <= 0 && Math.abs(dy) < 0.06) {
            if (w.charge) { if (!g.wst.charging) g.onAttack(T); else if (g.wst.charge >= 1) g.onAttackUp(T); }
            else if (w.auto) { if (!g.atkHeld) g.onAttack(T); }
            else if (g.wst.cd <= 0 && Math.random() < 0.25 + 0.2 * sk) { g.onAttack(T); g.atkHeld = false; }
          } else if (w.auto) g.atkHeld = false;
        } else { g.atkHeld = false; tgt = null; }
        // 走位
        st -= dt; if (st <= 0) { st = 0.6 + Math.random(); side = Math.random() < 0.5 ? -1 : 1; }
        let go = null;
        if (id === '3-1') go = lake(dt, k);
        else if (g.beacons) { const T2 = g.beacons.find((x) => !x.lit); if (T2) go = new V3(T2.pos.x + 1.4, 0, T2.pos.z + 1.4); }
        else if (g.scrolls) { const s = g.scrolls.find((x) => !x.got); if (s && (!g.mobsAlive() || g.sneaking)) { go = nav(s.pos); if (sneak) k.KeyC = 1; if (sneak && tgt) go = Object.assign(new V3(), { keep: 1 }); } if (flags.includes('idle')) go = Object.assign(new V3(), { keep: 1 }); }
        if (id === '0' && /长剑/.test(g.obj.t)) { go = new V3(-4, 0, -4); if (g.cur) g.onSlot(0); }
        if (go && go.keep) return;
        if (go) { const a = Math.atan2(go.x - P.pos.x, -(go.z - P.pos.z)); const d = Math.hypot(go.x - P.pos.x, go.z - P.pos.z); if (d > (g.scrolls ? 0.15 : 0.7)) { const r = a + P.yaw; if (Math.cos(r) > 0.35) k.KeyW = 1; if (Math.cos(r) < -0.35) k.KeyS = 1; if (Math.sin(r) > 0.35) k.KeyD = 1; if (Math.sin(r) < -0.35) k.KeyA = 1; } }
        else { if (tgt) { const d = tgt.pos.distanceTo(P.pos); if (d < 5) k.KeyS = 1; else if (d > 13 && B.alive) k.KeyW = 1; if (side > 0) k.KeyD = 1; else k.KeyA = 1; } }
      };
      function nav(q) {
        const S = 0.5, H = 34; const P = g.p.pos;
        if (!g._fr) { g._fr = new Set(); for (let i = -H; i <= H; i++) for (let j = -H; j <= H; j++) { const v = new V3(i * S, 0, j * S); g.pushOut(v, 0.36, 1.7); g.clampPos(v, 0.4); if (Math.hypot(v.x - i * S, v.z - j * S) < 0.02) g._fr.add(i * 100 + j); } }
        const near = (x, z) => { let b = null, bd = 9; for (const k of g._fr) { const i = Math.round(k / 100), j = k - i * 100; const d = Math.hypot(i * S - x, j * S - z); if (d < bd) { bd = d; b = k; } } return b; };
        const a = near(P.x, P.z), e = near(q.x, q.z);
        const prev = new Map([[e, null]]); const Q = [e];
        for (let h = 0; h < Q.length; h++) { const c = Q[h]; if (c === a) break; for (const d of [100, -100, 1, -1]) if (g._fr.has(c + d) && !prev.has(c + d)) { prev.set(c + d, c); Q.push(c + d); } }
        let c = a; for (let i = 0; i < 2 && prev.get(c); i++) c = prev.get(c);
        const i = Math.round(c / 100); return new V3(i * S, 0, (c - i * 100) * S);
      }
      function lake(dt, k) {
        const P = g.p; const pads = g.pads.map((q) => q.S);
        path ||= [...g.pads.slice(0, 20).map((q) => ({ s: q.S, q })), { isle: [-38.5, -20.4], R: 3 }, { isle: [-33.6, -25.6], R: 2 }, ...g.pads.slice(20).map((q) => ({ s: q.S, q })), { isle: [0, -48] }];
        if (g.mobsAlive()) return Object.assign(new V3(), { keep: 1 });
        // 当前位置在路径上的序号
        let cur = -1; path.forEach((n, i) => { if (n.s ? P.pad === n.s : P.ground && Math.hypot(P.pos.x - n.isle[0], P.pos.z - n.isle[1]) < (n.R || 9) && !P.pad) cur = i; });
        if (P.ground && cur >= 0) pi = cur + 1; else if (P.ground && cur < 0 && Math.hypot(P.pos.x - 9.2, P.pos.z - 56.9) < 5) pi = 0;
        const n = path[Math.min(pi, path.length - 1)];
        const tx = n.s ? n.s.x : n.isle[0], tz = n.s ? n.s.z : n.isle[1];
        const y = Math.atan2(-(tx - P.pos.x), -(tz - P.pos.z)); P.yaw = y; const d = Math.hypot(tx - P.pos.x, tz - P.pos.z);
        const nr = n.s ? n.s.r : n.R || 8;
        jumpCd -= dt;
        k.KeyW = 1;
        if (P.ground) {
          const c = cur >= 0 ? path[cur] : null; const r0 = c && c.s ? Math.hypot(P.pos.x - c.s.x, P.pos.z - c.s.z) : 0;
          const edge = c && c.s ? r0 > c.s.r * 0.55 && jumpCd <= 0 : g.groundAt(P.pos.x - Math.sin(y) * 0.7, P.pos.z - Math.cos(y) * 0.7, P.pos.y) < -1;
          if (c && c.s && r0 > c.s.r * 0.5 && ((P.pos.x - c.s.x) * -Math.sin(y) + (P.pos.z - c.s.z) * -Math.cos(y)) < 0) { /* 从背面走回中心 */ }
          if (edge && ((c && c.s) ? ((P.pos.x - c.s.x) * -Math.sin(y) + (P.pos.z - c.s.z) * -Math.cos(y)) > 0 : true)) g.onJump(T);
          jumpCd = Math.max(jumpCd, 0);
        } else { if (d < nr * 0.45) { k.KeyW = 0; if (Math.hypot(P.vel.x, P.vel.z) > 2) k.KeyS = 1; } if (P.vy < -1.5 && P.dj > 0 && d > nr * 0.9 + 0.3) g.onJump(T); }
        return Object.assign(new V3(), { keep: 1 });
      }
    }
  }, { lv, runs, skill, flags });
  for (const r of out) console.log(JSON.stringify(r));
  if (errs.length) console.log('ERR', [...new Set(errs)].slice(0, 6).join('\n'));
  await close();
})();
