// ======================= 人机对战 =======================
// DuelGame：在 Game 之上加入三局两胜流程、玩家架势、对手看破/格挡/闪避。
// Rival：与玩家同规则的 AI 剑客——即兴组句出招（全部走原有招式管线：节拍轨、收缩环、音效提示），
//        并对玩家的合拍出剑 / 剑气做出格挡、闪避与反击。
import * as THREE from 'three';
import { Boss, Game } from './game.js';
import { KINDS, DUEL_RIVALS, DUEL_LEVELS, DUEL_ARENAS } from './data.js';
import { POSES, lerpPose } from './models.js';
import { dotTex } from './fx.js';
import { clamp, easeOut } from './util.js';

const $ = (id) => document.getElementById(id);
const V1 = new THREE.Vector3();
const V2 = new THREE.Vector3();
const ROUND_NAMES = ['第一局', '第二局', '决胜局'];
const pickArr = (a) => a[Math.floor(Math.random() * a.length)];
const rnd = (a, b) => a + Math.random() * (b - a);
const RANDOM = { id: 'random', name: '随机', title: '江湖过客', glyph: '？', env: 'court', tag: '来者不明', desc: '临阵方知对手是谁。' };
const NUM = ['零', '一', '二', '三'];
const QI_GAIN = 0.45;
// 举剑架挡（由现有姿势混合而成）
const BLOCK = POSES.windL && POSES.cast ? lerpPose(POSES.windL, POSES.cast, 0.5, {}) : POSES.guard;
const BLOCK2 = POSES.windL && POSES.cast ? lerpPose(POSES.windL, POSES.cast, 0.32, {}) : POSES.guard;

export const DUEL_DEFAULT = { rival: 'lin', level: 1, arena: 'bamboo' };

// 把对战配置变成 Game 可用的“关卡”对象（随机对手在此确定）
export function makeDuelStage(cfg) {
  const c = Object.assign({}, DUEL_DEFAULT, cfg || {});
  let R = DUEL_RIVALS.find((r) => r.id === c.rival);
  if (!R) R = pickArr(DUEL_RIVALS);
  const li = clamp(Math.round(c.level) - 1 || 0, 0, DUEL_LEVELS.length - 1);
  const LV = DUEL_LEVELS[li];
  const A = DUEL_ARENAS.find((a) => a.id === c.arena) || DUEL_ARENAS[0];
  const bpm = A.song.bpm + LV.tempo;
  const bpm2 = Math.max(bpm + 6, (A.song.bpm2 || A.song.bpm + 8) + LV.tempo);
  return {
    id: 'duel',
    duel: { rival: R.id, pick: c.rival, level: li + 1, arena: A.id },
    chapter: `人机对战 · ${A.name}`,
    title: '论剑',
    verse: `${LV.name}　·　三局两胜`,
    env: A.env,
    win: '',
    phase2: '',
    boss: { name: R.name, title: R.title, hp: Math.round(LV.hp * R.hp), dmgMul: R.dmgMul * LV.rdmg, pref: R.pref, lead: LV.lead, style: R.style, p1: [], p2: [], rival: R, lv: LV, lvIdx: li },
    song: { ...A.song, bpm, bpm2 },
  };
}

// ======================= 对手 =======================
export class Rival extends Boss {
  constructor(g, def) {
    super(g, def);
    this.R = def.rival;
    this.LV = def.lv;
    this.L = def.lvIdx + 1;
    this.phase = 2; // 对战不触发二段变身
    this.qi = 0;
    this.read = 0; // 对玩家节奏的“看破”程度 0..1
    this.streak = 0; // 连续被命中次数
    this.chain = 0; // 连续格挡次数（有上限，绝不铜墙铁壁）
    this.rh = { last: -99, iv: -1 };
    this.act = null; // 格挡 / 闪避 / 轻功 / 绝杀 等动作
    this.initiative = false;
    this.retreatUntil = -99;
    this.closing = false;
    this.ultOn = null;
    this.seq = 0;
    this.nextDec = 1e9;
    this.ultPose = {};
    this.recPose = {};
    this.recovering = false;
    this.dashCd = 0;
    this.gfx = null;
    this.maxPosture = this.LV.posture || 100;
    this.aura = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex(), color: 0xff5a32, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0 }));
    this.aura.visible = false;
    this.aura.renderOrder = 2;
    g.scene.add(this.aura);
  }

  gainQi(v) {
    if (!this.ultOn && this.alive) this.qi = Math.min(100, this.qi + v);
  }
  busy() {
    return this.moves.some((m) => !m.done && !m.cancel);
  }
  nextPending(b) {
    let n = null;
    for (const m of this.moves) if (!m.cancel && !m.done && m.ab > b && (!n || m.ab < n.ab)) n = m;
    return n;
  }
  // 起势长度（与 Boss.attackStep 的计算一致）
  windLen(n, b) {
    let prv = null;
    for (const m of this.moves) if (!m.cancel && m !== n && m.ab <= n.ab && (!prv || m.ab > prv.ab)) prv = m;
    return Math.max(0.2, Math.min(n.lead * 0.8, prv ? (n.ab - prv.ab) * 0.85 : 99, 1.5));
  }
  // 正在起势 / 出手 / 收势：此时无法防守（玩家抢攻的机会）
  committed(b) {
    if (this.state !== 'attack') return false;
    for (const m of this.moves) if (!m.cancel && m.ab <= b && b - m.ab < 0.45) return true;
    const n = this.nextPending(b);
    // 只有真正挥起兵刃（出手前约一拍内）才算骑虎难下；起势之初仍能分心封挡一剑
    return !!n && n.ab - b < Math.min(this.windLen(n, b), 0.9) + 0.15;
  }

  // ---------- 进攻：即兴组句 ----------
  decide(b) {
    const g = this.g;
    const P = g.p;
    const R = this.R;
    const d = g.distToBoss();
    if (P.broken > 0 || P.dead || this.act) {
      this.nextDec = b + 0.5;
      return;
    }
    if (this.qi >= 100 && g.roundAge() > 10) return this.startUlt(b);
    if (this.initiative) {
      this.initiative = false;
      return this.phrase('counter', b);
    }
    if (R.dash && d < 3.3 && b > this.dashCd && Math.random() < 0.6) return this.inkDash(b);
    const rp = R.rangedP[d < 4.5 ? 0 : d < 7 ? 1 : 2];
    if (Math.random() < rp) return this.phrase('ranged', b);
    if (d > 8 && !this.closing) {
      this.closing = true;
      this.nextDec = b + 1.5;
      return;
    }
    this.phrase('melee', b);
  }

  pickKind(pool, prev, mix, depth = 0) {
    let tot = 0;
    const ents = [];
    for (const k in pool) {
      const resp = KINDS[k].resp;
      if ((resp !== 'parry') !== mix) continue;
      let w = pool[k];
      if ((prev === 'slashR' && k === 'slashL') || (prev === 'slashL' && k === 'slashR')) w *= 3;
      if (k === prev && resp !== 'parry') w *= 0.3;
      ents.push([k, w]);
      tot += w;
    }
    if (!ents.length) return depth ? 'slashR' : this.pickKind(pool, prev, !mix, 1);
    let r = Math.random() * tot;
    for (const [k, w] of ents) if ((r -= w) <= 0) return k;
    return ents[ents.length - 1][0];
  }

  compose(type) {
    const LV = this.LV;
    const R = this.R;
    const L = this.L;
    const notes = [];
    if (type === 'ult') {
      const ks = R.ult.kinds;
      for (let i = 0; i < LV.ultN; i++) notes.push({ kind: ks[i % ks.length], at: i * LV.ultGap });
      notes.push({ kind: R.ult.end, at: (LV.ultN - 1) * LV.ultGap + (L === 1 ? 2 : 1.5) });
      return notes;
    }
    const pool = type === 'ranged' ? R.ranged : R.melee;
    let n = type === 'counter' ? 1 + Math.floor(Math.random() * Math.min(3, L + 1)) : pickArr(LV.len);
    if (type !== 'counter' && R.aggr && Math.random() < 0.4) n++;
    if (type === 'ranged') n = clamp(n, 1, L + 1 + (R.rangedX || 0));
    let t = 0;
    let prev = null;
    for (let i = 0; i < n; i++) {
      // 玩家爱举剑硬挡 -> 多用不可格挡的危招（闪 / 跃）
      let mix = Math.random() < LV.mix * (R.mixK || 1) * (i === 0 ? 0.6 : 1) * (this.g.guardRatio > 0.4 ? 1.6 : 1);
      if (L === 1 && n > 1 && i < n - 1) mix = false; // 初窥：危招只作收尾
      if (type === 'counter' && i === 0) mix = false; // 反击第一下总可格挡
      const kind = this.pickKind(pool, prev, mix);
      if (i > 0) {
        const pp = KINDS[prev].resp === 'parry' && KINDS[kind].resp === 'parry';
        let gap = 1;
        const r = Math.random();
        if (pp && r < LV.half) gap = 0.5;
        else if (r > 1 - LV.long) gap = Math.random() < 0.5 ? 1.5 : 2;
        if (!pp && gap < 1) gap = 1;
        t += gap;
      }
      notes.push({ kind, at: t });
      prev = kind;
    }
    if (type !== 'counter' && Math.random() < LV.sync) for (const nn of notes) nn.at += 0.5; // 切分起句
    return notes;
  }

  phrase(type, b) {
    const LV = this.LV;
    const moves = this.compose(type);
    this.def.lead = type === 'counter' ? LV.clead : type === 'ult' ? LV.lead + 1.5 : LV.lead;
    this.startPattern({ name: type + ++this.seq, range: type === 'ranged' ? 'r' : 'm', rest: type === 'ult' ? 1.5 : LV.prest, moves }, b);
    this.def.lead = LV.lead;
    this.closing = false;
    this.chain = 0;
    this.phraseType = type;
  }

  startUlt(b) {
    const g = this.g;
    this.qi = 0;
    this.phrase('ult', b);
    let first = 1e9;
    for (const m of this.moves) if (!m.done && !m.cancel) first = Math.min(first, m.ab);
    this.ultOn = { first };
    g.hud.big(this.R.ult.name, 'dult', 1600);
    g.e.gong(g.e.T, 0.55, 73, g.e.sfx);
    g.e.cymbal(g.e.T, 0.3, g.e.sfx);
    g.shake = Math.max(g.shake, 0.2);
    g.dstats.rivalUlts++;
    g.fx.shock(V1.set(this.pos.x, 0.1, this.pos.z), 0xff6a40, 4.5, 0.7);
  }

  attackStep(dt, b, dist) {
    const px = this.pos.x;
    const pz = this.pos.z;
    const r = super.attackStep(dt, b, dist);
    const pend = this.moves.some((m) => !m.cancel && !m.done);
    this.recovering = !pend && !this.ultOn;
    if (this.recovering) {
      // 收势：一套打完原地回剑、剑尖下垂——这是玩家抢攻的破绽（不像 Boss 那样立刻后撤）
      const k = Math.min(1, dt * 0.6);
      this.pos.x = px + (this.pos.x - px) * k;
      this.pos.z = pz + (this.pos.z - pz) * k;
      let prv = null;
      for (const m of this.moves) if (!m.cancel && (!prv || m.ab > prv.ab)) prv = m;
      if (prv) r.pose = lerpPose(POSES[KINDS[prv.kind].strike], POSES.idle, easeOut(clamp((b - prv.ab - 0.2) / 0.7, 0, 1)), this.recPose);
    }
    const G = this.gfx;
    if (G && b - G.b < 0.5) {
      const n = this.nextPending(b);
      if (!n || n.ab - b > this.windLen(n, b)) r.pose = G.side > 0 ? BLOCK : BLOCK2;
    }
    const U = this.ultOn;
    if (U && b < U.first - 1.3) {
      // 绝技蓄势：张臂聚气，清楚预告
      r.pose = lerpPose(POSES.guard, POSES.roar, clamp((b - (U.first - 4)) / 1.2, 0.2, 1), this.ultPose);
      r.y = 0;
    }
    return r;
  }

  onPhraseEnd(b) {
    const LV = this.LV;
    const k = this.R.aggr ? 0.65 : this.R.think || 1;
    this.retreatUntil = b + LV.back * k;
    this.nextDec = b + rnd(LV.think[0], LV.think[1]) * k;
    if (this.ultOn) {
      this.ultOn = null;
      this.nextDec += 1;
    }
  }

  // ---------- 步法 ----------
  strafe(dt, dist) {
    const g = this.g;
    const P = g.p;
    const b = g.b;
    let want = this.R.pref;
    if (b < this.retreatUntil) want += 1.3;
    else if (this.closing) want = 2.8;
    want += Math.sin(b * Math.PI * 0.5) * 0.35; // 随拍进退的碎步
    const dx = this.pos.x - P.pos.x;
    const dz = this.pos.z - P.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const lat = (this.closing ? 0.6 : 1.6) * this.sDir;
    const ang = Math.atan2(dz, dx) + (lat * dt) / Math.max(d, 1.5);
    const nd = d + clamp(want - d, -1.2, 1.2) * dt * 2.6;
    const ex = P.pos.x + Math.cos(ang) * nd - this.pos.x;
    const ez = P.pos.z + Math.sin(ang) * nd - this.pos.z;
    const ed = Math.hypot(ex, ez);
    const s = Math.min(ed, (this.closing ? 4.8 : 3.4) * dt);
    if (ed > 1e-4) {
      this.pos.x += (ex / ed) * s;
      this.pos.z += (ez / ed) * s;
    }
    this.walkSpeed = s / Math.max(dt, 1e-4);
    if (Math.random() < dt * 0.4) this.sDir *= -1;
  }

  // ---------- 防守：看破 / 格挡 / 闪避 ----------
  noteRhythm(b, j) {
    const h = this.rh;
    const iv = Math.round((b - h.last) * 2) / 2;
    if (iv > 0 && iv <= 4) {
      if (Math.abs(iv - h.iv) < 0.01) this.read = Math.min(1, this.read + 0.2 + 0.06 * this.L);
      else this.read = Math.max(0, this.read - 0.3);
    } else this.read *= 0.6;
    if (j.half) this.read = Math.max(0, this.read - 0.35);
    h.iv = iv;
    h.last = b;
  }

  defend(type, info) {
    const g = this.g;
    const LV = this.LV;
    const R = this.R;
    if (!this.alive || g.between) return false;
    if (type === 'qi') {
      if (info.passed) return true;
      if (info.judged) return false;
      info.judged = true;
    } else this.noteRhythm(g.b, info);
    let mode = 'idle';
    if (this.state === 'attack') {
      if (this.committed(g.b)) return false; // 自己正在起势出手：无法防守
      mode = this.busy() ? 'phrase' : 'recover'; // 乐句间隙只格不闪；乐句收尾为破绽期
    } else if (this.state === 'act') {
      if (!this.act || this.act.type !== 'parry') return false;
    } else if (this.state !== 'idle') return false;
    // 基础格挡率按状态打折：收势破绽期最弱，乐句空档次之，游走时最强
    const mk = mode === 'recover' ? 0.25 : mode === 'phrase' ? 0.75 : 1;
    let pc;
    let pd;
    if (type === 'slash') {
      const j = info;
      if (j.g === 'miss') {
        pc = LV.offParry * R.parry * (mode === 'recover' ? 0.5 : 1);
        pd = 0;
      } else {
        // 看破：节奏一成不变；连中：被连砍后回过神来
        pc = (LV.parry * mk + this.read * LV.readMax + Math.min(this.streak, 4) * LV.streak * (mode === 'recover' ? 0.5 : 1)) * R.parry;
        if (j.half) pc *= 0.4;
        if (j.g === 'perfect') pc *= 0.85;
        pd = LV.dodge * R.dodge * (j.half ? 0.5 : 1);
      }
    } else {
      pc = LV.qiDeflect * R.parry * mk;
      pd = LV.qiDodge * R.dodge;
    }
    if (mode === 'recover') pd *= R.dash ? 0.7 : 0.3; // 琴魔轻功了得，收势时也可能一闪而过
    else if (mode === 'phrase') pd = 0;
    if (this.chain >= LV.maxChain) {
      pc = 0;
      pd *= 0.5;
    }
    pc = Math.min(pc, 0.82);
    const r = Math.random();
    if (r < pc) {
      this.parryIt(type, info, mode === 'phrase');
      return true;
    }
    if (r < pc + pd) {
      this.evadeIt(type, info);
      return true;
    }
    this.chain = 0;
    if (type === 'slash' && info.half && info.g !== 'miss') {
      g.hud.judge('切', '#9fdcff');
      g.dstats.halfHits++;
    }
    return false;
  }

  parryIt(type, info, inPhrase) {
    const g = this.g;
    const P = g.p;
    const LV = this.LV;
    this.chain++;
    this.streak = 0;
    const side = Math.random() < 0.5 ? 1 : -1;
    if (inPhrase) this.gfx = { b: g.b, side }; // 乐句途中：不打断自己的招式，只封一剑
    else {
      this.state = 'act';
      this.act = { type: 'parry', t: 0, dur: 0.36, side };
    }
    if (type === 'slash') {
      const j = info;
      g.stats.beatTotal++;
      if (j.g !== 'miss') g.stats.onBeat++;
      // 火花落在对手剑身（两人之间偏对手一侧）
      this.chestPos(V2);
      V1.set(P.pos.x - V2.x, 0, P.pos.z - V2.z).normalize();
      V2.addScaledVector(V1, 0.6);
      V2.y += 0.25;
      g.e.clang(false);
      g.e.clangDull();
      g.fx.sparks(V2, 30, 0xffd070, 6);
      g.fx.glow(V2, 0xfff0c0, 0.9, 0.18);
      g.fx.sparks(g.clashPoint(V1), 8, 0xffc060, 3);
      g.addPosture(LV.postGain * (j.g === 'miss' ? 0.75 : 1));
      P.stun = Math.max(P.stun, 0.4);
      g.vmPlay('parryHit');
      g.breakCombo();
      g.hitstop = Math.max(g.hitstop, 0.05);
      g.shake = Math.max(g.shake, 0.16);
      g.roll = (Math.random() < 0.5 ? -1 : 1) * 0.06;
      if (j.g !== 'miss' && this.read > 0.55) g.hud.judge('看破', '#f0c060', '节奏被看穿');
      else g.hud.judge('被格', '#d9c9a6');
      this.gainQi(10);
      g.dstats.rivalParries++;
    } else {
      const q = info;
      q.life = 0;
      g.e.clangDull();
      g.fx.sparks(q.pos, 22, 0x9fe8ff, 6);
      g.hud.judge('剑气被拨开', '#9fd0e0');
      this.gainQi(5);
      g.dstats.rivalDeflects++;
    }
    if (!inPhrase && Math.random() < LV.counter) this.initiative = true;
  }

  evadeIt(type, info) {
    const g = this.g;
    const P = g.p;
    this.chain = 0;
    this.streak = 0;
    const dx = this.pos.x - P.pos.x;
    const dz = this.pos.z - P.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const ux = dx / d;
    const uz = dz / d;
    const side = Math.random() < 0.5 ? 1 : -1;
    let back = type === 'qi' ? 0.3 : 2.4;
    let lat = type === 'qi' ? 1.7 : 0.8;
    if (this.R.dash) {
      back *= 1.4;
      lat *= 1.3;
    }
    const to = new THREE.Vector3(this.pos.x + ux * back - uz * lat * side, 0, this.pos.z + uz * back + ux * lat * side);
    this.state = 'act';
    this.act = { type: 'evade', t: 0, dur: this.R.dash ? 0.26 : 0.32, from: this.pos.clone(), to, ink: !!this.R.dash };
    if (this.R.dash) {
      g.fx.ink(this.chestPos(V1), false, 1.4);
      this.tpT = 0.3;
    }
    g.e.dodge();
    if (type === 'slash') {
      g.stats.beatTotal++;
      if (info.g !== 'miss') g.stats.onBeat++;
      g.e.whiff();
      g.hud.judge('空', '#a8a8a8', '被闪开');
    } else {
      info.passed = true;
      g.hud.judge('剑气落空', '#9fb8c0');
    }
    this.gainQi(4);
    g.dstats.rivalEvades++;
    if (Math.random() < this.LV.counter * 0.5) this.initiative = true;
  }

  // 柳无弦的墨影轻功：一闪拉开距离
  inkDash(b) {
    const g = this.g;
    const P = g.p;
    const a = Math.atan2(this.pos.z - P.pos.z, this.pos.x - P.pos.x) + (Math.random() < 0.5 ? 1 : -1) * rnd(0.5, 1.1);
    let tx = P.pos.x + Math.cos(a) * this.R.pref;
    let tz = P.pos.z + Math.sin(a) * this.R.pref;
    const RR = g.world.arenaR - 1.5;
    const rr = Math.hypot(tx, tz);
    if (rr > RR) {
      tx *= RR / rr;
      tz *= RR / rr;
    }
    this.state = 'act';
    this.act = { type: 'dash', t: 0, dur: 0.38, from: this.pos.clone(), to: new THREE.Vector3(tx, 0, tz), ink: true };
    g.fx.ink(this.chestPos(V1), false, 1.8);
    this.tpT = 0.3;
    g.e.dodge();
    this.nextDec = b + 0.6;
    this.dashCd = b + (this.LV.dashCd || 3);
  }

  // 玩家架势崩溃：闪身上前，一记「绝杀」
  startExec() {
    if (!this.alive || this.state === 'stagger' || this.state === 'down' || this.state === 'dead') return false;
    this.cancelMoves();
    this.ultOn = null;
    this.state = 'act';
    this.act = { type: 'exec', t: 0, dur: 1.25, struck: false };
    return true;
  }

  poseHook(dt, b) {
    if (this.state !== 'act' || !this.act) return null;
    const g = this.g;
    const P = g.p;
    const A = this.act;
    const u = clamp(A.t / A.dur, 0, 1);
    let pose = POSES.guard;
    let rate = 30;
    let y = 0;
    this.walkSpeed = 0;
    if (A.type === 'parry') {
      pose = A.side > 0 ? BLOCK : BLOCK2; // 举剑一架
      rate = u < 0.35 ? 50 : 14;
      const dx = this.pos.x - P.pos.x;
      const dz = this.pos.z - P.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      const k = 1.6 * (1 - u) * dt;
      this.pos.x += (dx / d) * k;
      this.pos.z += (dz / d) * k;
    } else if (A.type === 'evade' || A.type === 'dash') {
      this.pos.lerpVectors(A.from, A.to, easeOut(u));
      y = Math.sin(u * Math.PI) * (A.type === 'dash' ? 0.5 : 0.3);
      pose = POSES.windT;
      rate = 22;
      if (A.ink && u >= 1 && !A.inked) {
        A.inked = true;
        g.fx.ink(this.chestPos(V1), false, 1.5);
        this.tpT = 0.3;
      }
    } else if (A.type === 'exec') {
      const T = 0.42;
      if (A.t < T) {
        const dx = this.pos.x - P.pos.x;
        const dz = this.pos.z - P.pos.z;
        const d = Math.hypot(dx, dz) || 1;
        const tx = P.pos.x + (dx / d) * 2.3;
        const tz = P.pos.z + (dz / d) * 2.3;
        const ex = tx - this.pos.x;
        const ez = tz - this.pos.z;
        const ed = Math.hypot(ex, ez);
        const s = Math.min(ed, Math.max(6, ed / Math.max(T - A.t, 0.05)) * dt);
        if (ed > 1e-3) {
          this.pos.x += (ex / ed) * s;
          this.pos.z += (ez / ed) * s;
        }
        pose = POSES.windO;
        rate = 20;
        y = Math.sin(clamp(A.t / T, 0, 1) * Math.PI) * 0.6;
      } else {
        if (!A.struck) {
          A.struck = true;
          g.playerExecuted();
        }
        pose = A.t < T + 0.5 ? POSES.chop : POSES.guard;
        rate = A.t < T + 0.12 ? 60 : 8;
      }
    }
    if (A.t >= A.dur) this.endAct(b);
    return { pose, rate, y };
  }

  endAct(b) {
    const A = this.act;
    this.act = null;
    if (this.state !== 'act') return;
    this.state = 'idle';
    if (A.type === 'exec') {
      this.retreatUntil = b + 2;
      this.nextDec = b + 2;
    } else if (this.initiative) this.nextDec = b + 0.15;
    else this.nextDec = Math.max(this.nextDec, b + 0.5);
  }

  // ---------- 受创 ----------
  damage(d, post) {
    if (!this.alive || this.invuln) return false;
    // 架势主要靠完美弹反去破（与玩家同规则），刀剑命中只削一部分
    const ok = super.damage(d, post * (this.LV.hitPost || 1));
    if (ok && this.alive) {
      this.streak++;
      this.gainQi(d * 0.05);
    }
    return ok;
  }
  breakPosture() {
    this.act = null;
    this.ultOn = null;
    if (this.state === 'act') this.state = 'idle';
    super.breakPosture();
    this.stEnd = this.g.b + this.LV.stagger;
  }
  // 对战里绝杀只削去两成气血（一局约需两三次破势，余下靠合拍剑与剑气）
  deathblown() {
    const g = this.g;
    this.posture = 0;
    this.mark.visible = false;
    const dmg = this.maxHp * (this.LV.dbFrac || 0.25);
    this.hp -= dmg;
    g.hud.bossDmg(dmg);
    if (this.hp <= 0) {
      this.hp = 0;
      this.die();
      return;
    }
    this.state = 'down';
    this.downEnd = g.b + 2;
    this.invuln = true;
    this.flash = 1;
    this.retreatUntil = g.b + 4;
    const dx = this.pos.x - g.p.pos.x;
    const dz = this.pos.z - g.p.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    this.pos.x += (dx / d) * 1.2;
    this.pos.z += (dz / d) * 1.2;
  }
  die() {
    this.alive = false;
    this.state = 'dead';
    this.deadT = 0;
    this.act = null;
    this.ultOn = null;
    this.cancelMoves();
    this.invuln = true;
    this.warn.visible = false;
    this.mark.visible = false;
    this.g.roundOver('p');
  }

  resetRound() {
    this.cancelMoves();
    this.moves = [];
    Object.assign(this, { hp: this.maxHp, posture: 0, qi: 0, read: 0, streak: 0, chain: 0, alive: true, invuln: false, state: 'intro', act: null, ultOn: null });
    Object.assign(this, { gfx: null, initiative: false, closing: false, retreatUntil: -99, dashCd: 0, pendingShift: false, y: 0, yaw: 0, deadT: 0, flash: 0, flinch: 0, tpT: 0, nextDec: 1e9 });
    this.pos.set(0, 0, -5);
    this.root.rotation.x = 0;
    this.root.position.set(0, 0, -5);
    this.warn.visible = false;
    this.mark.visible = false;
    this.aura.visible = false;
    this.rh.last = -99;
    this.rh.iv = -1;
    for (const rb of this.ribbons) rb.r.reset();
  }

  update(dt, b) {
    const g = this.g;
    const P = g.p;
    if (this.act) this.act.t += dt;
    if (g.fightOn && this.alive && (this.state === 'idle' || this.state === 'attack')) {
      this.gainQi(dt * this.LV.qiRate);
      if (this.state === 'idle') {
        const d = g.distToBoss();
        // 趁玩家饮酒抢攻（登堂及以上）
        if (this.L >= 2 && P.healT > 0.45 && d < 7 && this.nextDec > b + 0.3) {
          this.initiative = true;
          this.nextDec = b;
        }
        if (this.closing && d < 4.5 && this.nextDec > b + 0.2) this.nextDec = b;
        // 琴魔不愿近身：被贴上来就墨影一闪拉开（有冷却，贴身猛攻仍有机会）
        if (this.R.dash && d < 2.9 && b > this.dashCd && !this.initiative) this.inkDash(b);
        // 玩家欺身而入：抢先出手
        else if (d < this.R.pref - 0.9 && b > this.retreatUntil) this.nextDec = Math.min(this.nextDec, b + (this.L === 1 ? 1 : 0.5));
      }
    }
    const ps = this.state;
    this.recovering = false; // 由 attackStep 每帧重新判定
    super.update(dt, b);
    if (ps === 'attack' && this.state === 'idle') this.onPhraseEnd(b);
    // 绝技气焰：内力满时隐隐发光，蓄势时最盛，出招后收敛
    const charging = this.ultOn && this.state === 'attack' && b < this.ultOn.first;
    const show = this.alive && (charging || this.qi >= 100);
    this.aura.visible = !!show;
    if (show) {
      const p = 0.5 + 0.5 * Math.sin(performance.now() / (charging ? 70 : 140));
      this.chestPos(this.aura.position);
      this.aura.material.opacity = (charging ? 0.42 : 0.16) + 0.14 * p;
      this.aura.scale.setScalar((charging ? 2 : 1.5) + 0.3 * p);
    }
  }
}

// ======================= 对局 =======================
export class DuelGame extends Game {
  constructor(app, stage) {
    super(app, stage, 'normal');
    const LV = stage.boss.lv;
    this.LV = LV;
    this.duel = stage.duel;
    this.D = { name: LV.name, perfect: LV.perfect, good: LV.good, dmg: LV.dmg, rest: 0, post: LV.post };
    const P = this.p;
    P.pos.set(0, 0, 5);
    P.gourds = 1;
    P.posture = 0;
    P.lastPost = -9;
    this.score = [0, 0];
    this.round = 0;
    this.between = true;
    this.rs = null;
    this.ko = null;
    this.roundT = 0;
    this.guardRatio = 0;
    this.dstats = { rounds: [], rivalParries: 0, rivalEvades: 0, rivalDeflects: 0, execs: 0, rivalUlts: 0, halfHits: 0 };
    this.cd = 4; // 关掉基础倒计时，由本类调度
    this.dh = new DuelHUD(this);
  }
  makeBoss(def) {
    return new Rival(this, def);
  }
  roundAge() {
    return this.roundT;
  }

  start() {
    super.start();
    this.cd = 4;
    this.dh.show(true);
    this.scheduleRound(Math.max(5, Math.ceil(3.9 / this.c.bd)));
  }
  scheduleRound(b0) {
    this.rs = { b0, shown: false, done: false, n: 0 };
    this.between = true;
    this.fightOn = false;
    this.dh.pips();
  }

  canAct() {
    return !this.between && super.canAct();
  }
  // 半拍（切分）出剑也算合拍，但只认精准的
  judgeAt(b) {
    const j = super.judgeAt(b);
    if (j.g !== 'miss') return j;
    const off = (b - (Math.floor(b) + 0.5)) * this.c.bd;
    if (Math.abs(off) <= this.D.perfect * 1.25) return { g: 'good', off, half: true };
    return j;
  }

  // 对战中玩家内力积攒放缓（剑气 / 万剑归宗不至于一边倒）
  scaleQi(q0) {
    const P = this.p;
    if (P.qi > q0) {
      const v = q0 + (P.qi - q0) * QI_GAIN;
      P.qi = v > 99 ? 100 : v; // 别让内力卡在 99.x 而放不出绝技
    }
  }
  slashHit(j) {
    const q0 = this.p.qi;
    super.slashHit(j);
    this.scaleQi(q0);
  }
  deathblow() {
    const q0 = this.p.qi;
    super.deathblow();
    this.scaleQi(q0);
  }
  applyMove(m, r) {
    const q0 = this.p.qi;
    super.applyMove(m, r);
    this.scaleQi(q0);
    const k = KINDS[m.kind];
    const B = this.boss;
    const P = this.p;
    switch (m.res) {
      case 'hit':
        B.gainQi(9);
        B.streak = 0;
        this.addPosture(k.post * 0.9 + 4);
        break;
      case 'guard':
        B.gainQi(4);
        this.addPosture(k.post * 1.4);
        break;
      case 'parry':
        this.addPosture(k.post * 0.35);
        break;
      case 'perfect':
        P.posture = Math.max(0, P.posture - 5);
        break;
      case 'mikiri':
      case 'leapP':
        P.posture = Math.max(0, P.posture - 3);
        break;
    }
  }

  // ---------- 玩家架势 ----------
  addPosture(v) {
    const P = this.p;
    if (this.between || this.over || P.dead || P.broken > 0) return;
    if (this.boss.act && this.boss.act.type === 'exec') return;
    P.posture = Math.min(100, P.posture + v);
    P.lastPost = this.b;
    if (P.posture >= 100) this.postureBreak();
  }
  postureBreak() {
    const P = this.p;
    if (!this.boss.startExec()) {
      P.posture = 70;
      return;
    }
    P.broken = 1.6;
    P.guard = false;
    this.e.broken();
    this.hud.judge('架势崩', '#ff5a40', '破绽');
    this.hud.hurt();
    this.shake = Math.max(this.shake, 0.3);
    this.breakCombo();
  }
  playerExecuted() {
    const P = this.p;
    if (P.dead || this.between) return;
    this.dstats.execs++;
    this.hud.big('绝杀', 'dexec', 1100);
    this.hud.inkSlash();
    this.e.deathblow();
    this.hitstop = 0.12;
    this.slowmo = 0.5;
    this.shake = 0.6;
    this.clashPoint(V1);
    this.fx.ink(V1, true, 0.75);
    this.fx.sparks(V1, 26, 0xff3020, 6);
    P.posture = 0;
    this.hurt(this.LV.exec / this.D.dmg, false);
  }

  // ---------- 回合 ----------
  die() {
    if (this.over || this.between) return;
    this.roundOver('r');
  }
  win() {
    this.roundOver('p');
  }
  roundOver(w) {
    if (this.between || this.over) return;
    const P = this.p;
    const B = this.boss;
    this.between = true;
    this.fightOn = false;
    this.dstats.rounds.push({ w, t: this.roundAge() });
    this.score[w === 'p' ? 0 : 1]++;
    B.cancelMoves();
    B.act = null;
    B.ultOn = null;
    B.mark.visible = false;
    for (const pr of this.proj) if (pr.state === 'fly') pr.state = 'fade';
    this.pend = null;
    this.slowmo = 1.3;
    this.hitstop = 0.08;
    if (w === 'r') {
      P.dead = true;
      P.hp = 0;
      B.state = 'intro';
      this.e.die();
    } else this.e.gong(this.e.T + 0.05, 0.6, 98, this.e.sfx);
    this.ko = { w, t: 0, shown: false, next: false };
    this.dh.pips();
  }
  resetRound() {
    const P = this.p;
    this.ko = null;
    this.round = Math.min(2, this.score[0] + this.score[1]);
    Object.assign(P, { hp: P.maxHp, st: 100, qi: 0, gourds: 1, posture: 0, lastPost: -9, dead: false, broken: 0, stun: 0, healT: 0, healed: true, dodgeT: 0, vy: 0, ground: true, combo: 0, guard: false, yaw: 0, pitch: -0.04 });
    P.parries.length = 0;
    P.dodges.length = 0;
    P.jumps.length = 0;
    P.vel.set(0, 0, 0);
    P.pos.set(0, 0, 5);
    Object.assign(this, { overT: 0, roll: 0, slowmo: 0, hitstop: 0, pend: null, vmAnim: null, guardRatio: 0 });
    for (const q of this.myProj) q.life = 0;
    for (const pr of this.proj) pr.state = 'dead';
    if (this.ult) for (const s of this.ult.swords) (s.state = 'done'), (s.g.visible = false);
    this.boss.resetRound();
    this.hud.reset();
    this.hud.combo(0);
    if (this.round === 2) {
      this.c.setTempo(this.stage.song.bpm2);
      this.c.level = 2;
    }
    this.scheduleRound(Math.ceil(this.b + 1.5));
  }
  matchOver() {
    this.over = 'duel';
    this.overShown = true; // 不走基础的 onWin / onDeath
    this.overT = 0;
    this.matchWin = this.score[0] > this.score[1];
    this.stats.time = (performance.now() - this.stats.t0) / 1000;
    this.e.fadeMusic(0, 2.5);
    this.endT = 0;
  }

  update(rdt) {
    super.update(rdt);
    this.duelStep(rdt);
  }
  duelStep(rdt) {
    const now = performance.now();
    const rt = this._rt ? Math.min(0.25, (now - this._rt) / 1000) : rdt;
    this._rt = now;
    const b = this.b;
    const db = this._lb === undefined ? 0 : Math.max(0, b - this._lb);
    this._lb = b;
    const P = this.p;
    const B = this.boss;
    const rs = this.rs;
    if (rs && !rs.done && !this.over) {
      if (!rs.shown && b >= rs.b0) {
        rs.shown = true;
        this.hud.big(ROUND_NAMES[this.round], 'dround', 1150);
        this.e.drum(this.e.T, 1, 0.8, this.e.sfx);
        this.e.gong(this.e.T, 0.28, 98, this.e.sfx);
        this.dh.pips();
      }
      // 三、二、一（与闯关开场同款倒数）
      while (rs.shown && rs.n < 3 && b >= rs.b0 + 2 + rs.n) {
        this.hud.big('三二一'[rs.n], 'count', 480);
        this.e.drum(this.e.T, rs.n === 2 ? 1 : 0.7, 0.5, this.e.sfx);
        rs.n++;
      }
      if (b >= rs.b0 + 5) {
        rs.done = true;
        this.hud.big('战', 'fight', 900);
        this.e.gong(this.e.T, 0.45, 110, this.e.sfx);
        this.fightOn = true;
        this.between = false;
        if (this.c.level < 1) this.c.level = 1;
        B.state = 'idle';
        B.nextDec = b + (this.LV === DUEL_LEVELS[0] ? 2 : 1.25);
        this.roundT = 0;
      }
    }
    const k = this.ko;
    if (k) {
      k.t += rt;
      if (k.w === 'r') this.overT = Math.min(1.1, k.t);
      if (!k.shown && k.t > 0.35) {
        k.shown = true;
        if (k.w === 'p') this.hud.big('胜', 'dwin', 2300);
        else this.hud.big('负', 'dlose', 2300);
      }
      if (!k.next && k.t > 2.9) {
        k.next = true;
        if (Math.max(this.score[0], this.score[1]) >= 2) this.matchOver();
        else this.resetRound();
      }
    }
    if (this.over === 'duel') {
      this.endT += rt;
      if (!this.endShown && this.endT > 1.0) {
        this.endShown = true;
        this.app.onDuelEnd(this);
      }
    }
    if (!this.between) {
      this.roundT += db * this.c.bd; // 按音乐时钟计时（暂停时音频挂起，不计入）
      // 架势：不受压迫时回落，举剑静守回得更快
      const mt = db * this.c.bd;
      if (!P.dead && P.broken <= 0 && b - P.lastPost > 2) P.posture = Math.max(0, P.posture - mt * (P.guard ? 14 : 9));
      this.guardRatio += ((P.guard ? 1 : 0) - this.guardRatio) * (1 - Math.exp(-mt / 6));
    }
    this.dh.update();
  }

  dispose() {
    this.dh.show(false);
    super.dispose();
  }
}

// ======================= 对战 HUD =======================
class DuelHUD {
  constructor(g) {
    this.g = g;
    this.el = { hud: $('hud'), pw: $('dpw'), post: $('dpost'), round: $('dround'), pipP: $('dpipP'), pipR: $('dpipR'), whoR: $('dwhoR'), qi: $('dbqi'), qiF: $('dbqif') };
    this.c = {};
  }
  show(on) {
    const E = this.el;
    if (E.hud) E.hud.classList.toggle('duel', on);
    this.c = {};
    if (on) {
      if (E.whoR) E.whoR.textContent = this.g.boss.def.name;
      this.pips();
      this.update();
    }
  }
  pips() {
    const E = this.el;
    const s = this.g.score;
    const mk = (n) => [0, 1].map((i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('');
    if (E.pipP) E.pipP.innerHTML = mk(s[0]);
    if (E.pipR) E.pipR.innerHTML = mk(s[1]);
    if (E.round) E.round.textContent = ROUND_NAMES[Math.min(2, this.g.round)];
  }
  update() {
    const E = this.el;
    const g = this.g;
    const c = this.c;
    const pv = Math.round(clamp(g.p.posture / 100, 0, 1) * 500) / 500;
    if (E.post && c.pv !== pv) {
      c.pv = pv;
      E.post.style.transform = `scaleX(${pv})`;
    }
    const ph = pv > 0.75 ? 2 : pv > 0.45 ? 1 : 0;
    if (E.pw && c.ph !== ph) {
      c.ph = ph;
      E.pw.classList.toggle('warm', ph === 1);
      E.pw.classList.toggle('hot', ph === 2);
    }
    const B = g.boss;
    const qv = Math.round(clamp(B.qi / 100, 0, 1) * 200) / 200;
    if (E.qiF && c.qv !== qv) {
      c.qv = qv;
      E.qiF.style.transform = `scaleX(${qv})`;
    }
    const qf = B.qi >= 100 || !!B.ultOn;
    if (E.qi && c.qf !== qf) {
      c.qf = qf;
      E.qi.classList.toggle('full', qf);
    }
  }
}

// ======================= 菜单：对战设置 / 结算 =======================
export function renderDuelSetup(app, ctx) {
  const { S, PR, save } = ctx;
  const cfg = (S.duel = Object.assign({}, DUEL_DEFAULT, S.duel || {}));
  const rec = (PR.duel = PR.duel || {});
  const rerender = () => {
    save();
    app.audio.ui();
    renderDuelSetup(app, ctx);
  };
  const rb = $('d-rivals');
  if (rb) {
    rb.innerHTML = [...DUEL_RIVALS, RANDOM]
      .map((r) => {
        const best = rec[r.id];
        const seal = best && best.lv ? `<i class="seal">${DUEL_LEVELS[best.lv - 1].short}</i>` : '';
        const wins = best && best.wins ? `<em class="dwins">已胜 ${best.wins} 场</em>` : '';
        return `<button class="card c-${r.env} dcard${cfg.rival === r.id ? ' on' : ''}" data-r="${r.id}"><i class="dglyph">${r.glyph}</i><small>${r.title}</small><b>${r.name}</b><span>${r.tag}</span><em>${r.desc}</em>${wins}${seal}</button>`;
      })
      .join('');
    rb.querySelectorAll('[data-r]').forEach((el) => (el.onclick = () => ((cfg.rival = el.dataset.r), rerender())));
  }
  const lb = $('d-levels');
  if (lb) {
    lb.innerHTML = DUEL_LEVELS.map((l, i) => `<button class="${cfg.level === i + 1 ? 'on' : ''}" data-l="${i + 1}"><b>${l.name}</b><small>${l.desc}</small></button>`).join('');
    lb.querySelectorAll('[data-l]').forEach((el) => (el.onclick = () => ((cfg.level = +el.dataset.l), rerender())));
  }
  const ab = $('d-arenas');
  if (ab) {
    ab.innerHTML = DUEL_ARENAS.map((a) => `<button class="da-${a.env}${cfg.arena === a.id ? ' on' : ''}" data-a="${a.id}"><b>${a.name}</b><small>♩ ${a.song.bpm}</small></button>`).join('');
    ab.querySelectorAll('[data-a]').forEach((el) => (el.onclick = () => ((cfg.arena = el.dataset.a), rerender())));
  }
  const go = $('d-go');
  if (go)
    go.onclick = () => {
      app.audio.ui();
      app.startDuel(Object.assign({}, cfg));
    };
}

export function showDuelResult(app, g, ctx) {
  const { PR, save } = ctx;
  const win = g.score[0] > g.score[1];
  const R = g.boss.R;
  const LV = g.LV;
  const A = DUEL_ARENAS.find((a) => a.id === g.duel.arena) || DUEL_ARENAS[0];
  let fresh = false;
  if (win) {
    PR.duel = PR.duel || {};
    const r = (PR.duel[R.id] = PR.duel[R.id] || { lv: 0, wins: 0 });
    r.wins++;
    if (g.duel.level > r.lv) {
      r.lv = g.duel.level;
      fresh = true;
    }
    save();
  }
  const set = (id, v, html) => {
    const el = $(id);
    if (el) el[html ? 'innerHTML' : 'textContent'] = v;
  };
  const sec = $('s-dres');
  if (sec) sec.classList.toggle('lose', !win);
  app.hud.show(false);
  set('dr-sub', `${A.name} · ${R.title} ${R.name} · ${LV.name}`);
  set('dr-big', win ? '胜' : '败');
  const nw = $('dr-new');
  if (nw) nw.style.display = fresh ? '' : 'none';
  const sc = `${NUM[g.score[0]]}比${NUM[g.score[1]]}`;
  const line = win ? (g.score[1] ? `${sc}，险胜${R.name}一筹。` : `${sc}，${R.name}拱手认输。`) : g.score[0] ? `${sc}，惜败于${R.name}剑下。` : `${sc}，${R.name}技高一筹。`;
  set('dr-line', line);
  set(
    'dr-rounds',
    g.dstats.rounds.map((r, i) => `<span class="${r.w === 'p' ? 'w' : 'l'}"><small>${ROUND_NAMES[i]}</small><b>${r.w === 'p' ? '胜' : '负'}</b></span>`).join(''),
    true,
  );
  const st = g.stats;
  const acc = st.beatTotal ? st.onBeat / st.beatTotal : 1;
  set(
    'dr-stats',
    [
      ['合拍率', `${Math.round(acc * 100)}%`],
      ['完美弹反', st.perfect],
      ['绝杀', st.deathblows],
      ['受创', st.hits],
    ]
      .map(([a, b]) => `<div><small>${a}</small><b>${b}</b></div>`)
      .join(''),
    true,
  );
  const again = $('dr-again');
  if (again) again.onclick = () => (app.audio.ui(), app.startStage(app.cur));
  const chg = $('dr-change');
  if (chg) chg.onclick = () => (app.audio.ui(), app.renderDuel(), app.show('duel'));
  const quit = $('dr-quit');
  if (quit) quit.onclick = () => (app.audio.ui(), app.toHub('train'));
}
