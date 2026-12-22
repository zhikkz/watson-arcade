import * as THREE from 'three';
import { Game, Boss, glowSp, addM } from './game.js';
import { POSES, applyPose, buildHumanoid, Ribbon } from './models.js';
import { WEAPONS, Arsenal, weaponSfx, forgeMul, forgeMag } from './arsenal.js';
import { Mob, MOBS, raySphere, rayCyl, maskMesh, bombMesh } from './mobs.js';
import { ward } from './props.js';
import { clamp, lerp, ease, damp } from './util.js';

// =====================================================================
//  主线关卡引擎：准星射击 + 兵器切换 + 群怪 + 剧本流程
//  关卡数据见 campaign.js：build(g) 布景，*run(g) 是剧本（生成器，yield 等待条件）
// =====================================================================
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const tA = V();
const tB = V();
const tC = V();
const tD = V();
const tE = V();
const UP = V(0, 1, 0);
const TAU = Math.PI * 2;

const nullBoss = () => ({
  none: true, alive: false, moves: [], pos: V(0, 0, -999), y: 0, hp: 0, maxHp: 1, posture: 0, maxPosture: 1, phase: 1, state: 'none', invuln: true,
  root: { visible: false }, model: { scale: 1 }, def: {}, dmgMul: 1,
  chestPos: (o = V()) => o.set(0, -99, 0), tipPos: (o = V()) => o.set(0, -99, 0),
  update() {}, cancelMoves() {}, dispose() {}, damage: () => false, addPosture() {}, hit: () => null,
});

// 穴位：身前几处，轮流发光
const WEAK = [[0, 1.2, 0.22], [0.2, 1.32, 0.14], [-0.2, 1.32, 0.14], [0.13, 0.92, 0.22], [-0.13, 0.92, 0.22]];

// ======================= 主线头目 =======================
export class LBoss extends Boss {
  constructor(g, def) {
    super(g, def);
    this.headP = V(0, 1.68, 0);
    this.wards = [];
    this.wardAt = (def.wards || []).slice();
    this.addAt = (def.adds || []).slice();
    this.weakI = -1;
    this.weakT = 0;
    this.weakP = V();
    this.weakM = new THREE.Group();
    const ring = new THREE.Sprite(new THREE.SpriteMaterial({ map: ringTex(), color: 0xffe08a, transparent: true, depthTest: false, blending: THREE.AdditiveBlending }));
    this.weakM.add(glowSp(0xffc040, 0.62, 0.95), ring);
    this.weakM.children[0].material.depthTest = false;
    this.weakRing = ring;
    this.weakM.visible = false;
    this.weakM.renderOrder = 6;
    g.scene.add(this.weakM);
    this.state = 'intro';
    this.maxPosture = def.post || 150;
  }
  get warded() {
    return this.wards.some((w) => w.alive);
  }
  decide(b) {
    const g = this.g;
    const n = g.mobsAlive();
    if (n && Math.random() < Math.min(0.6, 0.22 * n)) {
      this.nextDec = b + 2;
      return;
    }
    super.decide(b);
    // 与小怪的落点错开
    const mine = this.moves.filter((m) => !m.done && !m.cancel);
    for (const t of g.threats) if (!t.done && !t.cancel && mine.some((m) => Math.abs(m.hit - t.hit) < 0.6)) t.cancel = true;
  }
  damage(d, post) {
    if (this.warded) {
      d *= 0.1;
      post = 0;
    }
    const r = super.damage(d, post);
    if (this.alive) this.checkHp();
    return r;
  }
  deathblown() {
    this.hp += this.maxHp * (0.25 - (this.def.dbk || 0.1)); // 基类扣 25%，主线里头目血厚，只扣 10%
    super.deathblown();
    if (this.alive) this.checkHp();
  }
  checkHp() {
    const u = this.hp / this.maxHp;
    if (this.wardAt.length && u <= this.wardAt[0] && this.state !== 'shift') {
      this.wardAt.shift();
      this.raiseWards();
    }
    while (this.addAt.length && u <= this.addAt[0][0]) this.g.spawnGroup(this.addAt.shift()[1], { far: true });
  }
  raiseWards() {
    const g = this.g;
    const n = this.def.wardN || 4;
    this.wards = [];
    for (let i = 0; i < n; i++)
      this.wards.push(
        ward(g, i, n, this.def.ward || 'leaf', () => {
          g.stats.wards = (g.stats.wards || 0) + 1;
          g.gainQi(6);
          if (!this.warded) this.wardsDown();
          else g.hud.judge('破', '#c8f0a0');
        }),
      );
    this.wardShot = g.b + 3;
    g.hud.big(this.def.wardName || '护体罡气', 'phase2', 1700);
    g.bark('', '护体之力生自周遭音珠——先把它们射下来！', 4200);
    g.e.gong(g.e.T, 0.4, 130, g.e.sfx);
    if (!this.shield) {
      this.shield = new THREE.Mesh(new THREE.SphereGeometry(1.25, 24, 16), new THREE.MeshBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.16, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
      g.scene.add(this.shield);
    }
    this.shield.visible = true;
  }
  wardsDown() {
    const g = this.g;
    if (this.shield) this.shield.visible = false;
    g.e.broken();
    g.hud.judge('护体已破', '#ffd257');
    this.chestPos(tA);
    g.fx.shock(tA.setY(0.1), 0xbfe8ff, 5, 0.6);
    g.shake = Math.max(g.shake, 0.25);
    super.addPosture(45);
  }
  addPosture(v) {
    if (this.warded) return;
    super.addPosture(v);
  }
  die() {
    this.alive = false;
    this.cancelMoves();
    this.invuln = true;
    this.warn.visible = false;
    this.mark.visible = false;
    this.weakM.visible = false;
    this.state = 'kneel';
    for (const w of this.wards) if (w.alive) w.onHit();
    if (this.shield) this.shield.visible = false;
    this.g.bossDown(this);
  }
  poseHook(dt, b, dist) {
    if (this.state === 'kneel') return { pose: POSES.down, rate: 3, y: 0 };
    if (this.act) return { pose: POSES[this.act], rate: 6, y: 0 };
    return null;
  }
  // 命中判定：穴位 > 头 > 身
  hit(o, d, max, r) {
    if (!this.alive || !this.root.visible) return null;
    const s = this.model.scale;
    let best = null;
    if (this.weakM.visible) {
      const t = raySphere(o, d, this.weakP, 0.15 * s + r, max);
      if (t >= 0) best = { t: Math.max(0, t - 0.3), zone: 'weak' };
    }
    const th = raySphere(o, d, this.headP, 0.17 * s + r, max);
    if (th >= 0 && (!best || th < best.t)) best = { t: th, zone: 'head' };
    const tb = rayCyl(o, d, this.pos.x, this.pos.z, 0.3 * s + r, this.y + 0.03, this.y + 1.48 * s, max);
    if (tb >= 0 && (!best || tb < best.t)) best = { t: tb, zone: 'body' };
    return best;
  }
  update(dt, b) {
    super.update(dt, b);
    const g = this.g;
    this.model.J.head.getWorldPosition(this.headP);
    this.headP.y += 0.1 * this.model.scale;
    if (this.shield && this.shield.visible) {
      this.chestPos(this.shield.position);
      this.shield.position.y -= 0.25;
      this.shield.scale.setScalar(this.model.scale * (1 + 0.03 * Math.sin(g.now * 5)));
      this.shield.material.opacity = 0.1 + 0.06 * Math.sin(g.now * 7);
    }
    // 音珠每隔几拍向玩家弹出一枚慢音符
    if (this.warded && g.fightOn && b >= this.wardShot) {
      this.wardShot = b + (this.def.wardRate || 3);
      const live = this.wards.filter((w) => w.alive);
      const w = live[Math.floor(Math.random() * live.length)];
      g.fireArrow(null, w.pos, { speed: 15, col: 0xffb0a0, orb: true, dmg: 8 });
    }
    // 穴位轮转：亮四拍、歇三拍
    const act = this.alive && g.fightOn && !this.warded && (this.state === 'idle' || this.state === 'attack');
    if (act && b >= this.weakT) {
      if (this.weakM.visible) {
        this.weakM.visible = false;
        this.weakT = b + 3;
      } else {
        this.weakI = (this.weakI + 1 + Math.floor(Math.random() * (WEAK.length - 1))) % WEAK.length;
        this.weakM.visible = true;
        this.weakT = b + 5;
      }
    }
    if (!act) this.weakM.visible = false;
    if (this.weakM.visible) {
      const w = WEAK[this.weakI];
      const s = this.model.scale;
      const c = Math.cos(this.yaw);
      const n = Math.sin(this.yaw);
      // 躯干前倾时穴位跟着走
      const lean = clamp((w[1] - 0.7) / 0.9, 0, 1);
      const hx = (this.headP.x - this.pos.x) * lean * 0.7;
      const hz = (this.headP.z - this.pos.z) * lean * 0.7;
      this.weakP.set(this.pos.x + (w[0] * c + w[2] * n) * s + hx, this.y + w[1] * s - Math.max(0, 1.72 * s - (this.headP.y - this.y)) * lean * 0.8, this.pos.z + (-w[0] * n + w[2] * c) * s + hz);
      this.weakM.position.copy(this.weakP);
      const left = this.weakT - b;
      this.weakRing.scale.setScalar(0.36 + 0.34 * Math.max(0, Math.min(1, left / 5)));
      this.weakRing.material.opacity = left < 1 ? 0.4 + 0.4 * Math.sin(g.now * 30) : 0.95;
    }
  }
  weakHit() {
    this.weakM.visible = false;
    this.weakT = this.g.b + 2.5;
  }
}
let RINGT = null;
function ringTex() {
  if (RINGT) return RINGT;
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const x = c.getContext('2d');
  x.strokeStyle = '#fff';
  x.lineWidth = 8;
  x.beginPath();
  x.arc(64, 64, 50, 0, TAU);
  x.stroke();
  x.lineWidth = 5;
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2;
    x.beginPath();
    x.moveTo(64 + Math.cos(a) * 40, 64 + Math.sin(a) * 40);
    x.lineTo(64 + Math.cos(a) * 62, 64 + Math.sin(a) * 62);
    x.stroke();
  }
  RINGT = new THREE.CanvasTexture(c);
  RINGT.userData.keep = true;
  return RINGT;
}

// ======================= 关卡 =======================
export class LevelGame extends Game {
  constructor(app, stage, diffKey, cp) {
    super(app, stage, diffKey);
    this.camp = true; // HUD 走主线画法
    this.lv = stage;
    this.save = cp;
    this.hiFx = this.S.quality !== 'low';
    this.lockOn = false;
    const up = cp.up || {};
    const P = this.p;
    P.maxHp = 100 + (up.hp || 0) * 15;
    P.hp = P.maxHp;
    P.gourds = this.maxGourds = 3 + (up.gourd || 0);
    P.pos.set(...(stage.at || [0, 0, 7]));
    P.yaw = stage.face ?? 0;
    P.air = 0;
    P.dj = 1;
    P.pad = null;
    P.kick = V();
    this.qiMul = 1 + (up.qi || 0) * 0.25;
    this.headMul = 1 + (up.eye || 0) * 0.12;
    this.stMul = 1 - (up.foot || 0) * 0.18;
    this.moveMul = 1 + (up.foot || 0) * 0.05;
    this.goldMul = 1 + (up.luck || 0) * 0.15;
    this.mobs = [];
    this.threats = [];
    this.tokens = new Map();
    this.shots = [];
    this.arrows = [];
    this.bombs = [];
    this.masks = [];
    this.nums = [];
    this.targets = [];
    this.solids = [];
    this.pads = [];
    this.anims = [];
    this.smokes = [];
    this.allies = [];
    this.gold = 0;
    this.goldShow = 0;
    this.maxTok = stage.maxTok || 2;
    this.maxRng = stage.maxRng || 2;
    this.obj = { t: '', p: '' };
    this.talking = false;
    this.initCoins();
    Object.assign(this.stats, { shots: 0, shotHits: 0, heads: 0, kills: 0, beatShots: 0, taken: 0, alarms: 0, gold: 0, reflects: 0, streak: 0 });
    // 兵器
    const ld = stage.loadout || cp.load;
    this.slots = [ld.m || 'jian', ld.a || null, ld.b || null];
    this.ars = new Arsenal(this, ['jian', ...this.slots.filter((x) => x && x !== 'jian')]);
    this.ws = {};
    for (const id of this.slots) if (id) this.giveWeapon(id, true);
    this.wid = null;
    this.swapT = 0;
    this.equip(this.slots[1] ? 1 : 0, true);
    this.checkpoint = P.pos.clone();
    stage.build?.(this);
    this.co = null;
  }
  makeBoss(def) {
    return def ? new LBoss(this, def) : nullBoss();
  }
  giveWeapon(id, quiet) {
    const w = WEAPONS[id];
    const lv = (this.save.lv || {})[id] || 0;
    if (!this.ars.vms[id]) this.ars.vms[id] = this.ars.build(id);
    this.ws[id] = { id, lv, mul: forgeMul(lv), mag: forgeMag(w, lv), ammo: forgeMag(w, lv), cd: 0, reloadT: 0, reloadMax: 1, charge: 0, bloom: 0, fire: 0 };
    if (!quiet) this.hud.judge('得 ' + w.name, '#ffd257');
  }
  start() {
    this.e.setVol(this.S.music, this.S.sfx);
    this.c.offset = (this.S.offset || 0) / 1000;
    this.c.start(this.song, 0.4);
    this.c.level = this.lv.calm ?? 1;
    this.hud.reset();
    this.hud.show(true);
    this.hud.levelStart(this);
    if (this.stage.boss) this.hud.setBoss(this.stage.boss.name, this.stage.boss.title);
    this.stats.t0 = performance.now();
    this.fightOn = true;
    this.co = this.lv.run(this);
    this.wait = null;
  }

  // ---------- 剧本 ----------
  runScript(b) {
    let n = 0;
    while (this.co && !this.over && n++ < 30) {
      if (this.wait !== null && this.wait !== undefined) {
        const w = this.wait;
        if (typeof w === 'function') {
          if (!w()) return;
        } else if (b < w) return;
        this.wait = null;
      }
      const r = this.co.next(this.ret);
      this.ret = undefined;
      if (r.done) {
        this.co = null;
        if (!this.over) this.finish();
        return;
      }
      const v = r.value;
      if (typeof v === 'number') this.wait = b + v;
      else if (typeof v === 'function') this.wait = v;
    }
  }
  // 对话：暂停打斗，画面照常
  talk(lines) {
    let done = false;
    // 做过的抉择不再重问；看过的对白（重试 / 重玩）直接略过
    const key = `${this.lv.id}#${(this.talkN = (this.talkN || 0) + 1)}`;
    const ch = this.save.choice || {};
    const once = lines.find((l) => l.once && ch[l.once]);
    if (once) lines = lines.filter((l) => l !== once);
    const ask = lines.some((l) => l.q);
    if (this.save.seen[key] && !ask) {
      if (once) this.ret = ch[once.once];
      return () => true;
    }
    this.save.seen[key] = 1;
    this.talking = true;
    this.fightOn = false;
    this.atkHeld = false;
    this.app.keys = {};
    this.app.parryHeld = false;
    for (const m of this.mobs) m.dropMoves();
    this.boss.cancelMoves();
    if (this.boss.state === 'attack') this.boss.state = 'idle';
    this.app.openTalk(lines, (v) => {
      done = true;
      this.ret = once ? ch[once.once] : v;
      this.talking = false;
      this.fightOn = true;
      this.boss.nextDec = Math.max(this.boss.nextDec || 0, this.b + 2);
      for (const m of this.mobs) m.nextAtk = Math.max(m.nextAtk, this.b + 1 + Math.random() * 2);
    });
    return () => done;
  }
  bark(name, text, ms = 3800) {
    this.hud.bark(name, text, ms);
  }
  objective(t, p = '') {
    if (this.obj.t !== t) this.hud.newObj(t);
    this.obj = { t, p };
  }
  mobsAlive(tag) {
    let n = 0;
    for (const m of this.mobs) if (m.alive && (!tag || m.tag === tag)) n++;
    return n;
  }
  // 出兵：list = [[种类, 数量, 选项]]
  spawnGroup(list, o = {}) {
    const P = this.p;
    const R = this.world.arenaR - 1.4;
    for (const [type, n, mo] of list)
      for (let i = 0; i < n; i++) {
        let x;
        let z;
        const opt = { ...o, ...(mo || {}) };
        if (type === 'gong' && !opt.at && this.perches && this.perches.some((q) => !q.used || !q.used.alive) && opt.ground !== true) {
          const free = this.perches.filter((q) => !q.used || !q.used.alive);
          const q = free[Math.floor(Math.random() * free.length)];
          const m = this.addMob(type, q.x, q.z, { ...opt, y: q.y, fixed: true });
          q.used = m;
          continue;
        }
        if (opt.at) [x, z] = opt.at[i % opt.at.length];
        else
          for (let k = 0; k < 14; k++) {
            const front = Math.random() < 0.72;
            const a = P.yaw + Math.PI + (front ? (Math.random() - 0.5) * 1.9 : (Math.random() - 0.5) * TAU);
            const r = (opt.far ? 10 : 8.5) + Math.random() * 5;
            x = P.pos.x + Math.sin(a) * r;
            z = P.pos.z + Math.cos(a) * r;
            const rr = Math.hypot(x, z);
            if (rr > R) {
              x *= R / rr;
              z *= R / rr;
            }
            if (Math.hypot(x - P.pos.x, z - P.pos.z) > 6 && !this.blocked(x, z, 0.6) && !this.mobs.some((m) => m.alive && Math.hypot(m.pos.x - x, m.pos.z - z) < 1.2)) break;
          }
        this.addMob(type, x, z, { ...opt, wait: (opt.wait || 0) + i * 0.4 });
      }
    this.sfxAt(P.pos, (e, d) => {
      e.nz(e.T, 'lowpass', 500, 0.8, 0.5, 0.5, d, 120);
      e.tone(e.T, 'sine', 90, 0.35, 0.5, d, 45);
    });
  }
  addMob(type, x, z, o) {
    const m = new Mob(this, type, x, z, o);
    this.mobs.push(m);
    this.seen = this.seen || {};
    if (this.lv.intro !== false && !this.save.met?.[type]) {
      this.save.met = this.save.met || {};
      this.save.met[type] = 1;
      this.app.saveCamp?.();
      const tip = MOB_TIPS[type];
      if (tip) this.bark(MOBS[type].name, tip, 5200);
    }
    return m;
  }
  // 几拨敌人
  *waves(ws, o = {}) {
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i];
      const lbl = o.label || '清剿墨傀';
      this.c.level = i === ws.length - 1 && ws.length > 1 ? 2 : 1;
      if (ws.length > 1) this.hud.big(`第${'一二三四五六七八九'[i]}波`, 'wave', 1100);
      this.spawnGroup(w.g || w, w.o);
      if (w.say) this.bark(...w.say);
      yield () => {
        const n = this.mobsAlive();
        this.objective(lbl, `${ws.length > 1 ? `第 ${i + 1} / ${ws.length} 波 · ` : ''}余 ${n}`);
        return n <= (w.left || 0);
      };
      yield 1.5;
    }
  }
  finish() {
    if (this.over) return;
    this.over = 'win';
    this.overT = 0;
    this.stats.time = (performance.now() - this.stats.t0) / 1000;
    this.e.gong(this.e.T + 0.05, 0.6, 98, this.e.sfx);
    this.e.chime();
    this.e.fadeMusic(0, 2.6);
    this.gatherCoins();
    this.hud.big(this.lv.doneText || '过关', 'win small', 2300);
  }
  win() {}
  bossDown(B) {
    this.felled = true;
    this.slowmo = 1.4;
    this.shake = 0.6;
    this.e.deathblow();
    this.hud.big('胜', 'win', 2200);
    this.app.post?.pulse('deathblow');
    for (const m of this.mobs) if (m.alive) m.hurt(9999, 'body', {});
    for (const a of this.arrows) a.dead = true;
    this.dropCoins(B.chestPos(tA), this.lv.boss.coin || 80, 22);
    this.stats.kills++;
    this.c.level = 0;
  }
  die() {
    if (this.over || this.p.dead) return;
    super.die();
    this.atkHeld = false;
    for (const m of this.mobs) m.dropMoves();
  }

  // ---------- 场地 ----------
  groundAt(x, z, y = 50) {
    let g = this.lv.ground ? this.lv.ground(x, z, this) : Math.hypot(x, z) < this.world.arenaR + 6 ? 0 : -Infinity;
    if (g > y + 0.45) g = -Infinity;
    for (const s of this.solids) {
      if (!s.stand || s.y1 > y + 0.45 || s.y1 <= g) continue;
      if (s.k === 'cyl') {
        const dx = x - s.x;
        const dz = z - s.z;
        if (dx * dx + dz * dz <= s.r * s.r) g = s.y1;
      } else {
        const [lx, lz] = this.toBox(s, x, z);
        if (Math.abs(lx) <= s.hx && Math.abs(lz) <= s.hz) g = s.y1;
      }
    }
    return g;
  }
  padAt(x, z, y) {
    for (const s of this.solids) if (s.pad && Math.abs(s.y1 - y) < 0.2 && Math.hypot(x - s.x, z - s.z) <= s.r) return s;
    return null;
  }
  toBox(s, x, z) {
    const dx = x - s.x;
    const dz = z - s.z;
    const c = Math.cos(s.ry || 0);
    const n = Math.sin(s.ry || 0);
    return [dx * c - dz * n, dx * n + dz * c];
  }
  blocked(x, z, r) {
    for (const s of this.solids) {
      if (s.y0 > 1.2 || s.y1 < 0.3) continue;
      if (s.k === 'cyl') {
        if (Math.hypot(x - s.x, z - s.z) < s.r + r) return true;
      } else {
        const [lx, lz] = this.toBox(s, x, z);
        if (Math.abs(lx) < s.hx + r && Math.abs(lz) < s.hz + r) return true;
      }
    }
    return false;
  }
  // 圆柱体（角色）与障碍物分离
  pushOut(p, r, h = 1.6) {
    for (const s of this.solids) {
      if (s.noSide || p.y >= s.y1 - 0.42 || p.y + h <= s.y0) continue;
      if (s.k === 'cyl') {
        const dx = p.x - s.x;
        const dz = p.z - s.z;
        const d = Math.hypot(dx, dz);
        const m = s.r + r;
        if (d < m && d > 1e-5) {
          p.x = s.x + (dx / d) * m;
          p.z = s.z + (dz / d) * m;
        }
      } else {
        const [lx, lz] = this.toBox(s, p.x, p.z);
        const ox = s.hx + r - Math.abs(lx);
        const oz = s.hz + r - Math.abs(lz);
        if (ox > 0 && oz > 0) {
          let nx = lx;
          let nz = lz;
          if (ox < oz) nx = Math.sign(lx || 1) * (s.hx + r);
          else nz = Math.sign(lz || 1) * (s.hz + r);
          const c = Math.cos(s.ry || 0);
          const n = Math.sin(s.ry || 0);
          p.x = s.x + nx * c + nz * n;
          p.z = s.z - nx * n + nz * c;
        }
      }
    }
  }
  clampPos(p, m = 0.4) {
    if (this.lv.bounds) return this.lv.bounds(p, m, this);
    const R = this.world.arenaR - m;
    const r = Math.hypot(p.x, p.z);
    if (r > R) {
      p.x *= R / r;
      p.z *= R / r;
    }
  }
  // 射线与障碍（掩体、地面）
  traceSolid(o, d, max) {
    let best = max;
    let hit = false;
    for (const s of this.solids) {
      if (s.pad === 'lotus') continue;
      let t = -1;
      if (s.k === 'cyl') t = rayCyl(o, d, s.x, s.z, s.r, s.y0, s.y1, best);
      else {
        const c = Math.cos(s.ry || 0);
        const n = Math.sin(s.ry || 0);
        const ox = (o.x - s.x) * c - (o.z - s.z) * n;
        const oz = (o.x - s.x) * n + (o.z - s.z) * c;
        const dx = d.x * c - d.z * n;
        const dz = d.x * n + d.z * c;
        let a = -1e9;
        let b = 1e9;
        for (const [p, q, lo, hi] of [[ox, dx, -s.hx, s.hx], [o.y, d.y, s.y0, s.y1], [oz, dz, -s.hz, s.hz]]) {
          if (Math.abs(q) < 1e-9) {
            if (p < lo || p > hi) a = 1e9;
          } else {
            const t0 = (lo - p) / q;
            const t1 = (hi - p) / q;
            a = Math.max(a, Math.min(t0, t1));
            b = Math.min(b, Math.max(t0, t1));
          }
        }
        if (a <= b && b > 0 && a < best) t = Math.max(0, a);
      }
      if (t >= 0 && t < best) {
        best = t;
        hit = true;
      }
    }
    if (d.y < -1e-5) {
      const gy = this.lv.water ? -0.7 : 0;
      const t = (gy - o.y) / d.y;
      if (t >= 0 && t < best) {
        best = t;
        hit = true;
      }
    }
    return hit ? best : -1;
  }
  los(a, b) {
    const d = tE.subVectors(b, a);
    const L = d.length();
    d.multiplyScalar(1 / L);
    const t = this.traceSolid(a, d.clone(), L);
    return t < 0 || t > L - 0.5;
  }
  // 弹道求交：敌人 / 可射道具 / 炸弹 / 飞箭 / 掩体
  trace(o, d, max, r, skip) {
    let best = { t: max, ent: null, zone: null, kind: null };
    const ts = this.traceSolid(o, d, max);
    if (ts >= 0) best = { t: ts, kind: 'solid' };
    for (const m of this.mobs) {
      if (!m.alive || (skip && skip.has(m))) continue;
      const h = m.hit(o, d, best.t, r);
      if (h && h.t < best.t) best = { t: h.t, ent: m, zone: h.zone, kind: 'mob' };
    }
    if (this.boss.alive && !(skip && skip.has(this.boss))) {
      const h = this.boss.hit(o, d, best.t, r);
      if (h && h.t < best.t) best = { t: h.t, ent: this.boss, zone: h.zone, kind: 'boss' };
    }
    for (const t of this.targets) {
      if (!t.alive || (skip && skip.has(t))) continue;
      const h = t.hit(o, d, best.t, r);
      if (h && h.t < best.t) best = { t: h.t, ent: t, zone: h.zone, kind: 'prop' };
    }
    for (const q of this.bombs) {
      if (q.dead) continue;
      const t = raySphere(o, d, q.pos, 0.27 + r, best.t);
      if (t >= 0 && t < best.t) best = { t, ent: q, zone: 'bomb', kind: 'bomb' };
    }
    for (const a of this.arrows) {
      if (a.dead || a.state !== 'fly') continue;
      const t = raySphere(o, d, a.pos, (a.orb ? 0.24 : 0.16) + r, best.t);
      if (t >= 0 && t < best.t) best = { t, ent: a, zone: 'arrow', kind: 'arrow' };
    }
    return best.kind ? best : null;
  }
  eye(o = V()) {
    return o.set(this.p.pos.x, this.p.pos.y + 1.62, this.p.pos.z);
  }
  aimDir(o = V(), dy = 0, dp = 0) {
    const P = this.p;
    const y = P.yaw + P.kick.y + dy;
    const p = clamp(P.pitch + P.kick.x + dp, -1.5, 1.5);
    return o.set(-Math.sin(y) * Math.cos(p), Math.sin(p), -Math.cos(y) * Math.cos(p));
  }

  // ---------- 声音定位 ----------
  dest(pos, vol = 1) {
    const e = this.e;
    const P = this.p;
    const dx = pos.x - P.pos.x;
    const dz = pos.z - P.pos.z;
    const d = Math.hypot(dx, dz);
    const g = e.g(vol / (1 + Math.max(0, d - 4) * 0.055));
    if (e.ctx.createStereoPanner) {
      const p = e.ctx.createStereoPanner();
      const rx = Math.cos(P.yaw);
      const rz = -Math.sin(P.yaw);
      p.pan.value = d > 0.5 ? clamp(((dx * rx + dz * rz) / d) * 0.85, -0.85, 0.85) : 0;
      g.connect(p);
      p.connect(e.sfx);
    } else g.connect(e.sfx);
    return g;
  }
  sfxAt(pos, f, vol = 1) {
    if (!this.e.ctx) return;
    f(this.e, this.dest(pos, vol));
  }
  cueAt(pos, resp, t) {
    if (!this.e.ctx) return;
    const e = this.e;
    const d = this.dest(pos, 1.1);
    t = Math.max(t, e.T);
    if (resp === 'dodge') {
      e.nz(t, 'bandpass', 3000, 6, 0.3, 0.3, d, 6000);
      e.tone(t, 'sawtooth', 740, 0.05, 0.3, d, 1480);
    } else if (resp === 'jump') e.tone(t, 'sine', 500, 0.12, 0.35, d, 1400);
    else if (resp === 'parry') {
      e.tone(t, 'sine', 1568, 0.08, 0.25, d);
      e.tone(t, 'sine', 2349, 0.05, 0.2, d);
    } else {
      // 弓弦 / 引信：没有拍点应招，只提示方位
      e.tone(t, 'triangle', 420, 0.07, 0.5, d, 880);
      e.nz(t, 'bandpass', 1800, 4, 0.07, 0.4, d, 3600);
    }
  }

  // ---------- 小怪调度 ----------
  canAttack(m) {
    if (!this.fightOn || this.p.dead) return false;
    const rng = m.type === 'gong' || m.type === 'lei';
    let n = 0;
    for (const q of this.tokens.keys()) if ((q.type === 'gong' || q.type === 'lei') === rng) n++;
    const cap = rng ? this.maxRng : this.boss.alive ? 1 : this.maxTok;
    return n < cap;
  }
  // 落点排开：不同敌人的招式至少差半拍多
  reserve(h, n) {
    const busy = [];
    for (const t of this.threats) if (!t.done && !t.cancel && t.resp !== 'none') busy.push(t.hit);
    for (const t of this.boss.moves) if (!t.done && !t.cancel) busy.push(t.hit);
    for (let k = 0; k < 8; k++) {
      let ok = true;
      for (const x of busy) if (x > h - 0.8 && x < h + (n - 1) + 0.8) ok = false;
      if (ok) return h;
      h += 1;
    }
    return h;
  }
  resolveThreats(b) {
    const good = this.D.good / this.c.bd;
    const P = this.p;
    for (const m of this.threats) {
      if (m.done || m.cancel || m.resp === 'none' || b < m.hit) continue;
      const s = m.src;
      if (P.dead || !s.alive) {
        m.done = true;
        continue;
      }
      const dx = s.pos.x - P.pos.x;
      const dz = s.pos.z - P.pos.z;
      const d = Math.hypot(dx, dz);
      const reach = s.def.fly ? 1.6 : s.def.reach + 0.75;
      if (d > reach || Math.abs(s.pos.y - P.pos.y) > 1.9) {
        if (b >= m.hit + good * 0.5) {
          m.done = true;
          m.res = 'whiff';
        }
        continue;
      }
      // 背后的刀挡不住：弹反要面对来招
      const fx = -Math.sin(P.yaw);
      const fz = -Math.cos(P.yaw);
      const facing = (dx * fx + dz * fz) / (d || 1) > 0.05;
      let r = null;
      if (m.resp === 'parry' && !facing) {
        const ifr = 0.3 / this.c.bd;
        for (const x of P.dodges) if (x.b >= m.hit - ifr && x.b <= m.hit + good) r = 'dodged';
      } else r = this.evalMove(m, b);
      if (!r && b >= m.hit + good) r = 'hit';
      if (r) this.applyThreat(m, r, facing);
    }
    if (this.threats.length > 24) this.threats = this.threats.filter((m) => !m.cancel && (!m.done || b - m.hit < 0.5));
  }
  applyThreat(m, r, facing) {
    m.done = true;
    m.res = r;
    const P = this.p;
    const s = m.src;
    const cp = this.clashPoint(V());
    if (s.def.fly) {
      s.chest(cp);
    }
    if (r === 'perfect' || r === 'parry') {
      const pf = r === 'perfect';
      this.e.clang(pf);
      this.fx.sparks(cp, pf ? 34 : 16, 0xffd36a, pf ? 7 : 5);
      if (pf) {
        this.fx.glow(cp, 0xfff0b0, 1.4, 0.25);
        this.app.post?.pulse('perfect');
        this.hitstop = 0.06;
        P.st = Math.min(100, P.st + 8);
        this.stats.perfect++;
      } else this.useSt(5);
      this.gainQi(pf ? 14 : 6);
      this.addCombo();
      this.stats.parries++;
      this.hud.judge(pf ? '绝·弹' : '弹', pf ? '#ffd257' : '#f4ead2');
      this.shake = Math.max(this.shake, pf ? 0.12 : 0.08);
      this.parryAnim(true);
      if (s.def.fly) s.hurt(99, 'body', {});
      else s.parried(pf);
    } else if (r === 'guard') {
      this.e.clangDull();
      this.fx.sparks(cp, 8, 0xffb050, 3);
      this.useSt(20 * (m.dmg / 12));
      this.hurtFrom(m.dmg * 0.15, s.pos, true);
      this.hud.judge('格', '#aaa');
      this.parryAnim(true);
      if (P.st <= 0) {
        P.broken = 0.8;
        this.hud.judge('破防', '#ff6050');
      }
    } else if (r === 'mikiri') {
      this.e.mikiri();
      this.gainQi(15);
      this.addCombo();
      this.stats.dodges++;
      this.hud.judge('见切', '#ff7a5a');
      this.app.post?.pulse('mikiri');
      this.slowmo = 0.2;
      s.parried(true);
    } else if (r === 'dodged') {
      this.stats.dodges++;
      if (m.resp === 'dodge') this.hud.judge('闪', '#f4ead2');
    } else if (r === 'leap' || r === 'leapP') {
      this.stats.jumps++;
      this.gainQi(6);
      this.hud.judge('跃', '#7fdcec');
    } else {
      if (!facing) this.hud.judge('背后！', '#ff8a6a');
      this.hurtFrom(m.dmg, s.pos, false);
    }
  }
  hurtFrom(raw, pos, chip) {
    const B = this.boss;
    const keep = B.pos;
    B.pos = pos; // 基类按头目方位算击退
    this.hurt(raw * (this.lv.dmgMul || 1), chip);
    B.pos = keep;
    if (!chip) this.hud.hurtDir(pos, this);
  }
  hurt(raw, chip) {
    const h = this.p.hp;
    super.hurt(raw, chip);
    this.stats.taken += Math.max(0, h - this.p.hp);
  }
  gainQi(v) {
    this.p.qi = Math.min(100, this.p.qi + v * this.qiMul);
  }

  // ---------- 敌方飞矢 ----------
  aimPoint(mob, o) {
    const P = this.p;
    const lead = this.lv.lead ?? 0.4 + 0.18 * (this.lv.tier || 1);
    const d = Math.hypot(mob.pos.x - P.pos.x, mob.pos.z - P.pos.z);
    const t = d / 26;
    return o.set(P.pos.x + P.vel.x * t * lead, P.pos.y + 1.25, P.pos.z + P.vel.z * t * lead);
  }
  fireArrow(mob, from, o = {}) {
    const P = this.p;
    const pos = from ? from.clone() : V(mob.pos.x + Math.sin(mob.yaw) * 0.6, mob.pos.y + 1.34 * mob.scale, mob.pos.z + Math.cos(mob.yaw) * 0.6);
    const at = mob ? this.aimPoint(mob, tB).clone() : tB.set(P.pos.x, P.pos.y + 1.25, P.pos.z).clone();
    const sp = o.speed || this.lv.arrowSpeed || 25;
    const vel = at.sub(pos).normalize().multiplyScalar(sp);
    const g = new THREE.Group();
    const col = o.col || 0xff6a4a;
    if (o.orb) {
      g.add(new THREE.Mesh(ORB(), new THREE.MeshBasicMaterial({ color: 0xffe8d8 })), glowSp(col, 0.95, 0.75));
    } else {
      g.add(new THREE.Mesh(ARROW(), new THREE.MeshBasicMaterial({ color: 0xffe0c0 })), glowSp(col, 0.5, 0.7));
      const tr = new THREE.Mesh(TRACER(), addM(col, 0.55));
      tr.scale.set(1, 1, 1.6);
      g.add(tr);
    }
    g.position.copy(pos);
    this.scene.add(g);
    this.arrows.push({ g, pos, vel, src: mob, state: 'fly', life: 3.5, orb: !!o.orb, dmg: o.dmg || (mob ? mob.def.dmg : 9), near: false });
    if (mob) mob.flinch = 0.4;
    this.sfxAt(pos, (e, d) => {
      if (o.orb) e.tone(e.T, 'sine', 660, 0.12, 0.3, d, 440);
      else {
        e.tone(e.T, 'triangle', 260, 0.35, 0.16, d, 130);
        e.nz(e.T, 'bandpass', 1500, 1.5, 0.3, 0.18, d, 3500);
      }
    });
  }
  updateArrows(dt, b) {
    const P = this.p;
    const good = this.D.good / this.c.bd;
    for (const a of this.arrows) {
      if (a.dead) continue;
      a.life -= dt;
      if (a.life <= 0) {
        a.dead = true;
        continue;
      }
      if (a.state === 'touch') {
        // 贴脸后留一小段时间等弹反输入
        const hit = P.parries.find((x) => !x.used && Math.abs(x.b - a.cb) <= good * 1.15);
        if (hit && this.facing(a.pos)) {
          hit.used = true;
          this.reflect(a, Math.abs(hit.b - a.cb) * this.c.bd <= this.D.perfect * 1.3);
        } else if (P.guard && this.facing(a.pos)) {
          this.e.clangDull();
          this.fx.sparks(a.pos, 8, 0xffb050, 3);
          this.useSt(14);
          this.hurtFrom(a.dmg * 0.12, a.pos, true);
          this.parryAnim(true);
          a.dead = true;
        } else if (b > a.cb + good * 0.55) {
          a.dead = true;
          this.fx.sparks(a.pos, 8, 0xff5a40, 3);
          this.hurtFrom(a.dmg, tA.copy(a.pos).addScaledVector(a.vel, -0.2), false);
        }
        continue;
      }
      const L = a.vel.length() * dt;
      const d = tA.copy(a.vel).normalize();
      if (a.state === 'fly') {
        const ts = this.traceSolid(a.pos, d, L);
        // 与玩家胶囊体的最近距离
        const t = clamp((P.pos.x - a.pos.x) * d.x + (P.pos.z - a.pos.z) * d.z, 0, L);
        const px = a.pos.x + d.x * t;
        const py = a.pos.y + d.y * t;
        const pz = a.pos.z + d.z * t;
        const dd = Math.hypot(px - P.pos.x, pz - P.pos.z);
        if ((ts < 0 || t <= ts) && !P.dead && !a.near && dd < 0.42 && py > P.pos.y && py < P.pos.y + 1.85) {
          a.near = true;
          if (P.dodgeT > 0) {
            this.hud.judge('闪', '#f4ead2');
            this.gainQi(4);
            this.stats.dodges++;
          } else {
            a.state = 'touch';
            a.cb = b;
            a.pos.set(px, py, pz);
            continue;
          }
        }
        if (ts >= 0) {
          a.dead = true;
          this.fx.sparks(tB.copy(a.pos).addScaledVector(d, ts), 5, 0xc8b090, 2);
          continue;
        }
      } else {
        // 弹回去的箭：沿准星飞出，谁挡着谁挨
        const h = this.trace(a.pos, d, L, 0.14, null);
        if (h) {
          const pt = tB.copy(a.pos).addScaledVector(d, h.t);
          if (h.kind === 'mob' || h.kind === 'boss' || h.kind === 'prop' || h.kind === 'bomb')
            this.applyHit(h, { id: 'reflect', dmg: a.pf ? 70 : 42, head: 2, post: 8, dir: d.clone(), beat: a.pf ? 'perfect' : 'good', breaks: a.pf }, pt.clone(), 0);
          else this.fx.sparks(pt, 6, 0xffd080, 3);
          a.dead = true;
          continue;
        }
      }
      a.pos.addScaledVector(a.vel, dt);
      a.g.position.copy(a.pos);
      a.g.lookAt(tB.copy(a.pos).add(a.vel));
    }
    for (let i = this.arrows.length - 1; i >= 0; i--)
      if (this.arrows[i].dead) {
        this.scene.remove(this.arrows[i].g);
        this.arrows[i].g.traverse((o) => o.material && o.material.dispose());
        this.arrows.splice(i, 1);
      }
  }
  facing(p) {
    const P = this.p;
    const dx = p.x - P.pos.x;
    const dz = p.z - P.pos.z;
    const d = Math.hypot(dx, dz);
    return d < 0.05 || (-dx * Math.sin(P.yaw) - dz * Math.cos(P.yaw)) / d > -0.1;
  }
  reflect(a, pf) {
    const P = this.p;
    a.state = 'back';
    a.pf = pf;
    this.aimDir(a.vel).multiplyScalar(pf ? 60 : 40);
    this.eye(a.pos).addScaledVector(tB.copy(a.vel).normalize(), 0.6);
    a.life = 1.5;
    this.e.clang(pf);
    this.fx.sparks(this.clashPoint(tC), pf ? 26 : 14, 0xffd36a, 6);
    this.hud.judge(pf ? '绝·返矢' : '返矢', pf ? '#ffd257' : '#f4ead2');
    this.stats.parries++;
    this.stats.reflects++;
    if (pf) {
      this.stats.perfect++;
      this.app.post?.pulse('perfect');
    }
    this.gainQi(pf ? 12 : 6);
    this.addCombo();
    this.parryAnim(true);
    this.shake = Math.max(this.shake, 0.08);
  }
  // ---------- 炸弹 ----------
  throwBomb(mob) {
    const P = this.p;
    const T = 2.2 * this.c.bd;
    const from = V(mob.pos.x + Math.sin(mob.yaw) * 0.3, mob.pos.y + 2.05, mob.pos.z + Math.cos(mob.yaw) * 0.3);
    const to = V(P.pos.x + P.vel.x * T * 0.35, P.pos.y, P.pos.z + P.vel.z * T * 0.35);
    this.lobBomb(from, to, T, { r: 2.7, hurt: mob.def.dmg, dmg: 90, by: 'mob' });
  }
  lobBomb(from, to, T, o) {
    const g = bombMesh();
    g.position.copy(from);
    this.scene.add(g);
    const G = 11;
    const vel = V((to.x - from.x) / T, (to.y + 0.1 - from.y + 0.5 * G * T * T) / T, (to.z - from.z) / T);
    let ring = null;
    if (o.by === 'mob') {
      ring = new THREE.Mesh(new THREE.RingGeometry(0.93, 1, 48).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xff4a30, transparent: true, opacity: 0.6, depthWrite: false, side: THREE.DoubleSide }));
      ring.position.set(to.x, to.y + 0.06, to.z);
      ring.scale.setScalar(o.r);
      this.scene.add(ring);
    }
    this.bombs.push({ g, pos: from.clone(), vel, G, T, t: 0, to: to.clone(), o, ring });
    this.sfxAt(from, (e, d) => e.nz(e.T, 'bandpass', 600, 1, 0.3, 0.3, d, 1400));
  }
  updateBombs(dt) {
    for (const q of this.bombs) {
      if (q.dead) continue;
      q.t += dt;
      q.vel.y -= q.G * dt;
      q.pos.addScaledVector(q.vel, dt);
      q.g.position.copy(q.pos);
      q.g.rotation.x += dt * 7;
      q.g.userData.fuse.scale.setScalar(0.25 + Math.random() * 0.2);
      if (q.ring) q.ring.material.opacity = 0.35 + 0.35 * Math.abs(Math.sin(q.t * 12));
      const gy = this.groundAt(q.pos.x, q.pos.z, q.pos.y + 0.3);
      let boom = q.t >= q.T + 0.02 || (q.vel.y < 0 && q.pos.y <= gy + 0.15);
      if (!boom && q.o.by === 'me') {
        const L = q.vel.length() * dt + 0.1;
        const h = this.trace(q.pos, tA.copy(q.vel).normalize(), L, 0.15, null);
        boom = h && (h.kind === 'mob' || h.kind === 'boss' || h.kind === 'solid') && q.t > 0.08;
      }
      if (boom) {
        q.dead = true;
        this.explode(q.pos, q.o);
      }
    }
    for (let i = this.bombs.length - 1; i >= 0; i--)
      if (this.bombs[i].dead) {
        const q = this.bombs[i];
        this.scene.remove(q.g);
        q.g.userData.fuse.material.dispose();
        q.g.userData.shell.material.dispose();
        if (q.ring) {
          this.scene.remove(q.ring);
          q.ring.geometry.dispose();
          q.ring.material.dispose();
        }
        this.bombs.splice(i, 1);
      }
  }
  explode(p, o) {
    const at = p.clone();
    const r = o.r || 2.6;
    this.fx.sparks(at, 40, 0xffa040, 9, 0.12);
    this.fx.glow(at, 0xffc070, r * 1.9, 0.22);
    this.fx.glow(at, 0xff7030, r * 1.3, 0.4);
    this.fx.shock(tA.set(at.x, Math.max(0.08, this.groundAt(at.x, at.z, at.y + 1) + 0.08), at.z), 0xffb060, r * 1.15, 0.5);
    this.fx.puff(at, 14, 0x55504a, 1.1, 2.6);
    this.sfxAt(at, (e, d) => {
      e.nz(e.T, 'lowpass', 1400, 0.7, 1.1, 0.5, d, 90);
      e.tone(e.T, 'sine', 95, 1.0, 0.5, d, 28);
    });
    const P = this.p;
    const pd = Math.hypot(at.x - P.pos.x, at.y - (P.pos.y + 0.9), at.z - P.pos.z);
    this.shake = Math.max(this.shake, clamp(0.5 - pd * 0.035, 0.05, 0.5));
    if (o.hurt && pd < r && !P.dead) {
      if (P.dodgeT > 0) this.hud.judge('闪', '#f4ead2');
      else this.hurtFrom(o.hurt * (P.guard ? 0.5 : 1) * (1 - (pd / r) * 0.45), at, false);
    }
    for (const m of [...this.mobs]) {
      if (!m.alive) continue;
      const d = m.chest(tB).distanceTo(at);
      if (d < r + 0.4) {
        if (m.sh > 0) m.sh = 0;
        const dir = tC.subVectors(tB, at).setY(0).normalize().clone();
        this.number(m.chest(V()), o.dmg * (1 - (d / r) * 0.4), 'body', false);
        m.hurt(o.dmg * (1 - (d / r) * 0.4), 'body', { dir, kick: 1.6, boom: true });
      }
    }
    if (this.boss.alive && this.boss.chestPos(tB).distanceTo(at) < r + 0.5) this.boss.damage(o.dmg * 0.7, 6 * this.D.post);
    for (const t of this.targets) if (t.alive && t.kind !== 'shard' && t.kind !== 'bell' && t.pos.distanceTo(at) < r) t.onHit('prop', { point: t.pos, boom: true });
    for (const q of this.bombs) if (!q.dead && q.pos.distanceTo(at) < r && q.pos !== p) q.t = Math.max(q.t, q.T - 0.08);
  }

  // ---------- 兵器 ----------
  get w() {
    return WEAPONS[this.wid];
  }
  get wst() {
    return this.ws[this.wid];
  }
  equip(i, quiet) {
    const id = this.slots[i];
    if (!id || id === this.wid) return;
    const old = this.ws[this.wid];
    if (old) {
      old.charge = 0;
      old.charging = false;
      old.reloadT = 0;
    }
    this.lastSlot = this.cur;
    this.cur = i;
    this.wid = id;
    this.swapT = quiet ? 0 : 0.26;
    this.pend = null;
    this.vmAnim = null;
    this.ars.show(id);
    const v = this.ars.vms[id];
    v.up = 0;
    this.vmUp = 0;
    if (v.blade) this.vm = v.vm;
    if (!quiet) {
      this.e.nz(this.e.T, 'bandpass', 2400, 2, 0.16, 0.12, this.e.sfx, 4200);
      this.hud.weaponName(WEAPONS[id].name);
    }
    if (WEAPONS[id].mag && this.ws[id].ammo <= 0) this.onReload();
  }
  onSlot(i) {
    if (this.p.dead || this.over || this.talking) return;
    if (this.slots[i]) this.equip(i);
  }
  onWheel(d) {
    if (this.p.dead || this.over || this.talking) return;
    const n = this.slots.length;
    for (let k = 1; k <= n; k++) {
      const i = (this.cur + d * k + n * 4) % n;
      if (this.slots[i]) return this.equip(i);
    }
  }
  onReload() {
    const st = this.wst;
    const w = this.w;
    if (!w || !w.mag || st.reloadT > 0 || st.ammo >= st.mag || this.p.dead || this.over) return;
    st.reloadT = st.reloadMax = w.reload * (1 - st.lv * 0.08);
    this.e.nz(this.e.T, 'bandpass', 900, 2, 0.22, 0.08, this.e.sfx);
    this.e.tone(this.e.T + 0.05, 'square', 320, 0.05, 0.04, this.e.sfx, 200);
  }
  parryAnim(hit) {
    const v = this.ars.vms[this.wid];
    if (v.blade) this.vmPlay(hit ? 'parryHit' : 'parryFlick');
    else {
      v.flick = 1;
      if (hit) v.par = 1;
    }
  }
  onParry(ms) {
    const P = this.p;
    if (P.dead || this.over || this.talking || P.healT > 0 || P.broken > 0) return;
    const now = performance.now() / 1000;
    if (now - P.lastParry < 0.16) return;
    P.lastParry = now;
    P.parries.push({ b: this.c.at(ms), used: false });
    const st = this.wst;
    st.charging = false;
    st.charge = 0;
    if (!this.vmAnim || this.vmAnim.name.startsWith('parry')) this.parryAnim(false);
  }
  onAttack(ms) {
    if (this.talking) return;
    this.atkHeld = true;
    this.tryFire(ms, true);
  }
  onAttackUp(ms) {
    this.atkHeld = false;
    const st = this.wst;
    if (st && st.charging) {
      st.charging = false;
      if (this.canAct()) this.shoot(this.w, st, ms, st.charge);
      st.charge = 0;
    }
  }
  tryFire(ms, press) {
    const P = this.p;
    if (!this.canAct() || this.over) return;
    const w = this.w;
    const st = this.wst;
    if (st.cd > 0 || this.swapT > 0 || P.dodgeT > 0) {
      if (press) this.buf = { t: this.now + 0.14, ms };
      return;
    }
    if (w.slot === 'm') return this.melee(w, st, ms);
    if (w.mag && st.ammo <= 0) {
      if (press && st.reloadT <= 0) this.onReload();
      return;
    }
    if (st.reloadT > 0) st.reloadT = 0; // 弹匣没空时可以打断换弹
    if (w.charge) {
      if (!st.charging) {
        st.charging = true;
        st.charge = 0;
        this.e.nz(this.e.T, 'bandpass', 500, 3, 0.14, 0.5, this.e.sfx, 1100);
      }
      return;
    }
    this.shoot(w, st, ms);
  }
  judgeShot(ms) {
    return this.judgeAt(this.c.at(ms ?? performance.now()));
  }
  shoot(w, st, ms, charge = 1) {
    const j = this.judgeShot(ms);
    const on = j.g !== 'miss';
    st.cd = w.cd;
    if (w.mag) st.ammo--;
    this.stats.shots++;
    if (on) this.stats.beatShots++;
    const mul = st.mul * (j.g === 'perfect' ? 1.35 : on ? 1.2 : 1);
    weaponSfx(this.e, w.id, on);
    this.ars.fired(w.id);
    const from = this.eye(V());
    const sp = this.spreadOf(w, st, charge);
    const base = { id: w.id, w, head: w.head, beat: j.g, post: w.post, breaks: false };
    if (w.id === 'qin') {
      this.e.pluck(this.e.T, this.song.root + 12 + this.stage.song.mode[Math.floor(Math.random() * 5)], on ? 0.7 : 0.25, 'qin', { dest: this.e.sfx });
      this.spawnShot({ ...base, kind: 'wave', dir: this.aimDir(V()), dmg: w.dmg * st.mul * (on ? w.onBeat * (j.g === 'perfect' ? 1.15 : 1) : 0.8), speed: w.speed, r: on ? w.wide : 0.35, pierce: on ? w.pierce : 0, life: on ? 1.1 : 0.45, big: on }, from);
      if (on) this.hud.judge(j.g === 'perfect' ? '绝' : '合', '#9ff0ff');
      this.kick(0.004, 0);
    } else if (w.hitscan) {
      this.hitscan({ ...base, dir: this.aimDir(V(), (Math.random() - 0.5) * sp, (Math.random() - 0.5) * sp), dmg: w.dmg * mul, breaks: true }, from);
      this.kick(0.055, 0.012);
      this.shake = Math.max(this.shake, 0.2);
      this.fovKick = 5;
    } else if (w.pellets) {
      const grp = { n: 0 };
      for (let i = 0; i < w.pellets; i++) {
        const a = (i / w.pellets) * TAU + Math.random() * 0.6;
        const r = sp * (i === 0 ? 0.1 : 0.35 + Math.random() * 0.65);
        this.spawnShot({ ...base, kind: 'needle', dir: this.aimDir(V(), Math.cos(a) * r, Math.sin(a) * r), dmg: w.dmg * mul, speed: w.speed, r: 0.03, life: 0.6, fall: w.fall, grp, from0: from.clone() }, from);
      }
      this.kick(0.035, 0.01);
      this.shake = Math.max(this.shake, 0.14);
    } else if (w.id === 'gong') {
      const full = charge >= 1;
      const c = ease(clamp(charge, 0.12, 1));
      this.spawnShot({ ...base, kind: 'arrow', dir: this.aimDir(V(), (Math.random() - 0.5) * sp, (Math.random() - 0.5) * sp), dmg: lerp(w.dmg, w.full, c) * mul, speed: lerp(w.speed, w.fullSpeed, c), grav: w.grav, r: 0.05, life: 2.2, pierce: full ? w.pierce : 0, breaks: full, big: full }, from);
      this.kick(0.012, 0.004);
      this.fovKick = full ? 3 : 1;
    } else {
      const boom = st.fire > 0;
      if (boom) st.fire--;
      this.spawnShot({ ...base, kind: w.id === 'nu' ? 'bolt' : 'knife', dir: this.aimDir(V(), (Math.random() - 0.5) * 2 * sp, (Math.random() - 0.5) * 2 * sp), dmg: w.dmg * mul, speed: w.speed, grav: w.grav, r: w.id === 'nu' ? 0.035 : 0.055, life: 1.6, boom }, from);
      this.kick(w.id === 'nu' ? 0.0065 : 0.005, w.id === 'nu' ? 0.006 : 0.002);
    }
    if (w.bloom) st.bloom = Math.min(w.bloomMax, st.bloom + w.bloom);
    if (w.mag && st.ammo <= 0) st.auto = this.now + 0.25;
  }
  spreadOf(w, st, charge = 1) {
    const P = this.p;
    const mv = Math.min(1, Math.hypot(P.vel.x, P.vel.z) / 6);
    let s = w.spread + (st.bloom || 0);
    if (w.charge) s = lerp(w.spread, 0.001, ease(clamp(charge, 0, 1)));
    if (w.id === 'nu') s += mv * 0.006;
    if (w.id === 'chong') s += mv * 0.012;
    if (!P.ground && w.id !== 'feidao' && w.id !== 'qin') s += 0.012;
    return s;
  }
  kick(p, y) {
    this.p.kick.x += p;
    this.p.kick.y += (Math.random() - 0.5) * 2 * y;
  }
  spawnShot(s, from) {
    s.pos = from.clone().addScaledVector(s.dir, 0.25);
    s.vel = s.dir.clone().multiplyScalar(s.speed);
    s.life ||= 1.5;
    s.skip = new Set();
    s.left = s.pierce || 0;
    s.dist = 0;
    const g = new THREE.Group();
    const col = s.beat !== 'miss' ? 0xffd890 : 0xdfe8f0;
    if (s.kind === 'wave') {
      const m = new THREE.Mesh(WAVE(), addM(s.big ? 0x9ff4ff : 0x7ab8c0, s.big ? 0.95 : 0.4));
      m.scale.setScalar(s.r / 0.75);
      g.add(m, glowSp(0x6fe8f8, s.big ? 1.6 : 0.6, 0.4));
    } else {
      const len = { knife: 0.26, bolt: 0.3, needle: 0.22, arrow: 0.7 }[s.kind];
      const m = new THREE.Mesh(s.kind === 'knife' ? KNIFE() : ARROW(), new THREE.MeshBasicMaterial({ color: s.kind === 'knife' ? 0xf4f8ff : 0xfff0d0 }));
      m.scale.z = len / 0.5;
      g.add(m);
      const tr = new THREE.Mesh(TRACER(), addM(s.big ? 0xfff0b0 : s.boom ? 0xff8a40 : col, s.kind === 'needle' ? 0.35 : 0.6));
      tr.scale.set(s.kind === 'needle' ? 0.6 : s.big ? 1.8 : 1, s.kind === 'needle' ? 0.6 : s.big ? 1.8 : 1, { knife: 1.1, bolt: 1.5, needle: 1.1, arrow: s.big ? 3.4 : 2 }[s.kind]);
      g.add(tr);
      if (s.boom || s.big) g.add(glowSp(s.boom ? 0xff8a40 : 0xffe0a0, 0.6, 0.8));
    }
    s.g = g;
    // 弹道从眼睛走（指哪打哪），画面上从兵器处飞出并汇到弹道上
    this.ars.muzzle(tD, this.camera);
    s.off = tD.clone().sub(s.pos);
    g.position.copy(tD);
    this.scene.add(g);
    this.shots.push(s);
  }
  updateShots(dt) {
    for (const s of this.shots) {
      if (s.dead) continue;
      s.life -= dt;
      if (s.life <= 0) {
        s.dead = true;
        continue;
      }
      if (s.grav) s.vel.y -= s.grav * dt;
      const sp = s.vel.length();
      let L = sp * dt;
      const d = tA.copy(s.vel).multiplyScalar(1 / sp).clone();
      let guard = 0;
      while (L > 0 && guard++ < 6) {
        const h = this.trace(s.pos, d, L, s.r, s.skip);
        if (!h) {
          s.pos.addScaledVector(d, L);
          s.dist += L;
          break;
        }
        const pt = V().copy(s.pos).addScaledVector(d, h.t);
        s.dist += h.t;
        if (h.kind === 'solid') {
          if (s.kind === 'wave') {
            s.dead = true;
            break;
          }
          this.fx.sparks(pt, s.kind === 'needle' ? 3 : 7, 0xe0c8a0, 3);
          if (Math.random() < 0.5) this.sfxAt(pt, (e, ds) => e.tone(e.T, 'sine', 1900 + Math.random() * 900, 0.05, 0.05, ds));
          if (s.boom) this.explode(pt, { r: 2.4, dmg: 45 });
          s.dead = true;
          break;
        }
        s.pos.copy(pt);
        s.dir = d;
        const stop = this.applyHit(h, s, pt, s.dist);
        if (s.boom) {
          this.explode(pt, { r: 2.4, dmg: 45 });
          s.dead = true;
          break;
        }
        s.skip.add(h.ent);
        if (stop || s.left-- <= 0) {
          s.dead = true;
          break;
        }
        L -= h.t;
      }
      if (s.dead) continue;
      s.off.multiplyScalar(Math.exp(-dt * 11));
      s.g.position.copy(s.pos).add(s.off);
      s.g.lookAt(tB.copy(s.g.position).add(s.vel));
      if (s.kind === 'wave') s.g.children[0].material.opacity = Math.min(0.95, s.life * 2.5) * (s.big ? 1 : 0.45);
    }
    for (let i = this.shots.length - 1; i >= 0; i--)
      if (this.shots[i].dead) {
        const s = this.shots[i];
        this.scene.remove(s.g);
        s.g.traverse((o) => o.material && o.material.dispose());
        this.shots.splice(i, 1);
      }
  }
  hitscan(s, from) {
    s.skip = new Set();
    this.ars.muzzle(tD, this.camera);
    const mz = tD.clone();
    let o = from.clone();
    let end = from.clone().addScaledVector(s.dir, 90);
    let left = 1;
    for (let k = 0; k < 4; k++) {
      const h = this.trace(o, s.dir, 90, 0.02, s.skip);
      if (!h) break;
      const pt = V().copy(o).addScaledVector(s.dir, h.t);
      if (h.kind === 'solid') {
        end = pt;
        this.fx.sparks(pt, 16, 0xffc070, 5);
        this.fx.puff(pt, 5, undefined, 0.4, 1);
        break;
      }
      const stop = this.applyHit(h, s, pt, h.t);
      s.skip.add(h.ent);
      if (stop || left-- <= 0) {
        end = pt;
        break;
      }
    }
    // 弹道光痕与硝烟
    const L = mz.distanceTo(end);
    const m = new THREE.Mesh(TRACER(), addM(0xfff0c0, 0.9));
    m.position.copy(end);
    m.scale.set(1.4, 1.4, L);
    m.lookAt(tB.copy(end).add(tC.subVectors(end, mz)));
    this.scene.add(m);
    this.smokes.push({ m, t: 0, d: 0.16 });
    this.fx.glow(mz, 0xffd080, 0.9, 0.09);
    this.fx.sparks(mz, 12, 0xffb050, 5);
    this.fx.puff(mz, 6, 0xb8b4ac, 0.35, 0.8);
  }
  comboMul() {
    return 1 + Math.min(this.p.combo, 25) * 0.012;
  }
  number(p, v, zone, killed, beat) {
    this.nums.push({ p, t: 0, s: String(Math.round(v)), c: zone === 'head' ? '#ff6a4a' : zone === 'weak' ? '#ffd257' : beat ? '#ffe6a8' : '#f4eee0', k: zone === 'head' || zone === 'weak' ? 1.35 : 0.9, x: (Math.random() - 0.5) * 26 });
    if (this.nums.length > 28) this.nums.shift();
  }
  // 命中结算；返回 true 表示弹丸到此为止
  applyHit(h, s, pt, dist) {
    const ent = h.ent;
    const zone = h.zone;
    if (h.kind === 'arrow') {
      ent.dead = true;
      this.fx.sparks(ent.pos, 12, 0xffd080, 4);
      this.e.clang(false);
      this.hud.judge('击落', '#ffe0a0');
      this.gainQi(4);
      return s.kind !== 'wave';
    }
    if (h.kind === 'bomb') {
      ent.dead = true;
      this.hud.judge('引爆', '#ffb060');
      this.stats.shotHits++;
      this.explode(ent.pos, { ...ent.o, hurt: ent.o.hurt ? ent.o.hurt * 0.6 : 0, dmg: 95 });
      return true;
    }
    if (h.kind === 'prop') {
      this.countHit(s, zone === 'head');
      this.hud.hit(zone === 'head');
      ent.onHit(zone, { point: pt, shot: s });
      return s.kind !== 'wave';
    }
    let dmg = s.dmg * this.comboMul();
    if (s.w && s.w.fall) dmg *= clamp(1 - (dist - s.w.fall[0]) / (s.w.fall[1] - s.w.fall[0]), 0.22, 1);
    if (h.kind === 'mob') {
      if (zone === 'shield') {
        if (s.breaks) {
          ent.sh = 0;
          ent.guardUp = false;
          this.fx.sparks(pt, 30, 0xd8a060, 6);
          this.e.broken();
          this.hud.judge('破盾', '#ffd257');
          ent.stun(2);
          if (!s.pierce && s.id !== 'gong' && s.id !== 'chong') return true;
          this.countHit(s, false);
          this.strikeMob(ent, dmg * 0.6, 'body', s, pt);
          return false;
        }
        this.fx.sparks(pt, 8, 0xffd080, 4);
        this.e.clangDull();
        ent.flinch = 0.3;
        if (this.now > (this.shT || 0)) {
          this.shT = this.now + 1.4;
          this.hud.judge('盾挡', '#9a9a9a');
        }
        return true;
      }
      if (zone === 'bomb') {
        ent.model.bomb.visible = false;
        ent.rearm = this.b + 6;
        this.countHit(s, false);
        this.hud.judge('引爆', '#ffb060');
        this.explode(pt, { r: 3.1, dmg: 120, hurt: 14 });
        return true;
      }
      this.countHit(s, zone === 'head');
      if (zone === 'head') dmg *= s.head * this.headMul;
      if (ent.state === 'stun') dmg *= 1.35;
      if (ent.alert < 1) dmg *= zone === 'head' || s.melee ? 6 : 2.2; // 潜行一击
      this.strikeMob(ent, dmg, zone, s, pt);
      return false;
    }
    // 头目
    const B = this.boss;
    this.countHit(s, zone !== 'body');
    if (B.state === 'stagger' && (zone !== 'body' || s.melee)) {
      this.deathblow();
      return true;
    }
    if (B.invuln) {
      this.e.clangDull();
      this.fx.sparks(pt, 6, 0xffffff, 3);
      return true;
    }
    if (zone === 'weak') dmg *= 1.9;
    else if (zone === 'head') dmg *= Math.min(2, s.head) * this.headMul;
    else dmg *= 0.75;
    let post = (s.post || 3) * (zone === 'weak' ? 1.5 : zone === 'head' ? 1.2 : 0.8);
    if (zone === 'weak') {
      post += 13;
      B.weakHit();
      this.hud.judge('点穴', '#ffd257');
      this.fx.glow(pt, 0xffd060, 1.5, 0.25);
      this.e.tone(this.e.T, 'sine', 2093, 0.16, 0.5, this.e.sfx);
      this.e.tone(this.e.T, 'sine', 3136, 0.1, 0.4, this.e.sfx);
      this.gainQi(10);
      this.p.hp = Math.min(this.p.maxHp, this.p.hp + 4);
      this.stats.weak = (this.stats.weak || 0) + 1;
    }
    const wd = B.warded;
    B.damage(dmg, post * this.D.post);
    this.number(pt.clone(), wd ? dmg * 0.1 : dmg, wd ? 'body' : zone, false, s.beat !== 'miss');
    this.fx.sparks(pt, wd ? 5 : 8, wd ? 0xa8d8ff : 0xff5a40, 4);
    if (!wd) this.fx.ink(pt, true, 0.5);
    this.hud.hit(zone !== 'body');
    this.e.hit();
    if (zone === 'head') this.headSound();
    this.onHitGain(s, zone);
    return true;
  }
  countHit(s, head) {
    if (s.id === 'reflect' || s.melee || s.free) return;
    if (s.grp) {
      if (s.grp.n++) return;
    } else if (s.counted) return;
    s.counted = true;
    this.stats.shotHits++;
    if (head) this.stats.headShots = (this.stats.headShots || 0) + 1;
  }
  onHitGain(s, zone) {
    const on = s.beat && s.beat !== 'miss';
    const k = s.grp ? 0.25 : s.id === 'nu' ? 0.3 : 1;
    this.gainQi(k * (zone === 'body' ? 2 : 4) * (on ? 1.6 : 1) * (s.melee ? 1.6 : 1));
    if (on && !s.beatShown) {
      s.beatShown = true;
      if (s.grp) {
        if (s.grp.shown) return;
        s.grp.shown = true;
      }
      if (s.id !== 'nu' || Math.random() < 0.3) this.addCombo();
      this.stats.onBeat++;
      if (s.id !== 'qin' && s.id !== 'nu') this.hud.judge(s.beat === 'perfect' ? '绝' : '合', s.beat === 'perfect' ? '#ffd257' : '#f4ead2');
    } else if (zone === 'head' && !s.grp && s.id !== 'nu') this.addCombo();
  }
  headSound() {
    const t = this.e.T;
    this.e.tone(t, 'sine', 1975, 0.14, 0.22, this.e.sfx, 2637);
    this.e.nz(t, 'highpass', 5000, 0.8, 0.18, 0.05, this.e.sfx);
  }
  strikeMob(m, dmg, zone, s, pt) {
    this.number(pt.clone(), dmg, zone, false, s.beat !== 'miss');
    this.fx.ink(pt, false, zone === 'head' ? 0.9 : 0.55);
    this.fx.sparks(pt, zone === 'head' ? 14 : 6, zone === 'head' ? 0xffb080 : 0x8a80a8, 4);
    this.hud.hit(zone === 'head');
    if (!s.grp || !s.grp.snd) {
      if (s.grp) s.grp.snd = true;
      this.e.hit();
      if (zone === 'head') this.headSound();
    }
    this.onHitGain(s, zone);
    const wasAware = m.alert >= 1;
    const k = m.hurt(dmg, zone, { dir: s.dir, kick: s.id === 'lihua' ? 2.2 : s.id === 'dao' ? 1.6 : s.id === 'qin' ? 1.6 : 1, w: s.id, quiet: !wasAware });
    if (zone === 'head') this.stats.heads++;
    return k;
  }
  onKill(m, zone) {
    this.stats.kills++;
    if (m.pat && m.alert < 1) {
      this.stats.silent = (this.stats.silent || 0) + 1;
      this.hud.judge('暗杀', '#b8a8ff');
      this.gainQi(10);
    }
    const now = this.now;
    this.stats.streak = now - (this.lastKill || -9) < 2.6 ? this.stats.streak + 1 : 1;
    this.stats.bestStreak = Math.max(this.stats.bestStreak || 0, this.stats.streak);
    this.lastKill = now;
    this.hud.kill(zone === 'head', this.stats.streak);
    this.gainQi(5);
    // 碎面回气：打得准，就撑得久
    const P = this.p;
    if (!P.dead) P.hp = Math.min(P.maxHp, P.hp + (this.boss.alive ? 8 : zone === 'head' ? 3 : 0));
    this.sfxAt(m.pos, (e, d) => {
      e.nz(e.T, 'lowpass', 1600, 0.7, 0.6, 0.25, d, 200);
      e.tone(e.T, 'sine', 220, 0.3, 0.25, d, 60);
    });
    if (this.stats.streak >= 3) {
      this.addGold(Math.min(6, this.stats.streak));
      this.hud.judge(`${['', '', '双', '三', '四', '五', '六', '七', '八', '九'][Math.min(9, this.stats.streak)]}连斩`, '#ffb060');
    }
  }
  // ---------- 近战：剑随准星 ----------
  melee(w, st, ms) {
    const P = this.p;
    if (P.st < 4) return this.hud.judge('力竭', '#999');
    const j = this.judgeShot(ms);
    st.cd = w.cd * (P.st < 20 ? 1.35 : 1);
    this.useSt(w.st * (j.g === 'miss' ? 1.3 : 0.8) * this.stMul);
    P.lastSlash = this.now;
    this.vmPlay(P.slashAlt ? 'slashB' : 'slashA');
    if (w.id === 'dao') this.vmAnim.slow = 1.75;
    P.slashAlt ^= 1;
    this.e.swing(w.id === 'dao' ? 0.7 : 1 + Math.random() * 0.1);
    this.pend = { t: this.now + (w.id === 'dao' ? 0.13 : 0.055), j, w, st };
  }
  meleeHit({ j, w, st }) {
    const e = this.eye(V());
    const n = w.arc > 0.5 ? 13 : 7;
    const got = new Map();
    const order = [];
    for (let i = 0; i < n; i++) order.push((i % 2 ? 1 : -1) * Math.ceil(i / 2));
    const k = (n - 1) / 2;
    const s = { id: w.id, w, melee: true, dmg: w.dmg * st.mul * (j.g === 'perfect' ? 1.4 : j.g === 'good' ? 1.25 : 1), head: w.head, post: w.post, beat: j.g, breaks: !!w.breaks };
    let cut = 0;
    for (const a of this.arrows) {
      // 一剑斩落飞矢
      if (a.dead || a.state !== 'fly') continue;
      tB.subVectors(a.pos, e);
      const L = tB.length();
      if (L < w.range + 0.8 && tB.multiplyScalar(1 / L).dot(this.aimDir(tC)) > 0.86) {
        a.dead = true;
        cut++;
        this.fx.sparks(a.pos, 14, 0xffe0a0, 5);
      }
    }
    if (cut) {
      this.e.clang(true);
      this.hud.judge('斩矢', '#ffe0a0');
      this.gainQi(5);
    }
    for (const i of order) {
      const d = this.aimDir(V(), (i / k) * w.arc, 0);
      const h = this.trace(e, d, w.range, 0.16, new Set(got.keys()));
      if (!h || h.kind === 'solid' || h.kind === 'arrow' || got.has(h.ent)) continue;
      got.set(h.ent, { h, d, pt: e.clone().addScaledVector(d, h.t), c: Math.abs(i) });
      if (got.size >= w.max) break;
    }
    if (!got.size) {
      if (j.g !== 'miss') this.hud.judge(j.g === 'perfect' ? '绝' : '合', 'rgba(255,240,200,0.45)');
      return;
    }
    this.stats.beatTotal++;
    this.hitstop = w.id === 'dao' ? 0.06 : 0.03;
    this.shake = Math.max(this.shake, w.id === 'dao' ? 0.2 : 0.1);
    for (const { h, d, pt } of got.values()) this.applyHit(h, Object.assign({}, s, { dir: d.setY(0).normalize(), beatShown: false }), pt, h.t);
  }

  // ---------- 内力：兵器技与绝技 ----------
  onQi() {
    const P = this.p;
    if (this.talking || !this.canAct()) return;
    if (this.now - P.lastQi < 0.4) return;
    if (P.qi < 25) return this.hud.judge('内力不足', '#6aa');
    const w = this.w;
    const st = this.wst;
    P.lastQi = this.now;
    P.qi -= 25;
    this.stats.skills = (this.stats.skills || 0) + 1;
    const m = st.mul;
    const eye = this.eye(V());
    this.e.qi();
    this.fovKick = 4;
    this.hud.skill(w.skill);
    const base = { id: 'skill', head: 1.6, beat: 'good', post: 10, free: true };
    switch (w.id) {
      case 'jian':
        this.vmPlay('thrust');
        this.spawnShot({ ...base, kind: 'wave', dir: this.aimDir(V()), dmg: 72 * m, speed: 42, r: 0.62, pierce: 9, life: 0.9, big: true, breaks: true }, eye);
        break;
      case 'dao': {
        this.vmPlay('death');
        const d = this.aimDir(V()).setY(0).normalize();
        this.shake = 0.4;
        this.e.drum(this.e.T, 1, 0.6, this.e.sfx);
        for (let i = 1; i < 5; i++) this.fx.shock(tA.copy(P.pos).addScaledVector(d, i * 1.9).setY(P.pos.y + 0.08), 0xffb060, 1.3 + i * 0.35, 0.35 + i * 0.07);
        for (const q of [...this.mobs]) {
          if (!q.alive || q.def.fly) continue;
          tB.subVectors(q.pos, P.pos);
          const L = tB.length();
          if (L < 9 && (L < 1.6 || tB.multiplyScalar(1 / L).dot(d) > 0.72)) {
            if (q.sh > 0) q.sh = 0;
            this.number(q.chest(V()), 85 * m, 'body');
            if (!q.hurt(85 * m, 'body', { dir: tB.clone().setY(0), kick: 2.4 }) || q.alive) q.stun(2.5);
          }
        }
        if (this.boss.alive && this.distToBoss() < 8) this.boss.damage(90 * m, 16 * this.D.post);
        break;
      }
      case 'feidao':
        this.ars.fired('feidao');
        for (let i = 0; i < 9; i++) this.spawnShot({ ...base, id: 'feidao', kind: 'knife', dir: this.aimDir(V(), (i - 4) * 0.05, 0), dmg: 34 * m, head: 2.2, speed: 52, grav: 2, r: 0.06, life: 1.2 }, eye);
        weaponSfx(this.e, 'feidao', true);
        break;
      case 'nu':
        st.fire = 8;
        st.ammo = Math.max(st.ammo, 8);
        st.reloadT = 0;
        break;
      case 'lihua': {
        weaponSfx(this.e, 'lihua', true);
        this.ars.fired('lihua');
        const grp = { n: 0 };
        for (let i = 0; i < 26; i++) {
          const a = Math.random() * TAU;
          const r = Math.sqrt(Math.random()) * 0.16;
          this.spawnShot({ ...base, id: 'lihua', w: w, kind: 'needle', dir: this.aimDir(V(), Math.cos(a) * r, Math.sin(a) * r), dmg: 13 * m, speed: 72, r: 0.035, life: 0.6, grp }, eye);
        }
        for (const q of this.mobs) if (q.alive && Math.hypot(q.pos.x - P.pos.x, q.pos.z - P.pos.z) < 5) q.stun(2);
        this.kick(0.05, 0.01);
        st.ammo = st.mag;
        break;
      }
      case 'gong':
        this.spawnShot({ ...base, id: 'gong', kind: 'arrow', dir: this.aimDir(V()), dmg: 120 * m, speed: 100, grav: 3, r: 0.07, life: 2, boom: true, big: true, breaks: true }, eye);
        weaponSfx(this.e, 'gong', true);
        this.ars.fired('gong');
        break;
      case 'chong': {
        const d = this.aimDir(V());
        const at = eye.clone().addScaledVector(d, 0.5);
        this.lobBomb(at, V(), 1, { r: 3.6, dmg: 130 * m, by: 'me' });
        const q = this.bombs[this.bombs.length - 1];
        q.vel.copy(d).multiplyScalar(19).add(tB.set(0, 3.2, 0));
        q.T = 2.2;
        break;
      }
      case 'qin':
        this.e.gong(this.e.T, 0.35, 196, this.e.sfx);
        this.ars.fired('qin');
        this.fx.shock(tA.copy(P.pos).setY(P.pos.y + 0.1), 0x9ff0ff, 11, 0.7);
        for (const q of this.mobs) if (q.alive && Math.hypot(q.pos.x - P.pos.x, q.pos.z - P.pos.z) < 11) q.stun(5);
        for (const a of this.arrows) if (a.state === 'fly') a.dead = true;
        break;
    }
  }
  onUlt() {
    if (this.talking) return;
    super.onUlt();
  }
  onHeal() {
    if (!this.talking) super.onHeal();
  }
  onJump(ms) {
    const P = this.p;
    if (this.talking || P.dead || this.over || P.broken > 0 || P.healT > 0) return;
    if (P.ground || P.air < 0.13) {
      if (P.st < 4) return this.hud.judge('力竭', '#999');
      this.useSt(6 * this.stMul);
      P.vy = 6.9;
      P.ground = false;
      P.air = 1;
      P.dj = 1;
      P.jumps.push({ b: this.c.at(ms) });
      this.e.jump();
    } else if (P.dj > 0) {
      // 轻功：空中再踏一步
      if (P.st < 10) return this.hud.judge('力竭', '#999');
      this.useSt(12 * this.stMul);
      P.dj = 0;
      P.vy = 6.6;
      P.jumps.push({ b: this.c.at(ms) });
      this.e.jump();
      this.fx.shock(tA.copy(P.pos), 0xbfe8ff, 0.8, 0.3);
      this.fovKick = 3;
    }
  }
  onDodge(ms) {
    if (this.talking) return;
    const st0 = this.p.st;
    const d0 = this.p.lastDodge;
    super.onDodge(ms);
    if (this.p.lastDodge !== d0) this.p.st = Math.max(0, st0 - 18 * this.stMul);
  }
  toggleLock() {}
  startUlt(b) {
    super.startUlt(b);
    // 剑各寻其主：分给视野里最近的敌人
    this.ult.pick = 0;
  }
  ultTarget(s) {
    if (s.tgt && s.tgt.alive) return s.tgt;
    const P = this.p;
    const d = this.aimDir(tE);
    const list = this.mobs.filter((m) => m.alive).map((m) => {
      const L = Math.hypot(m.pos.x - P.pos.x, m.pos.z - P.pos.z) || 1;
      return [m, L * (1.6 - ((m.pos.x - P.pos.x) * d.x + (m.pos.z - P.pos.z) * d.z) / L)];
    });
    list.sort((a, b) => a[1] - b[1]);
    if (this.boss.alive && (s.i % 2 === 0 || !list.length)) return (s.tgt = this.boss);
    if (!list.length) return null;
    return (s.tgt = list[s.i % Math.min(list.length, 6)][0]);
  }
  updateUlt(dt, b) {
    if (!this.ult) return;
    const P = this.p;
    let alive = 0;
    for (const s of this.ult.swords) {
      if (s.state === 'done') continue;
      alive++;
      const T = s.state === 'wait' && b < s.lb - 0.05 ? null : this.ultTarget(s);
      if (s.state === 'wait') {
        const a = (s.i / 11 - 0.5) * 2.6;
        const cy = Math.cos(P.yaw);
        const sy = Math.sin(P.yaw);
        const lx = Math.sin(a) * 1.7;
        tA.set(P.pos.x + lx * cy + 0.9 * sy, P.pos.y + 2.1 + Math.cos(a) * 0.7, P.pos.z - lx * sy + 0.9 * cy);
        s.g.position.lerp(tA, 1 - Math.exp(-dt * 10));
        s.s = Math.min(1, s.s + dt * 4);
        s.g.scale.setScalar(s.s);
        this.eye(tC).addScaledVector(this.aimDir(tB), 14);
        if (b >= s.lb) {
          s.state = 'fly';
          s.from.copy(s.g.position);
        }
      } else {
        if (T) T === this.boss ? T.chestPos(tC) : T.chest(tC);
        else tC.copy(s.from).addScaledVector(this.aimDir(tB), 16);
        const u = clamp((b - s.lb) / 0.5, 0, 1);
        s.g.position.lerpVectors(s.from, tC, u * u);
        if (u >= 1) {
          s.state = 'done';
          s.g.visible = false;
          if (T && T.alive) {
            if (T === this.boss) T.damage(24, 5 * this.D.post);
            else T.hurt(48, 'body', { dir: tB.subVectors(tC, P.pos).setY(0).normalize().clone() });
            this.number(tC.clone(), T === this.boss ? 24 : 48, 'body', false, true);
            this.fx.sparks(tC, 10, 0x9fe8ff, 5);
            this.hud.hit(false);
            this.e.hit();
          }
        }
      }
      tB.subVectors(tC, s.g.position).normalize();
      s.g.quaternion.setFromUnitVectors(UP, tB);
    }
    if (!alive) {
      for (const s of this.ult.swords) {
        this.scene.remove(s.g);
        s.g.traverse((o) => o.geometry && o.geometry.dispose());
      }
      this.ult.mat.dispose();
      this.ult = null;
    }
  }

  // ---------- 金币 ----------
  initCoins() {
    const g = new THREE.CylinderGeometry(0.075, 0.075, 0.018, 12).rotateX(Math.PI / 2);
    this.coinM = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: 0xf2c04a, metalness: 0.75, roughness: 0.3, emissive: 0x6a4408 }), 140);
    this.coinM.frustumCulled = false;
    this.coinM.count = 0;
    this.coins = [];
    this.scene.add(this.coinM);
  }
  dropCoins(p, val, max = 8) {
    val = Math.max(1, Math.round(val * this.goldMul * (this.lv.goldMul || 1) * (this.replay ? 0.6 : 1)));
    const n = Math.min(max, Math.max(1, Math.round(val / 2)), 140 - this.coins.length);
    if (n <= 0) return this.addGold(val);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const s = 1 + Math.random() * 2.2;
      this.coins.push({ p: p.clone(), v: V(Math.cos(a) * s, 3 + Math.random() * 2.5, Math.sin(a) * s), t: -Math.random() * 0.15, val: Math.floor(val / n) + (i < val % n ? 1 : 0), r: Math.random() * 6 });
    }
  }
  gatherCoins() {
    for (const c of this.coins) c.t = Math.max(c.t, 0.6);
  }
  addGold(v) {
    this.gold += v;
    this.stats.gold = this.gold;
  }
  updateCoins(dt) {
    const P = this.p;
    const q = new THREE.Quaternion();
    const m = new THREE.Matrix4();
    const one = V(1, 1, 1);
    let n = 0;
    for (const c of this.coins) {
      c.t += dt;
      if (c.t < 0.55 || P.dead) {
        c.v.y -= 12 * dt;
        c.p.addScaledVector(c.v, dt);
        const gy = this.groundAt(c.p.x, c.p.z, c.p.y + 0.3);
        const fl = (Number.isFinite(gy) ? gy : -0.65) + 0.08;
        if (c.p.y < fl) {
          c.p.y = fl;
          c.v.y *= -0.35;
          c.v.x *= 0.6;
          c.v.z *= 0.6;
        }
      } else {
        tA.set(P.pos.x, P.pos.y + 1.05, P.pos.z).sub(c.p);
        const d = tA.length();
        const sp = 7 + (c.t - 0.55) * 26;
        if (d < 0.6 || sp * dt > d) {
          c.dead = true;
          this.addGold(c.val);
          if (this.now - (this.coinS || 0) > 0.045) {
            this.coinK = this.now - (this.coinS || 0) < 0.4 ? Math.min(12, (this.coinK || 0) + 1) : 0;
            this.coinS = this.now;
            const t = this.e.T;
            this.e.tone(t, 'sine', 1568 * 2 ** (this.coinK / 24), 0.05, 0.12, this.e.sfx);
            this.e.tone(t + 0.03, 'sine', 2093 * 2 ** (this.coinK / 24), 0.05, 0.16, this.e.sfx);
          }
          continue;
        }
        c.p.addScaledVector(tA, (sp * dt) / d);
      }
      q.setFromAxisAngle(UP, c.t * 9 + c.r);
      m.compose(c.p, q, one);
      this.coinM.setMatrixAt(n++, m);
    }
    this.coins = this.coins.filter((c) => !c.dead);
    this.coinM.count = n;
    this.coinM.instanceMatrix.needsUpdate = true;
  }
  dropMask(m) {
    if (this.masks.length > 10) {
      const o = this.masks.shift();
      this.scene.remove(o.m);
    }
    const k = maskMesh(m.type);
    k.position.set(m.pos.x, m.head, m.pos.z);
    k.rotation.y = m.yaw;
    k.scale.setScalar(m.scale);
    this.scene.add(k);
    this.masks.push({ m: k, v: V((Math.random() - 0.5) * 2, 2.6 + Math.random(), (Math.random() - 0.5) * 2), w: V((Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10, (Math.random() - 0.5) * 10), t: 0 });
  }
  updateMasks(dt) {
    for (const k of this.masks) {
      k.t += dt;
      if (k.rest) {
        if (k.t > 6) k.m.position.y -= dt * 0.1;
        continue;
      }
      k.v.y -= 9 * dt;
      k.v.multiplyScalar(1 - dt * 0.8);
      k.m.position.addScaledVector(k.v, dt);
      k.m.rotation.x += k.w.x * dt;
      k.m.rotation.y += k.w.y * dt;
      k.m.rotation.z += k.w.z * dt;
      const gy = this.groundAt(k.m.position.x, k.m.position.z, k.m.position.y + 0.3);
      if (k.m.position.y < gy + 0.03) {
        k.m.position.y = gy + 0.03;
        k.m.rotation.set(-Math.PI / 2, 0, Math.random() * 6);
        k.rest = true;
      }
      if (k.m.position.y < -3) {
        k.rest = true;
        k.m.visible = false;
      }
    }
    if (this.masks.length && this.masks[0].t > 9) this.scene.remove(this.masks.shift().m);
  }

  // ---------- 护送 / 潜行 / 助阵 ----------
  mobTarget(m) {
    return this.lv.target ? this.lv.target(this, m) : null;
  }
  hitTarget(m, dmg) {
    this.lv.onHitTarget?.(this, m, dmg);
  }
  failLevel(why) {
    if (this.over) return;
    this.over = 'dead';
    this.failText = why;
    this.overT = 0;
    this.fightOn = false;
    for (const m of this.mobs) m.dropMoves();
    this.hud.big('败', 'dead', 2400);
    this.e.gong(this.e.T, 0.5, 60, this.e.sfx);
    this.e.fadeMusic(0, 2);
  }
  // 巡逻：沿路线走走停停；看见、听见玩家则起疑，疑心满了就惊动
  patrolStep(m, dt, dist) {
    const P = this.p;
    const pts = m.pat;
    m.path ||= 0;
    const t = pts[m.path % pts.length];
    const dx = t[0] - m.pos.x;
    const dz = t[1] - m.pos.z;
    const d = Math.hypot(dx, dz);
    let want = null;
    let v = 0;
    m.rest = Math.max(0, (m.rest || 0) - dt);
    const rel = Math.atan2(P.pos.x - m.pos.x, P.pos.z - m.pos.z);
    if (!P.dead && this.fightOn) {
      const off = Math.abs(Math.atan2(Math.sin(rel - m.yaw), Math.cos(rel - m.yaw)));
      let see = 0;
      if (dist < 7.6 && off < 0.58 && this.los(m.chest(tA).setY(m.pos.y + 1.5), tB.set(P.pos.x, P.pos.y + (P.sneak ? 0.95 : 1.4), P.pos.z))) see = (P.sneak ? 0.75 : 1.5) * (1.7 - dist / 7.6);
      const run = Math.hypot(P.vel.x, P.vel.z);
      if (dist < 1.6) see = Math.max(see, 0.8);
      else if (!P.sneak && run > 4 && dist < 5) {
        see = Math.max(see, 0.45);
        want = rel;
      }
      m.sus = clamp(m.sus + (see ? see * dt : -0.35 * dt), 0, 1);
      if (see && m.sus > 0.12) want = rel;
      if (m.sus > 0.12 && !m.hush) {
        m.hush = true;
        m.say('？', '#ffd070');
        this.sfxAt(m.pos, (e, ds) => e.tone(e.T, 'triangle', 520, 0.14, 0.2, ds, 700));
      } else if (m.sus <= 0) m.hush = false;
      if (m.sus >= 1) {
        this.onAlarm(m, false);
        return [0, 0, 0];
      }
    }
    if (want === null && !m.rest) {
      if (d < 0.35) {
        m.path++;
        m.rest = 0.7 + Math.random() * 1.1;
      } else {
        want = Math.atan2(dx, dz);
        const o = Math.abs(Math.atan2(Math.sin(want - m.yaw), Math.cos(want - m.yaw)));
        v = o < 0.6 ? 1.55 : 0;
      }
    }
    if (want !== null) {
      const o = Math.atan2(Math.sin(want - m.yaw), Math.cos(want - m.yaw));
      m.yaw += clamp(o, -2.4 * dt, 2.4 * dt);
    }
    return [Math.sin(m.yaw) * v, Math.cos(m.yaw) * v, 0];
  }
  wake(m) {
    m.alert = 1;
    m.sus = 1;
    if (m.state === 'patrol' || m.state === 'spawn') m.state = 'move';
    m.nextAtk = this.b + 1 + Math.random() * 2;
  }
  onAlarm(m) {
    if (m.alert >= 1) return;
    m.say('！', '#ff4a32');
    this.stats.alarms++;
    this.alarmed = true;
    this.e.gong(this.e.T, 0.4, 240, this.e.sfx);
    this.hud.judge('惊动了！', '#ff6a4a');
    this.c.level = Math.max(this.c.level, 1);
    for (const q of this.mobs) if (q.alive && (q === m || Math.hypot(q.pos.x - m.pos.x, q.pos.z - m.pos.z) < 9)) this.wake(q);
    if (this.stats.alarms <= 3) this.spawnGroup([['dao', 1], ['gong', 1]], { far: true });
  }
  choose(k, v) {
    this.picked = this.picked || {};
    if ((this.save.choice || {})[k]) return;
    this.picked[k] = v;
    if (v === 'break') {
      this.addGold(200);
      this.hud.judge('+200 金', '#ffd257');
    }
  }
  // 同门助阵：先来一记重击，随后每几拍出一手
  assist(k) {
    const a = this.allies[this.allies.length - 1];
    a.k = k;
    a.next = this.b + 4;
    this.e.gong(this.e.T, 0.4, { lin: 196, xiao: 98, liu: 294 }[k], this.e.sfx);
    for (const w of this.boss.wards) if (w.alive) w.onHit();
    for (const m of this.mobs) if (m.alive) m.hurt(k === 'xiao' ? 400 : 90, 'body', { dir: V(0, 0, 0) });
    this.boss.damage(110, 0);
    this.boss.addPosture(60);
    this.p.hp = Math.min(this.p.maxHp, this.p.hp + 35);
    this.fx.shock(this.boss.chestPos(V()).setY(0.1), { lin: 0x9fe07a, xiao: 0xa8d8ff, liu: 0xff7a9a }[k], 6, 0.7);
  }
  helpers(b) {
    for (const a of this.allies) {
      if (!a.k || this.over || !this.boss.alive || !this.fightOn || b < a.next) continue;
      a.next = Math.ceil(b) + { lin: 5, xiao: 8, liu: 6 }[a.k];
      a.pose = a.pose === 'cast' ? 'windCast' : 'cast';
      const r = a.model.root;
      r.rotation.y = Math.atan2(this.boss.pos.x - r.position.x, this.boss.pos.z - r.position.z);
      const from = V(r.position.x, 1.5, r.position.z);
      this.boss.chestPos(tA);
      const s = { id: 'ally', kind: 'wave', dir: tA.sub(from).normalize().clone(), dmg: { lin: 26, xiao: 44, liu: 30 }[a.k], head: 1, post: 9, speed: 30, r: 0.5, life: 1.2, pierce: 2, beat: 'miss', free: true, big: true };
      this.spawnShot(s, from);
      s.off.set(0, 0, 0);
      s.g.position.copy(s.pos);
    }
  }
  addAlly(style, x, z, ry) {
    const model = buildHumanoid(style);
    model.root.position.set(x, 0, z);
    model.root.rotation.y = ry ?? Math.atan2(-x, -z);
    this.scene.add(model.root);
    applyPose(model, POSES.idle, 1);
    const a = { model, pose: 'idle', ribbons: model.ribbonAnchors.map((r) => ({ a: r, r: new Ribbon(this.scene, { n: r.n, len: r.len, w: r.w, color: r.color, opacity: r.opacity ?? 1 }) })) };
    this.fx.ink(tA.set(x, 1.2, z), false, 2);
    this.allies.push(a);
    return a;
  }

  // ---------- 主循环 ----------
  update(rdt) {
    const { b, realDt, dt } = this.tick(rdt);
    this.fT = (this.fT || 0) + rdt;
    this.runScript(b);
    if (!this.talking) this.updateWeapon(dt, rdt, b);
    this.updatePlayer(dt, b);
    this.boss.update(dt, b);
    for (const m of this.mobs) m.gone = !m.update(dt, b);
    if (this.mobs.some((m) => m.gone)) {
      for (const m of this.mobs) if (m.gone) m.dispose();
      this.mobs = this.mobs.filter((m) => !m.gone);
    }
    this.resolveThreats(b);
    this.resolveMoves(b);
    this.updateProj(dt, b);
    this.updateMyProj(dt);
    this.updateShots(dt);
    this.updateArrows(dt, b);
    this.updateBombs(dt);
    this.updateUlt(dt, b);
    this.updateCoins(dt);
    this.updateMasks(dt);
    this.helpers(b);
    for (const f of this.anims) f(dt, b, this.fT);
    for (const a of this.allies) {
      applyPose(a.model, POSES[a.pose], 1 - Math.exp(-dt * 7));
      a.model.update?.(dt, 0);
      a.model.root.updateMatrixWorld(true);
      for (const rb of a.ribbons) {
        rb.a.obj.getWorldPosition(tA);
        rb.r.update(tA, dt, this.camera.position, WIND);
      }
    }
    for (const s of this.smokes) {
      s.t += dt;
      s.m.material.opacity = 0.9 * (1 - s.t / s.d);
      if (s.t >= s.d) {
        this.scene.remove(s.m);
        s.m.material.dispose();
      }
    }
    this.smokes = this.smokes.filter((s) => s.t < s.d);
    if (this.targets.length > 30 || this.fT > (this.cleanT || 0)) {
      this.targets = this.targets.filter((t) => t.alive);
      this.cleanT = this.fT + 2;
    }
    this.lv.tick?.(this, dt, b);
    this.fx.update(dt);
    this.updateCamera(rdt, b);
    this.world.update(rdt, b, this.camera);
    this.updateVM(rdt, b);
    for (const n of this.nums) n.t += rdt;
    this.nums = this.nums.filter((n) => n.t < 0.85);
    this.goldShow += (this.gold - this.goldShow) * (1 - Math.exp(-rdt * 9));
    this.hud.updateLevel(this, rdt);
    if (this.boss.moves.length > 12) this.boss.moves = this.boss.moves.filter((m) => !m.done || b - m.hit < 0.5);
    if (this.over) {
      this.overT += Math.max(rdt, realDt);
      if (!this.overShown && this.overT > (this.over === 'dead' ? 2.4 : 2.6)) {
        this.overShown = true;
        this.app.onLevelEnd(this, this.over === 'win');
      }
    }
  }
  updateWeapon(dt, rdt, b) {
    this.swapT = Math.max(0, this.swapT - dt);
    for (const id in this.ws) {
      const st = this.ws[id];
      const w = WEAPONS[id];
      st.cd = Math.max(0, st.cd - dt);
      if (st.bloom) st.bloom = Math.max(0, st.bloom - dt * (this.atkHeld && this.wid === id ? 0.02 : 0.11));
      if (id !== this.wid) continue;
      if (st.auto && this.now >= st.auto) {
        st.auto = 0;
        if (st.ammo <= 0) this.onReload();
      }
      if (st.reloadT > 0) {
        st.reloadT -= dt;
        if (st.reloadT <= 0) {
          st.reloadT = 0;
          st.ammo = st.mag;
          this.e.tone(this.e.T, 'square', 520, 0.06, 0.03, this.e.sfx, 300);
          this.e.nz(this.e.T, 'bandpass', 2200, 2, 0.2, 0.05, this.e.sfx);
        }
      }
      if (st.charging) {
        const c0 = st.charge;
        st.charge = Math.min(1, st.charge + dt / (w.charge * (1 - st.lv * 0.08)));
        if (c0 < 1 && st.charge >= 1) this.e.tone(this.e.T, 'sine', 1318, 0.07, 0.12, this.e.sfx);
        if (!this.canAct()) {
          st.charging = false;
          st.charge = 0;
        }
      }
    }
    if (this.buf) {
      if (this.now > this.buf.t) this.buf = null;
      else if (this.wst.cd <= 0 && this.swapT <= 0 && this.p.dodgeT <= 0) {
        const m = this.buf.ms;
        this.buf = null;
        this.tryFire(m, true);
      }
    }
    if (this.atkHeld && (this.w.auto || (this.w.charge && !this.wst.charging))) this.tryFire(undefined, false);
    if (this.pend && this.now >= this.pend.t) {
      const p = this.pend;
      this.pend = null;
      this.meleeHit(p);
    }
    const K = this.p.kick;
    K.x = damp(K.x, 0, this.atkHeld && this.w.auto ? 4 : 9, rdt);
    K.y = damp(K.y, 0, 9, rdt);
  }
  updatePlayer(dt, b) {
    const P = this.p;
    const k = this.talking ? {} : this.app.keys;
    const now = this.now;
    P.stun = Math.max(0, P.stun - dt);
    P.broken = Math.max(0, P.broken - dt);
    if (P.dead) {
      P.vel.multiplyScalar(Math.exp(-dt * 4));
      P.pos.addScaledVector(P.vel, dt);
      return;
    }
    if (P.healT > 0) {
      P.healT -= dt;
      if (!P.healed && P.healT <= 0.45) {
        P.healed = true;
        P.hp = Math.min(P.maxHp, P.hp + 45);
        this.e.heal();
        this.stats.heals++;
        this.hud.judge('回气', '#9fe0a0');
        this.fx.sparks(tA.copy(P.pos).add(tB.set(0, 1, 0)), 16, 0x9fe0a0, 2);
      }
    }
    P.guard = this.app.parryHeld && !this.talking && P.broken <= 0 && P.healT <= 0 && P.dodgeT <= 0;
    const mx = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0);
    const mz = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0);
    P.sneak = !!k.KeyC;
    const sy = Math.sin(P.yaw);
    const cy = Math.cos(P.yaw);
    let wx = -sy * mz + cy * mx;
    let wz = -cy * mz - sy * mx;
    const wl = Math.hypot(wx, wz);
    if (wl > 0) {
      wx /= wl;
      wz /= wl;
    }
    if (P.dodgeT > 0) {
      P.dodgeT -= dt;
      const u = 1 - Math.max(0, P.dodgeT) / 0.24;
      const sp = 32 * (1 - u) + 3;
      P.vel.x = P.dodgeDir.x * sp;
      P.vel.z = P.dodgeDir.z * sp;
    } else {
      const st = this.wst;
      const spd = (P.broken > 0 ? 0.8 : P.healT > 0 ? 2.2 : P.guard ? 3.0 : P.sneak ? 2.6 : st.charging ? 4.2 : 6.1) * this.moveMul;
      const a = 1 - Math.exp(-dt * (P.ground ? 14 : 4.5));
      P.vel.x += (wx * spd - P.vel.x) * a;
      P.vel.z += (wz * spd - P.vel.z) * a;
    }
    // 走动 + 障碍
    const n = Math.max(1, Math.ceil((Math.hypot(P.vel.x, P.vel.z) * dt) / 0.25));
    for (let i = 0; i < n; i++) {
      P.pos.x += (P.vel.x * dt) / n;
      P.pos.z += (P.vel.z * dt) / n;
      this.pushOut(P.pos, 0.34, 1.7);
    }
    this.clampPos(P.pos, 0.4);
    // 落脚
    const gy = this.groundAt(P.pos.x, P.pos.z, P.pos.y);
    if (P.ground) {
      if (gy < P.pos.y - 0.36) {
        P.ground = false;
        P.vy = 0;
        P.air = 0;
        P.dj = 1;
      } else P.pos.y = gy;
    }
    if (!P.ground) {
      P.air += dt;
      P.vy -= 20 * dt;
      P.pos.y += P.vy * dt;
      if (P.vy <= 0 && P.pos.y <= gy) {
        P.pos.y = gy;
        P.vy = 0;
        P.ground = true;
        P.air = 0;
        this.e.land();
      }
    }
    P.pad = P.ground ? this.padAt(P.pos.x, P.pos.z, P.pos.y) : null;
    if (P.pos.y < -1.3) this.splash();
    const B = this.boss;
    if (B.alive && B.root.visible && B.y < 1) {
      const dx = P.pos.x - B.pos.x;
      const dz = P.pos.z - B.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < 1.4 && d > 1e-4 && P.pos.y < 1.5) {
        P.pos.x += (dx / d) * (1.4 - d);
        P.pos.z += (dz / d) * (1.4 - d);
      }
    }
    const hs = Math.hypot(P.vel.x, P.vel.z);
    if (P.ground) {
      const w0 = P.walk;
      P.walk += hs * dt * 1.7;
      if (Math.floor(w0 / Math.PI) !== Math.floor(P.walk / Math.PI) && hs > 3.2 && this.e.ctx) this.e.nz(this.e.T, 'lowpass', 420 + Math.random() * 160, 0.7, 0.06, 0.06, this.e.sfx);
    }
    if (now - P.lastStam > 0.4 && P.dodgeT <= 0) P.st = Math.min(100, P.st + dt * (P.guard ? 14 : 40));
    const cut = b - 3;
    for (const q of ['parries', 'dodges', 'jumps']) if (P[q].length > 8) P[q] = P[q].filter((x) => x.b > cut);
  }
  splash() {
    const P = this.p;
    this.fx.shock(tA.set(P.pos.x, -0.6, P.pos.z), 0xbfe0ff, 2, 0.5);
    this.sfxAt(P.pos, (e, d) => {
      e.nz(e.T, 'lowpass', 1500, 0.6, 0.8, 0.5, d, 300);
      e.nz(e.T + 0.05, 'bandpass', 2600, 0.8, 0.3, 0.4, d, 900);
    });
    P.pos.copy(this.checkpoint);
    P.vel.set(0, 0, 0);
    P.vy = 0;
    P.ground = true;
    P.dodgeT = 0;
    this.stats.falls = (this.stats.falls || 0) + 1;
    this.hud.flash('落水');
    P.hp = Math.max(1, P.hp - 8);
    this.breakCombo();
    this.lv.onFall?.(this);
  }
  updateCamera(rdt, b) {
    const P = this.p;
    const cam = this.camera;
    this.shake = Math.max(0, this.shake - rdt * 1.8);
    const sh = this.shake * this.shake * 0.1;
    let eye = P.sneak && !P.dead ? 1.3 : 1.62;
    this.eyeH = this.eyeH === undefined ? eye : damp(this.eyeH, eye, 12, rdt);
    eye = P.dead ? lerp(1.62, 0.35, clamp(this.overT / 1.1, 0, 1)) : this.eyeH;
    const hs = Math.hypot(P.vel.x, P.vel.z);
    const bob = P.ground && !P.dead ? Math.sin(P.walk * 2) * 0.018 * Math.min(1, hs / 5) : 0;
    this.camY = this.camY === undefined || Math.abs(this.camY - P.pos.y) > 2.5 ? P.pos.y : damp(this.camY, P.pos.y, P.ground ? 22 : 60, rdt);
    cam.position.set(P.pos.x, this.camY + eye + bob, P.pos.z);
    this.roll = damp(this.roll, P.dead ? 1.1 : 0, P.dead ? 2 : 6, rdt);
    cam.rotation.set(P.pitch + P.kick.x + (Math.random() - 0.5) * sh, P.yaw + P.kick.y + (Math.random() - 0.5) * sh, this.roll + (Math.random() - 0.5) * sh * 0.5);
    this.fovKick = damp(this.fovKick, 0, 6, rdt);
    const st = this.wst;
    this.zoom = damp(this.zoom || 0, st.charging ? st.charge * 15 : 0, 12, rdt);
    const fov = this.S.fov + this.fovKick - this.zoom;
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
    // 影子贴着玩家走（长图关卡）
    if (this.lv.water || this.lv.big) {
      const key = this.world.key;
      if (key) {
        const x = Math.round(P.pos.x / 4) * 4;
        const z = Math.round(P.pos.z / 4) * 4;
        key.target.position.set(x, 0, z);
        key.position.copy(this.world.keyOff).add(key.target.position);
        key.target.updateMatrixWorld();
      }
    }
  }
  updateVM(dt, b) {
    const v = this.ars.vms[this.wid];
    const P = this.p;
    const hs = Math.min(1, Math.hypot(P.vel.x, P.vel.z) / 6);
    const fr = b - Math.floor(b);
    const pulse = b > 0 ? Math.exp(-fr * 8) : 0;
    const bx = Math.sin(P.walk) * 0.011 * hs;
    const by = Math.abs(Math.cos(P.walk)) * 0.012 * hs + pulse * 0.005 + (P.ground ? 0 : 0.02);
    if (v.blade) {
      this.vmUp = Math.min(1, (this.vmUp ?? 1) + dt * 4.5);
      if (this.vmAnim && this.vmAnim.slow && this.vmAnim.s !== 1) {
        this.vmAnim.t += dt * (1 / this.vmAnim.slow - 1);
      }
      super.updateVM(dt, b);
      const low = 1 - ease(this.vmUp);
      this.vm.rig.position.y -= low * 0.4;
      this.lhShow(dt);
      return;
    }
    // 非刀剑：换弹 / 蓄力 / 后坐由 Arsenal 处理，饮酒左手仍由基础模型提供
    this.ars.update(dt, this.wst, { bx, by, pulse, t: this.fT, low: P.healT > 0 ? 0.7 : P.dead ? 1 : 0 });
    this.lhShow(dt);
    this.vmTrail.push(tA.set(0, -9, 0), tB.set(0, -9, 0.01), 0);
  }
  // 左手持葫芦
  lhShow() {
    const P = this.p;
    const lh = this.ars.lh;
    const arm = this.ars.lhArm.g;
    if (P.healT > 0) {
      const u = 1 - P.healT;
      const kk = u < 0.25 ? u / 0.25 : u > 0.8 ? (1 - u) / 0.2 : 1;
      const e = ease(kk);
      lh.visible = arm.visible = true;
      lh.position.set(lerp(-0.45, -0.06, e), lerp(-0.85, -0.13, e), lerp(-0.35, -0.3, e));
      lh.rotation.set(-0.2 * e, 0, lerp(0, -2.0, e));
      const E2 = tB.set(-0.6, -0.95, 0.1);
      arm.position.copy(E2);
      arm.lookAt(lh.position);
      arm.scale.set(1, 1, E2.distanceTo(lh.position));
      if (this.ars.armL.g.visible) this.ars.armL.g.visible = false;
    } else {
      lh.visible = arm.visible = false;
      const v = this.ars.vms[this.wid];
      this.ars.armL.g.visible = !v.blade && !!v.wl;
    }
  }
  dispose() {
    this.co = null;
    for (const m of this.mobs) m.dispose();
    this.hud.levelEnd?.();
    super.dispose();
  }
}
const WIND = V(1.6, 0, 0.8);
const G = {};
const ARROW = () => (G.a ||= new THREE.CylinderGeometry(0.012, 0.012, 0.5, 5).rotateX(Math.PI / 2));
const KNIFE = () => (G.k ||= new THREE.ConeGeometry(0.03, 0.5, 4).scale(1, 1, 0.35).rotateX(Math.PI / 2));
const ORB = () => (G.o ||= new THREE.IcosahedronGeometry(0.11, 1));
const TRACER = () =>
  (G.t ||= (() => {
    const g = new THREE.CylinderGeometry(0.018, 0.002, 1, 5, 1, true);
    g.translate(0, -0.5, 0);
    g.rotateX(Math.PI / 2);
    return g;
  })());
const WAVE = () =>
  (G.w ||= (() => {
    const g = new THREE.RingGeometry(0.62, 0.78, 28, 1, 0.35, Math.PI - 0.7);
    g.translate(0, -0.55, 0);
    g.rotateZ(Math.PI / 2 + Math.PI / 2);
    return g;
  })());

const MOB_TIPS = {
  dao: '面具是命门，瞄准了打。刀光泛金时按右键，能把刀弹开。',
  gong: '远处拉弓的先收拾。红线指着你就挪步，箭到身前按右键能沿准星弹回去。',
  dun: '正面打不穿盾，瞄它露出的头脸，或弹开它的刀；重兵器可以破盾。',
  lei: '它头顶的火雷一打就炸，趁身边同伙多的时候再开火。',
  yuan: '天上的纸鸢飞得快，提前量要给足。',
  ying: '准星一咬住它就遁走。先甩枪，再出手。',
  jiang: '墨将皮厚，刀路有红有青——红的闪，青的跳，金的弹。',
};
