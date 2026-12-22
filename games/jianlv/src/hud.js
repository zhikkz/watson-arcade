import * as THREE from 'three';
import { GLYPH, RESP_COLOR } from './data.js';
import { BRUSH, clamp, rng } from './util.js';
import { levelHud } from './lhud.js';

const $ = (id) => document.getElementById(id);
const V = new THREE.Vector3();
const KEYNAME = { parry: '右键', dodge: 'Shift', jump: '空格' };
const CN = '零一二三四五六七八九';
// 连韵数字写成汉字：12 → 十二，105 → 一百零五
function cnum(n) {
  n = Math.floor(n);
  if (n < 10) return CN[n];
  if (n < 20) return '十' + (n % 10 ? CN[n % 10] : '');
  if (n < 100) return CN[Math.floor(n / 10)] + '十' + (n % 10 ? CN[n % 10] : '');
  if (n < 1000) {
    const r = n % 100;
    return CN[Math.floor(n / 100)] + '百' + (r === 0 ? '' : r < 10 ? '零' + CN[r] : r < 20 ? '一' + cnum(r) : cnum(r));
  }
  return String(n);
}

export class HUD {
  constructor() {
    this.cv = $('hudc');
    this.x = this.cv.getContext('2d');
    this.el = {
      hud: $('hud'),
      hp: $('php'),
      hpl: $('phpl'),
      st: $('pst'),
      qi: $('pqi'),
      gourds: $('gourds'),
      bname: $('bname'),
      btitle: $('btitle'),
      bhp: $('bhp'),
      bhpl: $('bhpl'),
      bpost: $('bpost'),
      combo: $('combo'),
      comboN: $('comboN'),
      tut: $('tut'),
      tutT: $('tutT'),
      tutN: $('tutN'),
      tutH: $('tutH'),
      tcard: $('tutcard'),
      big: $('big'),
      vig: $('vig'),
      dmg: $('bdmg'),
      banner: $('banner'),
      lock: $('lockhint'),
    };
    this.judges = [];
    this.hm = 0;
    this.hmHead = false;
    this.slash = 0;
    this.hpLag = 1;
    this.bLag = 1;
    this.cache = {};
    this.dmgAcc = 0;
    this.dmgT = 0;
    this.hurtT = 0;
    this.spr = {};
    this.fontOK = false;
    this.resize();
    addEventListener('resize', () => this.resize());
  }
  resize() {
    this.dpr = Math.min(devicePixelRatio || 1, 2);
    this.W = innerWidth;
    this.H = innerHeight;
    this.cv.width = Math.round(this.W * this.dpr);
    this.cv.height = Math.round(this.H * this.dpr);
    this.ui = clamp(Math.min(this.W / 1280, this.H / 720), 0.85, 1.8);
    this.spr = {};
  }
  show(on) {
    this.el.hud.classList.toggle('on', on);
    this.cv.style.display = on ? 'block' : 'none';
    if (!on) {
      this.el.tut.classList.remove('on');
      this.el.tcard.classList.remove('on');
      this.el.banner.classList.remove('on');
      this.el.vig.style.opacity = 0;
    }
    this.judges.length = 0;
  }
  reset() {
    this.cache = {};
    this.hpLag = 1;
    this.bLag = 1;
    this.dmgAcc = 0;
    this.el.dmg.textContent = '';
    this.el.combo.classList.remove('on');
  }
  setBoss(name, title) {
    this.el.bname.textContent = name;
    this.el.btitle.textContent = title;
  }
  judge(text, color, sub) {
    for (const j of this.judges) j.t = Math.max(j.t, 0.3);
    this.judges.push({ text, color, sub, t: 0, r: (Math.random() - 0.5) * 0.09, v: (this.jv = ((this.jv || 0) + 1) % 4) });
    if (this.judges.length > 3) this.judges.shift();
  }
  big(text, cls, ms = 900) {
    const b = this.el.big;
    b.className = '';
    b.textContent = text;
    void b.offsetWidth;
    b.className = 'on ' + (cls || '');
    clearTimeout(this.bigT);
    this.bigT = setTimeout(() => (b.className = ''), ms);
  }
  banner(stage) {
    const b = this.el.banner;
    b.innerHTML = `<small>${stage.chapter}</small><b>${stage.title}</b><span>${stage.boss.title} · ${stage.boss.name}</span><em>${stage.verse}</em>`;
    b.classList.add('on');
    clearTimeout(this.banT);
    this.banT = setTimeout(() => b.classList.remove('on'), 3400);
  }
  tut(text, prog, tip = '') {
    const t = this.el.tut;
    t.classList.add('on');
    if (this.cache.tt !== text) {
      this.el.tutT.innerHTML = text;
      this.cache.tt = text;
      t.classList.remove('pop');
      void t.offsetWidth;
      t.classList.add('pop');
    }
    if (this.cache.tn !== prog) {
      this.el.tutN.textContent = prog;
      this.cache.tn = prog;
    }
    if (this.cache.th !== tip) {
      this.el.tutH.textContent = tip ? '提示：' + tip : '';
      this.cache.th = tip;
    }
  }
  // 新手教学的课程卡：第几式、名称、按键、说明；ms 后自动收起
  tutCard(s, i, total, ms) {
    const c = this.el.tcard;
    const keys = (s.caps || []).map((k) => `<kbd>${k}</kbd>`).join('');
    c.innerHTML = s.end
      ? `<div class="tc-k"><span>新手教学</span><small>${total} / ${total}</small></div><h3>修行圆满</h3><p>九式已成。按 <kbd>Enter</kbd> 前往「闯荡江湖」，按 <kbd>Esc</kbd> 打开菜单，也可以留下继续练习。</p>`
      : `<div class="tc-k"><span>第${s.n}式</span><small>${i + 1} / ${total}</small></div><h3>${s.name}</h3>${keys ? `<div class="tc-c">${keys}</div>` : ''}<p>${s.intro}</p>`;
    c.classList.toggle('end', !!s.end);
    c.classList.remove('on');
    void c.offsetWidth;
    c.classList.add('on');
    clearTimeout(this.tcT);
    this.tcT = setTimeout(() => c.classList.remove('on'), ms);
  }
  hit(head) {
    this.hm = 1;
    this.hmHead = head;
  }
  hurt() {
    this.hurtT = 1;
  }
  inkSlash() {
    this.slash = 1;
    this.slashSeed = Math.random();
  }
  bossDmg(d) {
    this.dmgAcc += d;
    this.dmgT = 1.3;
    this.el.dmg.textContent = '-' + Math.round(this.dmgAcc);
  }
  combo(n) {
    const c = this.el.combo;
    if (n >= 2) {
      const t = cnum(n);
      this.el.comboN.textContent = t;
      this.el.comboN.className = t.length > 4 ? 'l5' : t.length > 3 ? 'l4' : '';
      c.classList.add('on');
      c.classList.remove('pop');
      void c.offsetWidth;
      c.classList.add('pop');
    } else c.classList.remove('on');
  }
  setW(el, key, v) {
    v = Math.round(clamp(v, 0, 1) * 1000) / 1000;
    if (this.cache[key] === v) return;
    this.cache[key] = v;
    el.style.transform = `scaleX(${v})`;
  }

  update(g, dt) {
    const P = g.p;
    const B = g.boss;
    const el = this.el;
    const hp = P.hp / P.maxHp;
    this.hpLag = Math.max(hp, this.hpLag - dt * 0.35);
    this.setW(el.hp, 'hp', hp);
    this.setW(el.hpl, 'hpl', this.hpLag);
    this.setW(el.st, 'st', P.st / 100);
    this.setW(el.qi, 'qi', P.qi / 100);
    const qf = P.qi >= 100 ? 2 : P.qi >= 25 ? 1 : 0;
    if (this.cache.qf !== qf) {
      this.cache.qf = qf;
      el.qi.parentElement.classList.toggle('full', qf === 2);
      el.qi.parentElement.classList.toggle('ready', qf >= 1);
    }
    if (this.cache.gd !== P.gourds) {
      this.cache.gd = P.gourds;
      el.gourds.innerHTML = '<i></i>'.repeat(P.gourds) + '<i class="e"></i>'.repeat(Math.max(0, (g.maxGourds || 3) - P.gourds));
    }
    const bh = B.hp / B.maxHp;
    this.bLag = Math.max(bh, this.bLag - dt * 0.25);
    this.setW(el.bhp, 'bhp', bh);
    this.setW(el.bhpl, 'bhpl', this.bLag);
    const pr = B.posture / B.maxPosture;
    this.setW(el.bpost, 'bpost', pr);
    const hot = pr > 0.7 ? 2 : pr > 0.4 ? 1 : 0;
    if (this.cache.hot !== hot) {
      this.cache.hot = hot;
      el.bpost.className = ['', 'warm', 'hot'][hot];
    }
    if (this.dmgT > 0) {
      this.dmgT -= dt;
      if (this.dmgT <= 0) {
        this.dmgAcc = 0;
        el.dmg.textContent = '';
      }
    }
    this.hurtT = Math.max(0, this.hurtT - dt * 2.2);
    const low = hp < 0.3 && !P.dead ? 0.35 + 0.25 * Math.exp(-(g.b - Math.floor(g.b)) * 5) : 0;
    const vo = Math.max(this.hurtT * 0.9, low);
    if (Math.abs((this.cache.vo || 0) - vo) > 0.01) {
      this.cache.vo = vo;
      el.vig.style.opacity = vo.toFixed(2);
    }
    if (g.camp) this.drawLevel(g, dt);
    else this.draw(g, dt);
  }

  // ---------- 画布精灵（印章音符 / 墨团 / 节拍轨底） ----------
  fontCheck() {
    if (this.fontOK) return;
    if ((this.fcN = (this.fcN || 0) + 1) % 30 !== 1) return;
    let ok = false;
    try {
      ok = document.fonts && document.fonts.check('20px "Ma Shan Zheng"');
    } catch (e) {}
    if (ok) {
      this.fontOK = true;
      this.spr = {};
    }
  }
  // 印章：square=方印（格），否则圆印（危招）
  stamp(glyph, color, s, square) {
    const key = glyph + color + s + square + this.dpr;
    let c = this.spr[key];
    if (c) return c;
    const pad = 6;
    const D = s + pad * 2;
    c = this.spr[key] = document.createElement('canvas');
    c.width = c.height = Math.ceil(D * this.dpr);
    c.D = D;
    const x = c.getContext('2d');
    x.scale(this.dpr, this.dpr);
    x.translate(D / 2, D / 2);
    const h = s / 2;
    const shape = (r) => {
      x.beginPath();
      if (square) x.roundRect(-r, -r, r * 2, r * 2, r * 0.22);
      else x.arc(0, 0, r, 0, Math.PI * 2);
    };
    x.shadowColor = 'rgba(0,0,0,0.6)';
    x.shadowBlur = 5;
    shape(h);
    x.fillStyle = color;
    x.fill();
    x.shadowBlur = 0;
    // 斑驳印泥
    const R = rng(glyph.charCodeAt(0) + s);
    x.save();
    shape(h);
    x.clip();
    const g = x.createRadialGradient(-h * 0.4, -h * 0.5, 0, 0, 0, h * 1.4);
    g.addColorStop(0, 'rgba(255,255,240,0.32)');
    g.addColorStop(1, 'rgba(60,20,0,0.25)');
    x.fillStyle = g;
    x.fillRect(-h, -h, s, s);
    for (let i = 0; i < 26; i++) {
      x.fillStyle = R() < 0.5 ? 'rgba(255,250,235,0.22)' : 'rgba(40,14,4,0.16)';
      x.beginPath();
      x.arc((R() - 0.5) * s, (R() - 0.5) * s, 0.4 + R() * 1.1, 0, Math.PI * 2);
      x.fill();
    }
    x.restore();
    x.lineWidth = 1.2;
    x.strokeStyle = 'rgba(25,14,8,0.55)';
    shape(h - 3.2);
    x.stroke();
    x.lineWidth = 1.6;
    x.strokeStyle = 'rgba(14,8,5,0.9)';
    shape(h);
    x.stroke();
    x.fillStyle = '#1a100a';
    x.font = `${Math.round(s * (glyph.length > 1 ? 0.4 : 0.64))}px ${BRUSH}`;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.fillText(glyph, 0, s * 0.05);
    return c;
  }
  drawStamp(c, px, py, k) {
    const d = c.D * k;
    this.x.drawImage(c, px - d / 2, py - d / 2, d, d);
  }
  // 墨团（判定字底）
  blot(v) {
    const key = 'blot' + v + this.dpr;
    let c = this.spr[key];
    if (c) return c;
    const Wb = 220;
    const Hb = 110;
    c = this.spr[key] = document.createElement('canvas');
    c.width = Math.ceil(Wb * this.dpr);
    c.height = Math.ceil(Hb * this.dpr);
    const x = c.getContext('2d');
    x.scale(this.dpr, this.dpr);
    const R = rng(91 + v * 37);
    for (let i = 0; i < 16; i++) {
      const ex = Wb / 2 + (R() - 0.5) * Wb * 0.55;
      const ey = Hb / 2 + (R() - 0.5) * Hb * 0.35;
      const rx = 22 + R() * 46;
      const g = x.createRadialGradient(ex, ey, 0, ex, ey, rx);
      g.addColorStop(0, 'rgba(10,7,5,0.4)');
      g.addColorStop(0.6, 'rgba(10,7,5,0.2)');
      g.addColorStop(1, 'rgba(10,7,5,0)');
      x.fillStyle = g;
      x.beginPath();
      x.ellipse(ex, ey, rx, rx * (0.45 + R() * 0.3), (R() - 0.5) * 0.6, 0, Math.PI * 2);
      x.fill();
    }
    for (let i = 0; i < 14; i++) {
      const a = R() * Math.PI * 2;
      const d = 0.36 + R() * 0.16;
      x.fillStyle = `rgba(10,7,5,${0.25 + R() * 0.35})`;
      x.beginPath();
      x.arc(Wb / 2 + Math.cos(a) * Wb * d, Hb / 2 + Math.sin(a) * Hb * d * 0.8, 0.8 + R() * 2.4, 0, Math.PI * 2);
      x.fill();
    }
    return c;
  }
  laneBack(hw) {
    const key = 'lane' + Math.round(hw) + this.dpr;
    let c = this.spr[key];
    if (c) return c;
    const Wl = hw * 2 + 160;
    const Hl = 96;
    c = this.spr[key] = document.createElement('canvas');
    c.width = Math.ceil(Wl * this.dpr);
    c.height = Math.ceil(Hl * this.dpr);
    c.Wl = Wl;
    c.Hl = Hl;
    const x = c.getContext('2d');
    x.scale(this.dpr, this.dpr);
    x.translate(Wl / 2, Hl / 2);
    x.scale(Wl / 2, Hl / 2);
    const g = x.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, 'rgba(10,8,6,0.5)');
    g.addColorStop(0.55, 'rgba(10,8,6,0.3)');
    g.addColorStop(1, 'rgba(10,8,6,0)');
    x.fillStyle = g;
    x.fillRect(-1, -1, 2, 2);
    return c;
  }

  draw(g, dt) {
    const x = this.x;
    const W = this.W;
    const H = this.H;
    x.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    x.clearRect(0, 0, W, H);
    this.fontCheck();
    const cx = W / 2;
    const cy = H / 2;
    const b = g.b;
    const B = g.boss;
    const P = g.p;
    const ui = this.ui;
    if (P.dead) return this.drawSlash(x, dt);
    x.lineCap = 'round';

    // 准星
    const reach = g.inReach(3.5);
    const stag = B.state === 'stagger' && B.alive;
    const col = stag && reach ? '#ff3b2a' : reach ? '#ffd25a' : 'rgba(248,242,228,0.9)';
    for (let pass = 0; pass < 2; pass++) {
      x.strokeStyle = pass ? col : 'rgba(8,6,4,0.45)';
      x.lineWidth = pass ? 1.8 : 4;
      x.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        x.moveTo(cx + Math.cos(a) * 7, cy + Math.sin(a) * 7);
        x.lineTo(cx + Math.cos(a) * (i % 2 ? 12 : 14), cy + Math.sin(a) * (i % 2 ? 12 : 14));
      }
      x.stroke();
    }
    x.fillStyle = 'rgba(8,6,4,0.5)';
    x.beginPath();
    x.arc(cx, cy, 3.4, 0, Math.PI * 2);
    x.fill();
    x.fillStyle = col;
    x.beginPath();
    x.arc(cx, cy, 2, 0, Math.PI * 2);
    x.fill();
    if (stag) {
      const pul = 0.75 + 0.25 * Math.sin(performance.now() / 110);
      const t = reach ? '左键 · 绝杀' : '靠近左键 / E 剑气 · 绝杀';
      x.font = `${Math.round(30 * ui)}px ${BRUSH}`;
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.globalAlpha = pul;
      x.lineJoin = 'round';
      x.lineWidth = 6;
      x.strokeStyle = 'rgba(12,6,4,0.85)';
      x.strokeText(t, cx, cy + 50 * ui);
      x.fillStyle = '#ff4a32';
      x.fillText(t, cx, cy + 50 * ui);
      x.globalAlpha = 1;
    }
    if (this.hm > 0) {
      this.hm -= dt * 4;
      const a = clamp(this.hm, 0, 1);
      for (let pass = 0; pass < 2; pass++) {
        x.strokeStyle = pass ? (this.hmHead ? `rgba(255,70,45,${a})` : `rgba(255,250,240,${a})`) : `rgba(0,0,0,${a * 0.5})`;
        x.lineWidth = pass ? 2.4 : 4.5;
        x.beginPath();
        for (let i = 0; i < 4; i++) {
          const an = Math.PI / 4 + (i * Math.PI) / 2;
          x.moveTo(cx + Math.cos(an) * 10, cy + Math.sin(an) * 10);
          x.lineTo(cx + Math.cos(an) * (this.hmHead ? 22 : 19), cy + Math.sin(an) * (this.hmHead ? 22 : 19));
        }
        x.stroke();
      }
    }

    // 收缩环
    const moves = B.moves;
    let ringN = 0;
    for (const m of moves) {
      if (m.done || m.cancel) continue;
      const u = (m.hit - b) / m.lead;
      if (u < 0 || u > 1) continue;
      const r = (30 + u * 95) * ui;
      const c = RESP_COLOR[m.resp];
      const al = 0.3 + (1 - u) * 0.7;
      const lw = m.resp === 'parry' ? 2.6 : 3.6;
      x.globalAlpha = al * 0.55;
      x.strokeStyle = 'rgba(8,6,4,1)';
      x.lineWidth = lw + 2.5;
      x.beginPath();
      x.arc(cx, cy, r, 0, Math.PI * 2);
      x.stroke();
      x.globalAlpha = al;
      x.strokeStyle = c;
      x.lineWidth = lw;
      x.beginPath();
      x.arc(cx, cy, r, 0, Math.PI * 2);
      x.stroke();
      if (m.resp !== 'parry') {
        x.lineWidth = 2;
        x.setLineDash([3, 7]);
        x.beginPath();
        x.arc(cx, cy, r + 7 * ui, 0, Math.PI * 2);
        x.stroke();
        x.setLineDash([]);
      }
      if (ringN === 0) {
        x.globalAlpha = Math.min(1, al + 0.2);
        const st = m.resp === 'parry' ? this.stamp(GLYPH.parry, c, Math.round(26 * ui), true) : this.stamp('危', c, Math.round(30 * ui), false);
        this.drawStamp(st, cx + 50 * ui, cy - 46 * ui, 1);
      }
      ringN++;
    }
    x.globalAlpha = 1;
    if (ringN) {
      x.strokeStyle = 'rgba(8,6,4,0.4)';
      x.lineWidth = 3.5;
      x.beginPath();
      x.arc(cx, cy, 30 * ui, 0, Math.PI * 2);
      x.stroke();
      x.strokeStyle = 'rgba(255,250,236,0.8)';
      x.lineWidth = 1.5;
      x.beginPath();
      x.arc(cx, cy, 30 * ui, 0, Math.PI * 2);
      x.stroke();
    }

    // 节拍轨：古琴弦 + 徽位 + 印章音符
    const ly = cy + Math.min(H * 0.26, 210 * ui);
    const hw = Math.min(W * 0.3, 350 * ui);
    const look = 3;
    const lb = this.laneBack(hw);
    x.drawImage(lb, cx - lb.Wl / 2, ly - lb.Hl / 2, lb.Wl, lb.Hl);
    const grd = x.createLinearGradient(cx - hw, 0, cx + hw, 0);
    grd.addColorStop(0, 'rgba(242,234,216,0)');
    grd.addColorStop(0.5, 'rgba(242,234,216,0.75)');
    grd.addColorStop(1, 'rgba(242,234,216,0)');
    x.fillStyle = grd;
    x.fillRect(cx - hw, ly - 0.9, hw * 2, 1.8);
    x.globalAlpha = 0.28;
    x.fillRect(cx - hw * 0.9, ly - 7.5 * ui, hw * 1.8, 0.8);
    x.fillRect(cx - hw * 0.9, ly + 6.7 * ui, hw * 1.8, 0.8);
    x.globalAlpha = 1;
    if (b > -look) {
      for (let k = Math.ceil(b + 0.0001); k <= b + look; k++) {
        if (k < 0) continue;
        const u = (k - b) / look;
        const dx = u * hw;
        const a = (1 - u) * 0.95;
        const down = k % 4 === 0;
        const tall = (down ? 12 : 6) * ui;
        x.strokeStyle = `rgba(245,238,222,${a * 0.6})`;
        x.lineWidth = down ? 2 : 1.3;
        x.beginPath();
        x.moveTo(cx - dx, ly - tall);
        x.lineTo(cx - dx, ly + tall);
        x.moveTo(cx + dx, ly - tall);
        x.lineTo(cx + dx, ly + tall);
        x.stroke();
        // 徽
        x.fillStyle = `rgba(250,244,228,${a})`;
        for (const sx of [cx - dx, cx + dx]) {
          x.beginPath();
          x.arc(sx, ly, (down ? 3.6 : 2.4) * ui, 0, Math.PI * 2);
          x.fill();
        }
      }
    }
    for (const m of moves) {
      if (m.cancel) continue;
      if (m.done && b - m.hit > 0.4) continue;
      const u = (m.hit - b) / look;
      if (u > 1) continue;
      const c = m.done && m.res === 'hit' ? '#6b5a3a' : RESP_COLOR[m.resp];
      const dx = Math.max(0, u) * hw;
      let alpha = 1;
      let s = 1;
      if (m.done) {
        const k = (b - m.hit) / 0.4;
        alpha = 1 - k;
        s = 1 + k * (m.res === 'hit' ? 0.15 : 0.9);
      } else s = 1 + clamp(1 - u * 4, 0, 1) * 0.12;
      x.globalAlpha = clamp(alpha, 0, 1) * clamp((1 - u) * 3, 0, 1);
      const par = m.resp === 'parry';
      const st = this.stamp(GLYPH[m.resp], c, Math.round((par ? 28 : 31) * ui), par);
      if (dx < 1) this.drawStamp(st, cx, ly, s);
      else {
        this.drawStamp(st, cx - dx, ly, s);
        this.drawStamp(st, cx + dx, ly, s);
      }
    }
    x.globalAlpha = 1;
    // 中心判定框
    const fr = b - Math.floor(b);
    const pulse = b > 0 ? Math.exp(-fr * 7) : 0;
    const fs = (19 + pulse * 3.5) * ui;
    x.fillStyle = 'rgba(16,11,8,0.55)';
    x.beginPath();
    x.roundRect(cx - 16 * ui, ly - 16 * ui, 32 * ui, 32 * ui, 5);
    x.fill();
    for (let pass = 0; pass < 2; pass++) {
      x.strokeStyle = pass ? `rgba(255,214,110,${0.6 + pulse * 0.4})` : 'rgba(8,6,4,0.6)';
      x.lineWidth = pass ? 2 : 4.5;
      x.beginPath();
      x.roundRect(cx - fs, ly - fs, fs * 2, fs * 2, 6);
      x.stroke();
    }
    x.strokeStyle = `rgba(255,214,110,${0.35 + pulse * 0.4})`;
    x.lineWidth = 1;
    x.beginPath();
    x.moveTo(cx, ly - fs - 7);
    x.lineTo(cx, ly - fs - 2);
    x.moveTo(cx, ly + fs + 2);
    x.lineTo(cx, ly + fs + 7);
    x.stroke();
    x.fillStyle = `rgba(255,222,140,${0.35 + pulse * 0.65})`;
    x.beginPath();
    x.arc(cx, ly, (3.5 + pulse * 3.5) * ui, 0, Math.PI * 2);
    x.fill();
    if (g.tut && g.tutCoach) this.drawCoach(g, x, cx, ly + 46 * ui, ui, b);

    // 判定字：盖印式书法 + 墨团
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    x.lineJoin = 'round';
    for (let i = 0; i < this.judges.length; i++) {
      const j = this.judges[i];
      j.t += dt;
      if (j.t > 0.8) continue;
      const k = this.judges.length - 1 - i;
      const e = clamp(j.t / 0.11, 0, 1);
      const pop = (1 + (1 - e) * (1 - e) * 0.7) * (k ? 0.62 : 1);
      const a = (j.t < 0.55 ? 1 : 1 - (j.t - 0.55) / 0.25) * (k ? 0.5 : 1) * clamp(j.t / 0.04, 0.3, 1);
      const yy = ly - (58 + j.t * 18 + k * 38) * ui;
      const fsz = Math.round((j.text.length > 2 ? 34 : 42) * pop * ui);
      x.font = `${fsz}px ${BRUSH}`;
      const tw = x.measureText(j.text).width;
      x.save();
      x.translate(cx, yy);
      x.rotate(j.r || 0);
      x.globalAlpha = a * 0.9;
      const bl = this.blot(j.v || 0);
      const bw = Math.max(110 * ui, tw * 1.9) * (0.85 + e * 0.15);
      x.drawImage(bl, -bw / 2, -bw * 0.25, bw, bw * 0.5);
      x.globalAlpha = a;
      x.lineWidth = 5;
      x.strokeStyle = 'rgba(14,9,6,0.85)';
      x.strokeText(j.text, 0, 0);
      x.fillStyle = j.color;
      x.fillText(j.text, 0, 0);
      if (j.sub) {
        x.font = `${Math.round(19 * (k ? 0.7 : 1) * ui)}px ${BRUSH}`;
        const sx = tw / 2 + 8 + x.measureText(j.sub).width / 2;
        x.lineWidth = 4;
        x.strokeText(j.sub, sx, fsz * 0.18);
        x.fillText(j.sub, sx, fsz * 0.18);
      }
      x.restore();
    }
    x.globalAlpha = 1;
    while (this.judges.length && this.judges[0].t > 0.8) this.judges.shift();

    // 屏外指引
    if (B.alive && B.root.visible) {
      V.copy(B.pos);
      V.y += 1.2 * B.model.scale;
      V.applyMatrix4(g.camera.matrixWorldInverse);
      const behind = V.z > 0;
      const ndc = V.clone().applyMatrix4(g.camera.projectionMatrix);
      if (behind || Math.abs(ndc.x) > 0.92 || Math.abs(ndc.y) > 0.92) {
        const ang = Math.atan2(-V.y, V.x);
        const px = cx + Math.cos(ang) * W * 0.4;
        const py = cy + Math.sin(ang) * H * 0.38;
        const danger = moves.some((m) => !m.done && !m.cancel && m.hit - b < m.lead);
        x.save();
        x.translate(px, py);
        x.rotate(ang);
        x.beginPath();
        x.moveTo(22, 0);
        x.quadraticCurveTo(4, -6, -12, -15);
        x.quadraticCurveTo(-4, -4, -6, 0);
        x.quadraticCurveTo(-4, 4, -12, 15);
        x.quadraticCurveTo(4, 6, 22, 0);
        x.closePath();
        x.lineWidth = 3;
        x.strokeStyle = 'rgba(10,6,4,0.7)';
        x.stroke();
        x.fillStyle = danger ? '#ff4a32' : 'rgba(248,242,228,0.92)';
        x.fill();
        x.restore();
      }
    }
    this.drawSlash(x, dt);
  }

  // 新手教学：节拍弦下方的实时按键提示。招式临近时显示该按的键，进入判定窗口时变成「现在」
  drawCoach(g, x, cx, y, ui, b) {
    const c = g.tutCoach;
    let label = '';
    let color = '#f3e9d2';
    let k = 0.75;
    let now = false;
    if (b < (g.tutCardUntil || 0) - 1.5) return;
    if (c === 'resp') {
      let m = null;
      for (const mv of g.boss.moves) {
        if (mv.done || mv.cancel) continue;
        const d = mv.hit - b;
        if (d > -0.2 && d < 1.8 && (!m || mv.hit < m.hit)) m = mv;
      }
      if (m) {
        const d = m.hit - b;
        label = KEYNAME[m.resp];
        color = RESP_COLOR[m.resp];
        now = Math.abs(d) < 0.17;
        k = clamp(1 - d / 1.8, 0.2, 1);
      }
    } else if (c === 'beat') {
      if (!g.inReach(3.5)) label = '先走近木人';
      else {
        const fr = b - Math.floor(b);
        label = '左键';
        color = '#ffd66e';
        now = fr < 0.13 || fr > 0.9;
        k = now ? 1 : 0.35 + fr * 0.55;
      }
    } else if (c === 'qi') {
      if (g.p.qi >= 25) {
        label = 'E';
        color = '#47c6dc';
      }
    } else if (c === 'key') {
      label = g.tutKey;
      color = '#ffd66e';
      k = 0.7 + 0.3 * Math.sin(performance.now() / 160);
    } else if (c === 'walk' && g.distToBoss() > 4.2) label = 'W 前进';
    if (!label) return;
    const text = now ? `现在 · ${label}` : label;
    const fs = Math.round((15 + 7 * k + (now ? 4 : 0)) * ui);
    x.font = `700 ${fs}px "Noto Serif SC", serif`;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const w = x.measureText(text).width + 22 * ui;
    const h = fs + 14 * ui;
    x.globalAlpha = 0.55 + 0.45 * k;
    x.fillStyle = now ? color : 'rgba(12,9,7,0.8)';
    x.beginPath();
    x.roundRect(cx - w / 2, y - h / 2, w, h, 5);
    x.fill();
    x.strokeStyle = color;
    x.lineWidth = 2;
    x.stroke();
    x.fillStyle = now ? '#120c08' : color;
    x.fillText(text, cx, y + 1);
    x.globalAlpha = 1;
  }

  drawSlash(x, dt) {
    if (this.slash <= 0) return;
    this.slash -= dt * 1.3;
    const W = this.W;
    const H = this.H;
    const a = clamp(this.slash * 1.4, 0, 1);
    const grow = clamp((1 - this.slash) * 6, 0, 1);
    x.save();
    x.globalAlpha = a;
    x.translate(W / 2, H / 2);
    x.rotate(-0.35);
    const L = Math.max(W, H) * 0.75 * grow;
    for (let k = 0; k < 3; k++) {
      x.beginPath();
      const th = (k === 0 ? 34 : k === 1 ? 18 : 8) * Math.min(W, H) * 0.0016;
      x.moveTo(-L, -th * 0.2 + k * 6);
      x.quadraticCurveTo(0, -th * 1.2 + k * 4, L, th * 0.1 + k * 6);
      x.quadraticCurveTo(0, th * 1.1 + k * 4, -L, th * 0.2 + k * 6);
      x.fillStyle = k === 0 ? 'rgba(12,8,8,0.92)' : k === 1 ? 'rgba(170,20,22,0.9)' : 'rgba(255,240,220,0.9)';
      x.fill();
    }
    x.restore();
  }
}
// 主线关卡的画法（lhud.js）
Object.assign(HUD.prototype, levelHud);
