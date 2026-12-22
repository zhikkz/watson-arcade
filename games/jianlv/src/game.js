import * as THREE from 'three';
import { KINDS, DIFFS, TUT_STEPS, RESP_COLOR } from './data.js';
import { buildHumanoid, POSES, lerpPose, applyPose, buildViewModel, Ribbon, VM_ANIMS, VM_IDLE, VM_GUARD, makeJian } from './models.js';
import { buildWorld, disposeScene } from './world.js';
import { FX, Trail, glyphTex, dotTex } from './fx.js';
import { makeSong } from './audio.js';
import { clamp, lerp, ease, easeIn, angDiff, damp } from './util.js';

const tA = new THREE.Vector3();
const tB = new THREE.Vector3();
const tC = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const WIND = new THREE.Vector3(1.6, 0, 0.8);

export function glowSp(col, s, o = 0.8) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex(), color: col, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: o }));
  sp.scale.setScalar(s);
  return sp;
}
export const addM = (col, o = 0.9) => new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: o, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });

function projMesh(kind) {
  const g = new THREE.Group();
  const col = { dart: 0xffd27a, blade: 0xffc85a, needle: 0xff4a32, wave: 0x6fe6ff, ring: 0x6fe6ff }[kind];
  if (kind === 'dart') {
    const m = new THREE.Mesh(new THREE.ConeGeometry(0.03, 0.34, 6).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xfff0c8, transparent: true }));
    g.add(m, glowSp(col, 0.9));
  } else if (kind === 'needle') {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.03, 1.3, 6).rotateX(Math.PI / 2), addM(0xff6a4a, 1));
    g.add(m, glowSp(col, 1.5));
  } else if (kind === 'blade') {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.3, 0.48, 24, 1, 0, Math.PI), addM(col, 0.95));
    g.add(m, glowSp(0xffa040, 1.1, 0.6));
  } else if (kind === 'wave') {
    const geo = new THREE.CylinderGeometry(1.5, 1.5, 0.85, 24, 1, true, -0.85, 1.7);
    geo.translate(0, 0.42, -1.5);
    const m = new THREE.Mesh(geo, addM(col, 0.75));
    const geo2 = new THREE.CylinderGeometry(1.5, 1.5, 0.35, 24, 1, true, -0.85, 1.7);
    geo2.translate(0, 0.17, -1.42);
    g.add(m, new THREE.Mesh(geo2, addM(0xffffff, 0.8)));
  } else if (kind === 'ring') {
    const m = new THREE.Mesh(new THREE.TorusGeometry(1, 0.06, 6, 72).rotateX(Math.PI / 2), addM(col, 0.9));
    const m2 = new THREE.Mesh(new THREE.TorusGeometry(0.93, 0.025, 4, 72).rotateX(Math.PI / 2), addM(0xc89bff, 0.8));
    m2.position.y = 0.12;
    g.add(m, m2);
  }
  const mats = [];
  g.traverse((o) => o.material && mats.push(o.material));
  return { g, mats };
}

// ======================= 敌人 =======================
export class Boss {
  constructor(g, def) {
    this.g = g;
    this.def = def;
    this.model = buildHumanoid(def.style);
    this.root = this.model.root;
    g.scene.add(this.root);
    this.pos = new THREE.Vector3(0, 0, def.stationary ? -3 : -5);
    this.home = this.pos.clone();
    this.y = 0;
    this.yaw = 0;
    this.hp = def.hp;
    this.maxHp = def.hp;
    this.posture = 0;
    this.maxPosture = 100;
    this.phase = 1;
    this.state = 'intro';
    this.alive = true;
    this.invuln = false;
    this.moves = [];
    this.nextDec = 9;
    this.sDir = Math.random() < 0.5 ? 1 : -1;
    this.lastPat = '';
    this.lastPostHit = -99;
    this.flash = 0;
    this.flinch = 0;
    this.walk = 0;
    this.walkSpeed = 0;
    this.tpT = 0;
    this.deadT = 0;
    this.ribbons = this.model.ribbonAnchors.map((a) => ({ a, r: new Ribbon(g.scene, { n: a.n, len: a.len, w: a.w, color: a.color, opacity: a.opacity ?? 1 }) }));
    this.trail = new Trail(g.scene, 12);
    this.warn = new THREE.Sprite(new THREE.SpriteMaterial({ map: glyphTex('危', '#ff3b2a'), transparent: true, depthTest: false }));
    this.warn.scale.setScalar(0.75);
    this.warn.visible = false;
    this.warn.renderOrder = 5;
    g.scene.add(this.warn);
    this.mark = new THREE.Sprite(new THREE.SpriteMaterial({ map: glyphTex('破', '#ff2a1a'), transparent: true, depthTest: false }));
    this.mark.scale.setScalar(0.6);
    this.mark.visible = false;
    this.mark.renderOrder = 5;
    g.scene.add(this.mark);
    this.tmpPose = {};
    this.walkPose = {};
    this.prevTip = new THREE.Vector3();
    this.root.position.copy(this.pos);
    applyPose(this.model, POSES.idle, 1);
  }
  get dmgMul() {
    return this.def.dmgMul;
  }
  chestPos(o = new THREE.Vector3()) {
    return o.set(this.pos.x, this.y + 1.3 * this.model.scale, this.pos.z);
  }
  tipPos(o = new THREE.Vector3()) {
    return this.model.tip.getWorldPosition(o);
  }
  handPos(o = new THREE.Vector3()) {
    return this.model.J.haL.getWorldPosition(o);
  }

  decide(b) {
    const g = this.g;
    const dist = g.distToBoss();
    let list;
    if (g.tut) {
      list = this.def.p1.filter((p) => g.tutPats.includes(p.name));
      if (!list.length) {
        this.nextDec = b + 1;
        return;
      }
    } else {
      list = this.def.p1.slice();
      if (this.phase === 2) list = list.concat(this.def.p2, this.def.p2);
    }
    let tot = 0;
    const ws = list.map((p) => {
      let w = p.w;
      if (p.range === 'm' && dist > 9) w *= 0.4;
      if (p.range === 'r' && dist < 4) w *= 0.35;
      if (p.range === 'r' && dist > 7) w *= 2;
      if (p.name === this.lastPat && list.length > 1) w *= 0.2;
      tot += w;
      return w;
    });
    let r = Math.random() * tot;
    let p = list[0];
    for (let i = 0; i < list.length; i++) {
      r -= ws[i];
      if (r <= 0) {
        p = list[i];
        break;
      }
    }
    this.startPattern(p, b);
  }

  startPattern(p, b) {
    const g = this.g;
    const e = g.e;
    const c = g.c;
    const leadOf = (k) => (k.proj ? Math.max(this.def.lead, k.travel + 0.75) : this.def.lead);
    const k0 = KINDS[p.moves[0].kind];
    if (this.def.teleport && p.range === 'r' && (g.distToBoss() < 6 || Math.random() < 0.45)) this.teleport();
    const h0 = Math.ceil(b + leadOf(k0) + 0.05);
    this.moves = this.moves.filter((m) => m.done && b - m.hit < 0.5);
    let last = h0;
    const ms = p.moves.map((mv, i) => {
      const k = KINDS[mv.kind];
      const hit = h0 + mv.at;
      last = Math.max(last, hit);
      return { kind: mv.kind, resp: k.resp, hit, lead: leadOf(k), ab: hit - (k.travel || 0), done: false, cancel: false, spawned: false, pr: null, first: i === 0 };
    });
    ms.sort((a, z) => a.ab - z.ab);
    this.moves.push(...ms);
    for (const m of ms) {
      e.accent(m.resp, c.b2t(m.hit), g.song.root);
      if (m.first || m.resp !== 'parry') e.cue(m.resp, c.b2t(m.hit - m.lead));
    }
    this.state = 'attack';
    this.atkEnd = last + Math.max(0.5, p.rest + g.D.rest);
    this.lastPat = p.name;
  }

  teleport() {
    const g = this.g;
    const P = g.p;
    g.fx.ink(this.chestPos(tA), false, 1.8);
    const a = Math.random() * Math.PI * 2;
    const r = 7 + Math.random() * 2;
    let nx = P.pos.x + Math.cos(a) * r;
    let nz = P.pos.z + Math.sin(a) * r;
    const rr = Math.hypot(nx, nz);
    const R = g.world.arenaR - 1.2;
    if (rr > R) {
      nx *= R / rr;
      nz *= R / rr;
    }
    this.pos.set(nx, 0, nz);
    this.tpT = 0.3;
    g.fx.ink(this.chestPos(tA), false, 1.8);
    g.e.dodge();
    for (const rb of this.ribbons) rb.r.reset();
  }

  cancelMoves() {
    for (const m of this.moves)
      if (!m.done) {
        m.cancel = true;
        if (m.pr) m.pr.state = 'fade';
      }
    this.moves = this.moves.filter((m) => m.done);
  }

  damage(d, post) {
    if (!this.alive || this.invuln) return false;
    const g = this.g;
    if (g.tut) {
      this.hp -= d;
      if (this.hp < this.maxHp * 0.3) this.hp = this.maxHp;
    } else this.hp -= d;
    g.hud.bossDmg(d);
    this.flash = 1;
    if (this.state === 'idle') this.flinch = 1;
    if (post) this.addPosture(post);
    if (this.hp <= 0) {
      this.hp = 0;
      this.die();
      return true;
    }
    if (!g.tut && this.phase === 1 && this.hp <= this.maxHp * 0.5) {
      if (this.state === 'stagger' || this.state === 'down') this.pendingShift = true;
      else if (this.state !== 'shift') this.startShift(g.b);
    }
    return true;
  }

  addPosture(v) {
    if (!this.alive || this.invuln || this.state === 'stagger' || this.state === 'down' || this.state === 'shift') return;
    this.posture = Math.min(this.maxPosture, this.posture + v);
    this.lastPostHit = this.g.b;
    if (this.posture >= this.maxPosture) this.breakPosture();
  }

  breakPosture() {
    const g = this.g;
    this.state = 'stagger';
    this.stEnd = g.b + 4;
    this.cancelMoves();
    g.e.broken();
    g.hud.big('破', 'brk', 800);
    g.shake = Math.max(g.shake, 0.3);
    this.mark.visible = true;
    this.flash = 1;
  }

  deathblown() {
    const g = this.g;
    this.posture = 0;
    this.mark.visible = false;
    if (!g.tut) {
      const dmg = this.maxHp * 0.25;
      this.hp -= dmg;
      g.hud.bossDmg(dmg);
    }
    if (this.hp <= 0) {
      this.hp = 0;
      this.die();
      return;
    }
    if (!g.tut && this.phase === 1 && this.hp <= this.maxHp * 0.5) this.pendingShift = true;
    this.state = 'down';
    this.downEnd = g.b + 2.5;
    this.invuln = true;
    this.flash = 1;
    const dx = this.pos.x - g.p.pos.x;
    const dz = this.pos.z - g.p.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    this.pos.x += (dx / d) * 1.2;
    this.pos.z += (dz / d) * 1.2;
  }

  startShift(b) {
    const g = this.g;
    this.pendingShift = false;
    this.state = 'shift';
    this.invuln = true;
    this.cancelMoves();
    this.shiftT0 = b;
    this.shiftEnd = Math.ceil(b) + 4;
    const dx = this.pos.x - g.p.pos.x;
    const dz = this.pos.z - g.p.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    this.shiftDir = new THREE.Vector3(dx / d, 0, dz / d);
    this.posture = 0;
    g.e.gong(g.e.T, 0.5, 73, g.e.sfx);
    g.hud.big('怒', 'phase', 1200);
    g.shake = Math.max(g.shake, 0.25);
  }

  endShift(b) {
    const g = this.g;
    this.phase = 2;
    this.state = 'idle';
    this.invuln = false;
    this.posture = 0;
    this.nextDec = b + 1;
    g.c.setTempo(g.stage.song.bpm2);
    g.c.level = 2;
    g.hud.big(g.stage.phase2, 'phase2', 1900);
    g.e.cymbal(g.e.T, 0.4, g.e.sfx);
    g.e.drum(g.e.T, 1, 0.7, g.e.sfx);
  }

  die() {
    this.alive = false;
    this.state = 'dead';
    this.deadT = 0;
    this.cancelMoves();
    this.invuln = true;
    this.warn.visible = false;
    this.mark.visible = false;
    this.g.win();
  }

  strafe(dt, dist) {
    const P = this.g.p;
    if (this.def.stationary) {
      const ex = this.home.x - this.pos.x;
      const ez = this.home.z - this.pos.z;
      const ed = Math.hypot(ex, ez);
      const mx = 2.5 * dt;
      if (ed > 0.02) {
        const s = Math.min(ed, mx);
        this.pos.x += (ex / ed) * s;
        this.pos.z += (ez / ed) * s;
      }
      this.walkSpeed = 0;
      return;
    }
    const dx = this.pos.x - P.pos.x;
    const dz = this.pos.z - P.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    const ang = Math.atan2(dz, dx) + this.sDir * dt * 0.5;
    const nd = d + clamp(this.def.pref - d, -1, 1) * dt * 2.5;
    const tx = P.pos.x + Math.cos(ang) * nd;
    const tz = P.pos.z + Math.sin(ang) * nd;
    const ex = tx - this.pos.x;
    const ez = tz - this.pos.z;
    const ed = Math.hypot(ex, ez);
    const mx = 3.6 * dt;
    if (ed > mx) {
      this.pos.x += (ex / ed) * mx;
      this.pos.z += (ez / ed) * mx;
    } else {
      this.pos.x = tx;
      this.pos.z = tz;
    }
    this.walkSpeed = Math.min(ed, mx) / Math.max(dt, 1e-4);
    if (Math.random() < dt * 0.3) this.sDir *= -1;
  }

  recover(prv, b) {
    const t = clamp((b - prv.ab - 0.3) / 0.8, 0, 1);
    return lerpPose(POSES[KINDS[prv.kind].strike], POSES.guard, ease(t), this.tmpPose);
  }

  attackStep(dt, b, dist) {
    const g = this.g;
    const P = g.p;
    const bd = g.c.bd;
    for (const m of this.moves) if (!m.cancel && !m.done && !m.spawned && KINDS[m.kind].proj && b >= m.ab) {
      m.spawned = true;
      g.spawnProj(m);
    }
    let nxt = null;
    let prv = null;
    for (const m of this.moves) {
      if (m.cancel) continue;
      if (m.ab > b) {
        nxt = m;
        break;
      }
      prv = m;
    }
    const sDur = Math.min(0.1 / bd, 0.35);
    let pose = POSES.guard;
    let y = 0;
    if (nxt) {
      const k = KINDS[nxt.kind];
      const gap = prv ? nxt.ab - prv.ab : 99;
      const wl = Math.max(0.2, Math.min(nxt.lead * 0.8, gap * 0.85, 1.5));
      const ws = nxt.ab - wl;
      if (b >= ws) {
        const from = prv && b - prv.ab < 1.2 ? POSES[KINDS[prv.kind].strike] : POSES.guard;
        if (b < nxt.ab - sDur) pose = lerpPose(from, POSES[k.wind], ease((b - ws) / Math.max(0.01, wl - sDur)), this.tmpPose);
        else pose = lerpPose(POSES[k.wind], POSES[k.strike], clamp((b - (nxt.ab - sDur)) / sDur, 0, 1), this.tmpPose);
        if (k.leap) y = Math.sin(clamp((b - ws) / wl, 0, 1) * Math.PI) * 2.6;
      } else if (prv) pose = this.recover(prv, b);
    } else if (prv) pose = this.recover(prv, b);

    const mm = this.moves.find((m) => !m.cancel && !m.done && KINDS[m.kind].melee);
    this.walkSpeed = 0;
    if (mm) {
      const tl = (mm.hit - b) * bd;
      const want = KINDS[mm.kind].leap ? 1.9 : 2.5;
      const dx = this.pos.x - P.pos.x;
      const dz = this.pos.z - P.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      const tx = P.pos.x + (dx / d) * want;
      const tz = P.pos.z + (dz / d) * want;
      const ex = tx - this.pos.x;
      const ez = tz - this.pos.z;
      const ed = Math.hypot(ex, ez);
      const spd = tl < 0.9 ? Math.min(30, ed / Math.max(tl, 0.06)) : 5.5;
      if (ed > 0.01) {
        const s = Math.min(ed, spd * dt);
        this.pos.x += (ex / ed) * s;
        this.pos.z += (ez / ed) * s;
        if (tl > 0.9) this.walkSpeed = s / Math.max(dt, 1e-4);
      }
    } else if (dist < 4.5) {
      const dx = this.pos.x - P.pos.x;
      const dz = this.pos.z - P.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      this.pos.x += (dx / d) * 4 * dt;
      this.pos.z += (dz / d) * 4 * dt;
    }
    return { pose, y };
  }

  update(dt, b) {
    const g = this.g;
    const P = g.p;
    this.flash = Math.max(0, this.flash - dt * 5);
    this.flinch = Math.max(0, this.flinch - dt * 5);
    const dist = Math.hypot(P.pos.x - this.pos.x, P.pos.z - this.pos.z);
    let target = POSES.guard;
    let rate = 10;
    let faceRate = 8;
    let yOff = 0;
    switch (this.dbgPose ? 'dbg' : this.state) {
      case 'dbg':
        target = POSES[this.dbgPose];
        rate = 60;
        faceRate = 0;
        break;
      case 'intro':
        target = POSES.idle;
        faceRate = 3;
        break;
      case 'idle':
        if (g.fightOn && b >= this.nextDec && !P.dead) this.decide(b);
        else this.strafe(dt, dist);
        break;
      case 'attack': {
        const r = this.attackStep(dt, b, dist);
        target = r.pose;
        yOff = r.y;
        rate = 30;
        if (this.moves.every((m) => m.done || m.cancel) && b >= this.atkEnd) {
          this.state = 'idle';
          this.nextDec = b + 0.4;
        }
        break;
      }
      case 'stagger':
        target = POSES.stagger;
        rate = 8;
        if (b >= this.stEnd) {
          this.posture = this.maxPosture * 0.55;
          this.state = 'idle';
          this.nextDec = b + 1;
          this.mark.visible = false;
        }
        break;
      case 'down':
        target = POSES.down;
        rate = 6;
        if (b >= this.downEnd) {
          this.invuln = false;
          if (this.pendingShift) this.startShift(b);
          else {
            this.state = 'idle';
            this.nextDec = b + 1.5;
          }
        }
        break;
      case 'shift': {
        const u = clamp((b - this.shiftT0) / 1, 0, 1);
        target = u < 1 ? POSES.windO : POSES.roar;
        rate = 8;
        if (u < 1) {
          this.pos.addScaledVector(this.shiftDir, dt * 8 * (1 - u));
          yOff = Math.sin(u * Math.PI) * 2.2;
        }
        if (b >= this.shiftEnd) this.endShift(b);
        break;
      }
      case 'dead':
        target = POSES.stagger;
        rate = 4;
        this.deadT += dt;
        break;
    }
    // 子类（人机对战 Rival）可接管姿势与位移
    const ov = this.poseHook && this.poseHook(dt, b, dist);
    if (ov) ({ pose: target, rate, y: yOff } = ov);
    if ((this.state === 'idle' || this.state === 'attack') && !g.tut && b - this.lastPostHit > 3) this.posture = Math.max(0, this.posture - dt * (4 + (8 * this.hp) / this.maxHp));

    const R = g.world.arenaR - 0.6;
    const rr = Math.hypot(this.pos.x, this.pos.z);
    if (rr > R) {
      this.pos.x *= R / rr;
      this.pos.z *= R / rr;
      this.sDir *= -1;
    }
    if (this.state !== 'dead') {
      const ty = Math.atan2(P.pos.x - this.pos.x, P.pos.z - this.pos.z);
      this.yaw += angDiff(this.yaw, ty) * (1 - Math.exp(-dt * faceRate));
    }
    this.y += (yOff - this.y) * (1 - Math.exp(-dt * 18));
    this.root.position.set(this.pos.x, this.y, this.pos.z);
    this.root.rotation.y = this.yaw;
    if (this.state === 'dead') {
      const u = clamp(this.deadT / 1.4, 0, 1);
      this.root.rotation.x = -easeIn(u) * 1.45;
      this.root.position.y = -easeIn(u) * 0.3;
    }
    if (this.tpT > 0) {
      this.tpT -= dt;
      const s = 1 - clamp(this.tpT / 0.3, 0, 1);
      this.root.scale.set(this.model.scale * (0.4 + 0.6 * s), this.model.scale * (1.4 - 0.4 * s), this.model.scale * (0.4 + 0.6 * s));
    } else this.root.scale.setScalar(this.model.scale);

    if (this.walkSpeed > 0.3 && (this.state === 'idle' || this.state === 'attack')) {
      this.walk += dt * this.walkSpeed * 2.6;
      const wp = lerpPose(target, target, 0, this.walkPose);
      const s = Math.sin(this.walk);
      const k = Math.min(1, this.walkSpeed / 3);
      wp.hipR[0] += s * 0.55 * k;
      wp.hipL[0] -= s * 0.55 * k;
      wp.knR[0] += Math.max(0, -s) * 0.7 * k;
      wp.knL[0] += Math.max(0, s) * 0.7 * k;
      wp.hy += Math.abs(Math.cos(this.walk)) * 0.03 * k;
      target = wp;
    }
    applyPose(this.model, target, 1 - Math.exp(-dt * rate));
    this.model.J.spine.rotation.x -= this.flinch * 0.35;
    const fl = this.flash;
    for (const m of this.model.flashMats) m.emissive.setRGB(fl * 0.85, fl * 0.78, fl * 0.72);
    this.model.J.skirt.rotation.x = clamp(this.walkSpeed * 0.02, 0, 0.12);
    this.model.update?.(dt, this.walkSpeed);

    this.root.updateMatrixWorld(true);
    for (const rb of this.ribbons) {
      rb.a.obj.getWorldPosition(tA);
      rb.r.update(tA, dt, g.camera.position, WIND);
    }

    // 预警与剑光
    let warnM = null;
    let glowM = null;
    for (const m of this.moves) {
      if (m.done || m.cancel) continue;
      const u = (m.hit - b) / m.lead;
      if (u < 0 || u > 1) continue;
      if (!glowM) glowM = m;
      if (m.resp !== 'parry' && !warnM) warnM = m;
    }
    const bm = this.model.bladeMat;
    if (glowM) {
      const u = 1 - (glowM.hit - b) / glowM.lead;
      bm.emissive.set(RESP_COLOR[glowM.resp]).multiplyScalar(0.3 + u * 1.2);
    } else bm.emissive.setRGB(0, 0, 0);
    if (warnM) {
      this.warn.visible = true;
      this.warn.material.map = glyphTex('危', RESP_COLOR[warnM.resp]);
      this.model.crown.getWorldPosition(tA);
      this.warn.position.set(tA.x, tA.y + 0.45, tA.z);
      const u = 1 - (warnM.hit - b) / warnM.lead;
      this.warn.scale.setScalar(0.55 + 0.25 * Math.abs(Math.sin(u * 9)));
    } else this.warn.visible = false;
    if (this.mark.visible) {
      this.chestPos(tA);
      this.mark.position.set(tA.x, tA.y - 0.15, tA.z);
      this.mark.scale.setScalar(0.5 + 0.12 * Math.sin(performance.now() / 90));
    }
    this.tipPos(tA);
    this.model.base.getWorldPosition(tB);
    const sp = tA.distanceTo(this.prevTip) / Math.max(dt, 1e-3);
    this.prevTip.copy(tA);
    const tcol = glowM ? RESP_COLOR[glowM.resp] : this.lastTrailCol || '#ffffff';
    if (glowM) this.lastTrailCol = tcol;
    this.trail.push(tB, tA, clamp((sp - 5) / 12, 0, 1) * (this.state === 'attack' ? 1 : 0.4), tcol);
  }

  dispose() {
    for (const rb of this.ribbons) rb.r.dispose();
  }
}

// ======================= 对局 =======================
export class Game {
  constructor(app, stage, diffKey) {
    this.app = app;
    this.stage = stage;
    this.diffKey = diffKey;
    this.D = DIFFS[diffKey];
    this.e = app.audio;
    this.c = app.cond;
    this.hud = app.hud;
    this.S = app.S;
    this.tut = !!stage.tutorial;
    this.scene = new THREE.Scene();
    this.scene.environment = app.envMap;
    this.camera = new THREE.PerspectiveCamera(this.S.fov, innerWidth / innerHeight, 0.05, 900);
    this.camera.rotation.order = 'YXZ';
    this.world = buildWorld(this.scene, stage.env, this.S.quality);
    this.fx = new FX(this.scene, this.S.quality);
    this.vmScene = new THREE.Scene();
    this.vmScene.environment = app.envMap;
    this.vmCam = new THREE.PerspectiveCamera(58, innerWidth / innerHeight, 0.01, 20);
    const L = this.world.light;
    this.vmScene.add(new THREE.HemisphereLight(L.sky, L.ground, L.hemi));
    const dl = new THREE.DirectionalLight(L.dirCol, L.dir);
    dl.position.set(0.5, 1, 0.6);
    this.vmScene.add(dl);
    this.vm = buildViewModel();
    this.vmScene.add(this.vm.root);
    this.vmTrail = new Trail(this.vmScene, 10);
    this.vmP = new THREE.Vector3(...VM_IDLE[0]);
    this.vmR = new THREE.Vector3(...VM_IDLE[1]);
    this.vmAnim = null;
    this.p = {
      pos: new THREE.Vector3(0, 0, this.tut ? 6 : 7),
      vel: new THREE.Vector3(),
      vy: 0,
      ground: true,
      yaw: 0,
      pitch: -0.04,
      hp: 100,
      maxHp: 100,
      st: 100,
      qi: 0,
      gourds: 3,
      guard: false,
      lastStam: -9,
      lastSlash: -9,
      lastParry: -9,
      lastDodge: -9,
      lastQi: -9,
      dodgeT: 0,
      dodgeDir: new THREE.Vector3(),
      healT: 0,
      healed: true,
      stun: 0,
      broken: 0,
      slashAlt: 0,
      parries: [],
      dodges: [],
      jumps: [],
      combo: 0,
      dead: false,
      walk: 0,
    };
    this.boss = this.makeBoss(stage.boss);
    this.song = makeSong(stage.song);
    this.e.prewarm(this.song.prewarmList());
    this.proj = [];
    this.myProj = [];
    this.ult = null;
    this.stats = { onBeat: 0, beatTotal: 0, parries: 0, perfect: 0, dodges: 0, jumps: 0, hits: 0, qiHits: 0, deathblows: 0, heals: 0, ults: 0, maxCombo: 0, t0: 0, time: 0 };
    this.shake = 0;
    this.hitstop = 0;
    this.slowmo = 0;
    this.fovKick = 0;
    this.roll = 0;
    this.over = null;
    this.overT = 0;
    this.fightOn = false;
    this.cd = 0;
    this.lockOn = !!this.S.lockon;
    this.lastB = -99;
    this.b = -1;
    this.now = 0;
    this.pend = null;
    this.tutStep = -1;
    this.tutPats = [];
    this.tutBase = 0;
  }
  // 敌人工厂（人机对战的 DuelGame 覆写为 Rival）
  makeBoss(def) {
    return new Boss(this, def);
  }

  start() {
    this.e.setVol(this.S.music, this.S.sfx);
    this.c.offset = (this.S.offset || 0) / 1000;
    this.c.start(this.song, 0.5);
    this.c.level = this.tut ? 1 : 0;
    this.hud.reset();
    this.hud.show(true);
    this.hud.setBoss(this.stage.boss.name, this.stage.boss.title);
    if (this.tut) {
      this.fightOn = true;
      this.boss.state = 'idle';
      this.tutEnter(0);
    } else this.hud.banner(this.stage);
    this.stats.t0 = performance.now();
  }

  // ---------- 工具 ----------
  distToBoss() {
    return Math.hypot(this.boss.pos.x - this.p.pos.x, this.boss.pos.z - this.p.pos.z);
  }
  inReach(range) {
    const B = this.boss;
    const P = this.p;
    if (!B.alive) return false;
    const dx = B.pos.x - P.pos.x;
    const dz = B.pos.z - P.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > range + 0.3 * B.model.scale || B.y > 1.6) return false;
    const fx = -Math.sin(P.yaw);
    const fz = -Math.cos(P.yaw);
    return (dx * fx + dz * fz) / (d || 1) > 0.45 || d < 1.2;
  }
  judgeAt(b) {
    const n = Math.round(b);
    const off = (b - n) * this.c.bd;
    const a = Math.abs(off);
    return { g: a <= this.D.perfect ? 'perfect' : a <= this.D.good ? 'good' : 'miss', off };
  }
  useSt(v) {
    this.p.st = Math.max(0, this.p.st - v);
    this.p.lastStam = this.now;
  }
  addCombo() {
    const P = this.p;
    P.combo++;
    this.stats.maxCombo = Math.max(this.stats.maxCombo, P.combo);
    this.hud.combo(P.combo);
  }
  breakCombo() {
    if (this.p.combo >= 5) this.hud.judge('断', '#888');
    this.p.combo = 0;
    this.hud.combo(0);
  }
  comboMul() {
    return 1 + Math.min(this.p.combo, 20) * 0.025;
  }
  canAct() {
    const P = this.p;
    return !P.dead && !this.over && P.stun <= 0 && P.broken <= 0 && P.healT <= 0;
  }
  vmPlay(name) {
    this.vmAnim = { name, t: 0 };
  }
  clashPoint(o) {
    const cam = this.camera;
    cam.getWorldDirection(o);
    return o.multiplyScalar(0.9).add(cam.position).add(tC.set(0, -0.12, 0));
  }

  // ---------- 输入 ----------
  onAttack(ms) {
    const P = this.p;
    if (!this.canAct() || P.dodgeT > 0) return;
    const now = performance.now() / 1000;
    if (now - P.lastSlash < 0.26) return;
    if (P.st < 5) return this.hud.judge('力竭', '#999');
    P.lastSlash = now;
    const j = this.judgeAt(this.c.at(ms));
    // 合拍的剑省力，乱挥则耗力
    this.useSt(j.g === 'perfect' ? 4 : j.g === 'good' ? 6 : 14);
    this.vmPlay(P.slashAlt ? 'slashB' : 'slashA');
    P.slashAlt ^= 1;
    this.e.swing(1 + Math.random() * 0.1);
    this.pend = { t: now + 0.055, j };
  }
  slashHit(j) {
    const B = this.boss;
    const P = this.p;
    if (!this.inReach(3.5)) {
      this.hud.judge(j.g === 'perfect' ? '绝' : j.g === 'good' ? '合' : '失', j.g === 'miss' ? '#8a8a8a' : 'rgba(255,240,200,0.55)', j.g === 'miss' ? (j.off < 0 ? '早' : '晚') : '');
      return;
    }
    if (B.state === 'stagger') return this.deathblow();
    if (B.invuln) {
      this.e.clangDull();
      return;
    }
    if (B.defend && B.defend('slash', j)) return; // 人机对战：对手格挡 / 闪避
    this.stats.beatTotal++;
    B.chestPos(tA);
    if (j.g !== 'miss') {
      this.stats.onBeat++;
      const mul = (j.g === 'perfect' ? 1.3 : 1) * this.comboMul();
      B.damage(16 * mul, (j.g === "perfect" ? 10 : 7) * this.D.post);
      this.addCombo();
      P.qi = Math.min(100, P.qi + (j.g === 'perfect' ? 8 : 5));
      this.e.hit();
      this.fx.ink(tA, true, 0.9);
      this.fx.sparks(tA, 8, 0xff5a40, 4);
      this.hud.hit(false);
      this.hud.judge(j.g === 'perfect' ? '绝' : '合', j.g === 'perfect' ? '#ffd257' : '#f4ead2');
      this.shake = Math.max(this.shake, 0.12);
      this.hitstop = 0.035;
    } else {
      B.damage(5, 2 * this.D.post);
      this.breakCombo();
      this.e.clangDull();
      B.tipPos(tB);
      this.fx.sparks(tB, 12, 0xffd080, 5);
      this.hud.judge('失', '#9a9a9a', j.off < 0 ? '早' : '晚');
      P.stun = 0.18;
      this.shake = Math.max(this.shake, 0.1);
    }
  }
  onParry(ms) {
    const P = this.p;
    if (P.dead || this.over || P.healT > 0 || P.broken > 0) return;
    const now = performance.now() / 1000;
    if (now - P.lastParry < 0.16) return;
    P.lastParry = now;
    P.parries.push({ b: this.c.at(ms), used: false });
    if (!this.vmAnim || this.vmAnim.name.startsWith('parry')) this.vmPlay('parryFlick');
  }
  onDodge(ms) {
    const P = this.p;
    if (P.dead || this.over || P.broken > 0 || P.healT > 0) return;
    const now = performance.now() / 1000;
    if (now - P.lastDodge < 0.42 || P.dodgeT > 0) return;
    if (P.st < 8) return this.hud.judge('力竭', '#999');
    P.lastDodge = now;
    this.useSt(20);
    const k = this.app.keys;
    const mx = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0);
    let mz = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0);
    if (!mx && !mz) mz = -1;
    const sy = Math.sin(P.yaw);
    const cy = Math.cos(P.yaw);
    let wx = -sy * mz + cy * mx;
    let wz = -cy * mz - sy * mx;
    const l = Math.hypot(wx, wz) || 1;
    P.dodgeDir.set(wx / l, 0, wz / l);
    P.dodgeT = 0.24;
    P.stun = 0;
    P.dodges.push({ b: this.c.at(ms) });
    this.e.dodge();
    this.fovKick = 7;
    this.roll = -mx * 0.07;
  }
  onJump(ms) {
    const P = this.p;
    if (P.dead || this.over || !P.ground || P.broken > 0 || P.healT > 0) return;
    if (P.st < 4) return this.hud.judge('力竭', '#999');
    this.useSt(8);
    P.vy = 6.4;
    P.ground = false;
    P.jumps.push({ b: this.c.at(ms) });
    this.e.jump();
  }
  onQi(ms) {
    const P = this.p;
    if (!this.canAct()) return;
    const now = performance.now() / 1000;
    if (now - P.lastQi < 0.35) return;
    if (P.qi < 25) return this.hud.judge('内力不足', '#6aa');
    P.lastQi = now;
    P.qi -= 25;
    const j = this.judgeAt(this.c.at(ms));
    const mult = j.g === 'perfect' ? 1.5 : j.g === 'good' ? 1.2 : 0.7;
    if (j.g !== 'miss') this.hud.judge(j.g === 'perfect' ? '绝' : '合', j.g === 'perfect' ? '#9ff0ff' : '#d8f4f8');
    else this.hud.judge('失', '#8a8a8a', j.off < 0 ? '早' : '晚');
    this.spawnQi(mult);
    this.vmPlay('thrust');
    this.e.qi();
    this.fovKick = 3;
  }
  // 以下输入只有主线关卡（level.js）用得到
  onAttackUp() {}
  onSlot() {}
  onWheel() {}
  onReload() {}
  onUlt() {
    const P = this.p;
    if (!this.canAct() || this.ult) return;
    if (P.qi < 100) return this.hud.judge('内力未满', '#6aa');
    this.startUlt(this.b);
  }
  onHeal() {
    const P = this.p;
    if (!this.canAct() || P.dodgeT > 0) return;
    if (P.gourds <= 0) return this.hud.judge('酒已饮尽', '#999');
    if (P.hp >= P.maxHp) return this.hud.judge('气血充盈', '#999');
    P.gourds--;
    P.healT = 1.0;
    P.healed = false;
    this.vmPlay('heal');
    this.e.gulp();
  }
  toggleLock() {
    this.lockOn = !this.lockOn;
    this.hud.judge(this.lockOn ? '锁定' : '解锁', '#ddd');
  }

  // ---------- 判定 ----------
  evalMove(m, b) {
    const P = this.p;
    const bd = this.c.bd;
    const good = this.D.good / bd;
    const perf = this.D.perfect / bd;
    if (m.resp === 'parry' && P.broken <= 0) {
      let best = null;
      for (const x of P.parries) if (!x.used && Math.abs(x.b - m.hit) <= good && (!best || Math.abs(x.b - m.hit) < Math.abs(best.b - m.hit))) best = x;
      if (best) {
        best.used = true;
        return Math.abs(best.b - m.hit) <= perf ? 'perfect' : 'parry';
      }
    }
    if (m.resp !== 'jump') {
      const ifr = 0.3 / bd;
      for (const x of P.dodges) if (x.b >= m.hit - ifr && x.b <= m.hit + good) return m.resp === 'dodge' && Math.abs(x.b - m.hit) <= perf * 1.7 ? 'mikiri' : 'dodged';
    }
    if (m.resp === 'jump') {
      const pre = 0.5 / bd;
      for (const x of P.jumps) if (x.b >= m.hit - pre && x.b <= m.hit + good * 0.7) return Math.abs(x.b - (m.hit - 0.12 / bd)) <= perf * 1.8 ? 'leapP' : 'leap';
      if (P.pos.y > 0.35) return 'leap';
    }
    if (m.resp === 'parry' && P.guard) return 'guard';
    return null;
  }

  resolveMoves(b) {
    const good = this.D.good / this.c.bd;
    for (const m of this.boss.moves) {
      if (m.done || m.cancel || b < m.hit) continue;
      if (this.p.dead) {
        m.done = true;
        m.res = 'whiff';
        continue;
      }
      let r = this.evalMove(m, b);
      if (!r && b >= m.hit + good) r = 'hit';
      if (r) this.applyMove(m, r);
    }
  }

  applyMove(m, r) {
    m.done = true;
    const P = this.p;
    const B = this.boss;
    const k = KINDS[m.kind];
    const D = this.D;
    if (r === 'hit' && k.melee && this.distToBoss() > 3.9) r = 'whiff';
    m.res = r;
    const cp = m.pr ? m.pr.pos : this.clashPoint(tA);
    switch (r) {
      case 'perfect':
        this.e.clang(true);
        this.fx.sparks(cp, 34, 0xffd36a, 7);
        this.fx.glow(cp, 0xfff0b0, 1.4, 0.25);
        B.addPosture(k.post * D.post);
        P.qi = Math.min(100, P.qi + 12);
        P.st = Math.min(100, P.st + 8);
        this.addCombo();
        this.stats.parries++;
        this.stats.perfect++;
        this.app.post?.pulse('perfect');
        this.hud.judge('绝·弹', '#ffd257');
        this.hitstop = 0.07;
        this.shake = Math.max(this.shake, 0.12);
        this.vmPlay('parryHit');
        B.flinch = 0.7;
        if (m.pr) this.deflect(m.pr, true);
        break;
      case 'parry':
        this.e.clang(false);
        this.fx.sparks(cp, 16, 0xffc860, 5);
        B.addPosture(k.post * 0.45 * D.post);
        P.qi = Math.min(100, P.qi + 5);
        this.useSt(6);
        this.addCombo();
        this.stats.parries++;
        this.hud.judge('弹', '#f4ead2');
        this.hitstop = 0.03;
        this.shake = Math.max(this.shake, 0.08);
        this.vmPlay('parryHit');
        if (m.pr) this.deflect(m.pr, false);
        break;
      case 'guard':
        this.e.clangDull();
        this.fx.sparks(cp, 8, 0xffb050, 3);
        this.useSt(24 * (k.dmg / 15));
        this.hurt(k.dmg * B.dmgMul * 0.12, true);
        this.hud.judge('格', '#aaa');
        this.vmPlay('parryHit');
        if (P.st <= 0) {
          P.broken = 1.0;
          this.hurt(k.dmg * B.dmgMul * 0.35, false);
          this.hud.judge('破防', '#ff6050');
        }
        if (m.pr) m.pr.state = 'burst';
        break;
      case 'mikiri':
        this.e.mikiri();
        B.addPosture(12 * D.post);
        P.qi = Math.min(100, P.qi + 15);
        this.addCombo();
        this.stats.dodges++;
        this.hud.judge('见切', '#ff7a5a');
        this.app.post?.pulse('mikiri');
        this.slowmo = 0.22;
        break;
      case 'dodged':
        if (m.resp === 'dodge') {
          this.addCombo();
          this.stats.dodges++;
          P.qi = Math.min(100, P.qi + 5);
          this.hud.judge('闪', '#f4ead2');
        }
        break;
      case 'leap':
      case 'leapP':
        this.addCombo();
        this.stats.jumps++;
        P.qi = Math.min(100, P.qi + (r === 'leapP' ? 12 : 6));
        if (r === 'leapP') B.addPosture(8 * D.post);
        this.hud.judge(r === 'leapP' ? '凌空' : '跃', '#7fdcec');
        break;
      case 'whiff':
        break;
      case 'hit':
        this.hurt(k.dmg * B.dmgMul, false);
        if (m.pr) m.pr.state = 'burst';
        break;
    }
  }

  hurt(raw, chip) {
    const P = this.p;
    if (P.dead) return;
    P.hp -= raw * this.D.dmg;
    if (!chip) {
      this.breakCombo();
      this.stats.hits++;
      this.e.hurt();
      this.shake = Math.max(this.shake, 0.38);
      this.hud.hurt();
      this.app.post?.pulse('hurt', Math.min(1, raw / 20));
      P.stun = Math.max(P.stun, 0.2);
      if (P.healT > 0) {
        if (!P.healed) this.hud.judge('酒洒了', '#aaa');
        P.healT = 0;
        P.healed = true;
        this.vmAnim = null;
      }
      this.roll = (Math.random() - 0.5) * 0.14;
      const dx = P.pos.x - this.boss.pos.x;
      const dz = P.pos.z - this.boss.pos.z;
      const d = Math.hypot(dx, dz) || 1;
      P.vel.x += (dx / d) * 4;
      P.vel.z += (dz / d) * 4;
    }
    if (this.tut && P.hp < 15) P.hp = 15;
    if (P.hp <= 0) {
      P.hp = 0;
      this.die();
    }
  }

  deathblow() {
    const B = this.boss;
    const P = this.p;
    this.stats.deathblows++;
    this.vmPlay('death');
    this.e.deathblow();
    this.hud.big('斩', 'kill', 1100);
    this.hud.inkSlash();
    this.app.post?.pulse('deathblow');
    this.hitstop = 0.16;
    this.slowmo = 0.6;
    this.shake = 0.5;
    B.chestPos(tA);
    this.fx.ink(tA, true, 2.4);
    this.fx.ink(tA.clone().add(tB.set(0.3, 0.3, 0)), false, 1.6);
    this.fx.sparks(tA, 40, 0xff3020, 8);
    P.qi = Math.min(100, P.qi + 20);
    this.addCombo();
    B.deathblown();
  }

  die() {
    if (this.over) return;
    this.p.dead = true;
    this.over = 'dead';
    this.overT = 0;
    this.e.die();
    this.e.fadeMusic(0, 1.6);
    this.hud.big('死', 'dead', 2600);
    this.boss.cancelMoves();
  }
  win() {
    if (this.over) return;
    this.over = 'win';
    this.overT = 0;
    this.stats.time = (performance.now() - this.stats.t0) / 1000;
    this.e.gong(this.e.T + 0.05, 0.7, 98, this.e.sfx);
    this.e.fadeMusic(0, 3.5);
    this.slowmo = 1.0;
    setTimeout(() => this.hud.big('胜', 'win', 2600), 450);
  }

  // ---------- 飞行物 ----------
  spawnProj(m) {
    const k = KINDS[m.kind];
    const B = this.boss;
    const { g, mats } = projMesh(k.proj);
    const from = new THREE.Vector3();
    if (k.proj === 'dart' || k.proj === 'needle') B.handPos(from);
    else if (k.proj === 'wave' || k.proj === 'ring') from.set(B.pos.x, 0, B.pos.z);
    else B.chestPos(from);
    this.scene.add(g);
    const pr = { m, kind: k.proj, t0: m.ab, t1: m.hit, from, pos: from.clone(), dir: new THREE.Vector3(0, 0, 1), g, mats, state: 'fly', age: 0, R: 0 };
    g.position.copy(from);
    m.pr = pr;
    this.proj.push(pr);
  }
  deflect(pr, perfect) {
    pr.state = 'back';
    pr.tb = this.b;
    pr.backFrom = pr.pos.clone();
    pr.perfect = perfect;
  }
  updateProj(dt, b) {
    const P = this.p;
    const B = this.boss;
    const bd = this.c.bd;
    for (const pr of this.proj) {
      pr.age += dt;
      const low = pr.kind === 'wave' || pr.kind === 'ring';
      tA.set(P.pos.x, low ? 0 : P.pos.y + 1.35, P.pos.z);
      if (pr.state === 'fly') {
        const u = clamp((b - pr.t0) / (pr.t1 - pr.t0), 0, 1);
        if (pr.kind === 'ring') {
          pr.R = Math.max(0.05, Math.hypot(P.pos.x - pr.from.x, P.pos.z - pr.from.z) * u);
          pr.g.position.set(pr.from.x, 0.3, pr.from.z);
          pr.g.scale.set(pr.R, 1, pr.R);
          pr.pos.set(P.pos.x, 0.3, P.pos.z);
        } else {
          pr.pos.lerpVectors(pr.from, tA, u);
          if (pr.kind === 'dart' || pr.kind === 'blade') pr.pos.y += Math.sin(u * Math.PI) * 0.3;
          pr.dir.subVectors(tA, pr.from);
          if (low) pr.dir.y = 0;
          pr.dir.normalize();
          pr.g.position.copy(pr.pos);
          pr.g.lookAt(tB.copy(pr.pos).add(pr.dir));
          if (pr.kind === 'blade') pr.g.rotateZ(Math.sin(pr.age * 10) * 0.3);
        }
        if (pr.m.done && u >= 1 && pr.state === 'fly') {
          const r = pr.m.res;
          if (r === 'hit' || r === 'whiff') pr.state = 'burst';
          else if (r !== 'perfect' && r !== 'parry') {
            pr.state = 'pass';
            pr.pt = 0;
            pr.speed = pr.from.distanceTo(tA) / Math.max(0.1, (pr.t1 - pr.t0) * bd);
          }
        }
      } else if (pr.state === 'pass') {
        pr.pt += dt;
        if (pr.kind === 'ring') {
          pr.R += dt * pr.speed;
          pr.g.scale.set(pr.R, 1, pr.R);
        } else {
          pr.pos.addScaledVector(pr.dir, pr.speed * dt);
          pr.g.position.copy(pr.pos);
        }
        for (const mt of pr.mats) mt.opacity = Math.max(0, 1 - pr.pt / 0.5);
        if (pr.pt > 0.5) pr.state = 'dead';
      } else if (pr.state === 'back') {
        const u = clamp((b - pr.tb) / 0.5, 0, 1);
        B.chestPos(tB);
        pr.pos.lerpVectors(pr.backFrom, tB, u);
        pr.g.position.copy(pr.pos);
        pr.g.lookAt(tB);
        if (u >= 1) {
          if (B.alive && B.damage(pr.perfect ? 16 : 8, (pr.perfect ? 7 : 3) * this.D.post)) {
            this.fx.sparks(tB, 14, 0xffd060, 5);
            this.e.hit();
          }
          pr.state = 'dead';
        }
      } else if (pr.state === 'burst') {
        this.fx.sparks(pr.pos, 10, pr.kind === 'needle' ? 0xff5030 : 0xffd080, 4);
        if (pr.kind === 'ring' || pr.kind === 'wave') this.fx.shock(tA.set(P.pos.x, 0.1, P.pos.z), 0x7fe8ff, 2.5, 0.4);
        pr.state = 'dead';
      } else if (pr.state === 'fade') {
        for (const mt of pr.mats) mt.opacity = Math.max(0, mt.opacity - dt * 4);
        pr.pt = (pr.pt || 0) + dt;
        if (pr.pt > 0.3) pr.state = 'dead';
      }
    }
    for (let i = this.proj.length - 1; i >= 0; i--) {
      const pr = this.proj[i];
      if (pr.state !== 'dead') continue;
      this.scene.remove(pr.g);
      pr.g.traverse((o) => o.geometry && o.geometry.dispose());
      for (const mt of pr.mats) mt.dispose();
      this.proj.splice(i, 1);
    }
  }

  spawnQi(mult) {
    const cam = this.camera;
    const dir = new THREE.Vector3();
    cam.getWorldDirection(dir);
    const g = new THREE.Group();
    const m1 = addM(0xbff4ff, 0.95);
    const m2 = addM(0x4fd0ff, 0.6);
    const a = new THREE.Mesh(new THREE.RingGeometry(0.5, 0.78, 28, 1, 0.15, Math.PI - 0.3), m1);
    const b = new THREE.Mesh(new THREE.RingGeometry(0.4, 0.95, 28, 1, 0.05, Math.PI - 0.1), m2);
    b.position.z = -0.15;
    g.add(a, b);
    const sp = glowSp(0x9fe8ff, 1.6, 0.5);
    g.add(sp);
    const pos = cam.position.clone().addScaledVector(dir, 1.0);
    pos.y -= 0.1;
    g.position.copy(pos);
    g.lookAt(tA.copy(pos).add(dir));
    g.rotateZ(Math.PI + (Math.random() - 0.5) * 0.6);
    this.scene.add(g);
    this.myProj.push({ g, pos, dir, speed: 40, life: 1.1, mult, mats: [m1, m2, sp.material] });
  }
  updateMyProj(dt) {
    const B = this.boss;
    for (const q of this.myProj) {
      q.life -= dt;
      if (q.life <= 0) continue;
      for (let s = 0; s < 3 && q.life > 0; s++) {
        q.pos.addScaledVector(q.dir, (q.speed * dt) / 3);
        if (!B.alive || B.invuln) continue;
        const sc = B.model.scale;
        const hx = q.pos.x - B.pos.x;
        const hz = q.pos.z - B.pos.z;
        const hy = q.pos.y - (B.y + 1.68 * sc);
        const head = hx * hx + hz * hz + hy * hy < 0.3 * 0.3 * sc * sc;
        const body = hx * hx + hz * hz < 0.55 * 0.55 * sc * sc && q.pos.y > B.y + 0.1 && q.pos.y < B.y + 1.58 * sc;
        if ((head || body) && B.state === 'stagger') {
          this.fx.sparks(q.pos, 30, 0x9fe8ff, 7);
          this.hud.judge('御剑', '#9ff0ff');
          this.deathblow();
          q.life = 0;
          continue;
        }
        if ((head || body) && B.defend && B.defend('qi', q)) continue; // 人机对战：剑气被拨开 / 闪过
        if (head || body) {
          const dmg = 40 * q.mult * (head ? 1.6 : 1);
          B.damage(dmg, 10 * q.mult * this.D.post);
          this.fx.sparks(q.pos, 22, 0x9fe8ff, 6);
          this.fx.ink(q.pos, true, 0.9);
          this.hud.hit(head);
          if (head) this.hud.judge('要害', '#ff6a50');
          this.e.hit();
          this.stats.qiHits++;
          q.life = 0;
        }
      }
      q.g.position.copy(q.pos);
      const f = clamp(q.life / 0.3, 0, 1);
      q.mats[0].opacity = 0.95 * f;
      q.mats[1].opacity = 0.6 * f;
    }
    for (let i = this.myProj.length - 1; i >= 0; i--) {
      const q = this.myProj[i];
      if (q.life > 0) continue;
      this.scene.remove(q.g);
      q.g.traverse((o) => o.geometry && o.geometry.dispose());
      for (const m of q.mats) m.dispose();
      this.myProj.splice(i, 1);
    }
  }

  startUlt(b) {
    const P = this.p;
    P.qi = 0;
    this.stats.ults++;
    const b0 = Math.ceil(b * 2) / 2 + 0.5;
    const mat = new THREE.MeshBasicMaterial({ color: 0xbff0ff, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false });
    const mode = this.stage.song.mode;
    const root = this.song.root;
    this.ult = { swords: [], mat };
    for (let i = 0; i < 12; i++) {
      const sw = makeJian(mat, mat, mat, 0.75);
      sw.group.add(glowSp(0x7fd8ff, 0.7, 0.5));
      sw.group.position.copy(P.pos).add(tA.set(0, 1.4, 0));
      sw.group.scale.setScalar(0.01);
      this.scene.add(sw.group);
      const lb = b0 + i * 0.5;
      const note = root + 12 + mode[i % 5] + 12 * Math.floor(i / 5);
      this.e.pluck(this.c.b2t(lb), note, 0.35, 'pipa', { dest: this.e.sfx });
      this.ult.swords.push({ g: sw.group, lb, i, state: 'wait', from: new THREE.Vector3(), s: 0 });
    }
    this.hud.big('万剑归宗', 'ult', 1500);
    this.e.gong(this.e.T, 0.4, 147, this.e.sfx);
    this.vmPlay('ult');
    this.fovKick = 5;
  }
  updateUlt(dt, b) {
    if (!this.ult) return;
    const P = this.p;
    const B = this.boss;
    let alive = 0;
    for (const s of this.ult.swords) {
      if (s.state === 'done') continue;
      alive++;
      B.chestPos(tC);
      if (s.state === 'wait') {
        const a = (s.i / 11 - 0.5) * 2.6;
        const lx = Math.sin(a) * 1.7;
        const ly = 2.1 + Math.cos(a) * 0.7;
        const lz = 0.9;
        const cy = Math.cos(P.yaw);
        const sy = Math.sin(P.yaw);
        tA.set(P.pos.x + lx * cy + lz * sy, P.pos.y + ly, P.pos.z - lx * sy + lz * cy);
        s.g.position.lerp(tA, 1 - Math.exp(-dt * 10));
        s.s = Math.min(1, s.s + dt * 4);
        s.g.scale.setScalar(s.s);
        if (b >= s.lb) {
          s.state = 'fly';
          s.from.copy(s.g.position);
        }
      } else {
        const u = clamp((b - s.lb) / 0.5, 0, 1);
        s.g.position.lerpVectors(s.from, tC, u * u);
        if (u >= 1) {
          s.state = 'done';
          s.g.visible = false;
          if (B.alive && B.damage(13, 5 * this.D.post)) {
            this.fx.sparks(tC, 10, 0x9fe8ff, 5);
            this.hud.hit(false);
          }
          this.e.hit();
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

  // ---------- 教学 ----------
  tutEnter(i) {
    this.tutStep = i;
    const s = TUT_STEPS[i];
    this.tutBase = s.key ? this.stats[s.key] : 0;
    this.tutMissBase = this.tutMisses();
    this.tutTip = false;
    this.tutPats = s.pats || [];
    this.tutCoach = s.coach || null;
    this.tutKey = s.coachKey || '';
    if (s.setup) s.setup(this);
    // 课程卡：先讲清这一式；卡片收起前木人不出招
    const beats = s.end ? 0 : 5;
    this.tutCardUntil = this.b + beats;
    this.hud.tutCard(s, i, TUT_STEPS.length - 1, s.end ? 9000 : beats * this.c.bd * 1000);
    this.boss.nextDec = this.b + (s.end ? 2 : beats + 1);
    if (s.end) this.app.markTutorial();
  }
  // 失误次数：挨打 + 乱拍出剑
  tutMisses() {
    return this.stats.hits + (this.stats.beatTotal - this.stats.onBeat);
  }
  tutUpdate() {
    const s = TUT_STEPS[this.tutStep];
    if (!s) return;
    if (s.end) return this.hud.tut(s.text, '', '');
    const val = s.key ? this.stats[s.key] - this.tutBase : 0;
    if (!this.tutTip && s.tip && this.tutMisses() - this.tutMissBase >= 2) this.tutTip = true;
    this.hud.tut(`<em class="tn">第${s.n}式 · ${s.name}</em>${s.text}`, s.need ? `${Math.min(val, s.need)} / ${s.need}` : '', this.tutTip ? s.tip : '');
    if (s.key ? val >= s.need : s.done(this)) {
      this.e.chime();
      this.hud.big('过', 'tpass', 900);
      this.tutEnter(this.tutStep + 1);
    }
  }
  get tutDone() {
    return this.tut && !!TUT_STEPS[this.tutStep]?.end;
  }

  // ---------- 主循环 ----------
  // 时钟推进：返回本帧的拍位与（含顿帧 / 慢动作的）逻辑时间步，主线关卡 LevelGame 也用它
  tick(rdt) {
    this.e.sync();
    let b = this.c.now();
    const nowMs = performance.now();
    const realDt = this.lastNowMs ? Math.min(1, (nowMs - this.lastNowMs) / 1000) : rdt;
    this.lastNowMs = nowMs;
    const maxStep = (realDt / this.c.bd) * 1.6 + 0.08;
    if (this.lastB > -50 && b > this.lastB + maxStep) b = this.lastB + maxStep;
    this.lastB = b;
    this.b = b;
    this.now = performance.now() / 1000;
    this.hitstop -= rdt;
    this.slowmo -= rdt;
    const ts = this.hitstop > 0 ? 0.06 : this.slowmo > 0 ? 0.35 : 1;
    return { b, realDt, dt: rdt * ts };
  }
  update(rdt) {
    const { b, realDt, dt } = this.tick(rdt);

    if (!this.tut && !this.fightOn) {
      const marks = [
        [5, '三'],
        [6, '二'],
        [7, '一'],
        [8, '战'],
      ];
      while (this.cd < 4 && b >= marks[this.cd][0]) {
        const ch = marks[this.cd][1];
        this.hud.big(ch, this.cd === 3 ? 'fight' : 'count', this.cd === 3 ? 900 : 480);
        if (this.cd === 3) {
          this.e.gong(this.e.T, 0.45, 110, this.e.sfx);
          this.fightOn = true;
          this.boss.state = 'idle';
          this.boss.nextDec = 9;
        }
        this.cd++;
      }
      if (b > 7.5 && this.c.level < 1) this.c.level = 1;
    }

    this.updatePlayer(dt, b);
    this.boss.update(dt, b);
    this.resolveMoves(b);
    this.updateProj(dt, b);
    this.updateMyProj(dt);
    this.updateUlt(dt, b);
    this.fx.update(dt);
    this.updateCamera(rdt, b);
    this.world.update(rdt, b, this.camera);
    this.updateVM(rdt, b);
    this.hud.update(this, rdt);
    if (this.tut) this.tutUpdate();
    if (this.boss.moves.length > 12) this.boss.moves = this.boss.moves.filter((m) => !m.done || b - m.hit < 0.5);

    if (this.over) {
      this.overT += Math.max(rdt, realDt);
      if (!this.overShown && this.overT > (this.over === 'dead' ? 2.6 : 3.8)) {
        this.overShown = true;
        this.app.toHub('train'); // 关卡与论剑各有各的结算；只剩练功房会走到这里
      }
    }
  }

  updatePlayer(dt, b) {
    const P = this.p;
    const k = this.app.keys;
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
        P.hp = Math.min(P.maxHp, P.hp + 40);
        this.e.heal();
        this.stats.heals++;
        this.hud.judge('回气', '#9fe0a0');
        this.fx.sparks(tA.copy(P.pos).add(tB.set(0, 1, 0)), 16, 0x9fe0a0, 2);
      }
    }
    P.guard = this.app.parryHeld && P.broken <= 0 && P.healT <= 0 && P.dodgeT <= 0;
    const mx = (k.KeyD ? 1 : 0) - (k.KeyA ? 1 : 0);
    const mz = (k.KeyW ? 1 : 0) - (k.KeyS ? 1 : 0);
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
      P.vel.set(P.dodgeDir.x * sp, 0, P.dodgeDir.z * sp);
    } else {
      const spd = P.broken > 0 ? 0.6 : P.healT > 0 ? 1.6 : P.guard ? 2.6 : 5.2;
      const a = 1 - Math.exp(-dt * (P.ground ? 14 : 3));
      P.vel.x += (wx * spd - P.vel.x) * a;
      P.vel.z += (wz * spd - P.vel.z) * a;
    }
    P.pos.x += P.vel.x * dt;
    P.pos.z += P.vel.z * dt;
    if (!P.ground) {
      P.vy -= 22 * dt;
      P.pos.y += P.vy * dt;
      if (P.pos.y <= 0) {
        P.pos.y = 0;
        P.vy = 0;
        P.ground = true;
        this.e.land();
      }
    }
    const R = this.world.arenaR - 0.4;
    const r = Math.hypot(P.pos.x, P.pos.z);
    if (r > R) {
      P.pos.x *= R / r;
      P.pos.z *= R / r;
    }
    const B = this.boss;
    const dx = P.pos.x - B.pos.x;
    const dz = P.pos.z - B.pos.z;
    const d = Math.hypot(dx, dz);
    if (B.alive && d < 1.7 && d > 1e-4 && B.y < 1) {
      P.pos.x += (dx / d) * (1.7 - d);
      P.pos.z += (dz / d) * (1.7 - d);
    }
    const hs = Math.hypot(P.vel.x, P.vel.z);
    if (P.ground) P.walk += hs * dt * 1.9;
    if (now - P.lastStam > 0.4 && P.dodgeT <= 0) P.st = Math.min(100, P.st + dt * (P.guard ? 12 : 34));
    const cut = b - 3;
    if (P.parries.length > 8) P.parries = P.parries.filter((x) => x.b > cut);
    if (P.dodges.length > 8) P.dodges = P.dodges.filter((x) => x.b > cut);
    if (P.jumps.length > 8) P.jumps = P.jumps.filter((x) => x.b > cut);
    if (this.pend && performance.now() / 1000 >= this.pend.t) {
      const j = this.pend.j;
      this.pend = null;
      this.slashHit(j);
    }
  }

  updateCamera(rdt, b) {
    const P = this.p;
    const cam = this.camera;
    const B = this.boss;
    if (this.lockOn && B.alive && !P.dead) {
      const dx = B.pos.x - P.pos.x;
      const dz = B.pos.z - P.pos.z;
      const ty = Math.atan2(-dx, -dz);
      P.yaw += angDiff(P.yaw, ty) * (1 - Math.exp(-rdt * 9));
      const tp = Math.atan2(B.y + 1.2 - (P.pos.y + 1.62), Math.hypot(dx, dz));
      P.pitch += (tp - P.pitch) * (1 - Math.exp(-rdt * 5));
    }
    this.shake = Math.max(0, this.shake - rdt * 1.8);
    const sh = this.shake * this.shake * 0.12;
    let eye = 1.62;
    if (P.dead) eye = lerp(1.62, 0.35, clamp(this.overT / 1.1, 0, 1));
    const hs = Math.hypot(P.vel.x, P.vel.z);
    const bob = P.ground && !P.dead ? Math.sin(P.walk * 2) * 0.03 * Math.min(1, hs / 5) : 0;
    cam.position.set(P.pos.x, P.pos.y + eye + bob, P.pos.z);
    this.roll = damp(this.roll, P.dead ? 1.1 : 0, P.dead ? 2 : 6, rdt);
    cam.rotation.set(P.pitch + (Math.random() - 0.5) * sh, P.yaw + (Math.random() - 0.5) * sh, this.roll + (Math.random() - 0.5) * sh * 0.5);
    this.fovKick = damp(this.fovKick, 0, 6, rdt);
    const fr = b - Math.floor(b);
    const pulse = b > 0 && !P.dead ? Math.exp(-fr * 8) : 0;
    const fov = this.S.fov + this.fovKick + pulse * 0.35;
    if (Math.abs(cam.fov - fov) > 0.01) {
      cam.fov = fov;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
  }

  updateVM(dt, b) {
    const P = this.p;
    const vm = this.vm;
    let tp = null;
    let tr = null;
    let rate = 16;
    const A = this.vmAnim;
    if (A) {
      A.t += dt;
      const fr = VM_ANIMS[A.name];
      const end = fr[fr.length - 1][0] + 0.04;
      if (A.t <= end) {
        let i = 0;
        while (i < fr.length - 1 && fr[i + 1][0] < A.t) i++;
        const f0 = fr[i];
        const f1 = fr[Math.min(i + 1, fr.length - 1)];
        const u = f1 === f0 ? 1 : ease((A.t - f0[0]) / (f1[0] - f0[0]));
        tp = [lerp(f0[1][0], f1[1][0], u), lerp(f0[1][1], f1[1][1], u), lerp(f0[1][2], f1[1][2], u)];
        tr = [lerp(f0[2][0], f1[2][0], u), lerp(f0[2][1], f1[2][1], u), lerp(f0[2][2], f1[2][2], u)];
        rate = 45;
      } else this.vmAnim = null;
    }
    if (!tp) {
      const base = P.guard ? VM_GUARD : VM_IDLE;
      tp = base[0];
      tr = base[1];
    }
    const fr = b - Math.floor(b);
    const pulse = b > 0 ? Math.exp(-fr * 8) : 0;
    const hs = Math.min(1, Math.hypot(P.vel.x, P.vel.z) / 5);
    const bx = Math.sin(P.walk) * 0.014 * hs;
    const by = Math.abs(Math.cos(P.walk)) * 0.016 * hs + pulse * 0.008 + (P.dead ? 0.4 : 0);
    const k = 1 - Math.exp(-dt * rate);
    this.vmP.x += (tp[0] + bx - this.vmP.x) * k;
    this.vmP.y += (tp[1] - by - this.vmP.y) * k;
    this.vmP.z += (tp[2] - this.vmP.z) * k;
    this.vmR.x += (tr[0] - this.vmR.x) * k;
    this.vmR.y += (tr[1] - this.vmR.y) * k;
    this.vmR.z += (tr[2] - this.vmR.z) * k;
    vm.rig.position.copy(this.vmP);
    vm.rig.rotation.set(this.vmR.x, this.vmR.y, this.vmR.z);
    const E = tA.set(0.6, -0.9, 0.12);
    vm.armR.g.position.copy(E);
    vm.armR.g.lookAt(vm.rig.position);
    vm.armR.g.scale.set(1, 1, E.distanceTo(vm.rig.position));
    if (P.healT > 0) {
      const u = 1 - P.healT / 1.0;
      const kk = u < 0.25 ? u / 0.25 : u > 0.8 ? (1 - u) / 0.2 : 1;
      const e = ease(kk);
      vm.lh.visible = true;
      vm.armL.g.visible = true;
      vm.lh.position.set(lerp(-0.45, -0.06, e), lerp(-0.85, -0.13, e), lerp(-0.35, -0.3, e));
      vm.lh.rotation.set(-0.2 * e, 0, lerp(0, -2.0, e));
      const E2 = tB.set(-0.6, -0.95, 0.1);
      vm.armL.g.position.copy(E2);
      vm.armL.g.lookAt(vm.lh.position);
      vm.armL.g.scale.set(1, 1, E2.distanceTo(vm.lh.position));
    } else {
      vm.lh.visible = false;
      vm.armL.g.visible = false;
    }
    const q = P.qi >= 100 ? 0.35 + 0.25 * Math.sin(performance.now() / 160) : P.guard ? 0.12 : 0;
    vm.metal.emissive.setRGB(q * 0.5, q * 0.85, q);
    vm.root.updateMatrixWorld(true);
    vm.tip.getWorldPosition(tA);
    vm.base.getWorldPosition(tB);
    const swing = this.vmAnim && (this.vmAnim.name === 'slashA' || this.vmAnim.name === 'slashB' || this.vmAnim.name === 'death') && this.vmAnim.t > 0.04 && this.vmAnim.t < 0.22;
    this.vmTrail.push(tB, tA, swing ? 0.9 : 0, this.p.combo >= 10 ? '#ffd27a' : '#e8f4ff');
  }

  render(r) {
    const post = this.app.post;
    if (post) return post.render(this.scene, this.camera, this.p.dead ? null : this.vmScene, this.vmCam, { dead: this.over === 'dead' });
    r.clear();
    r.render(this.scene, this.camera);
    r.clearDepth();
    if (!this.p.dead) r.render(this.vmScene, this.vmCam);
  }
  resize() {
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.vmCam.aspect = innerWidth / innerHeight;
    this.vmCam.updateProjectionMatrix();
  }
  dispose() {
    this.boss.dispose();
    disposeScene(this.scene);
    disposeScene(this.vmScene);
  }
}
