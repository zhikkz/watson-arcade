import * as THREE from 'three';
import { charMat, olMesh, lathe, tube, ellip, merge, xform, woodTex } from './models.js';
import { dotTex, glyphTex } from './fx.js';
import { mkCanvas, BRUSH, clamp, lerp, ease, rng } from './util.js';
import { raySphere, rayCyl } from './mobs.js';

// =====================================================================
//  关卡道具：掩体、箭楼、陶罐、灯笼、编钟、镖车、烽火、湖上落脚点……
//  solids：碰撞体；targets：可被命中的东西（hit 求交，onHit 结算）
// =====================================================================
const TAU = Math.PI * 2;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const tA = V();
const tC = V();
const box = (w, h, d, x = 0, y = 0, z = 0) => {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
};
const cyl = (r0, r1, h, n, x = 0, y = 0, z = 0) => {
  const g = new THREE.CylinderGeometry(r1, r0, h, n);
  g.translate(x, y, z);
  return g;
};
const M = {};
const mat = (k, f) => (M[k] ||= f());
const wood = () => mat('wood', () => charMat({ map: woodTex(0x6b4a30, 81), rim: 0.15 }));
const dark = () => mat('dark', () => charMat({ map: woodTex(0x3c281c, 83), rim: 0.15 }));
const lacq = () => mat('lacq', () => charMat({ map: woodTex(0x7a2018, 85), rim: 0.2 }));
const stone = () => mat('stone', () => charMat({ color: 0x7c7a76, rim: 0.12 }));
const cloth = (c) => mat('cloth' + c, () => charMat({ color: c, ds: true, back: 0.7, rim: 0.2 }));
const plain = (c, rim = 0.2) => mat('p' + c, () => charMat({ color: c, rim }));
const bronze = () => mat('bronze', () => new THREE.MeshStandardMaterial({ color: 0xa07c40, metalness: 0.8, roughness: 0.42 }));
const straw = () => mat('straw', () => charMat({ color: 0xc8a660, rim: 0.2 }));
const lamp = (c, e) => mat('lamp' + c, () => new THREE.MeshLambertMaterial({ color: c, emissive: e, emissiveIntensity: 0.9 }));

function mesh(parent, geo, m, ol = 0.012, cast = true) {
  const o = new THREE.Mesh(geo, m);
  o.castShadow = cast;
  o.receiveShadow = true;
  if (ol) o.add(olMesh(geo, ol));
  parent.add(o);
  return o;
}
export function glow(col, s, o = 0.6) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex(), color: col, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: o }));
  sp.scale.setScalar(s);
  return sp;
}
function label(g, ch, col, s = 0.7) {
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: glyphTex(ch, col), transparent: true, depthWrite: false }));
  sp.scale.setScalar(s);
  sp.renderOrder = 4;
  g.add(sp);
  return sp;
}
const grp = (g, x, y, z, ry = 0) => {
  const o = new THREE.Group();
  o.position.set(x, y, z);
  o.rotation.y = ry;
  g.scene.add(o);
  return o;
};

// ---------- 掩体 ----------
export function rock(g, x, z, s = 1, seed = 1) {
  const R = rng(seed * 17 + 3);
  const geo = new THREE.IcosahedronGeometry(1, 2);
  const p = geo.attributes.position;
  const n = [R() * 9, R() * 9, R() * 9];
  for (let i = 0; i < p.count; i++) {
    const k = 0.86 + 0.16 * Math.sin(p.getX(i) * 3 + n[0]) * Math.cos(p.getZ(i) * 3.4 + n[1]) + 0.1 * Math.sin(p.getY(i) * 5 + n[2]);
    p.setXYZ(i, p.getX(i) * k * 0.95, Math.max(-0.4, p.getY(i) * k * 0.92), p.getZ(i) * k * 0.95);
  }
  geo.computeVertexNormals();
  const o = grp(g, x, 0.1 * s, z, R() * 6);
  o.scale.setScalar(s);
  mesh(o, geo, stone(), 0.02);
  g.solids.push({ k: 'cyl', x, z, r: 0.86 * s, y0: -1, y1: 0.86 * s, stand: true });
  return o;
}
export function crate(g, x, z, s = 1, ry = 0, y = 0) {
  const o = grp(g, x, y, z, ry);
  mesh(o, box(s, s, s, 0, s / 2, 0), wood());
  const e = s * 0.09;
  const L = [];
  for (const a of [-1, 1]) for (const b of [-1, 1]) L.push(box(e, s * 1.02, e, a * s * 0.47, s / 2, b * s * 0.47), box(s * 1.02, e, e, 0, s * (0.5 + a * 0.47), b * s * 0.47), box(e, e, s * 1.02, a * s * 0.47, s * (0.5 + b * 0.47), 0));
  mesh(o, merge(L), dark(), 0);
  g.solids.push({ k: 'box', x, z, hx: s / 2, hz: s / 2, ry, y0: y, y1: y + s, stand: true });
  return o;
}
// 屏风（潜行关遮挡视线）
export function screen(g, x, z, ry = 0, w = 3) {
  const o = grp(g, x, 0, z, ry);
  const n = 3;
  const L = [];
  for (let i = 0; i <= n; i++) L.push(box(0.09, 2.1, 0.09, -w / 2 + (i * w) / n, 1.05, i % 2 ? 0.16 : -0.02));
  for (const y of [0.14, 0.7, 2.05]) for (let i = 0; i < n; i++) L.push(xform(box(w / n, 0.07, 0.06), { p: [-w / 2 + ((i + 0.5) * w) / n, y, 0.07], r: [0, (i % 2 ? 1 : -1) * 0.18, 0] }));
  mesh(o, merge(L), lacq());
  const paper = mat('screenp', () => {
    const [c, q] = mkCanvas(512, 256);
    q.fillStyle = '#d8c69c';
    q.fillRect(0, 0, 512, 256);
    const R = rng(5);
    q.lineCap = 'round';
    for (let i = 0; i < 3; i++) {
      q.strokeStyle = `rgba(30,24,20,${0.5 - i * 0.12})`;
      q.lineWidth = 10 - i * 3;
      q.beginPath();
      q.moveTo(60 + i * 160, 256);
      q.bezierCurveTo(80 + i * 160, 170, 40 + i * 170, 130, 110 + i * 160, 50);
      q.stroke();
      for (let k = 0; k < 9; k++) {
        q.fillStyle = `rgba(160,32,34,${0.6 + R() * 0.3})`;
        q.beginPath();
        q.arc(70 + i * 160 + (R() - 0.3) * 90, 50 + R() * 120, 5 + R() * 5, 0, TAU);
        q.fill();
      }
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return charMat({ map: t, ds: true, back: 0.8 });
  });
  const pg = [];
  for (let i = 0; i < n; i++) {
    const f = new THREE.PlaneGeometry(w / n - 0.06, 1.32);
    const uv = f.attributes.uv;
    for (let k = 0; k < uv.count; k++) uv.setX(k, (i + uv.getX(k)) / n);
    pg.push(xform(f, { p: [-w / 2 + ((i + 0.5) * w) / n, 1.38, 0.07], r: [0, (i % 2 ? 1 : -1) * 0.18, 0] }));
  }
  mesh(o, merge(pg), paper, 0);
  mesh(o, merge([0, 1, 2].map((i) => box(w / n - 0.06, 0.5, 0.03, -w / 2 + ((i + 0.5) * w) / n, 0.42, 0.07))), dark(), 0);
  g.solids.push({ k: 'box', x, z, hx: w / 2, hz: 0.16, ry, y0: 0, y1: 2.1 });
  return o;
}
// 箭楼：木架高台，弓傀驻守
export function tower(g, x, z, h = 4.2, ry = 0) {
  const o = grp(g, x, 0, z, ry);
  const L = [];
  for (const a of [-1, 1])
    for (const b of [-1, 1]) L.push(tube([[a * 1.05, -0.3, b * 1.05], [a * 0.82, h, b * 0.82]], 0.09, 7), tube([[a * 0.82, h, b * 0.82], [a * 0.84, h + 2.1, b * 0.84]], 0.055, 6));
  for (const s of [-1, 1]) {
    L.push(tube([[-0.98, h * 0.2, s * 0.98], [0.84, h * 0.86, s * 0.84]], 0.045, 5), tube([[0.98, h * 0.2, s * 0.98], [-0.84, h * 0.86, s * 0.84]], 0.045, 5));
    L.push(tube([[s * 0.98, h * 0.2, -0.98], [s * 0.84, h * 0.86, 0.84]], 0.045, 5));
    L.push(box(1.9, 0.07, 0.07, 0, h + 0.62, s * 0.86), box(0.07, 0.07, 1.9, s * 0.86, h + 0.62, 0));
  }
  L.push(box(2.1, 0.12, 2.1, 0, h - 0.06, 0));
  mesh(o, merge(L), wood());
  mesh(o, xform(new THREE.ConeGeometry(1.75, 0.8, 4, 1), { p: [0, h + 2.45, 0], r: [0, Math.PI / 4, 0] }), plain(0x3c3a3e));
  mesh(o, box(0.5, 0.9, 0.02, 0.0, h - 0.62, 1.09), cloth(0x8e231c), 0);
  g.solids.push({ k: 'cyl', x, z, r: 1.15, y0: -1, y1: h - 0.13, stand: false }, { k: 'box', x, z, hx: 1.05, hz: 1.05, ry, y0: h - 0.12, y1: h, stand: true });
  return { o, x, z, h };
}
export function banner(g, x, z, ch = '律', col = 0x8e231c, h = 4) {
  const o = grp(g, x, 0, z, Math.atan2(-x, -z));
  mesh(o, merge([cyl(0.05, 0.04, h, 7, 0, h / 2, 0), box(0.95, 0.05, 0.05, 0.38, h - 0.15, 0)]), dark());
  const key = 'ban' + ch + col;
  const m = mat(key, () => {
    const [c, q] = mkCanvas(128, 320);
    q.fillStyle = '#' + col.toString(16).padStart(6, '0');
    q.fillRect(0, 0, 128, 320);
    q.strokeStyle = 'rgba(240,210,140,.7)';
    q.lineWidth = 5;
    q.strokeRect(8, 8, 112, 304);
    q.font = `96px ${BRUSH}`;
    q.fillStyle = '#f2e2bc';
    q.textAlign = 'center';
    q.textBaseline = 'middle';
    q.fillText(ch, 64, 150);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return charMat({ map: t, ds: true, back: 0.85 });
  });
  const f = new THREE.PlaneGeometry(0.8, 2.0, 4, 8);
  const fl = mesh(o, f, m, 0);
  fl.position.set(0.42, h - 1.2, 0);
  g.anims.push((dt, b, t) => (fl.rotation.y = Math.sin(t * 1.3 + x) * 0.16));
}

// ---------- 可破坏 ----------
let JAR = null;
export function jar(g, x, z, val = 5, y = 0) {
  JAR ||= lathe([[0, 0.0], [0.005, 0.12], [0.05, 0.15], [0.2, 0.21], [0.34, 0.2], [0.44, 0.13], [0.48, 0.1], [0.52, 0.125], [0.53, 0.11], [0.5, 0.0]], 14);
  const o = grp(g, x, y, z);
  mesh(o, JAR, plain(0x7c4a2c, 0.3));
  mesh(o, lathe([[0.485, 0.135], [0.52, 0.15], [0.56, 0.1], [0.575, 0.0]], 12), cloth(0xa8332a), 0);
  const t = {
    kind: 'jar', alive: true, pos: V(x, y + 0.28, z),
    hit: (a, d, m, r) => {
      const k = rayCyl(a, d, x, z, 0.22 + r, y, y + 0.56, m);
      return k < 0 ? null : { t: k, zone: 'prop' };
    },
    onHit: () => {
      t.alive = false;
      g.scene.remove(o);
      g.fx.sparks(t.pos, 14, 0xc89060, 4);
      g.fx.puff(t.pos, 5, 0x9a7a5a, 0.4, 1.2);
      g.sfxAt(t.pos, (e, ds) => {
        e.nz(e.T, 'highpass', 2200, 0.8, 0.5, 0.16, ds);
        for (let i = 0; i < 4; i++) e.tone(e.T + i * 0.02, 'sine', 1600 + Math.random() * 1600, 0.08, 0.08, ds);
      });
      g.dropCoins(t.pos, val);
      g.stats.jars = (g.stats.jars || 0) + 1;
    },
  };
  g.targets.push(t);
  return t;
}
// 一串铜钱：吊在高处，打断红绳才掉
export function coinString(g, x, y, z, val = 10) {
  const o = grp(g, x, y, z);
  const L = [];
  for (let i = 0; i < 6; i++) L.push(xform(new THREE.CylinderGeometry(0.085, 0.085, 0.02, 14), { r: [Math.PI / 2, 0, 0], p: [Math.sin(i * 2) * 0.012, -i * 0.12, 0] }));
  mesh(o, merge(L), bronze(), 0.008);
  mesh(o, merge([cyl(0.008, 0.008, 1.1, 4, 0, 0.2, 0)]), cloth(0xb83028), 0);
  o.add(glow(0xffc860, 0.9, 0.35));
  const t = {
    kind: 'coins', alive: true, pos: V(x, y - 0.3, z),
    hit: (a, d, m, r) => {
      const k = rayCyl(a, d, x, z, 0.13 + r, y - 0.75, y + 0.1, m);
      return k < 0 ? null : { t: k, zone: 'prop' };
    },
    onHit: () => {
      t.alive = false;
      g.scene.remove(o);
      g.dropCoins(t.pos, val);
      g.fx.sparks(t.pos, 16, 0xffd060, 4);
      g.e.chime();
    },
  };
  g.targets.push(t);
  g.anims.push((dt, b, tt) => (o.rotation.z = Math.sin(tt * 1.6 + x) * 0.08));
  return t;
}

// ---------- 灯笼靶 ----------
const LAMP = {};
export function lantern(g, x, y, z, o = {}) {
  const s = o.s || 1;
  LAMP.g ||= lathe([[-0.24, 0.1], [-0.2, 0.17], [-0.08, 0.235], [0.05, 0.24], [0.17, 0.18], [0.23, 0.1]], 14, { f: (a) => 1 + 0.03 * Math.cos(a * 8) });
  LAMP.c ||= merge([lathe([[-0.27, 0.09], [-0.23, 0.11]], 12), lathe([[0.22, 0.11], [0.26, 0.09]], 12), cyl(0.006, 0.006, 0.22, 4, 0, -0.38, 0), cyl(0.028, 0.012, 0.14, 7, 0, -0.52, 0)]);
  const G = grp(g, x, y, z);
  G.scale.setScalar(s);
  const [c, e] = { red: [0xe2543a, 0xc43018], gold: [0xffd070, 0xe09020], white: [0xf4ead0, 0xb89a60], blue: [0x8fd8e8, 0x2a90b0] }[o.col || 'red'];
  mesh(G, LAMP.g, lamp(c, e), 0.01, false);
  mesh(G, LAMP.c, plain(0x4a2a1a), 0, false);
  G.add(glow(c, 1.3, 0.42));
  if (o.ch) label(G, o.ch, '#2a120a', 0.3).position.z = 0.0;
  const t = {
    kind: 'lantern', alive: true, pos: G.position, G, s, col: o.col || 'red', born: g.b, data: o.data,
    hit: (a, d, m, r) => {
      const k = raySphere(a, d, G.position, 0.25 * s + r, m);
      return k < 0 ? null : { t: k, zone: 'head' };
    },
    onHit: (zone, info) => {
      if (o.keep) return o.onHit?.(t, info);
      t.alive = false;
      g.scene.remove(G);
      g.fx.sparks(G.position, 20, c, 5);
      g.fx.glow(G.position, c, 1.8 * s, 0.3);
      g.sfxAt(G.position, (en, ds) => en.nz(en.T, 'bandpass', 1300, 0.9, 0.4, 0.14, ds, 500));
      o.onHit?.(t, info);
    },
    remove: () => {
      t.alive = false;
      g.scene.remove(G);
    },
  };
  g.targets.push(t);
  return t;
}
// 箭靶 / 稻草人：有头有身，教学与灯会共用
export function dummy(g, x, z, o = {}) {
  const G = grp(g, x, o.y || 0, z, o.ry ?? Math.atan2(g.p.pos.x - x, g.p.pos.z - z));
  const y0 = o.y || 0;
  mesh(G, merge([cyl(0.06, 0.055, 1.5, 7, 0, 0.75, -0.02), box(0.9, 0.06, 0.06, 0, 1.22, -0.02), box(0.5, 0.06, 0.5, 0, 0.03, 0)]), dark());
  mesh(G, merge([lathe([[0.55, 0.1], [0.6, 0.2], [0.9, 0.23], [1.25, 0.24], [1.36, 0.16], [1.4, 0.06]], 12), ...[-1, 1].map((s) => tube([[s * 0.16, 1.24, 0], [s * 0.5, 1.2, 0]], 0.07, 8, { caps: true }))]), straw());
  mesh(G, merge([lathe([[0.86, 0.236], [0.92, 0.242]], 12), lathe([[1.38, 0.09], [1.43, 0.09]], 10)]), cloth(0x9c2a22), 0);
  const hd = new THREE.Group();
  hd.position.set(0, 1.58, 0);
  G.add(hd);
  mesh(hd, ellip(0, 0, 0, 0.15, 0.17, 0.15, 14, 10), plain(0xefe2c4));
  const f = label(hd, o.ch || '敌', '#a8231c', 0.26);
  f.position.set(0, 0, 0.16);
  let sway = 0;
  const t = {
    kind: 'dummy', alive: true, pos: V(x, y0 + 1.1, z), G, heads: 0, hits: 0,
    hit: (a, d, m, r) => {
      const h = raySphere(a, d, tC.set(x, y0 + 1.58, z), 0.17 + r, m);
      const b = rayCyl(a, d, x, z, 0.24 + r, y0 + 0.5, y0 + 1.4, m);
      if (h >= 0 && (b < 0 || h <= b)) return { t: h, zone: 'head' };
      return b >= 0 ? { t: b, zone: 'body' } : null;
    },
    onHit: (zone, info) => {
      sway = 1;
      if (zone === 'head') t.heads++;
      t.hits++;
      g.fx.sparks(info.point || t.pos, 10, 0xe0c070, 3);
      o.onHit?.(zone, info, t);
    },
    remove: () => {
      t.alive = false;
      g.scene.remove(G);
    },
  };
  g.anims.push((dt) => {
    sway = Math.max(0, sway - dt * 2.6);
    G.rotation.x = -Math.sin(sway * 12) * sway * 0.16;
  });
  g.targets.push(t);
  return t;
}

// ---------- 编钟（听声辨位） ----------
export function bell(g, x, z, note, idx, h = 3.1) {
  const G = grp(g, x, 0, z, Math.atan2(-x, -z));
  mesh(G, merge([-1, 1].map((s) => tube([[s * 0.78, 0, 0.1], [s * 0.6, h + 0.3, 0]], 0.055, 7)).concat([tube([[-0.95, h + 0.15, 0], [0.95, h + 0.15, 0]], 0.06, 7)])), wood());
  const sw = new THREE.Group();
  sw.position.y = h + 0.12;
  G.add(sw);
  const s = 1.12 - idx * 0.075;
  const m = bronze().clone();
  const g0 = lathe([[-0.95, 0.31, 0.26], [-0.93, 0.33, 0.28], [-0.7, 0.29, 0.25], [-0.4, 0.25, 0.21], [-0.3, 0.2, 0.17], [-0.28, 0.0]], 18);
  const kn = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) {
    const a = ((j - 1.5) / 4) * 1.6;
    kn.push(ellip(Math.sin(a) * 0.27, -0.42 - i * 0.12, Math.cos(a) * 0.235, 0.022, 0.022, 0.03, 6, 5));
  }
  const bm = mesh(sw, g0, m, 0.014);
  mesh(sw, merge([...kn, lathe([[-0.72, 0.297, 0.257], [-0.69, 0.297, 0.257]], 18), xform(new THREE.TorusGeometry(0.06, 0.018, 6, 14), { p: [0, -0.22, 0] })]), m, 0);
  bm.parent.scale.setScalar(s);
  const gl = glow(0xffd070, 2.4, 0);
  gl.position.y = -0.65;
  sw.add(gl);
  let ring = 0;
  let vel = 0;
  let ang = 0;
  const t = {
    kind: 'bell', idx, note, alive: true, pos: V(x, h - 0.55 * s, z), G,
    hit: (a, d, mx, r) => {
      const k = raySphere(a, d, t.pos, 0.36 * s + r, mx);
      return k < 0 ? null : { t: k, zone: 'prop' };
    },
    onHit: (zone, info) => t.cb?.(t, info),
    ring: (col = 0xffd070, quiet) => {
      ring = 1;
      vel += 1.6;
      gl.material.color.set(col);
      if (!quiet)
        g.sfxAt(t.pos, (e, ds) => {
          const f = 440 * 2 ** ((note - 69) / 12);
          [1, 2.01, 2.76, 5.4].forEach((k, i) => e.tone(e.T, 'sine', f * k, 0.3 / (1 + i * 1.4), 1.9 - i * 0.4, ds));
          e.nz(e.T, 'bandpass', 2400, 1, 0.15, 0.04, ds);
        }, 0.75);
    },
    sway: 0,
  };
  g.targets.push(t);
  const bx = x;
  g.anims.push((dt, b, tt) => {
    ring = Math.max(0, ring - dt * 1.3);
    gl.material.opacity = ring * 0.95;
    m.emissive.setRGB(ring * 0.5, ring * 0.36, ring * 0.1);
    vel += (-ang * 26 - vel * 1.4) * dt;
    ang += vel * dt;
    // 后面几段：钟架随风横移，考瞄准
    const off = t.sway ? Math.sin(tt * (0.9 + idx * 0.13) + idx * 1.7) * t.sway : 0;
    const ca = Math.cos(G.rotation.y);
    const sa = Math.sin(G.rotation.y);
    G.position.set(bx + ca * off, 0, z - sa * off);
    t.pos.set(G.position.x, h - 0.55 * s, G.position.z);
    sw.rotation.x = ang * 0.35;
  });
  return t;
}

// ---------- 镖车 ----------
export function cart(g, x, z) {
  const G = grp(g, x, 0, z, 0.5);
  mesh(G, merge([box(1.7, 0.1, 2.6, 0, 0.72, 0), box(0.09, 0.09, 1.9, -0.62, 0.7, 2.1), box(0.09, 0.09, 1.9, 0.62, 0.7, 2.1), box(1.7, 0.34, 0.07, 0, 0.9, -1.27), ...[-1, 1].map((s) => box(0.07, 0.34, 2.6, s * 0.83, 0.9, 0))]), wood());
  for (const s of [-1, 1]) {
    const w = new THREE.Group();
    w.position.set(s * 1.0, 0.58, -0.2);
    G.add(w);
    const L = [xform(new THREE.TorusGeometry(0.55, 0.055, 6, 26), { r: [0, Math.PI / 2, 0] }), xform(new THREE.CylinderGeometry(0.1, 0.1, 0.16, 10), { r: [0, 0, Math.PI / 2] })];
    for (let i = 0; i < 8; i++) L.push(xform(box(0.04, 1.04, 0.05), { r: [(i / 8) * Math.PI, 0, 0] }));
    mesh(w, merge(L), dark());
  }
  mesh(G, merge([box(1.3, 0.62, 0.95, 0, 1.1, -0.55), box(1.2, 0.5, 0.8, 0, 1.03, 0.55)]), lacq());
  mesh(G, merge([box(1.34, 0.06, 0.99, 0, 1.32, -0.55), box(1.24, 0.06, 0.84, 0, 1.22, 0.55), box(0.16, 0.18, 0.04, 0, 1.16, -0.05), box(0.14, 0.16, 0.04, 0, 1.08, 0.97)]), bronze(), 0);
  mesh(G, merge([cyl(0.035, 0.03, 2.4, 6, 0.6, 1.95, -1.2)]), dark(), 0.008);
  const fl = mesh(G, box(0.02, 0.55, 0.8, 0.6, 2.8, -0.78), cloth(0xb8322a), 0);
  const gl = glow(0xffb060, 2.2, 0.35);
  gl.position.set(0.6, 1.9, 1.0);
  G.add(gl);
  g.anims.push((dt, b, t) => {
    fl.rotation.y = Math.sin(t * 2.2) * 0.2;
    G.position.x = x + (T.shake > 0 ? (Math.random() - 0.5) * 0.06 * T.shake : 0);
    T.shake = Math.max(0, T.shake - dt * 4);
  });
  g.solids.push({ k: 'cyl', x, z, r: 1.35, y0: 0, y1: 1.4, stand: true });
  const T = { G, pos: V(x, 0, z), hp: 100, maxHp: 100, shake: 0 };
  return T;
}
// ---------- 烽火台 ----------
export function beacon(g, x, z) {
  const G = grp(g, x, 0, z);
  mesh(G, lathe([[0, 0.0], [0.01, 0.62], [0.16, 0.62], [0.2, 0.46], [0.75, 0.4], [0.8, 0.52], [0.9, 0.52], [0.92, 0.0]], 8), stone(), 0.018);
  mesh(G, lathe([[0.9, 0.2], [0.95, 0.4], [1.18, 0.5], [1.2, 0.46], [1.0, 0.36], [0.98, 0.0]], 12), plain(0x2c2a2c, 0.35));
  mesh(G, merge([0, 1, 2, 3].map((i) => xform(cyl(0.05, 0.05, 0.7, 6), { r: [Math.PI / 2, (i / 4) * Math.PI + 0.3, 0], p: [0, 1.12 + i * 0.03, 0] }))), dark(), 0);
  const fl = [glow(0xff8a30, 1.6, 0), glow(0xffd070, 0.9, 0), glow(0xff6020, 2.8, 0)];
  fl[0].position.y = 1.55;
  fl[1].position.y = 1.4;
  fl[2].position.y = 1.9;
  G.add(...fl);
  const R = new THREE.Mesh(new THREE.RingGeometry(2.7, 2.85, 48), new THREE.MeshBasicMaterial({ color: 0xffb050, transparent: true, opacity: 0.35, depthWrite: false, side: THREE.DoubleSide }));
  R.rotation.x = -Math.PI / 2;
  R.position.y = 0.05;
  G.add(R);
  const F = new THREE.Mesh(new THREE.CircleGeometry(2.7, 48), new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide }));
  F.rotation.x = -Math.PI / 2;
  F.position.y = 0.045;
  G.add(F);
  const T = { G, pos: V(x, 0, z), p: 0, lit: false, R: 2.8 };
  g.solids.push({ k: 'cyl', x, z, r: 0.62, y0: 0, y1: 1.1 });
  g.anims.push((dt, b, t) => {
    const k = T.lit ? 1 : T.p * 0.6;
    const f = 0.85 + Math.sin(t * 13 + x) * 0.1 + Math.random() * 0.08;
    fl[0].material.opacity = k * 0.9 * f;
    fl[1].material.opacity = k * f;
    fl[2].material.opacity = k * 0.35 * f;
    fl[0].position.y = 1.55 + Math.sin(t * 9) * 0.05;
    F.scale.setScalar(Math.max(0.001, T.p));
    F.material.opacity = T.lit ? 0 : 0.16;
    R.material.opacity = T.lit ? 0.1 : 0.3 + 0.15 * Math.sin(t * 3);
    if (T.lit && Math.random() < dt * 7) g.fx.add.emit(tA.set(x + (Math.random() - 0.5) * 0.5, 1.6, z + (Math.random() - 0.5) * 0.5), (Math.random() - 0.5) * 0.6, 2 + Math.random(), (Math.random() - 0.5) * 0.6, 1.1, 0.07, 0xffa040, -1);
  });
  return T;
}

// ---------- 湖上落脚点 ----------
export function pad(g, x, z, kind = 'post', o = {}) {
  const wl = -0.7;
  const top = o.top ?? (kind === 'post' ? 0.05 : kind === 'boat' ? -0.28 : -0.42);
  const r = o.r ?? { post: 0.72, lotus: 1.05, boat: 1.0, deck: 2.2 }[kind];
  const G = grp(g, x, 0, z, o.ry || 0);
  const inner = new THREE.Group();
  G.add(inner);
  if (kind === 'post') {
    mesh(inner, merge([lathe([[wl - 0.6, r * 0.86], [top - 0.14, r * 0.8], [top - 0.12, r * 1.02], [top, r], [top + 0.001, 0]], 12)]), stone(), 0.018);
  } else if (kind === 'deck') {
    mesh(inner, merge([cyl(r, r, 0.22, 10, 0, top - 0.11, 0), ...[0, 1, 2, 3, 4].map((i) => cyl(0.12, 0.12, 1.6, 7, Math.cos((i / 5) * TAU) * r * 0.8, top - 0.9, Math.sin((i / 5) * TAU) * r * 0.8))]), wood(), 0.018);
  } else if (kind === 'lotus') {
    const lg = lathe([[top - 0.05, 0.05], [top - 0.02, r * 0.7], [top + 0.05, r * 1.05], [top + 0.075, r * 1.04], [top, r * 0.7], [top, 0.0]], 20, { a0: 0.16, a1: TAU - 0.1, open: true });
    mesh(inner, lg, mat('lotus', () => charMat({ color: 0x4d7a5a, rim: 0.3, ds: true, back: 0.7 })), 0.014);
    if (o.flower) {
      const fw = [];
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU;
        const q = i % 2 ? 0.75 : 0.45;
        fw.push(xform(ellip(0, 0.16, 0, 0.05, 0.18, 0.025, 8, 6), { r: [q, 0, 0] }).applyMatrix4(new THREE.Matrix4().makeRotationY(a)));
      }
      const f = mesh(inner, merge(fw), plain(0xe8a0b0, 0.35), 0.008);
      f.position.set(r * 0.72, top + 0.05, 0);
    }
  } else {
    // 小舟
    const L = [];
    const prof = [];
    for (let i = 0; i <= 12; i++) {
      const t = i / 12;
      const zz = lerp(-1.7, 1.7, t);
      const w = 0.72 * Math.sqrt(Math.max(0, 1 - Math.abs(zz / 1.75) ** 2.6));
      const up = 0.32 * (zz / 1.7) ** 4;
      prof.push([zz, w, up]);
    }
    const sh = [];
    for (const s of [-1, 1]) sh.push(tube(prof.map(([zz, w, up]) => [s * w, top + 0.14 + up, zz]), 0.055, 6, { caps: true }));
    const deckS = new THREE.Shape();
    prof.forEach(([zz, w], i) => (i ? deckS.lineTo(w, zz) : deckS.moveTo(w, zz)));
    [...prof].reverse().forEach(([zz, w]) => deckS.lineTo(-w, zz));
    const dk = new THREE.ExtrudeGeometry(deckS, { depth: 0.3, bevelEnabled: false });
    dk.rotateX(Math.PI / 2);
    dk.translate(0, top, 0);
    L.push(dk, ...sh);
    mesh(inner, merge(L), wood(), 0.016);
    const gl = glow(0xffb060, 1.6, 0.5);
    gl.position.set(0, top + 0.75, 1.45);
    inner.add(gl);
    mesh(inner, merge([cyl(0.02, 0.02, 0.8, 5, 0, top + 0.4, 1.45), cyl(0.09, 0.09, 0.2, 8, 0, top + 0.72, 1.45)]), plain(0xf0c070, 0.4), 0.006);
  }
  const S = { k: 'cyl', x, z, r: r * (kind === 'boat' ? 1.0 : 1), y0: -9, y1: top, stand: true, pad: kind, noSide: kind === 'lotus' };
  g.solids.push(S);
  const T = { G, S, x0: x, z0: z, top, sink: 0, kind, dx: 0, dz: 0 };
  g.pads.push(T);
  g.anims.push((dt, b, t) => {
    const on = g.p.ground && g.p.pad === S;
    if (kind === 'lotus') {
      // 荷叶承不住人：踩上去一拍半后下沉
      T.sink = on ? T.sink + dt : Math.max(0, T.sink - dt * 0.8);
      const d = clamp((T.sink - 0.75) / 0.6, 0, 1) * 1.5 + (on ? 0.05 : 0);
      S.y1 = top - d + Math.sin(t * 1.4 + x) * 0.02;
      inner.position.y = S.y1 - top;
      if (on && T.sink > 0.45) inner.rotation.z = Math.sin(t * 24) * 0.025;
    } else if (kind === 'boat') {
      const px = S.x;
      const pz = S.z;
      const w = Math.sin(t * (o.spd || 0.55) + (o.ph || 0));
      S.x = T.x0 + (o.mx || 0) * w;
      S.z = T.z0 + (o.mz || 0) * w;
      T.dx = S.x - px;
      T.dz = S.z - pz;
      G.position.set(S.x, Math.sin(t * 1.1 + x) * 0.03, S.z);
      if (on) {
        g.p.pos.x += T.dx;
        g.p.pos.z += T.dz;
      }
    }
  });
  return T;
}
// ---------- 残音（可射可拾） ----------
export function shard(g, x, y, z, i, cb) {
  const G = grp(g, x, y, z);
  const m = new THREE.Mesh(new THREE.OctahedronGeometry(0.16, 0), new THREE.MeshBasicMaterial({ color: 0xc8fff4 }));
  m.scale.y = 1.6;
  G.add(m, glow(0x5fe8d8, 1.7, 0.6));
  const lb = label(G, ['宫', '商', '角', '徵', '羽'][i % 5], '#e8fffa', 0.42);
  lb.position.y = 0.48;
  const t = {
    kind: 'shard', alive: true, pos: G.position,
    hit: (a, d, mx, r) => {
      const k = raySphere(a, d, G.position, 0.3 + r, mx);
      return k < 0 ? null : { t: k, zone: 'prop' };
    },
    onHit: () => t.take(),
    take: () => {
      if (!t.alive) return;
      t.alive = false;
      g.scene.remove(G);
      g.fx.sparks(G.position, 22, 0x7ff0e0, 5);
      g.fx.glow(G.position, 0x9ffff0, 2, 0.35);
      g.e.pluck(g.e.T, 72 + [0, 2, 4, 7, 9][i % 5], 0.5, 'zheng', { dest: g.e.sfx });
      cb?.(t);
    },
  };
  g.targets.push(t);
  g.anims.push((dt, b, tt) => {
    if (!t.alive) return;
    G.position.y = y + Math.sin(tt * 1.8 + x) * 0.14;
    m.rotation.y = tt * 1.6;
    const P = g.p.pos;
    if (Math.hypot(P.x - x, P.z - z) < 1.3 && Math.abs(P.y + 1 - G.position.y) < 1.8) t.take();
  });
  return t;
}
// 目标光柱（该去哪里）
export function marker(g, x, z, col = 0xffd070, y = 0) {
  const G = grp(g, x, y, z);
  const c = new THREE.Mesh(new THREE.CylinderGeometry(0.5, 0.5, 14, 20, 1, true).translate(0, 7, 0), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false }));
  const r = new THREE.Mesh(new THREE.RingGeometry(0.75, 0.95, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
  r.position.y = 0.06;
  G.add(c, r);
  const T = { G, pos: V(x, y, z), move: (nx, nz, ny = 0) => (T.pos.set(nx, ny, nz), G.position.set(nx, ny, nz)), show: (v) => (G.visible = v) };
  g.anims.push((dt, b, t) => {
    c.material.opacity = 0.13 + 0.06 * Math.sin(t * 2.4);
    r.scale.setScalar(1 + 0.12 * Math.sin(t * 2.4));
  });
  return T;
}
// 琴谱残卷
export function scroll(g, x, y, z) {
  const G = grp(g, x, y, z);
  mesh(G, merge([xform(cyl(0.05, 0.05, 0.62, 10), { r: [0, 0, Math.PI / 2] }), xform(cyl(0.05, 0.05, 0.62, 10), { r: [0, 0, Math.PI / 2], p: [0, 0, 0.13] })]), lacq());
  mesh(G, box(0.5, 0.02, 0.14, 0, 0.03, 0.065), plain(0xe8dcb8, 0.3), 0.006);
  G.add(glow(0xffd070, 1.8, 0.6));
  g.anims.push((dt, b, t) => {
    G.rotation.y = t * 0.9;
    G.position.y = y + Math.sin(t * 2) * 0.07;
  });
  return { G, pos: V(x, y, z), take: () => g.scene.remove(G) };
}
export function table(g, x, z, y = 0) {
  const G = grp(g, x, y, z);
  mesh(G, merge([box(1.3, 0.07, 0.6, 0, 0.72, 0), ...[-1, 1].flatMap((a) => [-1, 1].map((b) => box(0.07, 0.72, 0.07, a * 0.56, 0.36, b * 0.24)))]), lacq());
  g.solids.push({ k: 'box', x, z, hx: 0.65, hz: 0.3, ry: 0, y0: y, y1: y + 0.75 });
}

// ---------- 护体音珠（头目的罩门：射落才能破功） ----------
export function ward(g, i, n, skin, cb) {
  const COL = { leaf: 0x9fe07a, snow: 0xa8d8ff, string: 0xff7a9a, note: 0xc8a0ff }[skin] || 0x9fe07a;
  const G = grp(g, 0, -20, 0);
  let core;
  if (skin === 'leaf') core = merge([0, 1, 2].map((k) => xform(ellip(0, 0.2, 0, 0.055, 0.24, 0.014, 8, 6), { r: [0, 0, (k / 3) * TAU] })));
  else if (skin === 'snow') core = merge([0, 1, 2].map((k) => xform(new THREE.OctahedronGeometry(0.2, 0), { r: [0, 0, (k / 3) * Math.PI], s: [0.35, 1.25, 0.35] })));
  else if (skin === 'string') core = merge([new THREE.IcosahedronGeometry(0.15, 1), xform(new THREE.TorusGeometry(0.25, 0.016, 6, 26), { r: [0.8, 0, 0] })]);
  else core = merge([new THREE.IcosahedronGeometry(0.15, 1), xform(new THREE.TorusGeometry(0.25, 0.016, 6, 26), { r: [0.8, 0, 0] }), xform(new THREE.TorusGeometry(0.25, 0.016, 6, 26), { r: [-0.8, 0.5, 0] })]);
  const m = new THREE.Mesh(core, new THREE.MeshBasicMaterial({ color: COL }));
  G.add(m, glow(COL, 1.7, 0.6));
  const tether = new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.012, 1, 4, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: COL, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
  g.scene.add(tether);
  const ph = (i / n) * TAU;
  const t = {
    kind: 'ward', alive: true, pos: G.position, born: g.b,
    hit: (a, d, mx, r) => {
      const k = raySphere(a, d, G.position, 0.3 + r, mx);
      return k < 0 ? null : { t: k, zone: 'head' };
    },
    onHit: () => {
      t.alive = false;
      g.scene.remove(G, tether);
      g.fx.sparks(G.position, 26, COL, 6);
      g.fx.glow(G.position, COL, 2.4, 0.35);
      g.e.pluck(g.e.T, 79 + i * 2, 0.5, 'zheng', { dest: g.e.sfx });
      cb(t);
    },
  };
  g.anims.push((dt, b, tt) => {
    if (!t.alive) return;
    const B = g.boss;
    const k = ease(clamp((b - t.born) / 2, 0, 1));
    const sp = { leaf: 0.95, snow: 0.35, string: 0.6, note: 0.75 }[skin];
    const a = ph + tt * sp * (i % 2 && skin === 'string' ? -1 : 1);
    const r = ({ leaf: 2.6, snow: 7.5, string: 5, note: 4.2 }[skin] + Math.sin(tt * 0.8 + i) * 0.7) * k;
    const y = { leaf: 1.6, snow: 4.6, string: 3, note: 3.2 }[skin] + Math.sin(tt * (skin === 'leaf' ? 1.7 : 1.1) + i * 2) * { leaf: 0.55, snow: 0.8, string: 1.4, note: 1.5 }[skin];
    G.position.set(B.pos.x + Math.cos(a) * r, y, B.pos.z + Math.sin(a) * r);
    m.rotation.set(tt * 1.4, tt * 2, 0);
    B.chestPos(tA);
    tether.position.copy(G.position);
    tether.lookAt(tA);
    tether.scale.set(1, 1, G.position.distanceTo(tA));
    tether.material.opacity = 0.16 + 0.14 * Math.sin(tt * 6 + i);
  });
  g.targets.push(t);
  return t;
}
// 巡逻傀手提的灯：把视野照成一片光
export function visionCone(g, R, half) {
  const geo = new THREE.CircleGeometry(R, 28, Math.PI / 2 - half, half * 2).rotateX(-Math.PI / 2).rotateY(Math.PI);
  const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffd070, transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending }));
  g.scene.add(m);
  return m;
}
export { box, cyl, mesh, grp, wood, dark, lacq, stone, plain, cloth, bronze, label };
