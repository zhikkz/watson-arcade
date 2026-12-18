import { rng } from './util.js';

export const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

// 程序化合成：古琴/古筝/琵琶（Karplus-Strong 拨弦）、堂鼓、梆子、锣、笛
export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.off = null;
    this.cache = new Map();
    this.mv = 0.8;
    this.sv = 0.9;
  }

  init() {
    if (this.ctx) return this.ctx.resume();
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -10;
    comp.knee.value = 14;
    comp.ratio.value = 4;
    comp.attack.value = 0.003;
    comp.release.value = 0.2;
    comp.connect(ctx.destination);
    this.master = this.g(0.9);
    this.master.connect(comp);
    this.rev = ctx.createConvolver();
    this.rev.buffer = this.impulse(2.6, 2.5);
    const ret = this.g(0.5);
    this.rev.connect(ret);
    ret.connect(this.master);
    this.music = this.g(this.mv);
    this.music.connect(this.master);
    const ms = this.g(0.3);
    this.music.connect(ms);
    ms.connect(this.rev);
    this.sfx = this.g(this.sv);
    this.sfx.connect(this.master);
    const ss = this.g(0.16);
    this.sfx.connect(ss);
    ss.connect(this.rev);
    const n = ctx.sampleRate * 2;
    this.nbuf = ctx.createBuffer(1, n, ctx.sampleRate);
    const d = this.nbuf.getChannelData(0);
    for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
    return ctx.resume();
  }

  g(v) {
    const g = this.ctx.createGain();
    g.gain.value = v;
    return g;
  }

  setVol(m, s) {
    this.mv = m;
    this.sv = s;
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.music.gain.cancelScheduledValues(t);
    this.music.gain.setTargetAtTime(m, t, 0.05);
    this.sfx.gain.setTargetAtTime(s, t, 0.05);
  }

  fadeMusic(to, sec) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const p = this.music.gain;
    p.cancelScheduledValues(t);
    p.setValueAtTime(p.value, t);
    p.linearRampToValueAtTime(to, t + sec);
  }

  impulse(sec, decay) {
    const ctx = this.ctx;
    const n = Math.floor(ctx.sampleRate * sec);
    const b = ctx.createBuffer(2, n, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < n; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / n, decay);
    }
    return b;
  }

  // 音频时钟 ↔ performance.now 对齐（扣除输出延迟）
  sync() {
    const c = this.ctx;
    if (!c) return;
    const pn = performance.now();
    let raw = null;
    if (c.state === 'running' && c.getOutputTimestamp && !this.justResumed) {
      const ts = c.getOutputTimestamp();
      if (ts && ts.contextTime > 0 && ts.performanceTime > 0) raw = ts.contextTime - ts.performanceTime / 1000;
    }
    if (raw === null) raw = c.currentTime - (c.outputLatency || c.baseLatency || 0) - pn / 1000;
    if (this.off === null || Math.abs(raw - this.off) > 0.12) this.off = raw;
    else this.off += (raw - this.off) * 0.05;
  }

  time(ms) {
    return (ms === undefined ? performance.now() : ms) / 1000 + (this.off || 0);
  }

  get T() {
    return this.ctx.currentTime;
  }

  osc(type, f, t) {
    const o = this.ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    return o;
  }

  filt(type, f, q = 1) {
    const b = this.ctx.createBiquadFilter();
    b.type = type;
    b.frequency.value = f;
    b.Q.value = q;
    return b;
  }

  perc(g, t, peak, dec, att = 0.002) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t + att);
    g.gain.exponentialRampToValueAtTime(0.0001, t + att + dec);
  }

  nz(t, type, f, q, peak, dec, dest, fEnd) {
    const s = this.ctx.createBufferSource();
    s.buffer = this.nbuf;
    s.loop = true;
    const fl = this.filt(type, f, q);
    const g = this.g(0);
    if (fEnd) fl.frequency.exponentialRampToValueAtTime(fEnd, t + dec);
    this.perc(g, t, peak, dec);
    s.connect(fl);
    fl.connect(g);
    g.connect(dest);
    s.start(t, Math.random() * 1.5);
    s.stop(t + dec + 0.08);
  }

  tone(t, type, f, peak, dec, dest, fEnd, att = 0.002) {
    const o = this.osc(type, f, t);
    const g = this.g(0);
    if (fEnd) o.frequency.exponentialRampToValueAtTime(fEnd, t + dec);
    this.perc(g, t, peak, dec, att);
    o.connect(g);
    g.connect(dest);
    o.start(t);
    o.stop(t + att + dec + 0.05);
  }

  // ---------- 拨弦乐器 ----------
  ksBuffer(midi, kind) {
    const key = kind + midi;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const P = { qin: [0.2, 3.4, 2.8], zheng: [0.5, 2.2, 2.0], pipa: [0.85, 1.0, 1.1] }[kind] || [0.5, 2, 2];
    const sr = this.ctx.sampleRate;
    const f = mtof(midi);
    const len = Math.floor(sr * P[2]);
    const N = Math.max(2, Math.round(sr / f - 0.5));
    const buf = this.ctx.createBuffer(1, len, sr);
    const out = buf.getChannelData(0);
    const ring = new Float32Array(N);
    let lp = 0;
    let mean = 0;
    for (let i = 0; i < N; i++) {
      lp += (Math.random() * 2 - 1 - lp) * P[0];
      ring[i] = lp;
      mean += lp;
    }
    mean /= N;
    for (let i = 0; i < N; i++) ring[i] -= mean;
    const gk = Math.pow(0.001, 1 / (f * P[1]));
    let p = 0;
    let peak = 1e-6;
    for (let i = 0; i < len; i++) {
      const a = ring[p];
      const b = ring[(p + 1) % N];
      out[i] = a;
      const ab = Math.abs(a);
      if (ab > peak) peak = ab;
      ring[p] = (a + b) * 0.5 * gk;
      p = (p + 1) % N;
    }
    const nrm = 0.9 / peak;
    const fade = Math.floor(len * 0.06);
    for (let i = 0; i < len; i++) {
      out[i] *= nrm;
      if (i > len - fade) out[i] *= (len - i) / fade;
    }
    this.cache.set(key, buf);
    return buf;
  }

  pluck(t, midi, vel = 0.5, kind = 'zheng', o = {}) {
    const ctx = this.ctx;
    const src = ctx.createBufferSource();
    src.buffer = this.ksBuffer(Math.round(midi), kind);
    if (o.bend) {
      src.playbackRate.setValueAtTime(1, t + (o.bendAt || 0.2));
      src.playbackRate.linearRampToValueAtTime(Math.pow(2, o.bend / 12), t + (o.bendAt || 0.2) + 0.14);
    }
    const g = this.g(vel);
    src.connect(g);
    let node = g;
    if (o.pan && ctx.createStereoPanner) {
      const pn = ctx.createStereoPanner();
      pn.pan.value = o.pan;
      g.connect(pn);
      node = pn;
    }
    node.connect(o.dest || this.music);
    src.start(Math.max(t, ctx.currentTime));
  }

  prewarm(list) {
    for (const [m, k] of list) this.ksBuffer(Math.round(m), k);
  }

  // ---------- 打击乐 ----------
  drum(t, v = 0.8, p = 1, d = this.music) {
    this.tone(t, 'sine', 160 * p, v, 0.42, d, 50 * p);
    this.nz(t, 'lowpass', 1100 * p, 0.7, v * 0.32, 0.06, d);
  }
  tom(t, v = 0.5, p = 1, d = this.music) {
    this.tone(t, 'sine', 260 * p, v, 0.18, d, 140 * p);
    this.nz(t, 'bandpass', 900 * p, 1, v * 0.3, 0.05, d);
  }
  snare(t, v = 0.4, d = this.music) {
    this.nz(t, 'bandpass', 2200, 0.7, v, 0.12, d);
    this.tone(t, 'triangle', 340, v * 0.5, 0.05, d);
  }
  block(t, v = 0.3, p = 1, d = this.music) {
    this.tone(t, 'sine', 1250 * p, v, 0.045, d);
    this.tone(t, 'sine', 1930 * p, v * 0.4, 0.03, d);
  }
  hat(t, v = 0.08, d = this.music) {
    this.nz(t, 'highpass', 7000, 0.7, v, 0.03, d);
  }
  cymbal(t, v = 0.3, d = this.music) {
    this.nz(t, 'highpass', 4500, 0.5, v, 1.4, d);
    this.nz(t, 'bandpass', 9000, 1, v * 0.6, 0.5, d);
  }
  gong(t, v = 0.5, base = 98, d = this.music) {
    [1, 1.52, 2.07, 2.61, 3.13, 4.27].forEach((r, i) => {
      const o = this.osc('sine', base * r, t);
      o.frequency.linearRampToValueAtTime(base * r * 0.985, t + 2.5);
      const g = this.g(0);
      this.perc(g, t, v / (1 + i * 0.7), 3.2 - i * 0.35, 0.01);
      o.connect(g);
      g.connect(d);
      o.start(t);
      o.stop(t + 3.6);
    });
    this.nz(t, 'bandpass', 900, 0.8, v * 0.4, 0.25, d);
  }
  flute(t, m, dur, v = 0.1, d = this.music) {
    const f = mtof(m);
    const end = t + dur;
    const o = this.osc('sine', f, t);
    const o2 = this.osc('triangle', f * 2, t);
    const lfo = this.osc('sine', 5.3, t);
    const lg = this.g(0);
    lg.gain.setValueAtTime(0, t);
    lg.gain.linearRampToValueAtTime(f * 0.008, t + Math.min(0.3, dur * 0.6));
    lfo.connect(lg);
    lg.connect(o.frequency);
    const g = this.g(0);
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(v, t + 0.05);
    g.gain.setValueAtTime(v * 0.85, Math.max(t + 0.06, end - 0.08));
    g.gain.linearRampToValueAtTime(0, end + 0.08);
    const g2 = this.g(0.12);
    o.connect(g);
    o2.connect(g2);
    g2.connect(g);
    g.connect(d);
    const s = this.ctx.createBufferSource();
    s.buffer = this.nbuf;
    s.loop = true;
    const fl = this.filt('bandpass', f * 1.5, 3);
    const bg = this.g(0);
    bg.gain.setValueAtTime(0, t);
    bg.gain.linearRampToValueAtTime(v * 0.35, t + 0.03);
    bg.gain.linearRampToValueAtTime(v * 0.08, t + 0.15);
    bg.gain.linearRampToValueAtTime(0, end + 0.05);
    s.connect(fl);
    fl.connect(bg);
    bg.connect(d);
    for (const n of [o, o2, lfo]) {
      n.start(t);
      n.stop(end + 0.15);
    }
    s.start(t, Math.random());
    s.stop(end + 0.15);
  }

  // ---------- 音效 ----------
  swing(p = 1) {
    this.nz(this.T, 'bandpass', 500 * p, 1.8, 0.35, 0.17, this.sfx, 2800 * p);
  }
  clang(perfect) {
    const t = this.T;
    const d = this.sfx;
    const k = perfect ? 1.06 : 1;
    [2140, 2990, 4260, 5710, 7120].forEach((f, i) => this.tone(t, 'sine', f * k, 0.09, 0.5 - i * 0.07, d));
    this.nz(t, 'highpass', 2500, 0.7, 0.45, 0.06, d);
    this.tone(t, 'square', 180, 0.06, 0.05, d);
    if (perfect) {
      this.tone(t, 'sine', 2637, 0.13, 1.6, d);
      this.tone(t, 'sine', 3951, 0.07, 1.1, d);
      this.tone(t + 0.01, 'sine', 5274, 0.04, 0.8, d);
    }
  }
  clangDull() {
    const t = this.T;
    [720, 1130, 1650].forEach((f) => this.tone(t, 'sine', f, 0.12, 0.12, this.sfx));
    this.nz(t, 'lowpass', 1200, 0.7, 0.4, 0.08, this.sfx);
  }
  hit() {
    const t = this.T;
    this.nz(t, 'lowpass', 1800, 0.7, 0.6, 0.12, this.sfx);
    this.tone(t, 'sine', 120, 0.6, 0.16, this.sfx, 45);
    this.nz(t, 'bandpass', 3500, 1.5, 0.22, 0.06, this.sfx);
  }
  hurt() {
    const t = this.T;
    this.tone(t, 'sine', 85, 0.9, 0.35, this.sfx, 38);
    this.nz(t, 'lowpass', 700, 0.8, 0.7, 0.25, this.sfx);
    this.tone(t, 'sawtooth', 60, 0.2, 0.2, this.sfx, 30);
  }
  dodge() {
    this.nz(this.T, 'bandpass', 1400, 1.2, 0.3, 0.22, this.sfx, 350);
  }
  jump() {
    this.nz(this.T, 'bandpass', 350, 1.2, 0.25, 0.2, this.sfx, 1500);
  }
  land() {
    this.nz(this.T, 'lowpass', 350, 0.7, 0.25, 0.08, this.sfx);
  }
  qi() {
    const t = this.T;
    this.tone(t, 'sawtooth', 220, 0.1, 0.35, this.sfx, 880);
    this.nz(t, 'bandpass', 800, 1.5, 0.4, 0.35, this.sfx, 3000);
    this.tone(t, 'sine', 1320, 0.1, 0.5, this.sfx, 2640);
  }
  gulp() {
    const t = this.T;
    for (let i = 0; i < 3; i++) this.tone(t + 0.1 + i * 0.16, 'sine', 240, 0.3, 0.09, this.sfx, 110);
  }
  heal() {
    const t = this.T;
    [72, 76, 79, 84].forEach((m, i) => this.pluck(t + i * 0.07, m, 0.25, 'zheng', { dest: this.sfx }));
  }
  broken() {
    const t = this.T;
    this.gong(t, 0.5, 130, this.sfx);
    this.cymbal(t, 0.35, this.sfx);
    this.drum(t, 1, 0.8, this.sfx);
  }
  deathblow() {
    const t = this.T;
    this.gong(t, 0.8, 82, this.sfx);
    this.drum(t, 1.2, 0.6, this.sfx);
    this.nz(t, 'lowpass', 2500, 0.6, 0.7, 0.5, this.sfx, 200);
    this.clang(true);
  }
  die() {
    const t = this.T;
    this.gong(t, 0.7, 55, this.sfx);
    this.drum(t + 0.4, 1, 0.5, this.sfx);
  }
  mikiri() {
    const t = this.T;
    this.tone(t, 'sine', 1760, 0.1, 0.6, this.sfx, 880);
    this.nz(t, 'highpass', 5000, 0.8, 0.25, 0.3, this.sfx);
  }
  ui() {
    if (!this.ctx) return;
    this.block(this.T, 0.15, 1.3, this.sfx);
  }
  chime() {
    if (!this.ctx) return;
    const t = this.T;
    [79, 84, 88].forEach((m, i) => this.pluck(t + i * 0.06, m, 0.25, 'zheng', { dest: this.sfx }));
  }
  whiff() {
    this.tone(this.T, 'sine', 300, 0.12, 0.06, this.sfx, 200);
  }
  // 招式预警（在预警开始时刻）
  cue(kind, t) {
    const d = this.sfx;
    t = Math.max(t, this.T);
    if (kind === 'parry') {
      this.tone(t, 'sine', 1568, 0.07, 0.25, d);
      this.tone(t, 'sine', 2349, 0.05, 0.2, d);
    } else if (kind === 'dodge') {
      this.nz(t, 'bandpass', 3000, 6, 0.3, 0.3, d, 6000);
      this.tone(t, 'sawtooth', 740, 0.05, 0.3, d, 1480);
      this.tom(t, 0.5, 0.7, d);
    } else {
      this.tone(t, 'sine', 500, 0.12, 0.35, d, 1400);
      this.tom(t, 0.4, 0.6, d);
    }
  }
  // 招式落拍时的乐句重音
  accent(kind, t, root) {
    if (t < this.T) return;
    const d = this.music;
    if (kind === 'parry') {
      [0, 7, 12].forEach((iv, i) => this.pluck(t + i * 0.012, root + 12 + iv, 0.3, 'pipa', { dest: d }));
      this.snare(t, 0.3, d);
    } else if (kind === 'dodge') {
      this.drum(t, 1, 0.9, d);
      [0, 6, 12].forEach((iv, i) => this.pluck(t + i * 0.01, root + 24 + iv, 0.28, 'pipa', { dest: d }));
    } else {
      this.drum(t, 0.9, 0.6, d);
      this.tom(t + 0.002, 0.5, 0.5, d);
    }
  }
}

// ---------- 曲谱生成：五声调式 ----------
export function makeSong(def) {
  const rnd = rng(def.seed || 1);
  const mode = def.mode;
  const root = def.root;
  const nt = (d) => root + mode[((d % 5) + 5) % 5] + 12 * Math.floor(d / 5);
  const R = [
    'x...x...x.x.x...',
    'x..x..x.x...x...',
    'x.x.x...x.......',
    'x...x.x.x...x.x.',
    'x.......x.x.x...',
    'x..x..x...x.x...',
    'x.x...x.x.x.x...',
  ];
  const genBar = (deg) => {
    const r = R[Math.floor(rnd() * R.length)];
    const out = [];
    let d = deg;
    for (let s = 0; s < 16; s++) {
      if (r[s] === 'x') {
        out.push(d);
        const st = [-2, -1, -1, 1, 1, 2, 0][Math.floor(rnd() * 7)];
        d = Math.max(5, Math.min(13, d + st));
      } else out.push(null);
    }
    return { out, d };
  };
  const a0 = genBar(8);
  const a1 = genBar(a0.d);
  const b0 = genBar(10);
  const b1 = genBar(b0.d);
  const A = [...a0.out, ...a1.out];
  const B = [...b0.out, ...b1.out];
  const A2 = A.slice();
  for (let s = 31; s >= 0; s--)
    if (A2[s] !== null) {
      A2[s] = 5;
      break;
    }
  const seq = [...A, ...A2, ...B, ...A];
  const mel = seq.map((d) => (d === null ? null : nt(d)));
  const calm = !!def.calm;

  return {
    def,
    root,
    prewarmList() {
      const l = [];
      for (const m of mel) if (m !== null) l.push([m, def.lead]);
      for (let d = -2; d < 9; d++) l.push([nt(d) - 12, 'qin']);
      for (let i = 0; i < 25; i++) l.push([root + 12 + i, 'pipa']);
      return l;
    },
    play(c, step, t) {
      const e = c.e;
      const L = c.level;
      const s = step % 16;
      const bar = Math.floor(step / 16);
      const bd = c.bd;
      const deg = def.prog[bar % def.prog.length];
      const d = e.music;
      if (calm) {
        if (s === 0) e.pluck(t, nt(deg) - 12, 0.45, 'qin', { dest: d });
        if (s === 8 && bar % 2) e.pluck(t, nt(deg + 3) - 12, 0.3, 'qin', { dest: d });
        const m = mel[step % 128];
        if (m !== null && (s % 4 === 0 || rnd() < 0.5)) e.pluck(t, m, 0.2, def.lead, { dest: d, pan: -0.2, bend: rnd() < 0.15 ? 2 : 0 });
        if (s === 0 && bar % 4 === 0) e.block(t, 0.06, 0.7, d);
        return;
      }
      if (s === 0) e.drum(t, 0.85, 1, d);
      else if (s === 8) e.drum(t, 0.6, 1.05, d);
      if (L >= 1 && (s === 4 || s === 12)) e.snare(t, 0.2, d);
      if (L <= 0 && (s === 4 || s === 12)) e.block(t, 0.14, 0.8, d);
      if (L >= 1 && (s === 2 || s === 6 || s === 10 || s === 14)) e.block(t, 0.08, 1, d);
      if (L >= 1 && (s === 7 || (s === 11 && bar % 2))) e.drum(t, 0.28, 1.3, d);
      if (L >= 2) {
        if (s % 2 === 1) e.hat(t, 0.045, d);
        if (s === 3 || s === 14) e.drum(t, 0.4, 1.15, d);
        if (s === 0 && bar % 4 === 0) e.cymbal(t, 0.16, d);
      }
      if (s === 0) e.pluck(t, nt(deg) - 12, 0.5, 'qin', { dest: d });
      if (s === 8 && L >= 1) e.pluck(t, nt(deg + 3) - 12, 0.32, 'qin', { dest: d });
      if (L >= 2 && (s === 6 || s === 14)) e.pluck(t, nt(deg) - 12, 0.22, 'qin', { dest: d });
      if (L >= 1) {
        const m = mel[step % 128];
        if (m !== null) {
          e.pluck(t, m, 0.24, def.lead, { dest: d, pan: -0.15 });
          if (L >= 2 && s % 4 === 0) e.flute(t, m + 12, bd * 0.95, 0.04, d);
        }
      } else if (s === 0 && bar % 2 === 1) e.pluck(t, nt(deg + 5), 0.2, def.lead, { dest: d });
    },
  };
}

// ---------- 节拍指挥 ----------
export class Conductor {
  constructor(e) {
    this.e = e;
    this.running = false;
    this.offset = 0;
    this.level = 0;
    this.bpm = 100;
    this.bd = 0.6;
    this.anchorT = 0;
    this.anchorB = 0;
    this.step = 0;
    this.iv = null;
    this.song = null;
  }
  start(song, delay = 0.4) {
    this.stop();
    this.song = song;
    this.bpm = song.def.bpm;
    this.bd = 60 / this.bpm;
    this.anchorT = this.e.ctx.currentTime + delay;
    this.anchorB = 0;
    this.step = 0;
    this.level = 0;
    this.running = true;
    this.iv = setInterval(() => this.pump(), 20);
    this.pump();
  }
  stop() {
    this.running = false;
    if (this.iv) clearInterval(this.iv);
    this.iv = null;
  }
  b2t(b) {
    return this.anchorT + (b - this.anchorB) * this.bd;
  }
  t2b(t) {
    return this.anchorB + (t - this.anchorT) / this.bd;
  }
  now() {
    return this.t2b(this.e.time() - this.offset);
  }
  at(ms) {
    return this.t2b(this.e.time(ms) - this.offset);
  }
  pump() {
    if (!this.running || !this.e.ctx || this.e.ctx.state !== 'running') return;
    const now = this.e.ctx.currentTime;
    const lim = now + 0.16;
    let guard = 0;
    while (this.b2t(this.step / 4) < lim && guard++ < 64) {
      const t = this.b2t(this.step / 4);
      if (t > now - 0.03) this.song.play(this, this.step, t);
      this.step++;
    }
  }
  setTempo(bpm) {
    const b = this.step / 4;
    this.anchorT = this.b2t(b);
    this.anchorB = b;
    this.bpm = bpm;
    this.bd = 60 / bpm;
  }
}
