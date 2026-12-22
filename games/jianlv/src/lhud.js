import * as THREE from 'three';
import { GLYPH, RESP_COLOR } from './data.js';
import { WEAPONS } from './arsenal.js';
import { BRUSH, clamp, lerp } from './util.js';

// =====================================================================
//  主线关卡的 HUD：动态准星、来招方位、伤害数字、兵器栏、目标、金币、旁白
//  以混入方式挂到 HUD 上（update 时由 game.camp 分流）
// =====================================================================
const $ = (id) => document.getElementById(id);
const V = new THREE.Vector3();
const C = new THREE.Vector3();
const TAU = Math.PI * 2;
const esc = (s) => String(s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c]);

export const levelHud = {
  levelStart(g) {
    this.L = { ws: '', gold: -1, obj: null, prog: null };
    this.hurts = [];
    this.kills = [];
    this.km = 0;
    this.skT = 0;
    document.body.classList.add('camp');
    $('bb').classList.toggle('off', !g.stage.boss);
    $('lv-bark').classList.remove('on');
    $('lv-tag').textContent = `${g.lv.chapter} · ${g.lv.title}`;
    this.updateWeapons(g);
  },
  levelEnd() {
    document.body.classList.remove('camp');
    $('bb').classList.remove('off');
    $('lv-bark').classList.remove('on');
    clearTimeout(this.bkT);
  },
  bark(name, text, ms = 3800) {
    const b = $('lv-bark');
    b.innerHTML = (name ? `<b>${esc(name)}</b>` : '') + `<span>${esc(text)}</span>`;
    b.classList.remove('on');
    void b.offsetWidth;
    b.classList.add('on');
    clearTimeout(this.bkT);
    this.bkT = setTimeout(() => b.classList.remove('on'), ms);
  },
  newObj() {
    const o = $('lv-obj');
    o.classList.remove('pop');
    void o.offsetWidth;
    o.classList.add('pop');
  },
  weaponName(n) {
    this.wn = { n, t: 0 };
  },
  skill(n) {
    this.judge(n, '#9ff0ff');
  },
  flash(t) {
    this.judge(t, '#9fd0ff');
  },
  hurtDir(p, g) {
    const P = g.p;
    this.hurts.push({ a: Math.atan2(-(p.x - P.pos.x), -(p.z - P.pos.z)), t: 0 });
    if (this.hurts.length > 5) this.hurts.shift();
  },
  kill(head, streak) {
    this.km = 1;
    this.kmHead = head;
    this.kmN = streak;
  },
  updateWeapons(g) {
    const s = g.slots.map((id, i) => {
      if (!id) return `<div class="w no"><kbd>${i + 1}</kbd><b>——</b></div>`;
      const w = WEAPONS[id];
      const lv = g.ws[id].lv;
      return `<div class="w${g.wid === id ? ' on' : ''}" data-w="${id}"><kbd>${i + 1}</kbd><b>${w.name}${lv ? `<sup>${'一二三'[lv - 1]}重</sup>` : ''}</b></div>`;
    });
    $('lv-ws').innerHTML = s.join('');
  },
  updateLevel(g, dt) {
    const L = this.L;
    const st = g.wst;
    const w = g.w;
    const key = g.wid + g.slots.join() + Object.values(g.ws).map((x) => x.lv).join();
    if (L.ws !== key) {
      L.ws = key;
      this.updateWeapons(g);
    }
    const am = w.mag ? `${st.ammo}<small>/${st.mag}</small>` : w.id === 'gong' ? '∞' : w.slot === 'm' ? '' : '∞';
    if (L.am !== am) {
      L.am = am;
      $('lv-am').innerHTML = am;
      $('lv-am').classList.toggle('low', !!w.mag && st.ammo <= Math.ceil(st.mag * 0.25));
    }
    const sk = `${w.skill}|${g.p.qi >= 25}`;
    if (L.sk !== sk) {
      L.sk = sk;
      $('lv-sk').innerHTML = `<kbd>E</kbd>${w.skill}`;
      $('lv-sk').classList.toggle('ok', g.p.qi >= 25);
    }
    const gd = Math.round(g.goldShow);
    if (L.gold !== gd) {
      L.gold = gd;
      $('lv-gold').textContent = gd;
    }
    if (L.obj !== g.obj.t) {
      L.obj = g.obj.t;
      $('lv-obj').firstElementChild.textContent = g.obj.t;
      $('lv-obj').style.visibility = g.obj.t ? '' : 'hidden';
    }
    if (L.prog !== g.obj.p) {
      L.prog = g.obj.p;
      $('lv-obj').lastElementChild.textContent = g.obj.p;
    }
    const none = !!g.boss.none || (!g.boss.alive && !g.felled) || g.bossHide;
    if (L.none !== none) {
      L.none = none;
      $('bb').classList.toggle('off', none);
    }
    this.update(g, dt);
  },
  // 世界坐标 → 屏幕；背后返回 null
  proj(p, g) {
    V.copy(p).applyMatrix4(g.camera.matrixWorldInverse);
    if (V.z > -0.1) return null;
    V.applyMatrix4(g.camera.projectionMatrix);
    return [(V.x * 0.5 + 0.5) * this.W, (0.5 - V.y * 0.5) * this.H, V.z];
  },
  drawLevel(g, dt) {
    const x = this.x;
    const W = this.W;
    const H = this.H;
    x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    x.clearRect(0, 0, W, H);
    this.fontCheck();
    const cx = W / 2;
    const cy = H / 2;
    const b = g.b;
    const P = g.p;
    const ui = this.ui;
    if (P.dead) return this.drawSlash(x, dt);
    x.lineCap = 'round';
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.lineJoin = 'round';
    this.drawMarks(g, x, cx, cy, ui);
    this.drawNums(g, x, ui);
    this.drawCross(g, x, cx, cy, ui, b, dt);
    this.drawThreats(g, x, cx, cy, ui, b);
    this.drawBeat(g, x, cx, cy, ui, b);
    this.drawJudges(x, cx, cy + 118 * ui, ui, dt);
    // 受击方位
    for (const h of this.hurts) {
      h.t += dt;
      const a = -(h.a - P.yaw) - Math.PI / 2;
      x.globalAlpha = clamp(1.1 - h.t, 0, 1) * 0.85;
      x.strokeStyle = '#ff3a26';
      x.lineWidth = 9 * ui;
      x.lineCap = 'butt';
      x.beginPath();
      x.arc(cx, cy, 128 * ui, a - 0.3, a + 0.3);
      x.stroke();
      x.lineCap = 'round';
    }
    this.hurts = this.hurts.filter((h) => h.t < 1.1);
    x.globalAlpha = 1;
    if (this.wn) {
      this.wn.t += dt;
      const a = clamp(1.3 - this.wn.t, 0, 1);
      if (a <= 0) this.wn = null;
      else {
        x.globalAlpha = a;
        x.font = `${Math.round(30 * ui)}px ${BRUSH}`;
        x.lineWidth = 5;
        x.strokeStyle = 'rgba(12,8,5,.8)';
        const y = H - 150 * ui;
        x.textAlign = 'right';
        x.strokeText(this.wn.n, W - 30 * ui, y);
        x.fillStyle = '#ffe2a0';
        x.fillText(this.wn.n, W - 30 * ui, y);
        x.textAlign = 'center';
        x.globalAlpha = 1;
      }
    }
    this.drawSlash(x, dt);
  },
  // 动态准星：每种兵器一个样
  drawCross(g, x, cx, cy, ui, b, dt) {
    const w = g.w;
    const st = g.wst;
    const P = g.p;
    const px = this.H / 2 / Math.tan((g.camera.fov * Math.PI) / 360);
    const sp = w.slot === 'm' ? 0 : g.spreadOf(w, st, st.charge || 0);
    const gap = (w.slot === 'm' ? 6 : 5 * ui) + Math.tan(sp) * px;
    this.gap = lerp(this.gap || gap, gap, 1 - Math.exp(-dt * 22));
    // 准星压着谁
    g.eye(V);
    const h = g.trace(V.clone(), g.aimDir(C).clone(), w.slot === 'm' ? w.range : 80, 0.02, null);
    let col = 'rgba(250,245,232,.95)';
    if (h && h.kind === 'mob') col = h.zone === 'shield' ? '#a8a8a8' : h.zone === 'head' ? '#ff5038' : '#ffb060';
    else if (h && h.kind === 'boss') col = h.zone === 'weak' ? '#ffd23e' : h.zone === 'head' ? '#ff5038' : '#ffb060';
    else if (h && (h.kind === 'prop' || h.kind === 'bomb' || h.kind === 'arrow')) col = '#ffe08a';
    g.aimAt = h;
    const stag = g.boss.alive && g.boss.state === 'stagger';
    const fr = b - Math.floor(b);
    const pulse = b > 0 ? Math.exp(-fr * 7) : 0;
    const L = 8 * ui;
    const G = this.gap;
    for (let pass = 0; pass < 2; pass++) {
      x.strokeStyle = pass ? col : 'rgba(8,6,4,.5)';
      x.lineWidth = pass ? 2 : 4;
      x.beginPath();
      if (w.id === 'lihua') {
        for (let i = 0; i < 4; i++) {
          const a = i * (Math.PI / 2) + Math.PI / 4;
          x.moveTo(cx + Math.cos(a - 0.5) * G, cy + Math.sin(a - 0.5) * G);
          x.arc(cx, cy, G, a - 0.5, a + 0.5);
        }
      } else if (w.id === 'qin') {
        for (const s of [-1, 1]) {
          x.moveTo(cx + s * 24 * ui, cy - 7 * ui);
          x.quadraticCurveTo(cx + s * 30 * ui, cy, cx + s * 24 * ui, cy + 7 * ui);
        }
      } else if (w.slot === 'm') {
        const r = 15 * ui;
        x.moveTo(cx + Math.cos(-0.5) * r, cy + Math.sin(-0.5) * r);
        x.arc(cx, cy, r, -0.5, 0.5);
        x.moveTo(cx + Math.cos(Math.PI - 0.5) * r, cy + Math.sin(Math.PI - 0.5) * r);
        x.arc(cx, cy, r, Math.PI - 0.5, Math.PI + 0.5);
      } else
        for (let i = 0; i < 4; i++) {
          if (w.id === 'gong' && i === 3) continue;
          const a = (i * Math.PI) / 2;
          x.moveTo(cx + Math.cos(a) * G, cy + Math.sin(a) * G);
          x.lineTo(cx + Math.cos(a) * (G + L), cy + Math.sin(a) * (G + L));
        }
      x.stroke();
    }
    x.fillStyle = 'rgba(8,6,4,.55)';
    x.beginPath();
    x.arc(cx, cy, 2.9, 0, TAU);
    x.fill();
    x.fillStyle = col;
    x.beginPath();
    x.arc(cx, cy, 1.7, 0, TAU);
    x.fill();
    // 拍环：准星外一圈，随节拍收拢，合拢即合拍（不必把眼睛从准星挪开）
    const R0 = 34 * ui;
    const u = 1 - fr;
    if (b > 0) {
      const r = R0 + u * 26 * ui;
      x.strokeStyle = `rgba(255,222,140,${0.1 + (1 - u) * 0.38})`;
      x.lineWidth = 1.6;
      x.beginPath();
      for (const s of [0, Math.PI]) {
        x.moveTo(cx + Math.cos(s - 0.42) * r, cy + Math.sin(s - 0.42) * r);
        x.arc(cx, cy, r, s - 0.42, s + 0.42);
      }
      x.stroke();
      x.strokeStyle = `rgba(255,222,140,${0.2 + pulse * 0.75})`;
      x.lineWidth = 1.4 + pulse * 1.6;
      x.beginPath();
      for (const s of [0, Math.PI]) {
        x.moveTo(cx + Math.cos(s - 0.3) * R0, cy + Math.sin(s - 0.3) * R0);
        x.arc(cx, cy, R0, s - 0.3, s + 0.3);
      }
      x.stroke();
    }
    // 换弹 / 蓄力
    const arc = (k, c, r, lw) => {
      x.strokeStyle = 'rgba(8,6,4,.5)';
      x.lineWidth = lw + 2.5;
      x.beginPath();
      x.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + TAU);
      x.stroke();
      x.strokeStyle = c;
      x.lineWidth = lw;
      x.beginPath();
      x.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + TAU * k);
      x.stroke();
    };
    if (st.reloadT > 0) {
      arc(1 - st.reloadT / st.reloadMax, '#ffe2a0', 22 * ui, 3);
      x.font = `${Math.round(18 * ui)}px ${BRUSH}`;
      x.fillStyle = 'rgba(255,240,210,.85)';
      x.fillText('装填', cx, cy + 74 * ui);
    } else if (st.charging) arc(st.charge, st.charge >= 1 ? '#fff0a8' : '#d8a850', 22 * ui, st.charge >= 1 ? 4 : 2.5);
    else if (w.mag && st.ammo === 0) {
      x.font = `${Math.round(20 * ui)}px ${BRUSH}`;
      x.fillStyle = '#ff8a6a';
      x.fillText('R 装填', cx, cy + 74 * ui);
    }
    if (stag) {
      const t = g.distToBoss() < 4 ? '近身左键 · 绝杀' : '射头 · 绝杀';
      const pul = 0.75 + 0.25 * Math.sin(performance.now() / 110);
      x.font = `${Math.round(30 * ui)}px ${BRUSH}`;
      x.globalAlpha = pul;
      x.lineWidth = 6;
      x.strokeStyle = 'rgba(12,6,4,.85)';
      x.strokeText(t, cx, cy + 78 * ui);
      x.fillStyle = '#ff4a32';
      x.fillText(t, cx, cy + 78 * ui);
      x.globalAlpha = 1;
    }
    // 命中 / 击杀标记
    if (this.hm > 0) {
      this.hm -= dt * 4.5;
      const a = clamp(this.hm, 0, 1);
      this.cross(x, cx, cy, 10 * ui + (1 - a) * 4, (this.hmHead ? 23 : 19) * ui, this.hmHead ? `rgba(255,70,45,${a})` : `rgba(255,250,240,${a})`, a, 2.4);
    }
    if (this.km > 0) {
      this.km -= dt * 1.9;
      const a = clamp(this.km * 1.3, 0, 1);
      const k = 1 + (1 - clamp((1 - this.km) * 9, 0, 1)) * 0.8;
      this.cross(x, cx, cy, 15 * ui * k, 31 * ui * k, this.kmHead ? `rgba(255,60,40,${a})` : `rgba(255,205,90,${a})`, a, 3.6);
      x.font = `${Math.round(24 * ui)}px ${BRUSH}`;
      x.fillStyle = this.kmHead ? `rgba(255,110,85,${a})` : `rgba(255,220,140,${a})`;
      x.lineWidth = 4;
      x.strokeStyle = `rgba(14,8,5,${a * 0.8})`;
      const t = this.kmHead ? '碎面' : '击破';
      x.strokeText(t, cx + 58 * ui, cy - 30 * ui);
      x.fillText(t, cx + 58 * ui, cy - 30 * ui);
    }
    if (P.sneak) {
      x.font = `${Math.round(17 * ui)}px ${BRUSH}`;
      x.fillStyle = 'rgba(190,220,230,.8)';
      x.fillText('潜', cx, cy + 56 * ui);
    }
  },
  cross(x, cx, cy, r0, r1, c, a, lw) {
    for (let pass = 0; pass < 2; pass++) {
      x.strokeStyle = pass ? c : `rgba(0,0,0,${a * 0.5})`;
      x.lineWidth = pass ? lw : lw + 2;
      x.beginPath();
      for (let i = 0; i < 4; i++) {
        const n = Math.PI / 4 + (i * Math.PI) / 2;
        x.moveTo(cx + Math.cos(n) * r0, cy + Math.sin(n) * r0);
        x.lineTo(cx + Math.cos(n) * r1, cy + Math.sin(n) * r1);
      }
      x.stroke();
    }
  },
  // 来招：身前的收缩环 + 方位弧（谁在哪边、该怎么应）
  drawThreats(g, x, cx, cy, ui, b) {
    const P = g.p;
    let first = null;
    const all = [];
    for (const m of g.threats) if (!m.done && !m.cancel && m.resp !== 'none') all.push([m, m.src.pos]);
    for (const m of g.boss.moves) if (!m.done && !m.cancel) all.push([m, g.boss.pos]);
    for (const [m, p] of all) {
      const u = (m.hit - b) / m.lead;
      if (u < 0 || u > 1) continue;
      const c = RESP_COLOR[m.resp];
      const dx = p.x - P.pos.x;
      const dz = p.z - P.pos.z;
      let rel = Math.atan2(-dx, -dz) - P.yaw;
      rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      const a = -rel - Math.PI / 2;
      const al = 0.3 + (1 - u) * 0.7;
      const r = (52 + u * 62) * ui;
      const wd = 0.34 + (1 - u) * 0.16;
      x.lineCap = 'butt';
      x.globalAlpha = al * 0.55;
      x.strokeStyle = '#080604';
      x.lineWidth = 9 * ui;
      x.beginPath();
      x.arc(cx, cy, r, a - wd - 0.02, a + wd + 0.02);
      x.stroke();
      x.globalAlpha = al;
      x.strokeStyle = c;
      x.lineWidth = 5.5 * ui;
      x.beginPath();
      x.arc(cx, cy, r, a - wd, a + wd);
      x.stroke();
      x.lineCap = 'round';
      if (!first || m.hit < first.m.hit) first = { m, a, r, c, al, back: Math.abs(rel) > 1.35 };
    }
    x.globalAlpha = 1;
    if (first) {
      const { m, a, c, al, back } = first;
      x.strokeStyle = 'rgba(255,250,236,.55)';
      x.lineWidth = 1.4;
      x.beginPath();
      x.arc(cx, cy, 52 * ui, a - 0.5, a + 0.5);
      x.stroke();
      x.globalAlpha = Math.min(1, al + 0.2);
      const par = m.resp === 'parry';
      const st = this.stamp(par ? GLYPH.parry : m.resp === 'dodge' ? '闪' : '跃', c, Math.round(28 * ui), par);
      const rr = 134 * ui;
      this.drawStamp(st, cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, 1);
      if (back && par) {
        x.font = `${Math.round(20 * ui)}px ${BRUSH}`;
        x.fillStyle = '#ffb090';
        x.fillText('转身', cx + Math.cos(a) * rr, cy + Math.sin(a) * rr + 26 * ui);
      }
      x.globalAlpha = 1;
    }
    // 箭手 / 投雷手正在瞄你：细红弧提示方位
    for (const m of g.mobs) {
      if (!m.alive || m.state !== 'attack' || (m.type !== 'gong' && m.type !== 'lei')) continue;
      let rel = Math.atan2(-(m.pos.x - P.pos.x), -(m.pos.z - P.pos.z)) - P.yaw;
      rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      if (Math.abs(rel) < 0.5) continue;
      const a = -rel - Math.PI / 2;
      x.strokeStyle = 'rgba(255,110,80,.75)';
      x.lineWidth = 3;
      x.beginPath();
      x.arc(cx, cy, 150 * ui, a - 0.12, a + 0.12);
      x.stroke();
    }
  },
  // 精简节拍轨
  drawBeat(g, x, cx, cy, ui, b) {
    const ly = cy + Math.min(this.H * 0.29, 232 * ui);
    const hw = Math.min(this.W * 0.2, 230 * ui);
    const look = 2.5;
    x.globalAlpha = 0.85;
    const lb = this.laneBack(hw);
    x.drawImage(lb, cx - lb.Wl / 2, ly - lb.Hl * 0.36, lb.Wl, lb.Hl * 0.72);
    x.globalAlpha = 1;
    const grd = x.createLinearGradient(cx - hw, 0, cx + hw, 0);
    grd.addColorStop(0, 'rgba(242,234,216,0)');
    grd.addColorStop(0.5, 'rgba(242,234,216,.6)');
    grd.addColorStop(1, 'rgba(242,234,216,0)');
    x.fillStyle = grd;
    x.fillRect(cx - hw, ly - 0.8, hw * 2, 1.6);
    for (let k = Math.ceil(b + 0.0001); k <= b + look; k++) {
      if (k < 0) continue;
      const u = (k - b) / look;
      const dx = u * hw;
      const a = (1 - u) * 0.8;
      const t = (k % 4 === 0 ? 10 : 5) * ui;
      x.strokeStyle = `rgba(245,238,222,${a})`;
      x.lineWidth = k % 4 === 0 ? 2 : 1.3;
      x.beginPath();
      x.moveTo(cx - dx, ly - t);
      x.lineTo(cx - dx, ly + t);
      x.moveTo(cx + dx, ly - t);
      x.lineTo(cx + dx, ly + t);
      x.stroke();
    }
    const note = (m) => {
      if (m.cancel || m.resp === 'none' || (m.done && b - m.hit > 0.4)) return;
      const u = (m.hit - b) / look;
      if (u > 1) return;
      const c = m.done && m.res === 'hit' ? '#6b5a3a' : RESP_COLOR[m.resp];
      const dx = Math.max(0, u) * hw;
      let al = 1;
      let s = 1 + clamp(1 - u * 4, 0, 1) * 0.12;
      if (m.done) {
        const k = (b - m.hit) / 0.4;
        al = 1 - k;
        s = 1 + k * (m.res === 'hit' ? 0.15 : 0.9);
      }
      x.globalAlpha = clamp(al, 0, 1) * clamp((1 - u) * 3, 0, 1);
      const par = m.resp === 'parry';
      const st = this.stamp(GLYPH[m.resp], c, Math.round((par ? 24 : 27) * ui), par);
      if (dx < 1) this.drawStamp(st, cx, ly, s);
      else {
        this.drawStamp(st, cx - dx, ly, s);
        this.drawStamp(st, cx + dx, ly, s);
      }
    };
    g.threats.forEach(note);
    g.boss.moves.forEach(note);
    x.globalAlpha = 1;
    const fr = b - Math.floor(b);
    const pulse = b > 0 ? Math.exp(-fr * 7) : 0;
    const fs = (14 + pulse * 3) * ui;
    x.strokeStyle = `rgba(255,214,110,${0.55 + pulse * 0.45})`;
    x.lineWidth = 2;
    x.beginPath();
    x.roundRect(cx - fs, ly - fs, fs * 2, fs * 2, 5);
    x.stroke();
    x.fillStyle = `rgba(255,222,140,${0.35 + pulse * 0.65})`;
    x.beginPath();
    x.arc(cx, ly, (3 + pulse * 3) * ui, 0, TAU);
    x.fill();
  },
  drawJudges(x, cx, y0, ui, dt) {
    for (let i = 0; i < this.judges.length; i++) {
      const j = this.judges[i];
      j.t += dt;
      if (j.t > 0.8) continue;
      const k = this.judges.length - 1 - i;
      const e = clamp(j.t / 0.11, 0, 1);
      const pop = (1 + (1 - e) * (1 - e) * 0.6) * (k ? 0.62 : 1);
      const a = (j.t < 0.5 ? 1 : 1 - (j.t - 0.5) / 0.3) * (k ? 0.45 : 1) * clamp(j.t / 0.04, 0.3, 1);
      const y = y0 + (j.t * -12 + k * 30) * ui;
      x.font = `${Math.round((j.text.length > 2 ? 27 : 33) * pop * ui)}px ${BRUSH}`;
      x.globalAlpha = a;
      x.lineWidth = 5;
      x.strokeStyle = 'rgba(14,9,6,.85)';
      x.strokeText(j.text, cx, y);
      x.fillStyle = j.color;
      x.fillText(j.text, cx, y);
    }
    x.globalAlpha = 1;
    while (this.judges.length && this.judges[0].t > 0.8) this.judges.shift();
  },
  drawNums(g, x, ui) {
    for (const n of g.nums) {
      const p = this.proj(n.p, g);
      if (!p) continue;
      const e = clamp(n.t / 0.1, 0, 1);
      const s = (n.k || 1) * (1 + (1 - e) * 0.7);
      x.globalAlpha = n.t < 0.5 ? 1 : 1 - (n.t - 0.5) / 0.35;
      x.font = `700 ${Math.round(21 * s * ui)}px "Noto Serif SC", serif`;
      x.lineWidth = 4;
      x.strokeStyle = 'rgba(10,6,4,.8)';
      const px = p[0] + (n.x || 0) * ui;
      const py = p[1] - (14 + n.t * 46) * ui;
      x.strokeText(n.s, px, py);
      x.fillStyle = n.c;
      x.fillText(n.s, px, py);
    }
    x.globalAlpha = 1;
  },
  // 目标指引与头目方位
  drawMarks(g, x, cx, cy, ui) {
    const W = this.W;
    const H = this.H;
    const one = (pos, label, col, danger) => {
      C.copy(pos);
      const d = Math.hypot(pos.x - g.p.pos.x, pos.z - g.p.pos.z);
      const p = this.proj(C, g);
      const m = 70 * ui;
      if (p && p[0] > m && p[0] < W - m && p[1] > m && p[1] < H - m) {
        if (!label) return;
        x.font = `${Math.round(21 * ui)}px ${BRUSH}`;
        x.lineWidth = 4;
        x.strokeStyle = 'rgba(12,8,5,.75)';
        const t = d > 3 ? `${label} ${Math.round(d)}` : label;
        x.strokeText(t, p[0], p[1] - 14 * ui);
        x.fillStyle = col;
        x.fillText(t, p[0], p[1] - 14 * ui);
        x.beginPath();
        x.moveTo(p[0], p[1] + 8 * ui);
        x.lineTo(p[0] - 6 * ui, p[1]);
        x.lineTo(p[0], p[1] - 4 * ui);
        x.lineTo(p[0] + 6 * ui, p[1]);
        x.closePath();
        x.fill();
        return;
      }
      V.copy(C).applyMatrix4(g.camera.matrixWorldInverse);
      const a = Math.atan2(-V.y * 0.4 + (V.z > 0 ? 0.3 : 0), V.x);
      const ex = cx + Math.cos(a) * W * 0.4;
      const ey = cy + Math.sin(a) * H * 0.36;
      x.save();
      x.translate(ex, ey);
      x.rotate(a);
      x.beginPath();
      x.moveTo(20, 0);
      x.quadraticCurveTo(4, -6, -11, -14);
      x.quadraticCurveTo(-4, 0, -11, 14);
      x.quadraticCurveTo(4, 6, 20, 0);
      x.closePath();
      x.lineWidth = 3;
      x.strokeStyle = 'rgba(10,6,4,.7)';
      x.stroke();
      x.fillStyle = danger ? '#ff4a32' : col;
      x.fill();
      x.restore();
      if (label) {
        x.font = `${Math.round(18 * ui)}px ${BRUSH}`;
        x.lineWidth = 4;
        x.strokeStyle = 'rgba(12,8,5,.75)';
        const lx = clamp(ex, 60, W - 60);
        x.strokeText(label, lx, ey + 28 * ui);
        x.fillStyle = col;
        x.fillText(label, lx, ey + 28 * ui);
      }
    };
    for (const m of g.marks || []) one(m.pos, m.label, m.col || '#ffd88a');
    const B = g.boss;
    if (B.alive && B.root.visible && !g.talking) {
      B.chestPos(C);
      const p = this.proj(C, g);
      if (!p || p[0] < 40 || p[0] > W - 40) one(C.clone(), '', '#f8f2e4', B.moves.some((m) => !m.done && !m.cancel && m.hit - g.b < m.lead));
    }
    // 剩最后几个敌人时指路，免得满场找
    const live = g.mobs.filter((m) => m.alive && m.alert >= 1);
    if (live.length && live.length <= 2 && !B.alive)
      for (const m of live) {
        m.chest(C);
        const p = this.proj(C, g);
        if (!p || p[0] < 40 || p[0] > W - 40) one(C.clone(), '', '#ffb090', m.state === 'attack');
      }
  },
};
