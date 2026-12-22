import * as THREE from 'three';
import { charMat, olMesh, lathe, tube, ellip, merge, xform } from './models.js';
import { dotTex, glyphTex } from './fx.js';
import { mkCanvas, rng, BRUSH, clamp, lerp, ease, angDiff } from './util.js';

// =====================================================================
//  墨傀：琴谱残音所化的纸面傀儡。每种的要害都是那张白纸面具。
//  dao 刀傀 / gong 弓傀 / dun 盾傀 / lei 雷傀 / yuan 纸鸢 / ying 影傀 / jiang 墨将（精英）
// =====================================================================
const TAU = Math.PI * 2;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const tA = V();
const tB = V();
const tC = V();

export const MOBS = {
  dao: { name: '刀傀', hp: 66, speed: 4.3, dmg: 12, coin: 5, post: 50, reach: 2.3, gap: [1, 3] },
  gong: { name: '弓傀', hp: 44, speed: 3, dmg: 11, coin: 7, post: 40, range: [9, 19], gap: [1.5, 4] },
  dun: { name: '盾傀', hp: 100, speed: 2.7, dmg: 14, coin: 9, post: 80, reach: 2.2, gap: [3, 6], shield: 1 },
  lei: { name: '雷傀', hp: 78, speed: 2.4, dmg: 22, coin: 9, post: 60, range: [7, 14], gap: [3, 6], fat: 1 },
  yuan: { name: '纸鸢', hp: 14, speed: 5.5, dmg: 7, coin: 5, post: 10, gap: [5, 10], fly: 1 },
  ying: { name: '影傀', hp: 60, speed: 5.4, dmg: 14, coin: 10, post: 40, reach: 2.3, gap: [2, 5], blink: 1 },
  jiang: { name: '墨将', hp: 420, speed: 3.2, dmg: 18, coin: 40, post: 150, reach: 2.8, gap: [1, 3], scale: 1.32, elite: 1 },
};

// ---------- 图集：上半面具，下半色板 ----------
let ATLAS = null;
const SW = { ink: 0, ink2: 1, cloth: 2, red: 3, paper: 4, bone: 5, steel: 6, wood: 7, gold: 8, dark: 9, violet: 10, brown: 11, white: 12, ember: 13, inkL: 14, green: 15 };
const COLS = ['#17171c', '#24242c', '#33343f', '#8c1f1c', '#e9e0ca', '#cfc3a4', '#aab2bb', '#5a3a24', '#b98c44', '#0c0c0f', '#2c2342', '#4a3628', '#f6f0e0', '#ff8a3a', '#41434f', '#38503e'];
const MASKS = ['dao', 'gong', 'dun', 'lei', 'ying', 'jiang', 'tiger', 'yuan'];
function atlas() {
  if (ATLAS) return ATLAS;
  const [c, x] = mkCanvas(1024, 1024);
  x.fillStyle = '#17171c';
  x.fillRect(0, 0, 1024, 1024);
  MASKS.forEach((k, i) => {
    x.save();
    x.translate((i % 4) * 256, Math.floor(i / 4) * 256);
    x.beginPath();
    x.rect(0, 0, 256, 256);
    x.clip();
    drawMask(x, k, i);
    x.restore();
  });
  COLS.forEach((h, i) => {
    x.fillStyle = h;
    x.fillRect((i % 8) * 128, 512 + Math.floor(i / 8) * 128, 128, 128);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.userData.keep = true;
  return (ATLAS = t);
}
function drawMask(x, k, seed) {
  const R = rng(200 + seed);
  const g = x.createRadialGradient(120, 100, 20, 128, 128, 170);
  g.addColorStop(0, k === 'ying' ? '#dcd8ea' : '#fbf5e6');
  g.addColorStop(1, k === 'ying' ? '#9a93b4' : '#cdbf9e');
  x.fillStyle = g;
  x.fillRect(0, 0, 256, 256);
  // 纸纹与墨渍
  for (let i = 0; i < 60; i++) {
    x.strokeStyle = `rgba(90,70,40,${0.04 + R() * 0.08})`;
    x.lineWidth = 0.6 + R();
    x.beginPath();
    const a = R() * 256;
    const b = R() * 256;
    x.moveTo(a, b);
    x.lineTo(a + (R() - 0.5) * 50, b + (R() - 0.5) * 50);
    x.stroke();
  }
  x.lineCap = 'round';
  x.lineJoin = 'round';
  const ink = '#14100e';
  const red = '#b3241c';
  const S = (col, w, pts) => {
    x.strokeStyle = col;
    x.lineWidth = w;
    x.beginPath();
    x.moveTo(pts[0], pts[1]);
    if (pts.length === 6) x.quadraticCurveTo(pts[2], pts[3], pts[4], pts[5]);
    else for (let i = 2; i < pts.length; i += 2) x.lineTo(pts[i], pts[i + 1]);
    x.stroke();
  };
  const slit = (cx, cy, w, h, rot) => {
    x.save();
    x.translate(cx, cy);
    x.rotate(rot);
    x.fillStyle = ink;
    x.beginPath();
    x.moveTo(-w, 0);
    x.quadraticCurveTo(0, -h, w, 0);
    x.quadraticCurveTo(0, h * 0.7, -w, 0);
    x.fill();
    x.restore();
  };
  if (k === 'dao') {
    slit(82, 122, 30, 13, 0.22);
    slit(174, 122, 30, 13, -0.22);
    S(ink, 9, [48, 88, 84, 76, 112, 100]);
    S(ink, 9, [208, 88, 172, 76, 144, 100]);
    S(red, 10, [128, 44, 128, 92]);
    S(red, 7, [96, 190, 128, 176, 160, 190]);
    S(ink, 3, [82, 136, 78, 176, 84, 206]);
  } else if (k === 'gong') {
    slit(80, 126, 28, 8, 0.1);
    x.strokeStyle = red;
    x.lineWidth = 8;
    for (const r of [15, 30, 45]) {
      x.beginPath();
      x.arc(172, 122, r, 0, TAU);
      x.stroke();
    }
    S(ink, 7, [104, 196, 130, 198, 152, 192]);
  } else if (k === 'dun') {
    x.fillStyle = ink;
    x.fillRect(46, 108, 62, 22);
    x.fillRect(148, 108, 62, 22);
    S(ink, 12, [40, 78, 108, 92]);
    S(ink, 12, [216, 78, 148, 92]);
    for (let i = 0; i < 5; i++) S(ink, 7, [84 + i * 22, 180, 84 + i * 22, 214]);
    S(ink, 7, [70, 197, 186, 197]);
  } else if (k === 'lei') {
    S(ink, 13, [54, 104, 82, 128, 54, 148]);
    S(ink, 13, [202, 104, 174, 128, 202, 148]);
    x.fillStyle = red;
    x.beginPath();
    x.arc(72, 176, 18, 0, TAU);
    x.arc(184, 176, 18, 0, TAU);
    x.fill();
    x.fillStyle = ink;
    x.beginPath();
    x.moveTo(82, 178);
    x.quadraticCurveTo(128, 240, 174, 178);
    x.quadraticCurveTo(128, 196, 82, 178);
    x.fill();
  } else if (k === 'ying') {
    slit(84, 124, 34, 9, 0.35);
    slit(172, 124, 34, 9, -0.35);
    S('#3a2a66', 8, [84, 134, 70, 180, 88, 226]);
    S('#3a2a66', 8, [172, 134, 186, 180, 168, 226]);
  } else if (k === 'jiang') {
    x.fillStyle = red;
    x.beginPath();
    x.moveTo(40, 40);
    x.quadraticCurveTo(128, 96, 216, 40);
    x.quadraticCurveTo(178, 120, 128, 116);
    x.quadraticCurveTo(78, 120, 40, 40);
    x.fill();
    slit(82, 134, 32, 14, 0.32);
    slit(174, 134, 32, 14, -0.32);
    x.fillStyle = '#e8b84e';
    x.beginPath();
    x.arc(84, 134, 5, 0, TAU);
    x.arc(172, 134, 5, 0, TAU);
    x.fill();
    S(ink, 8, [74, 196, 128, 174, 182, 196]);
    for (const p of [88, 108, 148, 168]) S('#f6f0e0', 6, [p, 190, p + (p < 128 ? 3 : -3), 212]);
    S(red, 10, [128, 118, 128, 160]);
  } else if (k === 'tiger') {
    // 盾面兽首
    x.fillStyle = '#5a1814';
    x.fillRect(0, 0, 256, 256);
    x.strokeStyle = '#c99a48';
    x.lineWidth = 9;
    x.strokeRect(12, 12, 232, 232);
    x.lineWidth = 11;
    S('#e0b050', 12, [58, 84, 96, 70, 116, 104]);
    S('#e0b050', 12, [198, 84, 160, 70, 140, 104]);
    x.fillStyle = '#f2d080';
    x.beginPath();
    x.arc(84, 116, 15, 0, TAU);
    x.arc(172, 116, 15, 0, TAU);
    x.fill();
    x.fillStyle = '#120a08';
    x.beginPath();
    x.arc(86, 118, 7, 0, TAU);
    x.arc(170, 118, 7, 0, TAU);
    x.fill();
    S('#e0b050', 11, [128, 110, 128, 148]);
    S('#e0b050', 11, [66, 176, 128, 214, 190, 176]);
    for (const p of [88, 112, 144, 168]) S('#f6ecd4', 9, [p, 184, p, 204]);
    x.font = `54px ${BRUSH}`;
    x.fillStyle = '#e0b050';
    x.textAlign = 'center';
    x.fillText('王', 128, 62);
  } else {
    S(red, 14, [30, 128, 226, 128]);
    x.fillStyle = red;
    x.beginPath();
    x.arc(128, 128, 34, 0, TAU);
    x.fill();
  }
}
function uvSw(g, i) {
  const c = SW[i];
  const u = ((c % 8) + 0.5) / 8;
  const v = 1 - (512 + Math.floor(c / 8) * 128 + 64) / 1024;
  let a = g.attributes.uv;
  if (!a) g.setAttribute('uv', (a = new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2)));
  for (let k = 0; k < a.count; k++) a.setXY(k, u, v);
  return g;
}
// 面具：略弧的薄片，UV 指向图集里的面具格
function maskGeo(kind, w, h, bend, z0) {
  const i = MASKS.indexOf(kind);
  const g = new THREE.PlaneGeometry(w, h, 8, 8);
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let k = 0; k < p.count; k++) {
    let x = p.getX(k) / (w / 2);
    let y = p.getY(k) / (h / 2);
    const u = uv.getX(k);
    const v = uv.getY(k);
    uv.setXY(k, ((i % 4) + 0.04 + u * 0.92) / 4, 1 - (Math.floor(i / 4) + 0.04 + (1 - v) * 0.92) / 4);
    // 方片收成鹅卵形
    const nx = x * Math.sqrt(1 - (y * y) / 2);
    const ny = y * Math.sqrt(1 - (x * x) / 2);
    x = nx * (1 - 0.16 * Math.max(0, -ny));
    y = ny;
    p.setXYZ(k, x * w * 0.5, y * h * 0.5, z0 - bend * (x * x + y * y * 0.7));
  }
  g.computeVertexNormals();
  return g;
}

// ---------- 几何（同种共用） ----------
const GC = {};
function mobGeo(type) {
  if (GC[type]) return GC[type];
  const o = {};
  const fat = type === 'lei' ? 1.42 : type === 'jiang' ? 1.16 : type === 'ying' ? 0.84 : 1;
  const R = rng(type.charCodeAt(0) + 7);
  const rag = Array.from({ length: 9 }, () => R());
  const hemF = (a, y) => 1 + (y < 0.3 ? 0.07 * Math.sin(a * 5 + 1) : 0.02 * Math.sin(a * 7));
  const hemY = (a, y) => (y < 0.1 ? (rag[Math.floor(((a + Math.PI) / TAU) * 8.99)] - 0.35) * 0.16 : 0);
  const c1 = type === 'ying' ? 'violet' : type === 'dun' ? 'cloth' : type === 'gong' ? 'green' : 'ink2';
  const robe = uvSw(lathe([[0.04, 0.3 * fat, 0.27 * fat], [0.1, 0.31 * fat, 0.28 * fat], [0.4, 0.25 * fat, 0.23 * fat], [0.7, 0.2 * fat, 0.18 * fat], [0.92, 0.17 * fat, 0.15 * fat]], 16, { f: hemF, fy: hemY }), c1);
  const upper = uvSw(lathe([[0.9, 0.172 * fat, 0.15 * fat], [1.05, 0.19 * fat, 0.155 * fat], [1.22, 0.215 * fat, 0.15 * fat], [1.33, 0.2 * fat, 0.125 * fat], [1.4, 0.1, 0.085], [1.46, 0.07, 0.065]], 16), 'ink');
  const sash = uvSw(lathe([[0.86, 0.178 * fat, 0.158 * fat], [0.88, 0.186 * fat, 0.166 * fat], [0.96, 0.19 * fat, 0.17 * fat], [0.985, 0.182 * fat, 0.16 * fat]], 16), 'red');
  const strips = [];
  for (const [a, l] of [[0.35, 0.5], [0.1, 0.36], [2.6, 0.42]]) strips.push(uvSw(tube([[Math.sin(a) * 0.19 * fat, 0.92, Math.cos(a) * 0.17 * fat], [Math.sin(a) * 0.23 * fat, 0.92 - l * 0.5, Math.cos(a) * 0.22 * fat], [Math.sin(a) * 0.27 * fat, 0.92 - l, Math.cos(a) * 0.25 * fat]], [0.028, 0.004], 6), 'red'));
  // 胸前符纸
  strips.push(uvSw(xform(new THREE.BoxGeometry(0.09, 0.24, 0.006), { p: [0.04, 1.14, 0.168 * fat], r: [-0.12, 0, 0.12] }), 'paper'));
  strips.push(uvSw(xform(new THREE.BoxGeometry(0.012, 0.17, 0.004), { p: [0.04, 1.14, 0.173 * fat], r: [-0.12, 0, 0.12] }), 'red'));
  const collar = [-1, 1].map((s) => uvSw(tube([[s * 0.09, 1.42, -0.02], [s * 0.075, 1.38, 0.09], [s * -0.02, 1.2, 0.155 * fat]], [0.022, 0.006], 6), 'bone'));
  const body = [robe, upper, sash, ...strips, ...collar];
  if (type === 'jiang') {
    for (const s of [-1, 1]) body.push(uvSw(xform(ellip(0, 0, 0, 0.13, 0.08, 0.12, 12, 8), { p: [s * 0.24, 1.36, 0], r: [0, 0, s * -0.4] }), 'red'), uvSw(xform(ellip(0, 0, 0, 0.1, 0.05, 0.1, 10, 6), { p: [s * 0.25, 1.41, 0], r: [0, 0, s * -0.4] }), 'gold'));
    for (let i = 0; i < 3; i++) body.push(uvSw(lathe([[1.0 + i * 0.09, 0.225 - i * 0.004, 0.188], [1.075 + i * 0.09, 0.232 - i * 0.004, 0.19]], 16, { a0: -1.1, a1: 1.1, open: true }), 'steel'));
    // 背旗
    for (const s of [-1, 1]) body.push(uvSw(tube([[s * 0.1, 1.2, -0.17], [s * 0.34, 2.1, -0.24]], 0.011, 5), 'wood'), uvSw(xform(new THREE.BoxGeometry(0.2, 0.34, 0.006), { p: [s * 0.42, 1.9, -0.23], r: [0, 0, s * -0.25] }), 'red'));
  }
  if (type === 'gong') body.push(uvSw(xform(lathe([[-0.22, 0.045], [0.2, 0.055], [0.21, 0.045]], 10), { p: [-0.05, 1.18, -0.2], r: [0, 0, 0.45] }), 'wood'), ...[0, 1, 2].map((i) => uvSw(xform(new THREE.BoxGeometry(0.02, 0.12, 0.02), { p: [-0.17 + i * 0.03, 1.44 + i * 0.01, -0.2], r: [0, 0, 0.45] }), 'red')));
  if (type === 'lei') for (const a of [0.9, 2.2, 3.9, 5.2]) body.push(uvSw(xform(ellip(0, 0, 0, 0.07, 0.08, 0.07, 10, 8), { p: [Math.sin(a) * 0.29, 0.82, Math.cos(a) * 0.25] }), 'dark'), uvSw(xform(new THREE.CylinderGeometry(0.008, 0.008, 0.06, 5), { p: [Math.sin(a) * 0.29, 0.92, Math.cos(a) * 0.25] }), 'ember'));
  o.body = merge(body);
  // 头：墨色头颅 + 白纸面具
  const hs = type === 'lei' ? 1.12 : 1;
  const head = [uvSw(ellip(0, 0, -0.01, 0.112 * hs, 0.135 * hs, 0.118 * hs, 14, 10), type === 'ying' ? 'violet' : 'ink')];
  head.push(maskGeo(type, 0.235 * hs, 0.28 * hs, 0.052, 0.128 * hs));
  head.push(uvSw(xform(maskGeo(type, 0.235 * hs, 0.28 * hs, 0.052, 0.118 * hs), { s: [1.03, 1.03, 1] }), 'bone'));
  if (type === 'dao') head.push(uvSw(ellip(0, 0.16, -0.03, 0.045, 0.05, 0.045, 10, 8), 'ink'), uvSw(xform(new THREE.TorusGeometry(0.036, 0.01, 6, 14), { p: [0, 0.128, -0.02], r: [Math.PI / 2, 0, 0] }), 'red'), uvSw(tube([[0, 0.14, -0.06], [0.04, 0.06, -0.17], [0.07, -0.14, -0.2]], (t) => 0.018 - t * 0.012, 5), 'red'));
  if (type === 'gong') head.push(uvSw(lathe([[0.06, 0.3], [0.066, 0.302], [0.15, 0.13], [0.2, 0.02], [0.205, 0.0]], 18), 'brown'), uvSw(lathe([[0.058, 0.298], [0.13, 0.12], [0.14, 0.0]].reverse(), 18), 'dark'));
  if (type === 'dun') head.push(uvSw(lathe([[0.03, 0.128, 0.134], [0.05, 0.142, 0.148], [0.12, 0.118, 0.124], [0.18, 0.05], [0.2, 0.018], [0.27, 0.008], [0.272, 0]], 16), 'steel'), uvSw(lathe([[-0.1, 0.17, 0.165], [0.04, 0.142, 0.146]], 14, { a0: 1.0, a1: TAU - 1.0, open: true }), 'cloth'), uvSw(ellip(0, 0.3, 0, 0.03, 0.055, 0.03, 8, 6), 'red'));
  if (type === 'lei') head.push(uvSw(ellip(-0.09, 0.13, -0.02, 0.045, 0.045, 0.045, 8, 6), 'ink'), uvSw(ellip(0.09, 0.13, -0.02, 0.045, 0.045, 0.045, 8, 6), 'ink'));
  if (type === 'ying') head.push(uvSw(lathe([[-0.16, 0.16, 0.15, -0.02], [0.0, 0.142, 0.15, -0.02], [0.1, 0.11, 0.125, -0.02], [0.16, 0.04, 0.05, -0.02], [0.17, 0.0]], 14, { a0: 0.86, a1: TAU - 0.86, open: true }), 'violet'));
  if (type === 'jiang') {
    head.push(uvSw(lathe([[0.03, 0.13, 0.135], [0.05, 0.146, 0.152], [0.12, 0.12, 0.126], [0.18, 0.05], [0.2, 0.0]], 16), 'dark'));
    for (const s of [-1, 1]) head.push(uvSw(tube([[s * 0.08, 0.13, 0.05], [s * 0.17, 0.2, 0.05], [s * 0.2, 0.34, 0.02]], (t) => 0.024 - t * 0.02, 7), 'gold'));
    head.push(uvSw(lathe([[-0.13, 0.19, 0.18], [0.04, 0.146, 0.15]], 14, { a0: 0.95, a1: TAU - 0.95, open: true }), 'red'));
  }
  o.head = merge(head);
  // 臂：肩在原点，垂向 -y
  const slv = () => uvSw(tube([[0, 0.02, 0], [0, -0.16, 0.01], [0, -0.34, 0.03], [0, -0.44, 0.04]], (t) => 0.05 + t * 0.045, 10), type === 'ying' ? 'violet' : 'ink');
  const cuff = () => uvSw(lathe([[-0.45, 0.1, 0.094, 0.04], [-0.42, 0.098, 0.09, 0.038]], 10), 'red');
  const hand = () => uvSw(ellip(0, -0.5, 0.05, 0.034, 0.045, 0.034, 8, 6), 'bone');
  const aR = [slv(), cuff(), hand()];
  const aL = [slv(), cuff(), hand()];
  const at = (g, x = 0, y = -0.5, z = 0.05) => g.translate(x, y, z);
  // 兵刃朝手臂前方（+z）
  const blade = (L, w, col = 'steel') => {
    const sh = new THREE.Shape();
    sh.moveTo(0, -w * 0.4);
    sh.quadraticCurveTo(L * 0.6, -w * 0.6, L, w * 0.8);
    sh.quadraticCurveTo(L * 0.6, w * 0.5, 0, w * 0.5);
    const g = new THREE.ExtrudeGeometry(sh, { depth: 0.012, bevelEnabled: false, curveSegments: 6 });
    g.translate(0.08, 0, -0.006);
    g.rotateY(-Math.PI / 2);
    return uvSw(g, col);
  };
  if (type === 'dao') aR.push(at(merge([blade(0.78, 0.075), uvSw(xform(new THREE.CylinderGeometry(0.014, 0.014, 0.22, 6), { r: [Math.PI / 2, 0, 0], p: [0, 0, -0.02] }), 'red'), uvSw(xform(new THREE.CylinderGeometry(0.045, 0.045, 0.012, 10), { r: [Math.PI / 2, 0, 0], p: [0, 0, 0.075] }), 'gold')])));
  if (type === 'jiang') aR.push(at(merge([blade(0.72, 0.17), uvSw(xform(new THREE.CylinderGeometry(0.018, 0.018, 1.5, 6), { r: [Math.PI / 2, 0, 0], p: [0, 0, -0.6] }), 'wood'), uvSw(xform(new THREE.CylinderGeometry(0.05, 0.05, 0.05, 10), { r: [Math.PI / 2, 0, 0], p: [0, 0, 0.07] }), 'gold')])));
  if (type === 'dun') aR.push(at(merge([blade(0.46, 0.06), uvSw(xform(new THREE.CylinderGeometry(0.014, 0.014, 0.16, 6), { r: [Math.PI / 2, 0, 0] }), 'wood')])));
  if (type === 'ying') {
    aR.push(at(merge([blade(0.42, 0.045, 'inkL'), uvSw(xform(new THREE.CylinderGeometry(0.012, 0.012, 0.12, 6), { r: [Math.PI / 2, 0, 0] }), 'red')])));
    aL.push(at(merge([blade(0.42, 0.045, 'inkL'), uvSw(xform(new THREE.CylinderGeometry(0.012, 0.012, 0.12, 6), { r: [Math.PI / 2, 0, 0] }), 'red')])));
  }
  if (type === 'gong') aL.push(at(merge([-1, 1].map((s) => uvSw(tube([[0, 0, 0.02], [0, s * 0.2, 0.04], [0, s * 0.4, -0.04], [0, s * 0.5, -0.14]], (t) => 0.017 - t * 0.009, 6), 'red')).concat([uvSw(new THREE.CylinderGeometry(0.002, 0.002, 0.98, 4).translate(0, 0, -0.13), 'paper')]))));
  o.armR = merge(aR);
  o.armL = merge(aL);
  if (type === 'dun') {
    const sh = new THREE.BoxGeometry(0.86, 1.12, 0.05, 8, 1, 1);
    const p = sh.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) - p.getX(i) ** 2 * 0.42);
    sh.computeVertexNormals();
    // 盾面兽首
    const face = maskGeo('tiger', 0.6, 0.6, 0.0, 0.03);
    const fp = face.attributes.position;
    for (let i = 0; i < fp.count; i++) fp.setZ(i, 0.034 - fp.getX(i) ** 2 * 0.42);
    face.computeVertexNormals();
    face.translate(0, 0.1, 0);
    o.shield = merge([uvSw(sh, 'red'), face, ...[-1, 1].map((s) => uvSw(xform(new THREE.BoxGeometry(0.05, 1.16, 0.07), { p: [s * 0.42, 0, -0.07] }), 'gold')), ...[-1, 1].map((s) => uvSw(xform(new THREE.BoxGeometry(0.88, 0.05, 0.08), { p: [0, s * 0.55, -0.02] }), 'gold'))]);
  }
  GC[type] = o;
  return o;
}
let CRANE = null;
function craneGeo() {
  if (CRANE) return CRANE;
  const tri = (pts, col) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flat(), 3));
    g.computeVertexNormals();
    const g2 = g.clone();
    const p = g2.attributes.position;
    for (let i = 0; i < p.count; i += 3) {
      const a = [p.getX(i), p.getY(i), p.getZ(i)];
      p.setXYZ(i, p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1));
      p.setXYZ(i + 1, ...a);
    }
    g2.computeVertexNormals();
    return [uvSw(g, col), uvSw(g2, col)];
  };
  CRANE = {
    body: merge([
      ...tri([[0, -0.1, 0.05], [0.09, 0.05, 0], [0, 0.08, 0.2], [0, -0.1, 0.05], [0, 0.08, 0.2], [-0.09, 0.05, 0], [0, -0.1, 0.05], [0, 0.02, -0.24], [0.09, 0.05, 0], [0, -0.1, 0.05], [-0.09, 0.05, 0], [0, 0.02, -0.24]], 'white'),
      ...tri([[0.02, 0.06, 0.14], [0, 0.34, 0.36], [-0.02, 0.06, 0.14], [0.02, 0.03, -0.16], [-0.02, 0.03, -0.16], [0, 0.28, -0.5]], 'paper'),
      ...tri([[0.015, 0.33, 0.35], [-0.015, 0.33, 0.35], [0, 0.24, 0.5]], 'red'),
    ]),
    wing: merge([...tri([[0, 0.04, 0.12], [0.66, 0.06, -0.1], [0, 0.04, -0.14]], 'white'), ...tri([[0.4, 0.052, -0.0], [0.66, 0.063, -0.1], [0.4, 0.056, -0.11]], 'red')]),
  };
  return CRANE;
}

const matCache = [];
function mobMat() {
  return matCache.pop() || charMat({ map: atlas(), rim: 0.28 });
}
// 弓手瞄准线 / 影子
function blobShadow() {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: dotTex(), color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false }));
  m.rotation.x = -Math.PI / 2;
  return m;
}

export function buildMob(type, ol = true) {
  const root = new THREE.Group();
  const mat = mobMat();
  mat.emissive.setRGB(0, 0, 0);
  const add = (geo, parent, x = 0, y = 0, z = 0) => {
    const g = new THREE.Group();
    g.position.set(x, y, z);
    const m = new THREE.Mesh(geo, mat);
    m.castShadow = true;
    if (ol) m.add(olMesh(geo, 0.012));
    g.add(m);
    parent.add(g);
    return g;
  };
  if (type === 'yuan') {
    const c = craneGeo();
    const body = add(c.body, root);
    const wR = add(c.wing, body, 0.04, 0.03, 0);
    const wL = add(c.wing, body, -0.04, 0.03, 0);
    wL.scale.x = -1;
    const sh = blobShadow();
    return { root, mat, body, wR, wL, sh };
  }
  const G = mobGeo(type);
  const tilt = new THREE.Group();
  root.add(tilt);
  const body = add(G.body, tilt);
  const fat = type === 'lei' ? 1.3 : type === 'jiang' ? 1.15 : type === 'ying' ? 0.88 : 1;
  const head = add(G.head, tilt, 0, 1.58, 0.02);
  const armR = add(G.armR, tilt, -0.2 * fat, 1.33, 0);
  const armL = add(G.armL, tilt, 0.2 * fat, 1.33, 0);
  let shield = null;
  if (G.shield) shield = add(G.shield, tilt, 0.02, 0.76, 0.46);
  let bomb = null;
  if (type === 'lei') {
    bomb = new THREE.Group();
    const b = bombMesh();
    bomb.add(b);
    bomb.position.set(0, 2.05, 0.1);
    tilt.add(bomb);
  }
  return { root, tilt, mat, body, head, armR, armL, shield, bomb };
}
let BOMB = null;
export function bombMesh() {
  if (!BOMB) BOMB = { g: ellip(0, 0, 0, 0.17, 0.17, 0.17, 14, 10), b: merge([xform(new THREE.TorusGeometry(0.172, 0.016, 6, 20), { r: [Math.PI / 2, 0, 0] }), xform(new THREE.CylinderGeometry(0.04, 0.05, 0.05, 10), { p: [0, 0.18, 0] })]), m: null };
  const g = new THREE.Group();
  const m = new THREE.Mesh(BOMB.g, charMat({ color: 0x1c1a1e, rim: 0.5 }));
  m.add(olMesh(BOMB.g, 0.01));
  const m2 = new THREE.Mesh(BOMB.b, charMat({ color: 0xa8352a }));
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex(), color: 0xffa040, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
  sp.position.y = 0.26;
  sp.scale.setScalar(0.32);
  g.add(m, m2, sp);
  g.userData.fuse = sp;
  g.userData.shell = m;
  return g;
}

// ---------- 求交 ----------
export function raySphere(o, d, c, r, max) {
  const ox = o.x - c.x;
  const oy = o.y - c.y;
  const oz = o.z - c.z;
  const b = ox * d.x + oy * d.y + oz * d.z;
  const q = ox * ox + oy * oy + oz * oz - r * r;
  if (q <= 0) return 0;
  const h = b * b - q;
  if (h < 0) return -1;
  const t = -b - Math.sqrt(h);
  return t >= 0 && t <= max ? t : -1;
}
// 竖直圆柱（含上下盖近似）
export function rayCyl(o, d, x, z, r, y0, y1, max) {
  const ox = o.x - x;
  const oz = o.z - z;
  const a = d.x * d.x + d.z * d.z;
  const b = ox * d.x + oz * d.z;
  const c = ox * ox + oz * oz - r * r;
  let t0;
  let t1;
  if (a < 1e-9) {
    if (c > 0) return -1;
    t0 = -1e9;
    t1 = 1e9;
  } else {
    const h = b * b - a * c;
    if (h < 0) return -1;
    const s = Math.sqrt(h);
    t0 = (-b - s) / a;
    t1 = (-b + s) / a;
  }
  // 与高度区间求交
  if (Math.abs(d.y) < 1e-9) {
    if (o.y < y0 || o.y > y1) return -1;
  } else {
    let a0 = (y0 - o.y) / d.y;
    let a1 = (y1 - o.y) / d.y;
    if (a0 > a1) [a0, a1] = [a1, a0];
    t0 = Math.max(t0, a0);
    t1 = Math.min(t1, a1);
  }
  if (t0 > t1 || t1 < 0) return -1;
  const t = Math.max(0, t0);
  return t <= max ? t : -1;
}

// =====================================================================
//  小怪
// =====================================================================
let UID = 1;
export class Mob {
  constructor(g, type, x, z, o = {}) {
    this.g = g;
    this.type = type;
    this.def = MOBS[type];
    this.uid = UID++;
    const d = this.def;
    this.scale = (d.scale || 1) * (o.scale || 1);
    this.maxHp = this.hp = d.hp * (g.lv.hpMul || 1) * (o.hp || 1);
    this.pos = V(x, o.y ?? g.groundAt(x, z, 50), z);
    if (!Number.isFinite(this.pos.y)) this.pos.y = 0;
    this.vel = V();
    this.yaw = Math.atan2(g.p.pos.x - x, g.p.pos.z - z);
    this.model = buildMob(type, g.hiFx);
    this.model.root.scale.setScalar(this.scale);
    g.scene.add(this.model.root);
    if (this.model.sh) g.scene.add(this.model.sh);
    this.state = 'spawn';
    this.t = 0;
    this.alive = true;
    this.post = 0;
    this.flash = 0;
    this.flinch = 0;
    this.moves = [];
    this.nextAtk = g.b + (d.gap ? lerp(d.gap[0], d.gap[1], Math.random()) : 2) + (o.wait || 0);
    this.side = Math.random() < 0.5 ? 1 : -1;
    this.fixed = !!o.fixed; // 站桩（塔上弓手）
    this.noCoin = !!o.noCoin;
    this.seed = Math.random() * 100;
    this.pat = o.pat || null; // 潜行关：巡逻路线
    this.alert = o.pat ? 0 : 1;
    this.path = 0;
    this.wob = Math.random() * 10;
    this.stunT = 0;
    this.guardUp = !!d.shield;
    this.sh = d.shield ? 3 : 0;
    this.aimed = 0;
    this.spawnDur = o.instant ? 0.01 : 0.75;
    this.boss = o.escort || null;
    this.tag = o.tag;
    this.fy = d.fly ? 3.2 + Math.random() * 2 : 0;
    if (d.fly) this.pos.y = this.fy;
    if (!o.instant) {
      g.fx.shock(tA.set(x, this.pos.y + 0.06, z), 0x6a5a8a, 1.3 * this.scale, 0.6);
      g.fx.ink(tA.set(x, this.pos.y + 0.7, z), false, 1.5 * this.scale);
    }
    this.sync(0);
  }
  get head() {
    return this.def.fly ? this.pos.y + 0.05 : this.pos.y + 1.6 * this.scale;
  }
  chest(o = V()) {
    return o.set(this.pos.x, this.pos.y + (this.def.fly ? 0.05 : 1.12 * this.scale), this.pos.z);
  }
  // 弹道求交：返回 {t, zone}
  hit(o, d, max, r) {
    if (!this.alive || (this.state === 'spawn' && this.t < 0.25)) return null;
    const s = this.scale;
    const p = this.pos;
    if (this.def.fly) {
      const t = raySphere(o, d, tC.set(p.x, p.y + 0.05, p.z), 0.3 + r, max);
      return t < 0 ? null : { t, zone: 'head' };
    }
    let best = null;
    const fx = Math.sin(this.yaw);
    const fz = Math.cos(this.yaw);
    if (this.guardUp && this.sh > 0) {
      // 盾：面前的一块弧板
      const cx = p.x + fx * 0.46 * s;
      const cz = p.z + fz * 0.46 * s;
      const den = d.x * fx + d.z * fz;
      if (den < -0.05) {
        const t = ((cx - o.x) * fx + (cz - o.z) * fz) / den;
        if (t >= 0 && t <= max) {
          const hx = o.x + d.x * t - cx;
          const hz = o.z + d.z * t - cz;
          const hy = o.y + d.y * t - p.y;
          const lat = hx * fz - hz * fx;
          if (Math.abs(lat) < 0.44 * s + r && hy > 0.19 * s - r && hy < 1.33 * s + r) best = { t, zone: 'shield' };
        }
      }
    }
    const hw = this.model.head ? this.headW : null;
    const th = raySphere(o, d, tC.set(p.x + (hw?.x || 0), p.y + 1.6 * s, p.z + (hw?.z || 0)), (0.175 + (this.type === 'lei' ? 0.02 : 0)) * s + r, max);
    if (th >= 0 && (!best || th < best.t)) best = { t: th, zone: 'head' };
    if (this.model.bomb && this.model.bomb.visible) {
      const tb = raySphere(o, d, tC.set(p.x + fx * 0.1, p.y + 2.05 * s, p.z + fz * 0.1), 0.2 + r, max);
      if (tb >= 0 && (!best || tb < best.t)) best = { t: tb, zone: 'bomb' };
    }
    const br = (this.type === 'lei' ? 0.36 : this.type === 'jiang' ? 0.32 : 0.27) * s + r;
    const tb = rayCyl(o, d, p.x, p.z, br, p.y + 0.03, p.y + 1.42 * s, max);
    if (tb >= 0 && (!best || tb < best.t - 0.001)) best = { t: tb, zone: 'body' };
    return best;
  }
  say(ch, col) {
    this.g.nums.push({ p: V(this.pos.x, this.head + 0.45, this.pos.z), t: 0, s: ch, c: col, k: 1.1 });
  }
  hurt(d, zone, o = {}) {
    if (!this.alive) return false;
    this.hp -= d;
    this.flash = 1;
    this.flinch = Math.min(1, this.flinch + 0.5 + d / 60);
    this.post += d * (zone === 'head' ? 1.4 : 0.8);
    if (this.alert < 1 && this.hp > 0) this.g.onAlarm?.(this, true);
    if (o.dir && !this.fixed) {
      const k = Math.min(4.5, (d / 22) * (o.kick || 1)) / (this.def.elite ? 3 : 1);
      this.vel.x += o.dir.x * k;
      this.vel.z += o.dir.z * k;
    }
    if (this.hp <= 0) {
      this.die(zone, o);
      return true;
    }
    if (this.post >= this.def.post && !this.def.elite) {
      this.post = 0;
      this.stun(1.2);
    } else if (this.def.elite && this.post >= this.def.post * 1.4) {
      this.post = 0;
      this.stun(2.6);
      this.say('破', '#ff5a3a');
    }
    return true;
  }
  stun(beats) {
    if (!this.alive) return;
    this.stunT = Math.max(this.stunT, beats * this.g.c.bd);
    this.state = 'stun';
    this.dropMoves();
    this.guardUp = false;
  }
  dropMoves() {
    for (const m of this.moves) if (!m.done) m.cancel = true;
    this.moves.length = 0;
    this.aimLine(false);
    this.g.tokens.delete(this);
  }
  die(zone, o) {
    this.alive = false;
    this.dropMoves();
    this.state = 'dead';
    this.t = 0;
    const g = this.g;
    this.chest(tA);
    g.fx.ink(tA, false, 2.0 * this.scale);
    g.fx.ink(tB.copy(tA).setY(this.head - 0.1), zone === 'head', 1.3 * this.scale);
    if (this.model.bomb && this.model.bomb.visible) g.explode(tB.copy(this.pos).setY(this.pos.y + 1.2), { r: 3, dmg: 70, hurt: 10, by: 'mob' });
    if (!this.noCoin) g.dropCoins(tA, Math.round(this.def.coin * (zone === 'head' ? 1.3 : 1)));
    g.dropMask(this);
    g.onKill(this, zone, o);
  }
  // ---------- 招式 ----------
  strike(list, lead = 2) {
    const g = this.g;
    const h0 = g.reserve(Math.ceil(g.b + lead), list.length);
    for (let i = 0; i < list.length; i++) {
      const [kind, at, resp] = list[i];
      const m = { src: this, kind, resp, hit: h0 + at, lead, dmg: this.def.dmg * (resp === 'dodge' ? 1.4 : 1), done: false, cancel: false, first: i === 0 };
      this.moves.push(m);
      g.threats.push(m);
      g.e.accent(resp, g.c.b2t(m.hit), g.song.root);
      if (i === 0 || resp !== 'parry') g.cueAt(this.pos, resp, g.c.b2t(m.hit - Math.min(lead, 2)));
    }
    this.state = 'attack';
    this.g.tokens.set(this, 1);
  }
  endAttack() {
    this.g.tokens.delete(this);
    this.state = 'move';
    const gap = this.def.gap;
    this.nextAtk = this.g.b + lerp(gap[0], gap[1], Math.random()) * (this.g.lv.pace || 1);
    this.moves.length = 0;
  }
  parried(perfect) {
    if (!this.alive) return;
    const last = this.moves[this.moves.length - 1];
    if (this.def.elite) {
      this.post += perfect ? 60 : 25;
      this.flinch = 1;
      if (this.post >= this.def.post) {
        this.post = 0;
        this.stun(4);
        this.say('破', '#ff5a3a');
      }
      return;
    }
    if (perfect) {
      this.stun(3);
      this.hurt(this.maxHp * 0.25, 'body', {});
    } else if (!last || last.done || last.hit <= this.g.b + 0.1) this.stun(1.4);
  }
  aimLine(on) {
    if (on && !this.ln) {
      const geo = new THREE.CylinderGeometry(0.012, 0.012, 1, 5, 1, true).translate(0, 0.5, 0).rotateX(Math.PI / 2);
      this.ln = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xff4a32, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
      this.g.scene.add(this.ln);
    }
    if (this.ln) this.ln.visible = on;
  }
  // ---------- 每帧 ----------
  update(dt, b) {
    const g = this.g;
    const P = g.p;
    this.t += dt;
    this.flash = Math.max(0, this.flash - dt * 6);
    this.flinch = Math.max(0, this.flinch - dt * 4);
    if (this.state === 'dead') {
      this.sync(dt);
      return this.t < 0.5;
    }
    if (this.state === 'spawn') {
      if (this.t >= this.spawnDur) this.state = this.pat ? 'patrol' : 'move';
      this.sync(dt);
      return true;
    }
    this.post = Math.max(0, this.post - dt * 8);
    const dx = P.pos.x - this.pos.x;
    const dz = P.pos.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    const face = Math.atan2(dx, dz);
    let turn = 7;
    let mvx = 0;
    let mvz = 0;
    const sp = this.def.speed;
    const idle = !g.fightOn || P.dead;
    if (this.state === 'stun') {
      this.stunT -= dt;
      turn = 0;
      if (this.stunT <= 0) {
        this.state = 'move';
        this.guardUp = !!this.def.shield && this.sh > 0;
        this.nextAtk = Math.max(this.nextAtk, b + 1);
      }
    } else if (this.state === 'patrol') {
      [mvx, mvz, turn] = g.patrolStep(this, dt, dist);
    } else if (this.def.fly) {
      this.flyStep(dt, b, dist, idle);
      this.sync(dt);
      return true;
    } else if (this.state === 'attack') {
      const m = this.moves.find((q) => !q.done && !q.cancel);
      if (!m) this.endAttack();
      else if (m.kind === 'shot') {
        this.aimLine(true);
        const u = 1 - (m.hit - b) / m.lead;
        this.aimU = clamp(u, 0, 1);
        turn = 12;
        if (b >= m.hit) {
          m.done = true;
          this.aimLine(false);
          g.fireArrow(this);
        }
      } else if (m.kind === 'bomb') {
        turn = 9;
        if (b >= m.hit) {
          m.done = true;
          if (this.model.bomb) this.model.bomb.visible = false;
          this.rearm = b + 4;
          g.throwBomb(this);
        }
      } else {
        // 近身：掐着拍子冲到身前
        const tl = (m.hit - b) * g.c.bd;
        const want = this.def.reach * 0.86;
        const ed = Math.max(0, dist - want);
        const v = tl < 1.1 ? Math.min(this.def.elite ? 11 : 9.5, ed / Math.max(tl, 0.08)) : sp;
        if (dist > want) {
          mvx = (dx / dist) * v;
          mvz = (dz / dist) * v;
        }
        turn = 14;
      }
    } else if (!idle && this.state === 'move') {
      const R = this.def.range;
      const tgt = g.mobTarget?.(this) || null; // 护镖：去砸镖车
      const tx = tgt ? tgt.x - this.pos.x : dx;
      const tz = tgt ? tgt.z - this.pos.z : dz;
      const td = tgt ? Math.hypot(tx, tz) : dist;
      this.tgt = tgt;
      const ux = tx / (td || 1);
      const uz = tz / (td || 1);
      if (!this.fixed) {
        if (R) {
          const f = td > R[1] ? 1 : td < R[0] ? -1 : 0;
          mvx = ux * f * sp - uz * this.side * sp * (f ? 0.45 : 0.55);
          mvz = uz * f * sp + ux * this.side * sp * (f ? 0.45 : 0.55);
        } else {
          const near = tgt ? 1.7 : g.tokens.size >= g.maxTok && !this.def.shield ? 5.2 : 3.0;
          const f = td > near + 0.4 ? 1 : td < near - 0.6 ? -0.7 : 0;
          mvx = ux * f * sp - uz * this.side * sp * 0.5 * (tgt ? 0 : 1);
          mvz = uz * f * sp + ux * this.side * sp * 0.5 * (tgt ? 0 : 1);
        }
        if (Math.random() < dt * 0.25) this.side *= -1;
      }
      if (tgt) {
        if (td < 2.3 && b >= this.nextAtk) {
          this.nextAtk = b + 2;
          this.swing = 1;
          g.hitTarget(this, this.def.dmg);
        }
      } else if (b >= this.nextAtk && g.canAttack(this)) this.choose(b, dist);
      if (this.def.blink) this.blinkStep(dt, b);
      if (this.model.bomb && !this.model.bomb.visible && b > (this.rearm || 0)) this.model.bomb.visible = true;
    }
    if (!this.fixed) {
      const k = 1 - Math.exp(-dt * 9);
      this.vel.x += (mvx - this.vel.x) * k;
      this.vel.z += (mvz - this.vel.z) * k;
      this.pos.x += this.vel.x * dt;
      this.pos.z += this.vel.z * dt;
      g.pushOut(this.pos, 0.38 * this.scale, 1.5);
      g.clampPos(this.pos, 0.7);
      for (const q of g.mobs) {
        if (q === this || !q.alive || q.def.fly) continue;
        const ax = this.pos.x - q.pos.x;
        const az = this.pos.z - q.pos.z;
        const r = 0.42 * (this.scale + q.scale);
        const dd = ax * ax + az * az;
        if (dd < r * r && dd > 1e-6) {
          const l = Math.sqrt(dd);
          this.pos.x += (ax / l) * (r - l) * 0.5;
          this.pos.z += (az / l) * (r - l) * 0.5;
        }
      }
      if (dist < 1.1 && dist > 1e-3) {
        this.pos.x -= (dx / dist) * (1.1 - dist);
        this.pos.z -= (dz / dist) * (1.1 - dist);
      }
      const gy = g.groundAt(this.pos.x, this.pos.z, this.pos.y + 0.4);
      if (Number.isFinite(gy)) this.pos.y += (gy - this.pos.y) * (1 - Math.exp(-dt * 12));
    }
    if (turn > 0 && this.state !== 'patrol') {
      const ty = this.tgt ? Math.atan2(this.tgt.x - this.pos.x, this.tgt.z - this.pos.z) : face;
      this.yaw += angDiff(this.yaw, ty) * (1 - Math.exp(-dt * turn));
    }
    this.sync(dt);
    return true;
  }
  choose(b, dist) {
    const g = this.g;
    const t = this.type;
    if (t === 'gong') {
      if (g.los(this.chest(tA).setY(this.pos.y + 1.4), g.eye(tB))) this.strike([['shot', 0, 'none']], g.lv.aimLead || 2);
      else this.nextAtk = b + 1;
      return;
    }
    if (t === 'lei') {
      if (this.model.bomb.visible) this.strike([['bomb', 0, 'none']], 2);
      else this.nextAtk = b + 1;
      return;
    }
    if (dist > (this.def.elite ? 10 : 8)) {
      this.nextAtk = b + 0.5;
      return;
    }
    const hard = g.lv.tier || 1;
    if (t === 'jiang') {
      const r = Math.random();
      if (r < 0.34) this.strike([['slashR', 0, 'parry'], ['slashL', 1, 'parry']]);
      else if (r < 0.58) this.strike([['thrust', 0, 'dodge']]);
      else if (r < 0.8) this.strike([['sweep', 0, 'jump'], ['chop', 1.5, 'parry']]);
      else this.strike([['slashR', 0, 'parry'], ['slashL', 0.5, 'parry'], ['chop', 1.5, 'parry']]);
    } else if (t === 'dun') {
      this.strike([['bash', 0, 'parry']]);
    } else if (t === 'ying') {
      this.blink(true);
      if (Math.random() < 0.3 && hard >= 3) this.strike([['thrust', 0, 'dodge']]);
      else this.strike([['slashR', 0, 'parry'], ...(hard >= 3 ? [['slashL', 0.5, 'parry']] : [])]);
    } else if (hard >= 2 && Math.random() < 0.35) this.strike([['slashR', 0, 'parry'], ['slashL', 1, 'parry']]);
    else if (hard >= 3 && Math.random() < 0.25) this.strike([['thrust', 0, 'dodge']]);
    else this.strike([['slashR', 0, 'parry']]);
  }
  // 影傀：被准星咬住就闪
  blinkStep(dt, b) {
    const g = this.g;
    const e = g.eye(tA);
    const d = g.aimDir(tB);
    const t = rayCyl(e, d, this.pos.x, this.pos.z, 0.42, this.pos.y, this.pos.y + 1.8, 40);
    this.aimed = t >= 0 ? this.aimed + dt : Math.max(0, this.aimed - dt * 2);
    if (this.aimed > 0.42 && b > (this.blinkCd || 0)) this.blink(false);
  }
  blink(atk) {
    const g = this.g;
    const P = g.p;
    this.aimed = 0;
    this.blinkCd = g.b + 3.2;
    g.fx.ink(this.chest(tA), false, 1.4);
    const a0 = Math.atan2(this.pos.x - P.pos.x, this.pos.z - P.pos.z);
    const a = atk ? P.yaw + Math.PI + (Math.random() < 0.5 ? 1 : -1) * lerp(0.5, 1.7, Math.random()) : a0 + (Math.random() < 0.5 ? 1 : -1) * lerp(0.35, 0.8, Math.random());
    const r = atk ? 5 : clamp(Math.hypot(this.pos.x - P.pos.x, this.pos.z - P.pos.z), 5, 11);
    this.pos.x = P.pos.x + Math.sin(a) * r;
    this.pos.z = P.pos.z + Math.cos(a) * r;
    g.clampPos(this.pos, 0.8);
    g.pushOut(this.pos, 0.4, 1.5);
    g.fx.ink(this.chest(tA), false, 1.4);
    g.sfxAt(this.pos, (e, d) => e.nz(e.T, 'bandpass', 900, 2, 0.4, 0.22, d, 3200));
  }
  flyStep(dt, b, dist, idle) {
    const g = this.g;
    const P = g.p;
    const m = this.moves.find((q) => !q.done && !q.cancel);
    if (this.state === 'attack' && m) {
      const u = clamp(1 - (m.hit - b) / m.lead, 0, 1);
      if (!m.from) m.from = this.pos.clone();
      const e = u * u;
      tA.set(P.pos.x, P.pos.y + 1.45, P.pos.z);
      this.pos.lerpVectors(m.from, tA, e);
      this.pos.y += Math.sin(u * Math.PI) * 1.1;
    } else {
      if (this.state === 'attack') {
        this.endAttack();
        const a = Math.random() * TAU;
        this.away = V(P.pos.x + Math.sin(a) * 9, this.fy + 1, P.pos.z + Math.cos(a) * 9);
      }
      const w = b * 0.32 * this.side + this.seed;
      const r = 8.5 + Math.sin(b * 0.23 + this.seed) * 3;
      const cx = this.away ? this.away.x : P.pos.x * 0.5 + Math.sin(w) * r;
      const cz = this.away ? this.away.z : P.pos.z * 0.5 + Math.cos(w) * r;
      const cy = this.fy + Math.sin(b * 0.9 + this.seed) * 0.7 + P.pos.y;
      tA.set(cx - this.pos.x, cy - this.pos.y, cz - this.pos.z);
      const l = tA.length();
      if (this.away && l < 1.5) this.away = null;
      const v = Math.min(this.def.speed * (this.away ? 1.5 : 1), l * 2);
      this.pos.addScaledVector(tA, (v * dt) / (l || 1));
      if (!idle && b >= this.nextAtk && !this.away && g.canAttack(this) && dist < 16) this.strike([['swoop', 0, 'parry']], 2.5);
    }
    const vx = this.pos.x - (this.lx ?? this.pos.x);
    const vz = this.pos.z - (this.lz ?? this.pos.z);
    this.lx = this.pos.x;
    this.lz = this.pos.z;
    const ty = this.state === 'attack' ? Math.atan2(P.pos.x - this.pos.x, P.pos.z - this.pos.z) : Math.hypot(vx, vz) > 1e-4 ? Math.atan2(vx, vz) : this.yaw;
    const df = angDiff(this.yaw, ty);
    this.yaw += df * (1 - Math.exp(-dt * 6));
    this.bank = lerp(this.bank || 0, clamp(-df * 1.2, -0.7, 0.7), 1 - Math.exp(-dt * 5));
  }
  // ---------- 摆姿势 ----------
  sync(dt) {
    const m = this.model;
    const g = this.g;
    const b = g.b;
    const r = m.root;
    r.position.copy(this.pos);
    r.rotation.y = this.yaw;
    const fl = this.flash;
    m.mat.emissive.setRGB(fl * 0.9, fl * 0.78, fl * 0.66);
    if (this.def.fly) {
      const f = Math.sin(b * Math.PI * (this.state === 'attack' ? 3 : 2) + this.seed);
      m.wR.rotation.z = f * 0.7 + 0.15;
      m.wL.rotation.z = -f * 0.7 - 0.15;
      m.body.rotation.set(this.state === 'attack' ? 0.35 : 0.05, 0, this.bank || 0);
      if (this.state === 'dead') {
        r.scale.setScalar(this.scale * Math.max(0.01, 1 - this.t * 2));
        m.sh.visible = false;
      } else r.scale.setScalar(this.scale * 1.15 * (this.state === 'spawn' ? clamp(this.t / this.spawnDur, 0.01, 1) : 1));
      const gy = g.groundAt(this.pos.x, this.pos.z, this.pos.y);
      m.sh.position.set(this.pos.x, (Number.isFinite(gy) ? gy : -5) + 0.04, this.pos.z);
      m.sh.scale.setScalar(0.9);
      return;
    }
    const spd = Math.hypot(this.vel.x, this.vel.z);
    this.wob += dt * (2 + spd * 1.6);
    const T = m.tilt;
    const w = Math.sin(this.wob * 1.7);
    // 向移动方向前倾 + 傀儡式一顿一顿的摇摆
    const loc = spd > 0.1 ? (this.vel.x * Math.sin(this.yaw) + this.vel.z * Math.cos(this.yaw)) / 6 : 0;
    const lat = spd > 0.1 ? (this.vel.x * Math.cos(this.yaw) - this.vel.z * Math.sin(this.yaw)) / 6 : 0;
    let rx = clamp(loc, -0.3, 0.4) * 0.45;
    let rz = -clamp(lat, -0.4, 0.4) * 0.4 + w * 0.035 * Math.min(1, spd / 2);
    let y = Math.abs(w) * 0.035 * Math.min(1, spd / 2);
    let aR = -0.35 + w * 0.08;
    let aL = -0.3 - w * 0.08;
    let aRz = -0.12;
    let aLz = 0.12;
    let hx = 0;
    let hy = 0;
    const mv = this.moves.find((q) => !q.done && !q.cancel);
    const last = this.lastMv;
    if (this.type === 'gong') {
      aL = -1.5;
      aLz = 0;
      aR = -1.35;
      aRz = 0.55;
      if (mv) aR = -1.5 + this.aimU * 0.25;
      else if (!g.fightOn || this.state === 'patrol') {
        aL = -0.5;
        aR = -0.3;
        aRz = -0.1;
      }
    } else if (this.type === 'lei') {
      const has = m.bomb.visible;
      aR = has ? -2.95 : -0.5;
      aL = has ? -2.95 : -0.5;
      aRz = 0.28;
      aLz = -0.28;
      if (mv) rx -= 0.2 * clamp(1 - (mv.hit - b) / 1, 0, 1);
      const f = m.bomb.children[0].userData.fuse;
      f.scale.setScalar(0.26 + Math.random() * 0.14);
    } else if (this.type === 'dun') {
      aL = -1.3;
      aLz = 0.05;
    }
    if (mv && ['slashR', 'slashL', 'chop', 'thrust', 'sweep', 'bash'].includes(mv.kind)) {
      this.lastMv = mv;
      const u = clamp(1 - (mv.hit - b) / Math.min(mv.lead, 1.2), 0, 1);
      const st = clamp((b - (mv.hit - 0.16)) / 0.16, 0, 1);
      const wind = ease(clamp(u * 1.15, 0, 1));
      const both = this.type === 'jiang';
      if (mv.kind === 'thrust') {
        aR = lerp(aR, 0.7, wind);
        aR = lerp(aR, -1.6, st);
        rx += -0.15 * wind + 0.45 * st;
      } else if (mv.kind === 'sweep') {
        aR = lerp(aR, -0.9, wind);
        aRz = lerp(aRz, -1.5, wind);
        aRz = lerp(aRz, 0.9, st);
        y -= 0.12 * wind;
      } else if (mv.kind === 'bash') {
        rx += -0.18 * wind + 0.5 * st;
        aR = lerp(aR, -2.4, wind);
        aR = lerp(aR, -0.9, st);
      } else {
        const s = mv.kind === 'slashL' ? -1 : 1;
        aR = lerp(aR, -2.75, wind);
        aRz = lerp(aRz, -0.35 * s, wind);
        aR = lerp(aR, -0.55, st);
        aRz = lerp(aRz, 0.35 * s, st);
        rx += -0.16 * wind + 0.42 * st;
        if (this.type === 'ying') {
          aL = aR;
          aLz = -aRz;
        }
      }
      if (both) aL = aR;
      // 兵刃将落时泛光
      if (fl < 0.2) {
        const k = u * u * 0.35;
        const c = mv.resp === 'dodge' ? [1, 0.2, 0.12] : mv.resp === 'jump' ? [0.15, 0.7, 0.9] : [0.9, 0.66, 0.2];
        m.mat.emissive.setRGB(c[0] * k, c[1] * k, c[2] * k);
      }
    } else if (last && b - last.hit < 0.7 && b >= last.hit) {
      aR = -0.55;
      rx += 0.35 * (1 - (b - last.hit) / 0.7);
    }
    if (this.swing > 0) {
      this.swing = Math.max(0, this.swing - dt * 2.4);
      aR = lerp(-0.5, -2.7, Math.sin(this.swing * Math.PI));
    }
    if (this.state === 'stun') {
      rx += 0.35 + Math.sin(this.t * 9) * 0.05;
      rz += Math.sin(this.t * 7) * 0.12;
      hx = 0.5;
      aR = 0.2;
      aL = 0.25;
    }
    rx -= this.flinch * 0.32;
    const k = dt > 0 ? 1 - Math.exp(-dt * 24) : 1;
    const S = (this.sp ||= { rx: 0, rz: 0, y: 0, aR: 0, aL: 0, aRz: 0, aLz: 0, hx: 0, sh: 0 });
    for (const [n, v] of [['rx', rx], ['rz', rz], ['y', y], ['aR', aR], ['aL', aL], ['aRz', aRz], ['aLz', aLz], ['hx', hx], ['sh', this.guardUp ? 0 : 1]]) S[n] += (v - S[n]) * k;
    T.rotation.set(S.rx, 0, S.rz);
    T.position.y = S.y;
    m.armR.rotation.set(S.aR, 0, S.aRz);
    m.armL.rotation.set(S.aL, 0, S.aLz);
    m.head.rotation.set(S.hx - S.rx * 0.6, hy, Math.sin(this.wob * 0.9 + 1) * 0.07);
    if (m.shield) {
      m.shield.visible = this.sh > 0;
      m.shield.position.set(0.02 + S.sh * 0.42, 0.76 - S.sh * 0.12, 0.46 - S.sh * 0.3);
      m.shield.rotation.set(0, S.sh * 1.1, S.sh * -0.2);
    }
    // 头随躯干前倾的水平偏移（命中判定跟着走）
    const ho = Math.sin(S.rx) * 1.55 * this.scale;
    const hl = -Math.sin(S.rz) * 1.55 * this.scale;
    this.headW = { x: Math.sin(this.yaw) * ho + Math.cos(this.yaw) * hl, z: Math.cos(this.yaw) * ho - Math.sin(this.yaw) * hl };
    if (this.state === 'spawn') {
      const u = clamp(this.t / this.spawnDur, 0, 1);
      r.scale.set(this.scale * (1.4 - 0.4 * u), this.scale * Math.max(0.02, ease(u)), this.scale * (1.4 - 0.4 * u));
    } else if (this.state === 'dead') {
      const u = clamp(this.t / 0.45, 0, 1);
      m.head.visible = false;
      r.scale.set(this.scale * (1 + u * 0.5), this.scale * Math.max(0.01, 1 - ease(u)), this.scale * (1 + u * 0.5));
    } else r.scale.setScalar(this.scale);
    if (this.ln && this.ln.visible) {
      tA.set(this.pos.x + Math.sin(this.yaw) * 0.5, this.pos.y + 1.32 * this.scale, this.pos.z + Math.cos(this.yaw) * 0.5);
      g.aimPoint(this, tB);
      this.ln.position.copy(tA);
      this.ln.lookAt(tB);
      const L = tA.distanceTo(tB);
      const u = this.aimU || 0;
      this.ln.scale.set(1 + u * 0.6, 1 + u * 0.6, L);
      this.ln.material.opacity = 0.1 + u * 0.55 + (u > 0.75 ? Math.sin(performance.now() / 30) * 0.2 : 0);
    }
    if (this.type === 'ying') {
      // 影傀半隐：离得远时只剩面具
      const d = Math.hypot(g.p.pos.x - this.pos.x, g.p.pos.z - this.pos.z);
      m.body.visible = m.armR.visible = m.armL.visible = this.state !== 'move' || d < 9 || this.flash > 0 || Math.sin(b * 3 + this.seed) > 0.2;
    }
  }
  dispose() {
    const m = this.model;
    this.g.scene.remove(m.root);
    if (m.sh) {
      this.g.scene.remove(m.sh);
      m.sh.geometry.dispose();
      m.sh.material.dispose();
    }
    if (this.ln) {
      this.g.scene.remove(this.ln);
      this.ln.geometry.dispose();
      this.ln.material.dispose();
      this.ln = null;
    }
    if (matCache.length < 16) matCache.push(m.mat);
  }
}
let MASKG = {};
// 面具脱落的小碎片
export function maskMesh(type) {
  const g = (MASKG[type] ||= maskGeo(type === 'yuan' ? 'yuan' : type, 0.235, 0.28, 0.052, 0));
  const m = new THREE.Mesh(g, charMat({ map: atlas(), ds: true, back: 0.8 }));
  return m;
}
export const warnTex = () => glyphTex('危', '#ff3b2a');
