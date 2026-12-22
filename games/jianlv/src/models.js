// =====================================================================
//  models.js —— 人物 / 兵器 / 第一人称持剑
//  国风：水墨描边 × 工笔重彩。全部为程序化几何 + 画布贴图。
//  人物为单骨架蒙皮网格（每种材质合并为一次绘制），描边为单独一次绘制。
// =====================================================================
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { lerp, rng, mkCanvas } from './util.js';

const TAU = Math.PI * 2;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const c01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const sst = (a, b, x) => {
  const t = c01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};

// ---------- 公共：场景卡通材质 / 描边（world.js 等也在用，保持原样） ----------
const gd = new Uint8Array([70, 150, 255]);
export const GRAD = new THREE.DataTexture(gd, 3, 1, THREE.RedFormat);
GRAD.minFilter = THREE.NearestFilter;
GRAD.magFilter = THREE.NearestFilter;
GRAD.generateMipmaps = false;
GRAD.needsUpdate = true;

export const toon = (color, o = {}) => new THREE.MeshToonMaterial({ color, gradientMap: GRAD, ...o });

export const OUTLINE = new THREE.MeshBasicMaterial({ color: 0x0d0c0f, side: THREE.BackSide });
OUTLINE.onBeforeCompile = (s) => {
  s.vertexShader = s.vertexShader.replace('#include <begin_vertex>', 'vec3 transformed = position + normal * 0.016;');
};
OUTLINE.customProgramCacheKey = () => 'outline16';
OUTLINE.userData.keep = true;

export function outline(mesh) {
  const o = new THREE.Mesh(mesh.geometry, OUTLINE);
  o.castShadow = false;
  mesh.add(o);
  return mesh;
}

// ---------- 人物着色：柔和双阶 + 轮廓光 + 衬里暗化 ----------
function ramp(arr) {
  const t = new THREE.DataTexture(new Uint8Array(arr), arr.length, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}
const CGRAD = ramp([92, 100, 108, 200, 238, 255]);
const SGRAD = ramp([150, 156, 164, 222, 246, 255]); // 肌肤：阴影更浅

function charMat(o = {}) {
  const { rim = 0.2, back = 0.5, ds = false, grad = CGRAD, ...p } = o;
  const m = new THREE.MeshToonMaterial({ gradientMap: grad, color: 0xffffff, ...p });
  if (ds) m.side = THREE.DoubleSide;
  m.onBeforeCompile = (s) => {
    s.uniforms.uRim = { value: rim };
    s.uniforms.uBack = { value: back };
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform float uRim;\nuniform float uBack;')
      .replace('#include <color_fragment>', '#include <color_fragment>\n\tif (!gl_FrontFacing) diffuseColor.rgb *= uBack;')
      .replace(
        '#include <opaque_fragment>',
        '\tfloat rimF = 1.0 - clamp(dot(normal, normalize(vViewPosition)), 0.0, 1.0);\n\toutgoingLight += uRim * rimF * rimF * rimF * (0.35 + 0.65 * diffuseColor.rgb);\n#include <opaque_fragment>',
      );
  };
  m.customProgramCacheKey = () => 'jlchar';
  return m;
}

// 人物描边：按视深缩放的法线外扩（远处不至于消失，近处不至于过粗），线宽由顶点属性 olw 给出
const CH_OL = new THREE.MeshBasicMaterial({ color: 0x17110e, side: THREE.BackSide });
CH_OL.onBeforeCompile = (s) => {
  s.vertexShader = s.vertexShader
    .replace('#include <common>', '#include <common>\nattribute float olw;')
    .replace('#include <begin_vertex>', 'vec4 olP = modelViewMatrix * vec4(position, 1.0);\n\tvec3 transformed = position + normal * olw * clamp(-olP.z * 0.24, 0.5, 2.4);');
};
CH_OL.customProgramCacheKey = () => 'jlol';
CH_OL.userData.keep = true;

function olMesh(geo, w) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', geo.attributes.position);
  g.setAttribute('normal', geo.attributes.normal);
  g.setAttribute('olw', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count).fill(w), 1));
  if (geo.index) g.setIndex(geo.index);
  const m = new THREE.Mesh(g, CH_OL);
  m.castShadow = false;
  return m;
}

// ---------- 颜色与画布 ----------
const rgb = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const css = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const mul = (c, k) => c.map((v) => Math.max(0, Math.min(255, v * k)));
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

function canvasTex(c, rep = true) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  if (rep) t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}

// 布料贴图布局：v∈[0,BAND] 为绣边（下摆 / 袖口 / 领缘），v∈[BAND,1] 为布身（按弧长自下而上）
const BAND = 0.25;

function curl(x, cx, cy, r, d, turns = 1.55) {
  x.beginPath();
  for (let i = 0; i <= 44; i++) {
    const t = i / 44;
    const a = d * t * Math.PI * 2 * turns - Math.PI / 2;
    const rr = r * (1 - t * 0.82);
    x.lineTo(cx + Math.cos(a) * rr * d, cy + Math.sin(a) * rr);
  }
  x.stroke();
}
function cloudMotif(x, ox, oy, w, h) {
  // 卷云纹：起伏的主线，峰谷处各生一卷
  const cy = oy + h * 0.5;
  const A = h * 0.16;
  x.beginPath();
  for (let i = 0; i <= 32; i++) {
    const t = i / 32;
    x.lineTo(ox + t * w, cy + Math.sin(t * TAU) * A);
  }
  x.stroke();
  const r = h * 0.24;
  curl(x, ox + w * 0.25, cy - A - r * 0.55, r, 1);
  curl(x, ox + w * 0.75, cy + A + r * 0.55, r, -1);
  x.beginPath();
  x.arc(ox + w * 0.5, cy - h * 0.3, h * 0.045, 0, TAU);
  x.arc(ox + w * 0.0, cy + h * 0.3, h * 0.045, 0, TAU);
  x.fill();
}
function waveMotif(x, ox, oy, w, h, o) {
  // 青海波：错落的同心半圆
  const r = w / 4;
  const bg = o.bgCss;
  x.save();
  x.beginPath();
  x.rect(ox - 1, oy, w + 2, h);
  x.clip();
  for (let row = 0; row < 4; row++) {
    const cy = oy + h + r * 0.15 - row * r * 0.62;
    for (let k = -1; k <= 4; k++) {
      const cx = ox + k * r * 2 + (row % 2 ? r : 0);
      x.fillStyle = bg;
      x.beginPath();
      x.arc(cx, cy, r * 0.98, Math.PI, TAU);
      x.fill();
      for (let q = 0; q < 3; q++) {
        x.beginPath();
        x.arc(cx, cy, r * (0.9 - q * 0.27), Math.PI, TAU);
        x.stroke();
      }
    }
  }
  x.restore();
}
function fretMotif(x, ox, oy, w, h) {
  // 回纹
  const n = 2;
  const s = Math.min(h * 0.82, w / n - 6);
  const y0 = oy + (h - s) / 2;
  for (let k = 0; k < n; k++) {
    const x0 = ox + k * (w / n) + (w / n - s) / 2;
    x.beginPath();
    x.moveTo(x0 - (w / n - s) / 2 - 1, y0 + s);
    x.lineTo(x0, y0 + s);
    x.lineTo(x0, y0);
    x.lineTo(x0 + s, y0);
    x.lineTo(x0 + s, y0 + s * 0.78);
    x.lineTo(x0 + s * 0.24, y0 + s * 0.78);
    x.lineTo(x0 + s * 0.24, y0 + s * 0.24);
    x.lineTo(x0 + s * 0.6, y0 + s * 0.24);
    x.lineTo(x0 + s * 0.6, y0 + s * 0.52);
    x.moveTo(x0 + s, y0 + s);
    x.lineTo(x0 + s + (w / n - s) / 2 + 1, y0 + s);
    x.stroke();
  }
}
function smallCloud(x, cx, cy, r) {
  x.beginPath();
  x.arc(cx - r * 0.8, cy, r * 0.55, Math.PI * 0.6, Math.PI * 2.1);
  x.stroke();
  x.beginPath();
  x.arc(cx + r * 0.1, cy - r * 0.25, r * 0.7, Math.PI * 1.0, Math.PI * 2.25);
  x.stroke();
  x.beginPath();
  x.arc(cx + r * 0.9, cy + r * 0.1, r * 0.45, Math.PI * 1.2, Math.PI * 2.7);
  x.stroke();
}

function clothTex(o) {
  const W = 512;
  const H = 512;
  const [c, x] = mkCanvas(W, H);
  const R = rng(o.seed || 7);
  const base = rgb(o.base);
  const bh = Math.round(H * BAND);
  const bodyH = H - bh;
  const g = x.createLinearGradient(0, bodyH, 0, 0);
  g.addColorStop(0, css(mul(base, 1 - (o.dye ?? 0.24))));
  g.addColorStop(0.42, css(mul(base, 1 - (o.dye ?? 0.24) * 0.3)));
  g.addColorStop(1, css(mul(base, 1.04)));
  x.fillStyle = g;
  x.fillRect(0, 0, W, bodyH);
  // 暗纹团云（同色系，极淡）
  if (o.damask) {
    x.strokeStyle = css(mul(base, o.damask), 0.32);
    x.lineWidth = 2;
    for (let k = 0; k < 16; k++) {
      const cx = R() * W;
      const cy = 24 + R() * (bodyH - 48);
      const r = 8 + R() * 5;
      for (const dx of [-W, 0, W]) smallCloud(x, cx + dx, cy, r);
    }
  }
  // 织纹
  for (let i = 0; i < 5200; i++) {
    x.fillStyle = R() < 0.5 ? `rgba(255,255,255,${0.02 + R() * 0.035})` : `rgba(0,0,0,${0.025 + R() * 0.04})`;
    x.fillRect(R() * W, R() * bodyH, 1 + R() * 4, 1);
  }
  // 竖向衣褶晕影
  for (let i = 0; i < 22; i++) {
    const cx = R() * W;
    const gw = 8 + R() * 26;
    const a = 0.035 + R() * 0.07;
    for (const dx of [-W, 0, W]) {
      const gg = x.createLinearGradient(cx + dx - gw, 0, cx + dx + gw, 0);
      gg.addColorStop(0, 'rgba(0,0,0,0)');
      gg.addColorStop(0.5, `rgba(0,0,0,${a})`);
      gg.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = gg;
      x.fillRect(cx + dx - gw, 0, gw * 2, bodyH);
    }
  }
  // 绣边
  const y0 = bodyH;
  const bg = rgb(o.bandBg);
  const mo = rgb(o.motif);
  const ln = rgb(o.line);
  const ed = rgb(o.edge ?? 0x16110e);
  x.fillStyle = css(bg);
  x.fillRect(0, y0, W, bh);
  for (let i = 0; i < 1400; i++) {
    x.fillStyle = R() < 0.5 ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.05)';
    x.fillRect(R() * W, y0 + R() * bh, 1 + R() * 3, 1);
  }
  x.fillStyle = css(ed);
  x.fillRect(0, y0, W, 5);
  x.fillRect(0, y0 + bh - 10, W, 10);
  x.fillStyle = css(ln);
  x.fillRect(0, y0 + 9, W, 3);
  x.fillRect(0, y0 + bh - 18, W, 3);
  if (o.kind !== 'plain') {
    const my0 = y0 + 17;
    const mh = bh - 40;
    const tiles = o.tiles || 4;
    const tw = W / tiles;
    const draw = o.kind === 'wave' ? waveMotif : o.kind === 'fret' ? fretMotif : cloudMotif;
    // 工笔：先描深色底线，再敷彩
    for (const pass of [0, 1]) {
      x.lineCap = 'round';
      x.lineJoin = 'round';
      x.lineWidth = pass ? 3 : 5.5;
      x.strokeStyle = pass ? css(mo) : css(mul(bg, 0.55), 0.8);
      x.fillStyle = x.strokeStyle;
      for (let t = -1; t <= tiles; t++) draw(x, t * tw, my0, tw, mh, { bgCss: css(bg) });
      if (o.kind === 'wave') break;
    }
  }
  return canvasTex(c);
}

function hairTex(col) {
  const [c, x] = mkCanvas(256, 128);
  const R = rng(17);
  const b = rgb(col);
  x.fillStyle = css(b);
  x.fillRect(0, 0, 256, 128);
  for (let i = 0; i < 520; i++) {
    const px = R() * 256;
    const l = R() < 0.5;
    x.strokeStyle = l ? css(mix(b, [150, 160, 185], 0.35), 0.18 + R() * 0.25) : 'rgba(0,0,0,0.35)';
    x.lineWidth = 0.6 + R() * 1.2;
    x.beginPath();
    x.moveTo(px, 0);
    x.bezierCurveTo(px + (R() - 0.5) * 8, 40, px + (R() - 0.5) * 8, 90, px + (R() - 0.5) * 10, 128);
    x.stroke();
  }
  // 光泽带
  const g = x.createLinearGradient(0, 18, 0, 62);
  g.addColorStop(0, 'rgba(200,210,235,0)');
  g.addColorStop(0.5, 'rgba(200,210,235,0.16)');
  g.addColorStop(1, 'rgba(200,210,235,0)');
  x.fillStyle = g;
  x.fillRect(0, 18, 256, 44);
  const t = canvasTex(c);
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

function strawTex() {
  const [c, x] = mkCanvas(256, 256);
  const R = rng(23);
  const g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#6e5a36');
  g.addColorStop(0.35, '#a08656');
  g.addColorStop(1, '#8c7246');
  x.fillStyle = g;
  x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 220; i++) {
    const px = (i / 220) * 256 + R() * 2;
    x.strokeStyle = R() < 0.5 ? 'rgba(40,28,12,0.35)' : 'rgba(230,205,150,0.25)';
    x.lineWidth = 0.8 + R();
    x.beginPath();
    x.moveTo(px, 0);
    x.lineTo(px + (R() - 0.5) * 3, 256);
    x.stroke();
  }
  for (let y = 18; y < 236; y += 11 + R() * 5) {
    x.fillStyle = 'rgba(40,26,10,0.28)';
    x.fillRect(0, y, 256, 2);
    x.fillStyle = 'rgba(235,210,160,0.2)';
    x.fillRect(0, y + 2, 256, 1);
  }
  x.fillStyle = '#2a1f14';
  x.fillRect(0, 238, 256, 18);
  x.fillStyle = 'rgba(200,170,110,0.5)';
  for (let k = 0; k < 256; k += 8) x.fillRect(k, 242, 4, 2);
  x.fillStyle = '#3a2c1a';
  x.fillRect(0, 0, 256, 10);
  return canvasTex(c);
}

function furTex(col) {
  const [c, x] = mkCanvas(256, 128);
  const R = rng(31);
  const b = rgb(col);
  x.fillStyle = css(b);
  x.fillRect(0, 0, 256, 128);
  for (let i = 0; i < 1600; i++) {
    const px = R() * 256;
    const py = R() * 128;
    const l = 5 + R() * 10;
    const a = Math.PI / 2 + (R() - 0.5) * 0.9;
    x.strokeStyle = R() < 0.45 ? css(mul(b, 1.45), 0.5) : css(mul(b, 0.5), 0.55);
    x.lineWidth = 0.7 + R() * 1.1;
    x.beginPath();
    x.moveTo(px, py);
    x.lineTo(px + Math.cos(a) * l, py + Math.sin(a) * l);
    x.stroke();
  }
  const t = canvasTex(c);
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

function woodTex(col, seed = 41, o = {}) {
  const W = 256;
  const H = 512;
  const [c, x] = mkCanvas(W, H);
  const R = rng(seed);
  const b = rgb(col);
  x.fillStyle = css(b);
  x.fillRect(0, 0, W, H);
  for (let i = 0; i < 90; i++) {
    const px = R() * W;
    const dark = R() < 0.6;
    x.strokeStyle = dark ? css(mul(b, 0.55), 0.25 + R() * 0.3) : css(mul(b, 1.3), 0.18);
    x.lineWidth = 0.8 + R() * 2.2;
    x.beginPath();
    let xx = px;
    for (let y = 0; y <= H; y += 16) {
      xx += (R() - 0.5) * 3 + Math.sin(y * 0.02 + i) * 0.8;
      x.lineTo(xx, y);
    }
    x.stroke();
  }
  for (let k = 0; k < 5; k++) {
    const kx = R() * W;
    const ky = R() * H;
    for (let r = 2; r < 14; r += 3) {
      x.strokeStyle = css(mul(b, 0.45), 0.45);
      x.lineWidth = 1.2;
      x.beginPath();
      x.ellipse(kx, ky, r * 0.6, r * 1.6, 0, 0, TAU);
      x.stroke();
    }
  }
  if (o.lacquer) {
    x.fillStyle = 'rgba(10,4,2,0.55)';
    x.fillRect(0, 0, W, H);
  }
  const t = canvasTex(c);
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

function wrapTex(a, b) {
  // 剑柄缠绳：菱形交叉纹
  const [c, x] = mkCanvas(64, 64);
  x.fillStyle = css(rgb(b));
  x.fillRect(0, 0, 64, 64);
  x.strokeStyle = css(rgb(a));
  x.lineWidth = 9;
  for (let k = -64; k <= 128; k += 32) {
    x.beginPath();
    x.moveTo(k, 0);
    x.lineTo(k + 64, 64);
    x.stroke();
    x.beginPath();
    x.moveTo(k + 64, 0);
    x.lineTo(k, 64);
    x.stroke();
  }
  x.strokeStyle = 'rgba(255,255,255,0.14)';
  x.lineWidth = 2;
  for (let k = -64; k <= 128; k += 32) {
    x.beginPath();
    x.moveTo(k - 2, 0);
    x.lineTo(k + 62, 64);
    x.stroke();
  }
  const t = canvasTex(c);
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

// ---------- 五官（工笔画法），按头部正面平面投影贴图 ----------
const FX = (m) => 128 + m * 1280;
const FY = (m) => 256 - (m - 0.04) * 984.6;
function faceTex(kind, skinHex, ink = '#1a120f') {
  // 以 256 坐标作画，画布 512 提高近景清晰度
  const [c, x] = mkCanvas(512, 512);
  x.scale(2, 2);
  const sk = rgb(skinHex);
  x.fillStyle = css(sk);
  x.fillRect(0, 0, 256, 256);
  const rg = (cx, cy, r, col, a, sy = 1) => {
    x.save();
    x.translate(cx, cy);
    x.scale(1, sy);
    const g = x.createRadialGradient(0, 0, 0, 0, 0, r);
    g.addColorStop(0, css(col, a));
    g.addColorStop(1, css(col, 0));
    x.fillStyle = g;
    x.fillRect(-r, -r, 2 * r, 2 * r);
    x.restore();
  };
  const R = rng(kind.length * 7 + 3);
  const P = {
    scholar: { brow: { L: 33, th: 4.2, arch: 3.5, tilt: -1.5, y: 0.193 }, eye: { w: 14.5, h: 6.5, lift: 1.2, wing: 1 }, lip: [176, 92, 88], blush: 0.16 },
    blade: { brow: { L: 35, th: 6, arch: 2, tilt: 5, y: 0.19 }, eye: { w: 14, h: 5, lift: 0.5, wing: 0 }, lip: [150, 88, 78], blush: 0.08 },
    qin: { brow: { L: 32, th: 3, arch: 5, tilt: -2.5, y: 0.196 }, eye: { w: 15, h: 7, lift: 2.6, wing: 3.5 }, lip: [168, 30, 46], blush: 0.2 },
    vm: { brow: { L: 30, th: 4, arch: 3, tilt: 0, y: 0.193 }, eye: { w: 14, h: 6, lift: 1, wing: 0 }, lip: [170, 90, 85], blush: 0.12 },
  }[kind] || { brow: { L: 30, th: 4, arch: 3, tilt: 0, y: 0.193 }, eye: { w: 14, h: 6, lift: 1, wing: 0 }, lip: [170, 90, 85], blush: 0.12 };
  // 面颊晕染与轮廓暗部
  for (const s of [-1, 1]) {
    rg(FX(s * 0.074), FY(0.14), 48, mul(sk, 0.74), 0.55, 1.5);
    rg(FX(s * 0.031), FY(0.174), 20, [120, 70, 60], 0.13, 0.7);
    rg(FX(s * 0.04), FY(0.137), 22, [226, 112, 104], P.blush, 0.8);
  }
  rg(FX(0), FY(0.07), 34, mul(sk, 0.8), 0.35, 0.6);
  if (kind === 'blade') {
    // 胡茬
    for (let i = 0; i < 900; i++) {
      const a = R() * Math.PI;
      const rr = 0.03 + R() * 0.042;
      const mx = Math.cos(a) * rr * 0.9;
      const my = 0.112 - Math.sin(a) * rr * 0.8;
      if (my > 0.118 && Math.abs(mx) < 0.02) continue;
      x.fillStyle = `rgba(40,40,50,${0.12 + R() * 0.16})`;
      x.fillRect(FX(mx), FY(my), 1.2, 1.2);
    }
    rg(FX(0), FY(0.09), 40, [60, 62, 74], 0.18, 0.7);
  }
  // 眉
  const B = P.brow;
  for (const s of [-1, 1]) {
    const cx = FX(s * 0.032);
    const cy = FY(B.y);
    const pts = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      pts.push([cx - s * B.L * 0.42 + s * B.L * t, cy - Math.sin(t * Math.PI * 0.85) * B.arch + (t - 0.3) * B.tilt, B.th * 1.45 * (1 - t * 0.72) * (t < 0.12 ? 0.6 + t * 3.3 : 1)]);
    }
    x.fillStyle = ink;
    x.beginPath();
    for (const p of pts) x.lineTo(p[0], p[1] - p[2] / 2);
    for (let i = pts.length - 1; i >= 0; i--) x.lineTo(pts[i][0], pts[i][1] + pts[i][2] / 2);
    x.closePath();
    x.fill();
    x.strokeStyle = ink;
    x.lineWidth = 0.7;
    for (let i = 0; i < 10; i++) {
      const p = pts[1 + Math.floor(R() * 10)];
      x.beginPath();
      x.moveTo(p[0], p[1] + p[2] * 0.4);
      x.lineTo(p[0] + s * 4, p[1] - p[2] * 0.6);
      x.stroke();
    }
  }
  // 眼
  const E = P.eye;
  for (const s of [-1, 1]) {
    rg(FX(s * 0.033), FY(0.176), 19, [96, 58, 48], 0.26, 0.55); // 眼窝暗部：远看也能读出眉眼
    const cx = FX(s * 0.031);
    const cy = FY(0.172);
    const w = E.w;
    const inner = [cx - s * w, cy + 1.5];
    const outer = [cx + s * w, cy - E.lift];
    const top = [cx - s * w * 0.12, cy - E.h - 1.5];
    const bot = [cx + s * w * 0.08, cy + E.h * 0.55];
    if (kind === 'qin') rg(outer[0] - s * 3, outer[1] - 1, 13, [200, 40, 50], 0.55, 0.7);
    x.save();
    x.beginPath();
    x.moveTo(...inner);
    x.quadraticCurveTo(...top, ...outer);
    x.quadraticCurveTo(...bot, ...inner);
    x.closePath();
    x.fillStyle = 'rgb(240,234,224)';
    x.fill();
    x.clip();
    x.fillStyle = '#3b2418';
    x.beginPath();
    x.arc(cx + s * 0.8, cy - 0.8, 6.2, 0, TAU);
    x.fill();
    x.fillStyle = '#0b0707';
    x.beginPath();
    x.arc(cx + s * 0.8, cy - 0.8, 2.8, 0, TAU);
    x.fill();
    x.fillStyle = 'rgba(70,40,30,0.32)';
    x.fillRect(cx - w - 2, cy - 12, 2 * w + 4, 6);
    x.restore();
    x.fillStyle = 'rgba(255,255,255,0.92)';
    x.beginPath();
    x.arc(cx + s * 2.4, cy - 2.6, 1.3, 0, TAU);
    x.fill();
    x.strokeStyle = ink;
    x.lineCap = 'round';
    x.lineJoin = 'round';
    x.lineWidth = 3.5;
    x.beginPath();
    x.moveTo(inner[0], inner[1]);
    x.quadraticCurveTo(top[0], top[1], outer[0], outer[1]);
    x.lineTo(outer[0] + s * (3 + E.wing), outer[1] - 1.2 - E.wing * 0.7);
    x.stroke();
    x.lineWidth = 1;
    x.strokeStyle = 'rgba(60,32,26,0.5)';
    x.beginPath();
    x.moveTo(inner[0] + s * 3, inner[1] + 0.6);
    x.quadraticCurveTo(bot[0], bot[1] + 0.6, outer[0] - s * 1, outer[1] + 1.5);
    x.stroke();
    x.strokeStyle = 'rgba(70,40,30,0.35)';
    x.beginPath();
    x.moveTo(cx - s * w * 0.45, cy - E.h - 1.5);
    x.quadraticCurveTo(cx + s * w * 0.15, cy - E.h - 5, cx + s * w * 0.95, cy - E.lift - 4.5);
    x.stroke();
    if (kind === 'qin') {
      x.strokeStyle = ink;
      x.lineWidth = 0.9;
      for (let k = 0; k < 4; k++) {
        const t = 0.55 + k * 0.13;
        const px = lerp(top[0], outer[0], t);
        const py = lerp(top[1], outer[1], t) + 1;
        x.beginPath();
        x.moveTo(px, py);
        x.lineTo(px + s * 3, py - 3.5);
        x.stroke();
      }
    }
  }
  if (kind === 'blade') {
    // 刀疤：贯穿左眉眼
    x.strokeStyle = 'rgba(150,70,64,0.75)';
    x.lineWidth = 2.4;
    x.beginPath();
    x.moveTo(FX(0.02), FY(0.21));
    x.quadraticCurveTo(FX(0.034), FY(0.17), FX(0.05), FY(0.128));
    x.stroke();
    x.strokeStyle = 'rgba(240,200,180,0.5)';
    x.lineWidth = 0.8;
    x.stroke();
  }
  // 鼻
  x.strokeStyle = 'rgba(120,66,52,0.55)';
  x.lineWidth = 1.6;
  x.beginPath();
  x.moveTo(FX(-0.009), FY(0.133));
  x.quadraticCurveTo(FX(0), FY(0.126), FX(0.009), FY(0.133));
  x.stroke();
  x.fillStyle = 'rgba(90,45,38,0.45)';
  for (const s of [-1, 1]) {
    x.beginPath();
    x.ellipse(FX(s * 0.0055), FY(0.1315), 1.6, 1, 0, 0, TAU);
    x.fill();
  }
  rg(FX(0.009), FY(0.15), 7, mul(sk, 0.7), 0.35, 2.2);
  // 唇
  const my = FY(0.104);
  const mw = kind === 'qin' ? 14 : 16;
  const lc = P.lip;
  x.fillStyle = css(lc, 0.92);
  x.beginPath();
  x.moveTo(128 - mw, my);
  x.quadraticCurveTo(128 - mw * 0.45, my - 4.2, 128, my - 2);
  x.quadraticCurveTo(128 + mw * 0.45, my - 4.2, 128 + mw, my);
  x.quadraticCurveTo(128, my + 1.4, 128 - mw, my);
  x.fill();
  x.fillStyle = css(mix(lc, [240, 200, 190], 0.15), 0.85);
  x.beginPath();
  x.moveTo(128 - mw * 0.85, my + 0.4);
  x.quadraticCurveTo(128, my + 7.2, 128 + mw * 0.85, my + 0.4);
  x.fill();
  x.strokeStyle = 'rgba(60,20,20,0.85)';
  x.lineWidth = 1.3;
  x.beginPath();
  x.moveTo(128 - mw - 1, my + 0.3);
  x.quadraticCurveTo(128, my + 1.8, 128 + mw + 1, my + 0.3);
  x.stroke();
  rg(128, my + 10, 9, mul(sk, 0.75), 0.3, 0.5);
  if (kind === 'qin') {
    // 花钿
    x.fillStyle = '#b3172a';
    x.beginPath();
    const fx = 128;
    const fy = FY(0.218);
    x.moveTo(fx, fy - 7);
    x.quadraticCurveTo(fx + 4.5, fy, fx, fy + 6);
    x.quadraticCurveTo(fx - 4.5, fy, fx, fy - 7);
    x.fill();
    x.fillStyle = '#e8c26a';
    x.fillRect(fx - 1, fy - 1, 2, 2);
  }
  // 留一块纯色肌肤（手、颈、耳使用）
  x.fillStyle = css(sk);
  x.fillRect(0, 0, 18, 18);
  // 颈部竖条：下颌投影 → 肤色（颈部 uv 使用 u≈0.01）
  {
    const g = x.createLinearGradient(0, 22, 0, 122);
    g.addColorStop(0, css(mix(mul(sk, 0.66), [140, 80, 72], 0.18)));
    g.addColorStop(0.45, css(mul(sk, 0.86)));
    g.addColorStop(1, css(sk));
    x.fillStyle = g;
    x.fillRect(0, 22, 6, 100);
  }
  const t = canvasTex(c, false);
  t.mipmaps = inkMips(c);
  t.generateMipmaps = false;
  return t;
}

// 自定义 mip 链：每级 2x2 下采样时向最深的像素靠拢六成，
// 远景（标题画面、对战中远距离）里眉眼唇的墨线不会被平均成一片肤色
function inkMips(c0) {
  const out = [c0];
  let w = c0.width;
  let h = c0.height;
  let s = c0.getContext('2d').getImageData(0, 0, w, h).data;
  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1);
    const nh = Math.max(1, h >> 1);
    const [c, x] = mkCanvas(nw, nh);
    const img = x.createImageData(nw, nh);
    const d = img.data;
    for (let y = 0; y < nh; y++) {
      for (let xx = 0; xx < nw; xx++) {
        let r = 0, g = 0, b = 0, best = 1e9, br = 0, bg = 0, bb = 0;
        for (let k = 0; k < 4; k++) {
          const i = (Math.min(h - 1, y * 2 + (k >> 1)) * w + Math.min(w - 1, xx * 2 + (k & 1))) * 4;
          const R = s[i], G = s[i + 1], B = s[i + 2];
          r += R; g += G; b += B;
          const l = R * 0.3 + G * 0.59 + B * 0.11;
          if (l < best) { best = l; br = R; bg = G; bb = B; }
        }
        const o = (y * nw + xx) * 4;
        d[o] = r / 4 + (br - r / 4) * 0.62;
        d[o + 1] = g / 4 + (bg - g / 4) * 0.62;
        d[o + 2] = b / 4 + (bb - b / 4) * 0.62;
        d[o + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0);
    out.push(c);
    s = d;
    w = nw;
    h = nh;
  }
  return out;
}
const SKIN_UV = [0.035, 0.965];

// ---------- 几何工具 ----------
function loft(rings, o = {}) {
  const closed = o.closed !== false;
  const R = rings.length;
  const N = rings[0].length;
  const C = closed ? N + 1 : N;
  const pos = new Float32Array(R * C * 3);
  const uv = new Float32Array(R * C * 2);
  const S = new Float32Array(R * C);
  for (let i = 0; i < R; i++) {
    for (let j = 0; j < C; j++) {
      const p = rings[i][j % N];
      const k = i * C + j;
      if (i > 0) {
        const q = rings[i - 1][j % N];
        S[k] = S[k - C] + Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]);
      }
      pos[k * 3] = p[0];
      pos[k * 3 + 1] = p[1];
      pos[k * 3 + 2] = p[2];
    }
  }
  let uRep = o.uRep || 1;
  if (o.uTile) {
    let per = 0;
    const r0 = rings[0];
    for (let j = 1; j < C; j++) {
      const a = r0[(j - 1) % N];
      const b = r0[j % N];
      per += Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    }
    uRep = Math.max(1, Math.round(per / o.uTile));
  }
  for (let i = 0; i < R; i++)
    for (let j = 0; j < C; j++) {
      const k = i * C + j;
      const u = closed ? j / N : j / (N - 1);
      if (o.uv) {
        const r = o.uv(i, j, u, S[k], pos[k * 3], pos[k * 3 + 1], pos[k * 3 + 2]);
        uv[k * 2] = r[0];
        uv[k * 2 + 1] = r[1];
      } else {
        uv[k * 2] = u * uRep;
        let v = S[k];
        if (o.band !== undefined) {
          const sb = S[o.band * C + j] || 1e-6;
          v = i <= o.band ? (BAND * 0.97 * S[k]) / sb : Math.min(1, BAND + ((S[k] - sb) / (o.vLen || 1.5)) * (1 - BAND));
        } else if (o.v) v = o.v(i, S[k]);
        uv[k * 2 + 1] = v;
      }
    }
  const idx = [];
  for (let i = 0; i < R - 1; i++)
    for (let j = 0; j < C - 1; j++) {
      const a = i * C + j;
      const b = a + 1;
      const c = a + C;
      const d = c + 1;
      idx.push(a, b, c, b, d, c);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeVertexNormals();
  let dot = 0;
  let nr = g.attributes.normal.array;
  for (let i = 0; i < R; i++) {
    let cx = 0;
    let cy = 0;
    let cz = 0;
    for (const p of rings[i]) {
      cx += p[0];
      cy += p[1];
      cz += p[2];
    }
    cx /= N;
    cy /= N;
    cz /= N;
    for (let j = 0; j < C; j++) {
      const k = (i * C + j) * 3;
      dot += (pos[k] - cx) * nr[k] + (pos[k + 1] - cy) * nr[k + 1] + (pos[k + 2] - cz) * nr[k + 2];
    }
  }
  if ((o.inward ? -dot : dot) < 0) {
    for (let t = 0; t < idx.length; t += 3) {
      const tmp = idx[t + 1];
      idx[t + 1] = idx[t + 2];
      idx[t + 2] = tmp;
    }
    g.setIndex(idx);
    g.computeVertexNormals();
    nr = g.attributes.normal.array;
  }
  for (let i = 0; i < R; i++) {
    if (closed) {
      const a = i * C * 3;
      const b = (i * C + N) * 3;
      for (let q = 0; q < 3; q++) nr[a + q] = nr[b + q] = (nr[a + q] + nr[b + q]) / 2;
    }
    const p0 = rings[i][0];
    let rr = 0;
    for (const p of rings[i]) rr = Math.max(rr, Math.abs(p[0] - p0[0]) + Math.abs(p[1] - p0[1]) + Math.abs(p[2] - p0[2]));
    if (rr < 1e-5) {
      let ax = 0;
      let ay = 0;
      let az = 0;
      for (let j = 0; j < C; j++) {
        const k = (i * C + j) * 3;
        ax += nr[k];
        ay += nr[k + 1];
        az += nr[k + 2];
      }
      for (let j = 0; j < C; j++) {
        const k = (i * C + j) * 3;
        nr[k] = ax;
        nr[k + 1] = ay;
        nr[k + 2] = az;
      }
    }
  }
  for (let k = 0; k < nr.length; k += 3) {
    const l = Math.hypot(nr[k], nr[k + 1], nr[k + 2]) || 1;
    nr[k] /= l;
    nr[k + 1] /= l;
    nr[k + 2] /= l;
  }
  return g;
}

// 椭圆环：a=0 朝前(+z)，a=±π/2 为左右(+x 为人物左侧)，接缝在背后
function ell(N, y, rx, rz, o = {}) {
  const a0 = o.a0 ?? -Math.PI;
  const a1 = o.a1 ?? Math.PI;
  const cx = o.cx || 0;
  const cz = o.cz || 0;
  const n = o.open ? N + 1 : N;
  const pts = [];
  for (let j = 0; j < n; j++) {
    const a = a0 + ((a1 - a0) * j) / N;
    const m = o.f ? o.f(a, y) : 1;
    pts.push([cx + Math.sin(a) * rx * m, y + (o.fy ? o.fy(a, y) : 0), cz + Math.cos(a) * rz * m]);
  }
  return pts;
}
// prof: [y, rx, rz?, cz?, cx?]
function lathe(prof, N, o = {}) {
  const rings = prof.map((p) => ell(N, p[0], p[1], p[2] ?? p[1], { ...o, cz: (p[3] || 0) + (o.cz || 0), cx: (p[4] || 0) + (o.cx || 0) }));
  return loft(rings, { ...o, closed: !o.open });
}
// 沿路径的管（并行传输标架），rad(t) 返回半径或 [宽向半径, 法向半径]
function tube(pts, rad, N = 8, o = {}) {
  const P = pts.map((p) => (p.isVector3 ? p.clone() : V(p[0], p[1], p[2])));
  const M = P.length;
  const T = P.map((p, i) => V().subVectors(P[Math.min(i + 1, M - 1)], P[Math.max(i - 1, 0)]).normalize());
  const Nn = [];
  for (let i = 0; i < M; i++) {
    let n;
    if (o.ups) n = o.ups[i].isVector3 ? o.ups[i].clone() : V(...o.ups[i]);
    else if (i === 0) n = o.up ? o.up.clone() : Math.abs(T[0].y) < 0.9 ? V(0, 1, 0) : V(1, 0, 0);
    else n = Nn[i - 1].clone().applyQuaternion(new THREE.Quaternion().setFromUnitVectors(T[i - 1], T[i]));
    n.addScaledVector(T[i], -n.dot(T[i])).normalize();
    Nn.push(n);
  }
  const B = T.map((t, i) => V().crossVectors(t, Nn[i]));
  const ring = (c, i, r, k = 1) => {
    const [ra, rb] = Array.isArray(r) ? r : [r, r];
    const out = [];
    for (let j = 0; j < N; j++) {
      const a = (j / N) * TAU;
      const ca = Math.cos(a) * rb * k;
      const sa = Math.sin(a) * ra * k;
      out.push([c.x + Nn[i].x * ca + B[i].x * sa, c.y + Nn[i].y * ca + B[i].y * sa, c.z + Nn[i].z * ca + B[i].z * sa]);
    }
    return out;
  };
  const rings = [];
  const rOf = (t) => (typeof rad === 'function' ? rad(t) : rad);
  const r0 = rOf(0);
  const r1 = rOf(1);
  const rm = (r) => (Array.isArray(r) ? Math.max(r[0], r[1]) : r);
  if (o.caps) for (const b of [Math.PI / 2, 1.15, 0.65]) rings.push(ring(P[0].clone().addScaledVector(T[0], -rm(r0) * Math.sin(b) * 0.85), 0, r0, Math.cos(b)));
  for (let i = 0; i < M; i++) rings.push(ring(P[i], i, rOf(i / (M - 1))));
  if (o.caps) for (const b of [0.65, 1.15, Math.PI / 2]) rings.push(ring(P[M - 1].clone().addScaledVector(T[M - 1], rm(r1) * Math.sin(b) * 0.85), M - 1, r1, Math.cos(b)));
  return loft(rings, { closed: true, ...o });
}
// 变形球
function smoothSeams(g) {
  const p = g.attributes.position;
  const n = g.attributes.normal;
  const map = new Map();
  for (let i = 0; i < p.count; i++) {
    const k = `${Math.round(p.getX(i) * 2e4)},${Math.round(p.getY(i) * 2e4)},${Math.round(p.getZ(i) * 2e4)}`;
    let a = map.get(k);
    if (!a) map.set(k, (a = []));
    a.push(i);
  }
  for (const a of map.values())
    if (a.length > 1) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (const i of a) {
        x += n.getX(i);
        y += n.getY(i);
        z += n.getZ(i);
      }
      const l = Math.hypot(x, y, z) || 1;
      for (const i of a) n.setXYZ(i, x / l, y / l, z / l);
    }
  return g;
}
function blob(fn, ws = 14, hs = 10) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const r = fn(p.getX(i), p.getY(i), p.getZ(i));
    p.setXYZ(i, r[0], r[1], r[2]);
  }
  g.computeVertexNormals();
  return smoothSeams(g);
}
const ellip = (cx, cy, cz, rx, ry, rz, ws = 14, hs = 10) => blob((x, y, z) => [cx + x * rx, cy + y * ry, cz + z * rz], ws, hs);
function xform(g, { p = [0, 0, 0], r = [0, 0, 0], s = [1, 1, 1] } = {}) {
  const m = new THREE.Matrix4().compose(V(...p), new THREE.Quaternion().setFromEuler(new THREE.Euler(...r)), V(...s));
  g.applyMatrix4(m);
  return g;
}
function mirrorX(g) {
  g.applyMatrix4(new THREE.Matrix4().makeScale(-1, 1, 1));
  const ix = g.index.array;
  for (let t = 0; t < ix.length; t += 3) {
    const a = ix[t + 1];
    ix[t + 1] = ix[t + 2];
    ix[t + 2] = a;
  }
  g.index.needsUpdate = true;
  return g;
}
function prep(g, keep = []) {
  if (!g.index) {
    const n = g.attributes.position.count;
    const a = new Uint32Array(n);
    for (let i = 0; i < n; i++) a[i] = i;
    g.setIndex(new THREE.BufferAttribute(a, 1));
  }
  if (!g.attributes.normal) g.computeVertexNormals();
  if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
  for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv', ...keep].includes(k)) g.deleteAttribute(k);
  return g;
}
const merge = (list, keep) => mergeGeometries(list.map((g) => prep(g, keep)));
function setUV(g, u, v) {
  const a = g.attributes.uv;
  for (let i = 0; i < a.count; i++) a.setXY(i, u, v);
  return g;
}

// ---------- 骨架与蒙皮合并 ----------
class Palette {
  constructor() {
    this.cols = [];
  }
  uv(hex) {
    let i = this.cols.indexOf(hex);
    if (i < 0) {
      i = this.cols.length;
      this.cols.push(hex);
    }
    return [((i % 8) + 0.5) / 8, 1 - (Math.floor(i / 8) + 0.5) / 8];
  }
  tex() {
    const [c, x] = mkCanvas(64, 64);
    this.cols.forEach((h, i) => {
      x.fillStyle = css(rgb(h));
      x.fillRect((i % 8) * 8, Math.floor(i / 8) * 8, 8, 8);
    });
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.magFilter = t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
    return t;
  }
}

class Rig {
  constructor(root) {
    this.root = root;
    this.bones = [];
    this.bi = new Map();
    this.parts = {};
    this.ol = [];
    this.pal = new Palette();
  }
  bone(name, parent, x, y, z) {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    (parent || this.root).add(b);
    this.bi.set(b, this.bones.length);
    this.bones.push(b);
    return b;
  }
  // geo 位于 bone 的局部空间（静止姿势）；bone 为 null 时 geo 已在模型空间，须给权重函数 w
  add(geo, key, bone, o = {}) {
    const g = prep(geo);
    if (bone) g.applyMatrix4(bone.matrixWorld);
    const P = g.attributes.position;
    const n = P.count;
    if (o.col !== undefined) {
      const [u, v] = this.pal.uv(o.col);
      setUV(g, u, v);
      key = key || 'pal';
    }
    if (o.uvc) setUV(g, o.uvc[0], o.uvc[1]);
    const si = new Uint16Array(n * 4);
    const sw = new Float32Array(n * 4);
    const bi = this.bi.get(bone);
    for (let i = 0; i < n; i++) {
      if (o.w) {
        const ws = o.w(P.getX(i), P.getY(i), P.getZ(i));
        let t = 0;
        for (const e of ws) t += e[1];
        for (let k = 0; k < ws.length && k < 4; k++) {
          si[i * 4 + k] = this.bi.get(ws[k][0]);
          sw[i * 4 + k] = ws[k][1] / (t || 1);
        }
      } else {
        si[i * 4] = bi;
        sw[i * 4] = 1;
      }
    }
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(si, 4));
    g.setAttribute('skinWeight', new THREE.Float32BufferAttribute(sw, 4));
    (this.parts[key] ||= []).push(g);
    if (o.ol) {
      const og = new THREE.BufferGeometry();
      og.setAttribute('position', P);
      og.setAttribute('normal', g.attributes.normal);
      og.setAttribute('skinIndex', g.attributes.skinIndex);
      og.setAttribute('skinWeight', g.attributes.skinWeight);
      og.setAttribute('olw', new THREE.BufferAttribute(new Float32Array(n).fill(o.ol), 1));
      og.setIndex(g.index);
      this.ol.push(og);
    }
    return g;
  }
  finish(mats) {
    this.root.updateMatrixWorld(true);
    const sk = new THREE.Skeleton(this.bones);
    if (this.parts.pal) mats.pal.map = this.pal.tex();
    const meshes = {};
    for (const k in this.parts) {
      const m = new THREE.SkinnedMesh(mergeGeometries(this.parts[k]), mats[k]);
      m.castShadow = !mats[k].transparent;
      m.frustumCulled = false;
      if (mats[k].transparent) m.renderOrder = 2;
      this.root.add(m);
      m.bind(sk);
      meshes[k] = m;
    }
    if (this.ol.length) {
      const m = new THREE.SkinnedMesh(mergeGeometries(this.ol), CH_OL);
      m.frustumCulled = false;
      this.root.add(m);
      m.bind(sk);
      meshes.ol = m;
    }
    return { sk, meshes };
  }
}
const blend = (a, b, t) => (t <= 0 ? [[a, 1]] : t >= 1 ? [[b, 1]] : [[a, 1 - t], [b, t]]);

// ---------- 兵器 ----------
// 悬挂物（剑穗 / 刀彩）：渲染前做一次带惯性的摆动
const _sw = { a: V(), b: V(), c: V(), q: new THREE.Quaternion(), d: V(0, -1, 0) };
function swingOnRender(mesh, len) {
  const s = { t: 0, tail: V(), prev: V(), ok: false };
  mesh.onBeforeRender = (r) => {
    const fr = r.info.render.frame;
    if (s.fr === fr) return;
    s.fr = fr;
    const now = performance.now();
    const dt = Math.min(0.05, Math.max(0.001, (now - s.t) / 1000));
    s.t = now;
    const par = mesh.parent;
    par.updateWorldMatrix(true, false);
    const pv = _sw.a.copy(mesh.position).applyMatrix4(par.matrixWorld);
    if (!s.ok) {
      s.tail.copy(pv).y -= len;
      s.prev.copy(s.tail);
      s.ok = true;
    }
    const v = _sw.b.subVectors(s.tail, s.prev).multiplyScalar(0.9);
    s.prev.copy(s.tail);
    s.tail.add(v);
    s.tail.y -= 9.8 * dt * dt;
    const d = _sw.c.subVectors(s.tail, pv);
    const l = d.length() || 1;
    s.tail.copy(pv).addScaledVector(d, len / l);
    d.multiplyScalar(1 / l);
    par.getWorldQuaternion(_sw.q).invert();
    d.applyQuaternion(_sw.q);
    mesh.quaternion.setFromUnitVectors(_sw.d, d);
    mesh.updateMatrixWorld(true);
  };
}
function tasselGeo(len, r) {
  const L = [];
  L.push(tube([[0, 0, 0], [0, -len * 0.45, 0]], r * 0.18, 5));
  L.push(ellip(0, -len * 0.45, 0, r * 0.5, r * 0.62, r * 0.5, 8, 6));
  L.push(lathe([[-len * 0.47, r * 0.25], [-len * 0.52, r * 0.42], [-len * 0.6, r * 0.6], [-len, r * 0.95], [-len - 0.004, r * 0.5], [-len - 0.006, 0]], 8));
  return merge(L);
}
export function makeJian(metal, hiltM, guardM, len = 0.86, o = {}) {
  const g = new THREE.Group();
  const w0 = o.width || 0.021;
  // 剑身：菱形截面 + 剑脊血槽
  const rings = [];
  const ts = [];
  for (let i = 0; i <= 12; i++) ts.push((i / 12) * 0.88);
  for (const t of [0.91, 0.94, 0.965, 0.985, 1]) ts.push(t);
  for (const t of ts) {
    let w = w0 * (1 - 0.16 * t);
    if (t > 0.88) w *= Math.sqrt(Math.max(0, 1 - ((t - 0.88) / 0.12) ** 2));
    const h = 0.0048 * (1 - 0.3 * t) * (w / w0 + 0.15);
    const fd = t < 0.7 ? 0.42 : Math.max(0, 0.42 * (1 - (t - 0.7) / 0.16));
    const y = t * len;
    const cs = [[1, 0], [0.55, 1], [0.2, 1], [0, 1 - fd], [-0.2, 1], [-0.55, 1], [-1, 0], [-0.55, -1], [-0.2, -1], [0, -(1 - fd)], [0.2, -1], [0.55, -1]];
    rings.push(cs.map(([a, b]) => [a * w, y, b * h]));
  }
  const smooth = loft(rings, { uv: (i, j) => [j / 12, i / (rings.length - 1)] });
  const flat = smooth.toNonIndexed();
  flat.computeVertexNormals();
  const VC = [1, 0.84, 0.76, 0.5, 0.76, 0.84, 1, 0.84, 0.76, 0.5, 0.76, 0.84];
  const cols = new Float32Array(flat.attributes.position.count * 3);
  // 按顶点到中线的相对位置着色：刃口亮、剑脊血槽暗
  const fp = flat.attributes.position;
  for (let i = 0; i < fp.count; i++) {
    const y = fp.getY(i);
    const t = y / len;
    let w = w0 * (1 - 0.16 * t);
    if (t > 0.88) w *= Math.sqrt(Math.max(0, 1 - ((t - 0.88) / 0.12) ** 2));
    const ax = Math.abs(fp.getX(i)) / Math.max(w, 1e-4);
    const k = ax > 0.9 ? 1 : ax > 0.5 ? 0.86 : ax > 0.15 ? 0.74 : 0.5;
    cols[i * 3] = cols[i * 3 + 1] = cols[i * 3 + 2] = t > 0.86 ? Math.max(k, 0.8) : k;
  }
  void VC;
  flat.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const blade = new THREE.Mesh(flat, metal);
  blade.position.y = 0.072;
  g.add(blade);
  // 剑格：正视为蝠翼形，侧视有厚度
  const sh = new THREE.Shape();
  sh.moveTo(-0.058, 0.004);
  sh.quadraticCurveTo(-0.056, 0.02, -0.032, 0.02);
  sh.quadraticCurveTo(-0.012, 0.022, 0, 0.032);
  sh.quadraticCurveTo(0.012, 0.022, 0.032, 0.02);
  sh.quadraticCurveTo(0.056, 0.02, 0.058, 0.004);
  sh.quadraticCurveTo(0.04, -0.006, 0.016, -0.012);
  sh.quadraticCurveTo(0.004, -0.016, 0, -0.026);
  sh.quadraticCurveTo(-0.004, -0.016, -0.016, -0.012);
  sh.quadraticCurveTo(-0.04, -0.006, -0.058, 0.004);
  const gg = new THREE.ExtrudeGeometry(sh, { depth: 0.014, bevelEnabled: true, bevelThickness: 0.0035, bevelSize: 0.0035, bevelSegments: 2, curveSegments: 8 });
  gg.translate(0, 0.05, -0.007);
  const fitG = [gg];
  // 护手箍 + 剑首
  fitG.push(lathe([[0.03, 0.019, 0.015], [0.042, 0.02, 0.016], [0.046, 0.017, 0.013]], 12));
  fitG.push(lathe([[-0.112, 0.018, 0.014], [-0.118, 0.02, 0.016], [-0.124, 0.026, 0.02], [-0.134, 0.027, 0.021], [-0.142, 0.02, 0.016], [-0.147, 0.008], [-0.149, 0]], 14));
  const fit = merge(fitG);
  const fitM = new THREE.Mesh(fit, guardM);
  g.add(fitM);
  // 剑柄：椭圆截面、略收腰，缠绳贴图
  const gripG = lathe([[-0.114, 0.0165, 0.013], [-0.08, 0.0175, 0.0138], [-0.035, 0.0168, 0.0132], [0.01, 0.0172, 0.0136], [0.031, 0.017, 0.0135]], 12, { uv: (i, j, u, s, x, y) => [u * 2, (y + 0.114) * 9] });
  const grip = new THREE.Mesh(gripG, hiltM);
  g.add(grip);
  if (o.outline) {
    blade.add(olMesh(smooth, o.outline));
    fitM.add(olMesh(fit, o.outline));
    grip.add(olMesh(gripG, o.outline));
  }
  if (o.tassel) {
    const tg = tasselGeo(o.tasselLen || 0.2, 0.016);
    const ts = new THREE.Mesh(tg, o.tasselMat || charMat({ color: o.tassel }));
    ts.position.y = -0.148;
    swingOnRender(ts, o.tasselLen || 0.2);
    g.add(ts);
  }
  const tip = new THREE.Object3D();
  tip.position.y = 0.072 + len;
  g.add(tip);
  const base = new THREE.Object3D();
  base.position.y = 0.2;
  g.add(base);
  g.traverse((m) => m.isMesh && m.material !== CH_OL && (m.castShadow = true));
  return { group: g, tip, base, blade, gripC: -0.04 };
}

export function makeDao(metal, hiltM, guardM, len = 0.95, o = {}) {
  const g = new THREE.Group();
  const broken = o.broken;
  const rings = [];
  const n = 16;
  const L = broken ? len * 0.82 : len;
  const xsOf = (t) => -0.012 - 0.03 * t * t;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const y = t * L;
    const xs = xsOf(t);
    let wd = 0.04 + 0.02 * t;
    if (!broken && t > 0.86) wd *= Math.sqrt(1 - ((t - 0.86) / 0.14) ** 2) * 0.9 + 0.1;
    const xe = xs + wd;
    const xb = xs + wd * 0.62;
    const tsk = 0.0058 * (1 - 0.3 * t);
    const r = [[xe, y, 0], [xb, y, tsk * 0.8], [xs, y, tsk], [xs, y, -tsk], [xb, y, -tsk * 0.8]];
    if (broken && i === n) {
      r[0][1] -= 0.062;
      r[1][1] -= 0.028;
      r[4][1] -= 0.034;
      r[2][1] += 0.006;
    }
    rings.push(r);
  }
  const last = rings[n];
  const c = last.reduce((a, p) => [a[0] + p[0] / 5, a[1] + p[1] / 5 - (broken ? 0.012 : 0), a[2] + p[2] / 5], [0, 0, 0]);
  rings.push(last.map(() => [...c]));
  const smooth = loft(rings, { uv: (i, j) => [j / 5, i / n] });
  const flat = smooth.toNonIndexed();
  flat.computeVertexNormals();
  const fp = flat.attributes.position;
  const cols = new Float32Array(fp.count * 3);
  for (let i = 0; i < fp.count; i++) {
    const t = Math.min(1, fp.getY(i) / L);
    const xs = xsOf(t);
    const rel = (fp.getX(i) - xs) / (0.04 + 0.02 * t);
    const k = rel > 0.85 ? 1 : rel > 0.55 ? 0.88 : rel < 0.08 ? 0.45 : 0.66;
    cols[i * 3] = cols[i * 3 + 1] = cols[i * 3 + 2] = k;
  }
  flat.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  const blade = new THREE.Mesh(flat, metal);
  blade.position.y = 0.07;
  g.add(blade);
  const fitG = [];
  fitG.push(lathe([[0.052, 0.0, 0.0], [0.053, 0.044, 0.034], [0.064, 0.046, 0.036], [0.066, 0.0, 0.0]], 18));
  fitG.push(lathe([[0.04, 0.021, 0.016], [0.052, 0.022, 0.017]], 12));
  fitG.push(lathe([[-0.17, 0.022, 0.017], [-0.18, 0.024, 0.019], [-0.186, 0.018, 0.015]], 12));
  const ring = new THREE.TorusGeometry(0.031, 0.0075, 8, 22);
  ring.translate(0, -0.218, 0);
  fitG.push(ring);
  const fit = merge(fitG);
  const fitM = new THREE.Mesh(fit, guardM);
  g.add(fitM);
  const gripG = lathe([[-0.17, 0.019, 0.015], [-0.12, 0.0205, 0.016], [-0.05, 0.0195, 0.0155], [0.0, 0.0205, 0.016], [0.042, 0.02, 0.0158]], 12, { uv: (i, j, u, s, x, y) => [u * 2, (y + 0.17) * 9] });
  const grip = new THREE.Mesh(gripG, hiltM);
  g.add(grip);
  if (o.outline) {
    blade.add(olMesh(smooth, o.outline));
    fitM.add(olMesh(fit, o.outline));
    grip.add(olMesh(gripG, o.outline));
  }
  if (o.tassel) {
    const tg = merge([tube([[0, 0, 0], [0.004, -0.05, 0], [0.0, -0.12, 0.004], [-0.004, -0.2, 0]], (t) => [0.016 + t * 0.012, 0.003], 6, { up: V(0, 0, 1) }), tube([[0.004, 0, 0], [0.02, -0.04, 0.004], [0.026, -0.13, 0]], (t) => [0.012 + t * 0.008, 0.003], 6, { up: V(0, 0, 1) })]);
    const ts = new THREE.Mesh(tg, o.tasselMat || charMat({ color: o.tassel, ds: true }));
    ts.position.y = -0.245;
    swingOnRender(ts, 0.18);
    g.add(ts);
  }
  const tip = new THREE.Object3D();
  tip.position.set(xsOf(1) + 0.03, 0.07 + L, 0);
  g.add(tip);
  const base = new THREE.Object3D();
  base.position.y = 0.22;
  g.add(base);
  g.traverse((m) => m.isMesh && m.material !== CH_OL && (m.castShadow = true));
  return { group: g, tip, base, blade, gripC: -0.065 };
}

// ---------- 飘带（Verlet） ----------
let RIBBON_TEX = null;
function ribbonTex() {
  if (RIBBON_TEX) return RIBBON_TEX;
  const [c, x] = mkCanvas(64, 256);
  x.fillStyle = '#ffffff';
  x.fillRect(0, 0, 64, 256);
  const g = x.createLinearGradient(0, 0, 64, 0);
  g.addColorStop(0, 'rgba(0,0,0,0.28)');
  g.addColorStop(0.22, 'rgba(0,0,0,0)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.1)');
  g.addColorStop(0.78, 'rgba(0,0,0,0)');
  g.addColorStop(1, 'rgba(0,0,0,0.28)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 256);
  x.fillStyle = 'rgba(255,240,200,0.55)';
  x.fillRect(5, 0, 2, 256);
  x.fillRect(57, 0, 2, 256);
  x.strokeStyle = 'rgba(255,236,190,0.6)';
  x.lineWidth = 2;
  for (let k = 0; k < 3; k++) {
    x.beginPath();
    x.moveTo(8, 18 + k * 7);
    x.lineTo(56, 18 + k * 7);
    x.stroke();
  }
  RIBBON_TEX = canvasTex(c);
  RIBBON_TEX.userData.keep = true;
  return RIBBON_TEX;
}
const t1 = new THREE.Vector3();
const t2 = new THREE.Vector3();
const t3 = new THREE.Vector3();
export class Ribbon {
  constructor(parent, { n = 10, len = 1.2, w = 0.1, color = 0x9b1b1b, grav = 4, drag = 0.9, opacity = 1, taper = 0.5 } = {}) {
    this.n = n;
    this.seg = len / n;
    this.w = w;
    this.grav = grav;
    this.drag = drag;
    this.taper = taper;
    this.p = [];
    this.o = [];
    for (let i = 0; i < n; i++) {
      this.p.push(new THREE.Vector3());
      this.o.push(new THREE.Vector3());
    }
    const pos = new Float32Array(n * 6);
    const uv = new Float32Array(n * 4);
    const idx = [];
    for (let i = 0; i < n; i++) {
      uv[i * 4] = 0;
      uv[i * 4 + 1] = 1 - i / (n - 1);
      uv[i * 4 + 2] = 1;
      uv[i * 4 + 3] = 1 - i / (n - 1);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = i * 2;
      idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    g.setIndex(idx);
    this.mat = charMat({ color, map: ribbonTex(), ds: true, back: 0.78, rim: 0.12, transparent: opacity < 1, opacity });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = true;
    parent.add(this.mesh);
    this.ready = false;
  }
  reset() {
    this.ready = false;
  }
  update(anchor, dt, camPos, wind) {
    const { p, o, n, seg } = this;
    if (!this.ready) {
      for (let i = 0; i < n; i++) {
        p[i].copy(anchor);
        p[i].y -= i * seg;
        o[i].copy(p[i]);
      }
      this.ready = true;
    }
    p[0].copy(anchor);
    o[0].copy(anchor);
    const h = Math.min(dt, 0.033);
    for (let i = 1; i < n; i++) {
      const vx = (p[i].x - o[i].x) * this.drag;
      const vy = (p[i].y - o[i].y) * this.drag;
      const vz = (p[i].z - o[i].z) * this.drag;
      o[i].copy(p[i]);
      p[i].x += vx + wind.x * h * h;
      p[i].y += vy - this.grav * h * h;
      p[i].z += vz + wind.z * h * h;
      if (p[i].y < 0.03) p[i].y = 0.03;
    }
    for (let it = 0; it < 3; it++)
      for (let i = 1; i < n; i++) {
        const a = p[i - 1];
        const b = p[i];
        t1.subVectors(b, a);
        const d = t1.length();
        if (d > seg) b.copy(a).addScaledVector(t1, seg / d);
      }
    const pos = this.mesh.geometry.attributes.position.array;
    for (let i = 0; i < n; i++) {
      const a = p[Math.max(0, i - 1)];
      const b = p[Math.min(n - 1, i + 1)];
      t1.subVectors(b, a);
      t2.subVectors(camPos, p[i]);
      t3.crossVectors(t1, t2);
      const l = t3.length() || 1;
      t3.multiplyScalar((this.w * (1 - (this.taper * i) / (n - 1))) / l);
      pos[i * 6] = p[i].x + t3.x;
      pos[i * 6 + 1] = p[i].y + t3.y;
      pos[i * 6 + 2] = p[i].z + t3.z;
      pos[i * 6 + 3] = p[i].x - t3.x;
      pos[i * 6 + 4] = p[i].y - t3.y;
      pos[i * 6 + 5] = p[i].z - t3.z;
    }
    this.mesh.geometry.attributes.position.needsUpdate = true;
    this.mesh.geometry.computeVertexNormals();
  }
  dispose() {
    this.mesh.parent?.remove(this.mesh);
    this.mesh.geometry.dispose();
  }
}

// ---------- 手 ----------
// 右手局部空间：手腕在原点，手指朝 -y，掌心朝 +x（朝身体中线），拇指朝 +z。左手为其镜像。
const WT = 0.7; // 剑身相对前臂的偏角
const GD = V(0, -Math.cos(WT), Math.sin(WT)); // 握把轴（指向剑尖）
const GF = V(0.026, -0.074, 0.0); // 握把中心
function fingerPath(K, d0, axis, segs, angs, sub = 3) {
  const pts = [K.clone()];
  const d = d0.clone();
  const p = K.clone();
  const q = new THREE.Quaternion();
  for (let s = 0; s < segs.length; s++) {
    q.setFromAxisAngle(axis, angs[s] / sub);
    for (let k = 0; k < sub; k++) {
      d.applyQuaternion(q);
      p.addScaledVector(d, segs[s] / sub);
      pts.push(p.clone());
    }
  }
  return pts;
}
// kind: grip（握剑）/ sword（剑指）/ fist（握拳）/ open（舒掌）/ hold（握物，同 grip）
const gripCenter = (hr = 0.016) => V(GF.x + hr - 0.016, GF.y, GF.z);
function handGeo(kind = 'grip', hr = 0.016) {
  const L = [];
  const gripLike = kind === 'grip' || kind === 'hold';
  const GC = gripCenter(hr);
  const dxT = hr - 0.016;
  const e1 = V(-1, 0, 0);
  const e2 = V(0, -1, 0).addScaledVector(GD, -V(0, -1, 0).dot(GD)).normalize();
  const Rw = hr + 0.0094;
  const F = [
    { o: 0.021, r: 0.0087, z: 0.027, len: [0.044, 0.026, 0.021] },
    { o: 0.003, r: 0.0093, z: 0.009, len: [0.048, 0.029, 0.022] },
    { o: -0.015, r: 0.0088, z: -0.009, len: [0.045, 0.027, 0.021] },
    { o: -0.031, r: 0.0077, z: -0.026, len: [0.036, 0.021, 0.019] },
  ];
  let kP;
  let kI;
  if (gripLike) {
    kP = GC.clone().addScaledVector(GD, F[3].o).addScaledVector(e1, Rw * 0.92);
    kI = GC.clone().addScaledVector(GD, F[0].o).addScaledVector(e1, Rw * 0.92);
  } else {
    kP = V(0.0, -0.079, -0.027);
    kI = V(0.0, -0.088, 0.027);
  }
  // 手掌：双线性曲面 + 超椭球厚度
  L.push(
    blob(
      (x, y, z) => {
        const se = (v, k) => Math.sign(v) * Math.pow(Math.abs(v), k);
        const u = se(z, 0.55);
        const t = (1 - se(y, 0.6)) / 2;
        const w = se(x, 0.7);
        const W0 = V(0, 0.012, u * 0.026);
        const K0 = V().lerpVectors(kP, kI, (u + 1) / 2);
        K0.x -= 0.002;
        const P = V().lerpVectors(W0, K0, t);
        const ht = lerp(0.0185, 0.0158, t) * (w > 0 ? 1.08 : 1);
        P.x += ht * w;
        if (w > 0 && t > 0.15 && t < 0.85) P.x += 0.003 * Math.sin(t * Math.PI);
        return [P.x, P.y, P.z];
      },
      16,
      12,
    ),
  );
  // 大鱼际
  L.push(ellip(0.007, -0.03, 0.019, 0.013, 0.024, 0.014, 10, 8));
  // 四指
  for (let k = 0; k < 4; k++) {
    const f = F[k];
    let pts;
    if (gripLike) {
      const C = GC.clone().addScaledVector(GD, f.o);
      pts = [];
      const a1 = [3.95, 4.1, 4.0, 3.75][k];
      for (let i = 0; i <= 14; i++) {
        const a = -0.25 + (i / 14) * (a1 + 0.25);
        const r = Rw * (1 + 0.06 * Math.exp(-((a - 1.6) ** 2) * 6) + 0.05 * Math.exp(-((a - 3.1) ** 2) * 6));
        pts.push(C.clone().addScaledVector(e1, Math.cos(a) * r).addScaledVector(e2, Math.sin(a) * r));
      }
    } else {
      const K = V().lerpVectors(kP, kI, (f.z + 0.027) / 0.054);
      K.y -= 0.004;
      const straight = kind === 'sword' ? k < 2 : kind === 'open';
      const angs = straight ? (kind === 'open' ? [0.25, 0.3, 0.2] : [0.06, 0.08, 0.04]) : [1.5, 1.75, 1.0];
      pts = fingerPath(K.clone().addScaledVector(V(0, 1, 0), 0.008), V(0, -1, 0), V(0, 0, 1), [0.008, ...f.len], [0, ...angs], 3);
      if (kind === 'sword' && k < 2) for (const p of pts) p.z += (k === 0 ? -0.004 : 0.003) * Math.min(1, (K.y - p.y) / 0.05);
    }
    L.push(tube(pts, (t) => f.r * (1 - 0.14 * t), 8, { caps: true }));
  }
  // 拇指
  let tp;
  if (gripLike) tp = [[0.004, -0.016, 0.022], [0.016 + dxT * 0.4, -0.036, 0.038], [0.032 + dxT, -0.058, 0.044 + dxT * 0.3], [0.047 + dxT * 1.6, -0.075, 0.034 + dxT * 0.3], [0.054 + dxT * 1.8, -0.083, 0.022]];
  else if (kind === 'sword') tp = [[0.004, -0.016, 0.022], [0.018, -0.04, 0.032], [0.028, -0.068, 0.012], [0.028, -0.082, -0.006]];
  else if (kind === 'fist') tp = [[0.004, -0.016, 0.022], [0.02, -0.045, 0.036], [0.036, -0.08, 0.024], [0.038, -0.094, 0.004]];
  else tp = [[0.004, -0.016, 0.022], [0.014, -0.04, 0.042], [0.02, -0.064, 0.052], [0.022, -0.08, 0.054]];
  L.push(tube(tp, (t) => 0.0118 - t * 0.0026, 8, { caps: true }));
  return merge(L);
}

// ---------- 头 ----------
const HC = [0, 0.168, 0.008];
const HR = [0.077, 0.118, 0.097];
function headPt(th, ph, off = 0) {
  const dy = Math.cos(th);
  const sx = Math.sin(th);
  const dx = sx * Math.sin(ph);
  const dz = sx * Math.cos(ph);
  let x = dx * HR[0];
  let y = dy * HR[1];
  let z = dz * HR[2];
  if (dy < 0) {
    const s = -dy;
    x *= 1 - 0.3 * Math.pow(s, 1.6);
    z *= dz > 0 ? 1 - 0.12 * s * s : 1 - 0.4 * s * s;
  }
  if (dz < 0) z *= 1 + 0.07 * Math.max(0, dy + 0.3);
  if (dz > 0 && !off) {
    const ny = y + 0.03;
    const sg = ny < 0 ? 0.0085 : 0.032;
    z += dz * 0.0145 * Math.exp(-(x * x) / (0.0105 * 0.0105) - (ny * ny) / (sg * sg));
    z += dz * 0.0035 * Math.exp(-((y - 0.026) ** 2) / 0.00012) * Math.exp(-(x * x) / 0.003);
    z -= dz * 0.0035 * Math.exp(-((Math.abs(x) - 0.031) ** 2) / 0.00022 - ((y - 0.004) ** 2) / 0.00018);
    z += dz * 0.004 * Math.exp(-((y + 0.064) ** 2) / 0.00009) * Math.exp(-(x * x) / 0.0004);
  }
  if (off) {
    const l = Math.hypot(x, y, z) || 1;
    x *= 1 + off / l;
    y *= 1 + off / l;
    z *= 1 + off / l;
  }
  return [x + HC[0], y + HC[1], z + HC[2]];
}
function headGeo() {
  const rings = [];
  const NR = 22;
  const N = 30;
  for (let i = 0; i <= NR; i++) {
    const th = (i / NR) * Math.PI;
    const r = [];
    for (let j = 0; j < N; j++) r.push(headPt(th, -Math.PI + (j / N) * TAU));
    rings.push(r);
  }
  return loft(rings, {
    uv: (i, j, u, s, x, y) => {
      const ph = -Math.PI + u * TAU;
      const c = Math.cos(ph);
      let uu = 0.5 + x / 0.2;
      if (c < 0) {
        const k = Math.min(1, -c * 3);
        uu = 0.5 + Math.sign(ph || 1) * lerp(Math.abs(x) / 0.2, 0.47, k);
      }
      return [uu, (y - 0.04) / 0.26];
    },
  });
}
function hairCapGeo(thFn, offFn, uRep = 3) {
  const rings = [];
  const N = 32;
  const NR = 10;
  for (let i = 0; i <= NR; i++) {
    const t = i / NR;
    const r = [];
    for (let j = 0; j < N; j++) {
      const ph = -Math.PI + (j / N) * TAU;
      r.push(headPt(thFn(ph) * t, ph, offFn(t, ph)));
    }
    rings.push(r);
  }
  return loft(rings, { uv: (i, j, u) => [u * uRep, i / NR] });
}
const hairLine = (front = 0.95, back = 2.2) => (ph) => back - (back - front) * Math.pow((1 + Math.cos(ph)) / 2, 0.8);

// ---------- 人形 ----------
const PANEL_A = [-2.6, -1.57, -0.5, 0.5, 1.57, 2.6];
function lookOf(st) {
  return st.look || (st.weapon === 'wood' || st.hat === 'none' ? 'dummy' : st.qin ? 'qin' : st.fur ? 'blade' : 'scholar');
}
function skeleton(R) {
  const J = {};
  J.hips = R.bone('hips', null, 0, 0.98, 0);
  J.spine = R.bone('spine', J.hips, 0, 0, 0);
  J.chest = R.bone('chest', J.spine, 0, 0.3, 0);
  J.head = R.bone('head', J.chest, 0, 0.22, 0);
  for (const s of ['R', 'L']) {
    const sx = s === 'R' ? -1 : 1;
    J['sh' + s] = R.bone('sh' + s, J.chest, sx * 0.185, 0.165, -0.005);
    J['el' + s] = R.bone('el' + s, J['sh' + s], 0, -0.285, 0);
    J['ha' + s] = R.bone('ha' + s, J['el' + s], 0, -0.255, 0);
  }
  for (const s of ['R', 'L']) {
    const sx = s === 'R' ? -1 : 1;
    J['hip' + s] = R.bone('hip' + s, J.hips, sx * 0.092, -0.05, 0);
    J['kn' + s] = R.bone('kn' + s, J['hip' + s], 0, -0.45, 0);
  }
  J.skirt = R.bone('skirt', J.hips, 0, -0.05, 0);
  J.panels = PANEL_A.map((a, i) => R.bone('pn' + i, J.skirt, 0, 0, 0));
  J.base = R.bone('base', null, 0, 0, 0);
  R.root.updateMatrixWorld(true);
  return J;
}
function torsoW(J, y) {
  if (y >= 1.31) return [[J.chest, 1]];
  if (y >= 1.21) return blend(J.spine, J.chest, sst(1.21, 1.31, y));
  if (y >= 1.12) return [[J.spine, 1]];
  if (y >= 1.0) return blend(J.hips, J.spine, sst(1.0, 1.12, y));
  return [[J.hips, 1]];
}
function panelW(J, x, z, d) {
  let a = Math.atan2(x, z);
  const A = PANEL_A;
  let i = 0;
  let f = 0;
  let ia = 0;
  let ib = 0;
  if (a <= A[0] || a >= A[5]) {
    ia = 5;
    ib = 0;
    const span = TAU - (A[5] - A[0]);
    f = (a >= A[5] ? a - A[5] : a + TAU - A[5]) / span;
  } else {
    for (i = 0; i < 5; i++) if (a >= A[i] && a <= A[i + 1]) break;
    ia = i;
    ib = i + 1;
    f = (a - A[i]) / (A[i + 1] - A[i]);
  }
  return [[J.panels[ia], d * (1 - f)], [J.panels[ib], d * f]];
}
function robeW(J) {
  return (x, y, z) => {
    const base = torsoW(J, y);
    const d = sst(1.0, 0.6, y);
    if (d <= 0) return base;
    return [...base.map(([b, w]) => [b, w * (1 - d)]), ...panelW(J, x, z, d)];
  };
}
function profAt(P, y) {
  if (y <= P[0][0]) return P[0];
  for (let i = 1; i < P.length; i++)
    if (y <= P[i][0]) {
      const a = P[i - 1];
      const b = P[i];
      const t = (y - a[0]) / (b[0] - a[0]);
      return [y, lerp(a[1], b[1], t), lerp(a[2], b[2], t), lerp(a[3] || 0, b[3] || 0, t)];
    }
  return P[P.length - 1];
}
function surfPt(P, y, x, off = 0) {
  const p = profAt(P, y);
  const rx = p[1] + off;
  const rz = p[2] + off;
  const a = Math.asin(Math.max(-0.999, Math.min(0.999, x / rx)));
  return { p: V(Math.sin(a) * rx, y, p[3] + Math.cos(a) * rz), n: V(Math.sin(a) * rz, 0, Math.cos(a) * rx).normalize(), a };
}

// 人物造型表
const LOOKS = {
  scholar: {
    inner: [[0.12, 0.236, 0.214, 0.012], [0.165, 0.236, 0.214, 0.012], [0.4, 0.222, 0.198, 0.008], [0.62, 0.203, 0.176, 0.004], [0.8, 0.185, 0.155, 0], [0.93, 0.168, 0.133, 0], [1.01, 0.156, 0.118, 0.002], [1.07, 0.148, 0.109, 0.004], [1.15, 0.153, 0.113, 0.01], [1.24, 0.164, 0.122, 0.016], [1.33, 0.172, 0.123, 0.014], [1.4, 0.18, 0.114, 0.006], [1.44, 0.176, 0.1, 0], [1.468, 0.146, 0.086, 0], [1.488, 0.074, 0.066, 0.004]],
    coatHem: 0.2,
    gapHem: 0.13,
    gapChest: 0.08,
    sleeve: [[-0.44, 0.098, 0.106], [-0.4, 0.095, 0.103], [-0.33, 0.084, 0.09], [-0.27, 0.072, 0.077]],
    innerSleeve: true,
    bracer: [0.044, 0.038, 0.13],
    motif: 'cloud',
    belt: 'sash',
    boots: 0x16151a,
    trousers: 0x2b2e30,
    hair: 0x141215,
    hairStyle: 'scholar',
    hand: 'sword',
  },
  blade: {
    inner: [[0.27, 0.212, 0.19, 0.012], [0.31, 0.21, 0.19, 0.012], [0.5, 0.2, 0.176, 0.006], [0.7, 0.188, 0.158, 0.002], [0.86, 0.176, 0.14, 0], [0.95, 0.17, 0.134, 0], [1.02, 0.162, 0.122, 0.002], [1.07, 0.155, 0.114, 0.004], [1.15, 0.16, 0.119, 0.01], [1.24, 0.172, 0.128, 0.016], [1.33, 0.182, 0.13, 0.014], [1.4, 0.19, 0.12, 0.006], [1.44, 0.185, 0.104, 0], [1.468, 0.152, 0.088, 0], [1.488, 0.076, 0.068, 0.004]],
    coatHem: 0.4,
    gapHem: 0.16,
    gapChest: 0.06,
    sleeve: [[-0.38, 0.074, 0.08], [-0.345, 0.073, 0.079], [-0.3, 0.071, 0.076], [-0.25, 0.07, 0.074]],
    innerSleeve: false,
    bracer: [0.05, 0.042, 0.17],
    motif: 'fret',
    belt: 'leather',
    boots: 0x231d1a,
    trousers: 0x1d1c20,
    hair: 0x17140f,
    hairStyle: 'blade',
    hand: 'fist',
    wraps: true,
    pauldron: true,
  },
  qin: {
    inner: [[0.035, 0.27, 0.25, 0.02], [0.08, 0.268, 0.248, 0.02], [0.3, 0.244, 0.22, 0.012], [0.55, 0.215, 0.19, 0.006], [0.78, 0.188, 0.158, 0], [0.93, 0.166, 0.131, 0], [1.01, 0.152, 0.114, 0.002], [1.07, 0.142, 0.104, 0.004], [1.15, 0.147, 0.108, 0.01], [1.24, 0.158, 0.118, 0.016], [1.33, 0.166, 0.12, 0.014], [1.4, 0.174, 0.111, 0.006], [1.44, 0.169, 0.098, 0], [1.468, 0.14, 0.084, 0], [1.488, 0.072, 0.064, 0.004]],
    coatHem: 0.06,
    gapHem: 0.2,
    gapChest: 0.09,
    sleeve: [[-0.58, 0.165, 0.18], [-0.54, 0.16, 0.175], [-0.46, 0.135, 0.15], [-0.37, 0.1, 0.11], [-0.29, 0.075, 0.08]],
    innerSleeve: true,
    bracer: null,
    motif: 'cloud',
    belt: 'jade',
    boots: 0xe6dfd2,
    trousers: 0x8e1b2b,
    hair: 0x0f0c10,
    hairStyle: 'long',
    hand: 'sword',
  },
};

export function buildHumanoid(st) {
  const look = lookOf(st);
  if (look === 'dummy') return buildDummy(st);
  const L = LOOKS[look];
  const root = new THREE.Group();
  const R = new Rig(root);
  const J = skeleton(R);
  const robeC = st.robe;
  const innerC = st.inner;
  const acc = st.accent ?? 0x8b1e1e;
  const dark = st.dark ?? 0x1b1b1d;
  const trim =
    look === 'qin'
      ? { bandBg: 0x8e1b2b, motif: 0xd9b45e, line: 0x1a1216, edge: 0x2a0c12 }
      : look === 'blade'
        ? { bandBg: 0x5a1e1c, motif: 0xb28a4a, line: 0x8a6a3a, edge: 0x0e0d10 }
        : { bandBg: 0x1d3530, motif: 0xd8cdaa, line: 0xb08e52, edge: 0x101614 };
  Object.assign(trim, st.trim || {});
  const mats = {
    robe: charMat({ map: clothTex({ base: robeC, seed: 3, kind: L.motif, damask: look === 'qin' ? 0.92 : 1.12, ...trim, dye: look === 'qin' ? 0.12 : 0.26 }), ds: true, back: 0.55 }),
    inner: charMat({ map: clothTex({ base: innerC, seed: 5, kind: 'plain', bandBg: look === 'qin' ? 0x6e1220 : rgb2hex(mul(rgb(innerC), 0.72)), motif: 0, line: look === 'qin' ? 0xd9b45e : robeC, dye: 0.14 }), ds: true, back: 0.6 }),
    skin: charMat({ map: faceTex(look, st.skin), grad: SGRAD, rim: 0.12 }),
    hair: charMat({ map: hairTex(st.hair ?? L.hair), rim: 0.25 }),
    pal: charMat({ rim: 0.18 }),
    x: null,
  };
  const OLC = 0.014; // 衣物描边
  const rw = robeW(J);

  // ---- 内袍（自下摆至领口，一体蒙皮） ----
  const IN = L.inner;
  {
    const rings = IN.map((p) => ell(30, p[0], p[1], p[2], { cz: p[3], f: (a, y) => 1 + (y < 0.95 ? 0.022 * Math.sin(a * 7 + 0.6) * sst(0.95, 0.3, y) : 0) }));
    R.add(loft(rings, { band: 1, uTile: 0.45, vLen: 1.5 }), 'inner', null, { w: rw, ol: OLC });
  }
  // 交领：外层左衽压右（人物左上 → 右下），领缘与白色中衣领
  {
    const path = (pts, off) => pts.map(([x, y]) => surfPt(IN, y, x, off));
    const mk = (pts, wdt, off, colorKey, uvc) => {
      const S = path(pts, off);
      const g = tube(
        S.map((s) => s.p),
        [wdt, 0.0035],
        6,
        { ups: S.map((s) => s.n), uv: (i, j, u, s) => [s * 4, BAND * (0.5 + 0.42 * Math.sin(u * TAU))] },
      );
      R.add(g, colorKey, null, { w: rw, ol: 0.008, uvc });
    };
    const top = [[0.0, 1.493, 0], [0.05, 1.488], [0.06, 1.47], [0.035, 1.44], [0.0, 1.41], [-0.04, 1.36], [-0.08, 1.29], [-0.115, 1.2], [-0.137, 1.1]];
    const under = [[-0.05, 1.488], [-0.06, 1.47], [-0.035, 1.44], [0.0, 1.415]];
    const ofs = (p, d) => p.map(([x, y]) => [x, y]);
    mk(ofs(under, 0), 0.016, 0.006, 'inner');
    mk(ofs(top, 0), 0.016, 0.009, 'inner');
    // 白色中衣领边（压在领缘上沿）
    const wcol = 0xeae4d6;
    const wt = top.slice(1, 6).map(([x, y]) => [x + 0.012 * Math.sign(x || 1), y + 0.016]);
    const S = path(wt, 0.012);
    R.add(tube(S.map((s) => s.p), [0.006, 0.0025], 5, { ups: S.map((s) => s.n) }), 'pal', null, { w: rw, col: wcol });
  }

  // ---- 外袍：前襟敞开，领缘绣边 ----
  const coatProf = IN.filter((p) => p[0] > L.coatHem + 0.06).map((p) => [...p]);
  coatProf.unshift([L.coatHem, ...profAt(IN, L.coatHem).slice(1)], [L.coatHem + 0.045, ...profAt(IN, L.coatHem + 0.045).slice(1)]);
  const addOf = (y) => lerp(0.026, 0.013, sst(0.7, 1.05, y));
  const gapOf = (y, rx) => {
    let hw;
    if (y < 1.02) hw = lerp(L.gapHem, 0.052, sst(L.coatHem, 1.02, y));
    else if (y < 1.43) hw = lerp(0.052, L.gapChest, sst(1.06, 1.36, y));
    else hw = lerp(L.gapChest, 0.083, sst(1.43, 1.488, y));
    return Math.asin(Math.min(0.97, hw / rx));
  };
  const coatRings = [];
  const edgeR = [];
  const edgeL = [];
  for (const p of coatProf) {
    const ad = addOf(p[0]);
    const rx = p[1] + ad;
    const rz = p[2] + ad;
    const a = gapOf(p[0], rx);
    const r = ell(34, p[0], rx, rz, { a0: a, a1: TAU - a, open: true, cz: p[3], f: (aa, y) => 1 + (y < 0.95 ? 0.03 * Math.sin(aa * 6) * sst(0.95, 0.3, y) : 0) });
    coatRings.push(r);
    edgeL.push({ p: V(...r[0]), n: V(Math.sin(a) * rz, 0, Math.cos(a) * rx).normalize() });
    edgeR.push({ p: V(...r[r.length - 1]), n: V(-Math.sin(a) * rz, 0, Math.cos(a) * rx).normalize() });
  }
  R.add(loft(coatRings, { closed: false, band: 1, uRep: look === 'qin' ? 5 : 4, vLen: 1.5 }), 'robe', null, { w: rw, ol: OLC });
  // 领缘：右襟下摆 → 绕后颈 → 左襟下摆
  {
    const top = coatRings[coatRings.length - 1];
    const pts = [];
    const ups = [];
    for (let i = 0; i < edgeR.length; i++) {
      pts.push(edgeR[i].p.clone().addScaledVector(edgeR[i].n, 0.004));
      ups.push(edgeR[i].n);
    }
    for (let j = top.length - 2; j >= 1; j--) {
      const p = V(...top[j]);
      const n = V(p.x, 0.0, p.z - 0.004).normalize();
      pts.push(p.clone().addScaledVector(n, 0.004));
      ups.push(n);
    }
    for (let i = edgeL.length - 1; i >= 0; i--) {
      pts.push(edgeL[i].p.clone().addScaledVector(edgeL[i].n, 0.004));
      ups.push(edgeL[i].n);
    }
    R.add(tube(pts, [0.019, 0.005], 6, { ups, uv: (i, j, u, s) => [s * 2.2, BAND * (0.5 + 0.44 * Math.sin(u * TAU))] }), 'robe', null, { w: rw, ol: 0.01 });
  }

  // ---- 腰带 ----
  const by = 1.075;
  const bp = profAt(IN, by);
  const brx = bp[1] + 0.02;
  const brz = bp[2] + 0.02;
  if (L.belt === 'leather') {
    // 宽腰封 + 皮带 + 铜扣
    R.add(lathe([[by - 0.07, brx - 0.002, brz - 0.002, bp[3]], [by - 0.066, brx + 0.002, brz + 0.002, bp[3]], [by + 0.062, brx + 0.002, brz + 0.002, bp[3]], [by + 0.066, brx - 0.002, brz - 0.002, bp[3]]], 30), 'pal', null, { w: rw, col: innerC, ol: 0.008 });
    R.add(lathe([[by - 0.02, brx + 0.004, brz + 0.004, bp[3]], [by - 0.017, brx + 0.008, brz + 0.008, bp[3]], [by + 0.017, brx + 0.008, brz + 0.008, bp[3]], [by + 0.02, brx + 0.004, brz + 0.004, bp[3]]], 30), 'pal', null, { w: rw, col: 0x2e2018, ol: 0.006 });
    R.add(xform(new THREE.BoxGeometry(0.05, 0.042, 0.012, 2, 2, 1), { p: [0.0, by, bp[3] + brz + 0.012] }), 'pal', null, { w: rw, col: 0x9a7a44, ol: 0.005 });
    // 后腰挂一短刀鞘的皮扣
    R.add(xform(new THREE.BoxGeometry(0.03, 0.07, 0.014), { p: [0.11, by - 0.04, bp[3] + brz * 0.82], r: [0.1, 0.6, 0] }), 'pal', null, { w: rw, col: 0x2e2018 });
  } else {
    const bc = L.belt === 'jade' ? 0x8e1b2b : acc;
    R.add(lathe([[by - 0.036, brx - 0.002, brz - 0.002, bp[3]], [by - 0.032, brx + 0.003, brz + 0.003, bp[3]], [by + 0.032, brx + 0.003, brz + 0.003, bp[3]], [by + 0.036, brx - 0.002, brz - 0.002, bp[3]]], 30), 'pal', null, { w: rw, col: bc, ol: 0.008 });
    // 结
    R.add(ellip(0.05, by - 0.004, bp[3] + brz + 0.006, 0.024, 0.02, 0.014, 10, 8), 'pal', null, { w: rw, col: mulHex(bc, 0.85), ol: 0.006 });
    for (const [dx, l] of [
      [0.04, 0.17],
      [0.062, 0.13],
    ])
      R.add(
        tube([[dx + 0.005, by - 0.01, bp[3] + brz + 0.01], [dx + 0.008, by - 0.06, bp[3] + brz + 0.012], [dx + 0.012, by - l, bp[3] + brz + 0.008]], (t) => [0.013 + t * 0.003, 0.0025], 6, { up: V(0, 0, 1) }),
        'pal',
        null,
        { w: rw, col: bc, ol: 0.006 },
      );
    if (L.belt === 'jade') R.add(lathe([[by - 0.012, brx + 0.005, brz + 0.005, bp[3]], [by + 0.012, brx + 0.005, brz + 0.005, bp[3]]], 30), 'pal', null, { w: rw, col: 0xc9a24a });
  }
  // 玉佩 + 流苏（挂在左前摆）
  {
    const pFL = J.panels[3];
    const jx = 0.095;
    const jz = bp[3] + brz * 0.86 + 0.012;
    const jy = by - 0.04;
    const pw = () => [[pFL, 1]];
    R.add(tube([[jx, jy + 0.02, jz], [jx, jy - 0.06, jz + 0.006]], 0.0022, 5), 'pal', null, { w: pw, col: 0x9b1f24 });
    R.add(ellip(jx, jy - 0.064, jz + 0.006, 0.008, 0.008, 0.008, 8, 6), 'pal', null, { w: pw, col: 0xd4b25a });
    const bi = new THREE.TorusGeometry(0.024, 0.0105, 8, 20);
    R.add(xform(bi, { p: [jx, jy - 0.098, jz + 0.008], s: [1, 1, 0.55] }), 'pal', null, { w: pw, col: look === 'blade' ? 0xb9c4b2 : 0xa8d0b4, ol: 0.005 });
    R.add(lathe([[jy - 0.13, 0.004], [jy - 0.14, 0.009], [jy - 0.15, 0.007], [jy - 0.157, 0.008], [jy - 0.23, 0.016], [jy - 0.236, 0.01], [jy - 0.238, 0]], 8, { cx: jx, cz: jz + 0.008 }).translate(0, 0, 0), 'pal', null, { w: pw, col: look === 'qin' ? 0x1a1216 : 0x9b1f24, ol: 0.004 });
  }

  // ---- 手臂：外袖 / 中衣袖 / 护腕 / 手 ----
  for (const s of ['R', 'L']) {
    const sx = s === 'R' ? -1 : 1;
    const sh = J['sh' + s];
    const el = J['el' + s];
    const ha = J['ha' + s];
    const aw = (x, y) => (y > 1.2 ? [[sh, 1]] : y > 1.11 ? blend(sh, el, sst(1.2, 1.11, y)) : [[el, 1]]);
    const rs = L.sleeve;
    // 肩头压低并向颈侧内收，与衣身肩线相接（避免"气球肩"）
    const ci = -sx * 0.03;
    const prof = [...rs.map((r) => [r[0], r[1], r[2], 0, 0]), [-0.18, 0.066, 0.07, 0, 0], [-0.08, 0.064, 0.068, 0, 0], [-0.02, 0.064, 0.066, 0, ci * 0.15], [0.004, 0.059, 0.061, 0, ci * 0.4], [0.016, 0.047, 0.05, 0, ci * 0.72], [0.024, 0.027, 0.03, 0, ci], [0.027, 0, 0, 0, ci]];
    const sl = lathe(
      prof.map((p) => [p[0], p[1], p[2], p[0] < -0.3 ? 0.008 : 0, p[4]]),
      22,
      { band: 1, uTile: 0.5, vLen: 1.5, f: (a, y) => 1 + (y < -0.2 ? 0.05 * Math.sin(a * 5 + y * 9) * sst(-0.2, -0.4, y) : 0) },
    );
    R.add(sl, 'robe', sh, { w: (x, y, z) => aw(x, y), ol: OLC });
    if (L.innerSleeve) {
      const e = L.bracer ? -0.46 : -0.55;
      R.add(lathe([[e, 0.045, 0.047], [e + 0.025, 0.056, 0.058], [-0.36, 0.058, 0.06], [-0.25, 0.055, 0.057]], 16, { band: 1, vLen: 1.5 }), 'inner', sh, { w: (x, y) => aw(x, y), ol: 0.008 });
    }
    if (L.bracer) {
      const [r0, r1, ln] = L.bracer;
      const y0 = -0.535;
      const y1 = y0 + ln;
      R.add(lathe([[y0 - 0.003, r1 - 0.004], [y0, r1], [y0 + 0.012, r1 + 0.002], [y1 - 0.012, r0], [y1, r0 + 0.002], [y1 + 0.004, r0 - 0.006]], 16), 'pal', sh, { w: (x, y) => aw(x, y), col: look === 'blade' ? 0x2a211c : 0x3a2c22, ol: 0.008 });
      for (const t of [0.22, 0.72]) {
        const yy = lerp(y0, y1, t);
        const rr = lerp(r1, r0, t) + 0.003;
        R.add(lathe([[yy - 0.007, rr - 0.001], [yy - 0.005, rr], [yy + 0.005, rr], [yy + 0.007, rr - 0.001]], 16), 'pal', sh, { w: (x, y) => aw(x, y), col: look === 'blade' ? 0x6e6a66 : 0x8c6a3c });
      }
      if (look === 'blade') {
        R.add(xform(new THREE.CylinderGeometry(0.03, 0.034, ln * 0.7, 10, 1, false, -0.9, 1.8), { p: [0, (y0 + y1) / 2, 0], s: [1.45, 1, 1.45] }).rotateY(sx > 0 ? Math.PI / 2 : -Math.PI / 2), 'pal', sh, { w: (x, y) => aw(x, y), col: 0x4f5156, ol: 0.006 });
      }
    }
    // 手
    const kind = s === 'R' ? 'grip' : L.hand;
    let hg = handGeo(kind);
    if (s === 'L') hg = mirrorX(hg);
    R.add(hg, 'skin', ha, { uvc: SKIN_UV, ol: 0.0055 });
    // 肩甲
    if (L.pauldron && s === 'L') {
      const pg = blob((x, y, z) => {
        const yy = Math.max(y, -0.15);
        return [x * 0.098 + 0.012, yy * 0.075 + 0.025, z * 0.092];
      }, 16, 10);
      R.add(pg, 'pal', sh, { col: 0x4a4b50, ol: 0.008 });
      R.add(xform(new THREE.TorusGeometry(0.088, 0.006, 6, 20), { p: [0.012, 0.012, 0], r: [Math.PI / 2, 0, 0], s: [1.1, 1.05, 1] }), 'pal', sh, { col: 0x8a7046 });
      R.add(tube([[0.06, 0.04, 0.07], [0.0, 0.09, 0.085], [-0.12, 0.08, 0.1], [-0.2, 0.0, 0.12]], [0.012, 0.003], 5, { up: V(0, 0, 1) }), 'pal', sh, { col: 0x2e2018 });
    }
  }

  // ---- 腿：裤 / 靴 ----
  for (const s of ['R', 'L']) {
    const hp = J['hip' + s];
    const kn = J['kn' + s];
    const lw = (x, y) => (y > 0.52 ? [[hp, 1]] : y > 0.44 ? blend(hp, kn, sst(0.52, 0.44, y)) : [[kn, 1]]);
    R.add(lathe([[-0.8, 0.052, 0.054, 0.004], [-0.62, 0.062, 0.064, 0.006], [-0.47, 0.07, 0.072, 0.008], [-0.3, 0.082, 0.085, 0.004], [-0.12, 0.088, 0.09], [0.02, 0.084, 0.088], [0.06, 0.05, 0.05], [0.07, 0, 0]], 14), 'pal', hp, { w: (x, y) => lw(x, y), col: L.trousers, ol: 0.01 });
    // 靴（膝骨空间：踝在 -0.42）
    const bc = L.boots;
    const sole = look === 'qin' ? 0xc9a24a : 0xe8e2d4;
    const top = look === 'blade' ? -0.18 : -0.22;
    R.add(lathe([[-0.4, 0.046, 0.05, 0.004], [-0.33, 0.049, 0.053, 0.004], [top + 0.02, 0.055, 0.058, 0.006], [top, 0.058, 0.061, 0.006], [top + 0.006, 0.05, 0.053, 0.006]], 14), 'pal', kn, { col: bc, ol: 0.009 });
    const foot = blob((x, y, z) => {
      const zz = (z + 1) / 2;
      const len = 0.24;
      const pz = -0.055 + zz * len;
      const h = lerp(0.085, 0.034, sst(0.2, 0.95, zz));
      const wd = lerp(0.045, 0.04, zz) * (zz > 0.85 ? 1 - (zz - 0.85) * 2.6 : 1);
      const py = -0.42 - 0.06 + (y + 1) * 0.5 * h + (zz > 0.9 ? (zz - 0.9) * 0.18 : 0);
      return [x * wd, py, pz];
    }, 14, 10);
    R.add(foot, 'pal', kn, { col: bc, ol: 0.009 });
    R.add(lathe([[-0.4809, 0.001], [-0.48, 0.05, 0.13, 0.065], [-0.465, 0.052, 0.132, 0.066], [-0.462, 0.0, 0.0, 0.066]], 14), 'pal', kn, { col: sole });
    if (L.wraps) {
      for (let k = 0; k < 4; k++) {
        const yy = -0.37 + k * 0.045;
        R.add(xform(lathe([[yy - 0.012, 0.056], [yy, 0.06], [yy + 0.012, 0.056]], 12), { r: [0.18, 0, 0], p: [0, 0, 0.006] }), 'pal', kn, { col: 0x8b8272 });
      }
      R.add(lathe([[top - 0.01, 0.06], [top + 0.01, 0.075], [top + 0.035, 0.07], [top + 0.045, 0.06]], 14), 'x', kn, { ol: 0.008, uvc: [0.2, 0.5] });
    }
  }

  // ---- 头颈 ----
  const H = J.head;
  {
    const nk = look === 'qin' ? 0.9 : look === 'blade' ? 1.06 : 1;
    const neck = lathe([[-0.05, 0.057 * nk, 0.053 * nk, -0.008], [0.02, 0.052 * nk, 0.05 * nk, -0.004], [0.075, 0.049 * nk, 0.047 * nk, 0.0], [0.11, 0.043, 0.043, 0.005]], 16, { uv: (i, j, u, s, x, y) => [0.011, lerp(0.53, 0.905, sst(0.0, 0.1, y))] });
    R.add(neck, 'skin', H, {});
  }
  R.add(headGeo(), 'skin', H, { ol: 0.0065 });
  for (const sx of [-1, 1]) R.add(xform(ellip(0, 0, 0, 0.009, 0.024, 0.016, 8, 6), { p: [sx * 0.075, 0.165, -0.004], r: [0, sx * 0.3, 0] }), 'skin', H, { uvc: SKIN_UV, ol: 0.004 });
  const ribbonAnchors = [];
  const crown = new THREE.Object3D();
  crown.position.set(0, 0.42, 0);
  H.add(crown);
  const hs = L.hairStyle;
  // 发
  if (hs === 'scholar') {
    R.add(hairCapGeo(hairLine(0.98, 2.2), (t) => 0.004 + 0.009 * (1 - t * t)), 'hair', H, { ol: 0.007 });
    R.add(ellip(0, 0.292, -0.022, 0.034, 0.03, 0.036), 'hair', H, { ol: 0.006 });
    R.add(lathe([[0.302, 0.0], [0.304, 0.026], [0.318, 0.028], [0.33, 0.022], [0.334, 0]], 12, { cz: -0.02 }), 'pal', H, { col: 0x9ec7a8 });
    R.add(xform(tube([[-0.07, 0, 0], [0.07, 0, 0]], 0.003, 5), { p: [0, 0.318, -0.02] }), 'pal', H, { col: 0xc9a24a });
    // 束发马尾（自斗笠下露出）
    R.add(
      tube([[0, 0.2, -0.085], [0, 0.13, -0.112], [0.004, 0.02, -0.118], [0.01, -0.12, -0.1], [0.012, -0.2, -0.09]], (t) => 0.022 * (1 - t * 0.7), 9, { caps: true, uv: (i, j, u, s) => [u, s * 3] }),
      'hair',
      H,
      { ol: 0.006 },
    );
    R.add(lathe([[0.165, 0.025], [0.17, 0.027], [0.19, 0.027], [0.195, 0.024]], 10, { cz: -0.108 }).rotateX(-0.25), 'pal', H, { col: acc });
  } else if (hs === 'blade') {
    R.add(hairCapGeo(hairLine(0.9, 2.25), (t, ph) => 0.006 + 0.012 * (1 - t * t) + 0.004 * Math.sin(ph * 9) * (1 - t)), 'hair', H, { ol: 0.007 });
    R.add(ellip(0.004, 0.296, -0.03, 0.036, 0.032, 0.038), 'hair', H, { ol: 0.006 });
    R.add(ellip(-0.012, 0.318, -0.04, 0.02, 0.022, 0.02), 'hair', H, { ol: 0.005 });
    R.add(lathe([[0.282, 0.0], [0.284, 0.034], [0.3, 0.036], [0.302, 0]], 12, { cz: -0.03 }), 'pal', H, { col: acc });
    // 抹额
    {
      const pts = [];
      const ups = [];
      for (let j = 0; j <= 30; j++) {
        const ph = -Math.PI + (j / 30) * TAU;
        const th = 0.78 + 0.18 * (1 - Math.cos(ph)) * 0.5;
        pts.push(V(...headPt(th, ph, 0.016)));
        const c = V(...headPt(th, ph, 0.0));
        ups.push(V(c.x, 0, c.z - HC[2]).normalize());
      }
      R.add(tube(pts, [0.013, 0.004], 6, { ups }), 'pal', H, { col: acc, ol: 0.006 });
    }
    // 散发
    for (const [x0, z0, l] of [
      [0.055, 0.07, 0.15],
      [-0.06, 0.065, 0.12],
      [0.03, 0.085, 0.07],
    ])
      R.add(tube([[x0, 0.245, z0], [x0 * 1.25, 0.2, z0 + 0.016], [x0 * 1.35, 0.245 - l, z0 + 0.012]], (t) => [0.009 * (1 - t * 0.8), 0.003], 5, { caps: true, up: V(0, 0, 1) }), 'hair', H, { ol: 0.004 });
    const a = new THREE.Object3D();
    a.position.set(0, 0.24, -0.1);
    H.add(a);
    ribbonAnchors.push({ obj: a, n: 8, len: 0.7, w: 0.022, color: st.accent ?? acc });
  } else if (hs === 'long') {
    R.add(hairCapGeo(hairLine(0.92, 2.15), (t) => 0.005 + 0.012 * (1 - t * t)), 'hair', H, { ol: 0.007 });
    R.add(ellip(0, 0.282, -0.05, 0.04, 0.034, 0.034), 'hair', H, { ol: 0.006 });
    R.add(xform(new THREE.TorusGeometry(0.03, 0.012, 8, 18), { p: [0, 0.285, -0.072], r: [0.4, 0, 0] }), 'hair', H, { ol: 0.005 });
    // 发簪（金，垂珠）
    R.add(tube([[-0.11, 0.33, -0.06], [0.07, 0.268, -0.05]], (t) => 0.0035 - t * 0.0012, 5, { caps: true }), 'pal', H, { col: 0xd4b25a });
    R.add(ellip(-0.112, 0.332, -0.06, 0.009, 0.009, 0.009, 8, 6), 'pal', H, { col: 0xb3172a });
    R.add(tube([[-0.11, 0.33, -0.06], [-0.115, 0.27, -0.06], [-0.116, 0.24, -0.06]], 0.0012, 4), 'pal', H, { col: 0xd4b25a });
    R.add(ellip(-0.116, 0.235, -0.06, 0.006, 0.008, 0.006, 8, 6), 'pal', H, { col: 0xe8e2d4 });
    // 鬓发两缕垂胸
    for (const sx of [-1, 1])
      R.add(
        tube([[sx * 0.062, 0.25, 0.055], [sx * 0.08, 0.17, 0.065], [sx * 0.078, 0.08, 0.05], [sx * 0.085, -0.02, 0.07], [sx * 0.095, -0.14, 0.1]], (t) => [0.013 * (1 - t * 0.55), 0.0045], 6, { caps: true, ups: [V(sx, 0, 0.3), V(sx, 0, 0.3), V(sx, 0, 0.3), V(sx * 0.3, 0.2, 1), V(sx * 0.2, 0.3, 1)], uv: (i, j, u, s) => [u, s * 3] }),
        'hair',
        H,
        { ol: 0.005 },
      );
    // 长发披背（上段随头，下段随胸）
    {
      const rings = [];
      const ys = [0.25, 0.18, 0.11, 0.05, -0.02, -0.1, -0.2, -0.32, -0.45, -0.56];
      for (const y of ys) {
        const t = (0.25 - y) / 0.81;
        const r = y > 0.08 ? 0.106 : y > -0.04 ? lerp(0.075, 0.106, (y + 0.04) / 0.12) : lerp(0.15, 0.1, sst(-0.04, -0.56, y));
        const cz = y > 0.08 ? -0.004 : y > -0.04 ? -0.04 : lerp(-0.035, -0.07, sst(-0.04, -0.56, y));
        const span = y > 0.08 ? 1.3 : lerp(1.15, 0.65, sst(-0.04, -0.56, y));
        rings.push(ell(14, HC[1] - 0.168 + y + 0.168 * 0, r * (y > 0.08 ? 0.82 : 1), r * (y > 0.08 ? 0.97 : 0.62), { a0: Math.PI - span, a1: Math.PI + span, open: true, cz: cz + (y > 0.08 ? 0.005 : 0), f: (a) => 1 + 0.03 * Math.sin(a * 11 + t * 4) }));
      }
      const g = loft(rings, { closed: false, uv: (i, j, u, s) => [u * 2, s * 1.5] });
      const yAbs = (y) => y;
      void yAbs;
      R.add(g, 'hair', H, {
        w: (x, y) => (y > 1.57 ? [[J.head, 1]] : blend(J.head, J.chest, sst(1.57, 1.42, y))),
        ol: 0.006,
      });
    }
  }
  // 长须（顾长歌）
  if (st.beard) {
    const bd = (x, l, w) => tube([[x, 0.083, 0.098], [x * 1.25, 0.045, 0.118], [x * 1.1, 0.045 - l * 0.55, 0.112], [x * 0.5, 0.045 - l, 0.1]], (t) => [w * (1 - t * 0.85), 0.007 * (1 - t * 0.6)], 6, { caps: true, up: V(0, 0, 1) });
    R.add(merge([bd(0, 0.24, 0.026), bd(-0.026, 0.2, 0.02), bd(0.026, 0.2, 0.02), ...[-1, 1].map((s) => tube([[s * 0.006, 0.122, 0.112], [s * 0.032, 0.114, 0.108], [s * 0.046, 0.07, 0.1]], (t) => [0.008 * (1 - t * 0.7), 0.004], 5, { caps: true, up: V(0, 0, 1) }))]), 'hair', H, { ol: 0.004 });
  }
  // 帽
  if (st.hat === 'douli' || (look === 'scholar' && st.hat !== 'none')) {
    mats.x = charMat({ map: strawTex(), ds: true, back: 0.62, rim: 0.15 });
    const prof = [[0.4, 0.0], [0.398, 0.01], [0.39, 0.018], [0.378, 0.022], [0.37, 0.04], [0.34, 0.11], [0.3, 0.19], [0.262, 0.262], [0.245, 0.296], [0.236, 0.306], [0.226, 0.308]];
    const g = lathe(prof.map(([y, r]) => [y - 0.02, r, r, 0.004]), 36, { v: (i) => i / (prof.length - 1) });
    R.add(g, 'x', H, { ol: 0.009 });
    const veilM = charMat({ color: 0x15171a, transparent: true, opacity: 0.6, depthWrite: false, ds: true, back: 0.9, rim: 0 });
    mats.veil = veilM;
    const vr = [];
    for (const [y, r] of [
      [0.21, 0.296],
      [0.15, 0.3],
      [0.09, 0.303],
    ])
      vr.push(ell(40, y, r, r, { a0: 0.85, a1: TAU - 0.85, open: true, cz: 0.004, f: (a) => 1 + 0.022 * Math.sin(a * 13) * (0.21 - y) * 8, fy: (a) => (y < 0.12 ? 0.012 * Math.sin(a * 7) : 0) }));
    R.add(loft(vr, { closed: false }), 'veil', H, {});
  }
  // 毛领 / 围巾
  if (st.fur || look === 'blade') {
    mats.x = mats.x || charMat({ map: furTex(0x857c70), rim: 0.3 });
    const pts = [];
    const n = 28;
    for (let j = 0; j <= n; j++) {
      const a = -Math.PI + (j / n) * TAU;
      pts.push([Math.sin(a) * 0.15, 0.172 + 0.012 * Math.cos(a), -0.008 + Math.cos(a) * 0.118]);
    }
    const R2 = rng(5);
    const lump = [];
    for (let j = 0; j <= n; j++) lump.push(0.85 + R2() * 0.3);
    lump[n] = lump[0];
    const fg = tube(pts, (t) => 0.056 * lump[Math.round(t * n)], 12, { uv: (i, j, u, s) => [s * 4, u], up: V(0, 1, 0) });
    R.add(fg, 'x', J.chest, { ol: 0.01 });
    const tufts = [];
    for (let k = 0; k < 34; k++) {
      const a = -Math.PI + (k / 34) * TAU + R2() * 0.1;
      const c = V(Math.sin(a) * 0.17, 0.15, -0.008 + Math.cos(a) * 0.135);
      const d = V(Math.sin(a), -0.9 - R2() * 0.5, Math.cos(a)).normalize();
      const cg = new THREE.ConeGeometry(0.02 + R2() * 0.01, 0.07 + R2() * 0.04, 5);
      cg.translate(0, 0.04, 0);
      cg.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), d));
      cg.translate(c.x, c.y, c.z);
      tufts.push(prep(cg));
    }
    const tg = merge(tufts);
    setUV(tg, 0.5, 0.5);
    R.add(tg, 'x', J.chest, { ol: 0.007 });
    // 围巾
    R.add(tube(ell(20, 0.205, 0.072, 0.07, { cz: 0.004 }).concat([ell(20, 0.205, 0.072, 0.07, { cz: 0.004 })[0]]), 0.024, 8), 'pal', J.chest, { col: st.ribbonColor ?? 0xb52f26, ol: 0.007 });
  }
  // 琴
  if (st.qin) {
    mats.x = mats.x || charMat({ map: qinTex(), rim: 0.2 });
    const qg = qinGeo();
    xform(qg, { p: [0.0, 0.0, -0.215], r: [0.06, 0, 0.62] });
    R.add(qg, 'x', J.chest, { ol: 0.008 });
    // 背带
    const S = [];
    for (const [x, y] of [
      [-0.16, 0.16],
      [-0.1, 0.12],
      [-0.03, 0.05],
      [0.05, -0.04],
      [0.12, -0.12],
      [0.155, -0.18],
    ])
      S.push(surfPt(IN, 1.28 + y, x, 0.03));
    R.add(tube(S.map((s) => s.p.clone().sub(V(0, 1.28, 0))), [0.014, 0.003], 5, { ups: S.map((s) => s.n) }), 'pal', J.chest, { col: 0x3a1a1c, ol: 0.005 });
  }
  if (!mats.x) mats.x = charMat({ map: furTex(0x857c70) });

  // ---- 飘带锚点 ----
  if (st.ribbon === 'sash') {
    for (const x of [-0.05, 0.05]) {
      const a = new THREE.Object3D();
      a.position.set(x, 0.09, -0.135);
      J.spine.add(a);
      ribbonAnchors.push({ obj: a, n: 9, len: 0.95, w: 0.04, color: st.ribbonColor });
    }
  } else if (st.ribbon === 'scarf') {
    const a = new THREE.Object3D();
    a.position.set(0.05, 0.2, -0.07);
    J.chest.add(a);
    ribbonAnchors.push({ obj: a, n: 12, len: 1.5, w: 0.075, color: st.ribbonColor });
  } else if (st.ribbon === 'pibo') {
    for (const x of [-0.21, 0.21]) {
      const a = new THREE.Object3D();
      a.position.set(x, 0.16, -0.05);
      J.chest.add(a);
      ribbonAnchors.push({ obj: a, n: 14, len: 1.9, w: 0.07, color: st.ribbonColor, opacity: 0.85 });
    }
  }

  const { meshes } = R.finish(mats);
  void meshes;

  // ---- 兵器 ----
  const metal = new THREE.MeshStandardMaterial({ color: 0xdfe5ea, metalness: 0.9, roughness: 0.26, vertexColors: true, emissive: 0x000000 });
  const bronze = new THREE.MeshStandardMaterial({ color: look === 'blade' ? 0x6d6a66 : 0xb08c4a, metalness: 0.85, roughness: 0.36 });
  const hilt = charMat({ map: wrapTex(look === 'blade' ? 0x2a1f18 : 0x1c2430, look === 'blade' ? 0x5b4a36 : 0x7a6038), rim: 0.1 });
  let w;
  if (st.weapon === 'dao') w = makeDao(metal, hilt, bronze, 1.0, { broken: true, outline: 0.006, tassel: acc });
  else w = makeJian(metal, hilt, bronze, look === 'qin' ? 0.88 : 0.86, { outline: 0.006, tassel: look === 'qin' ? 0x1a1216 : st.accent ?? 0x8b1e1e, width: look === 'qin' ? 0.019 : 0.021 });
  w.group.rotation.x = Math.PI - WT;
  w.group.position.copy(GF).addScaledVector(GD, -w.gripC);
  J.haR.add(w.group);

  if (st.scale) root.scale.setScalar(st.scale);
  const flashMats = [mats.robe, mats.inner, mats.skin, mats.hair, mats.pal, mats.x];
  const M = { robe: mats.robe, robeD: mats.robe, inner: mats.inner, skin: mats.skin, dark: mats.pal, acc: mats.pal, hair: mats.hair, metal };
  const model = { root, J, M, flashMats, bladeMat: w.blade.material, tip: w.tip, base: w.base, crown, ribbonAnchors, scale: st.scale || 1, look };
  model.drape = () => drape(J);
  model.update = (dt, speed) => dyn(model, dt, speed);
  drape(J);
  return model;
}
function rgb2hex(c) {
  return ((c[0] | 0) << 16) | ((c[1] | 0) << 8) | (c[2] | 0);
}
function mulHex(h, k) {
  return rgb2hex(mul(rgb(h), k));
}

function qinTex() {
  const [c, x] = mkCanvas(128, 512);
  const g = x.createLinearGradient(0, 0, 128, 0);
  g.addColorStop(0, '#1a0e0a');
  g.addColorStop(0.5, '#2e1a12');
  g.addColorStop(1, '#1a0e0a');
  x.fillStyle = g;
  x.fillRect(0, 0, 128, 512);
  const R = rng(9);
  for (let i = 0; i < 300; i++) {
    x.fillStyle = `rgba(${R() < 0.5 ? '120,70,40' : '0,0,0'},${0.1 + R() * 0.15})`;
    x.fillRect(R() * 128, R() * 512, 1, 6 + R() * 20);
  }
  // 断纹
  x.strokeStyle = 'rgba(0,0,0,0.4)';
  for (let i = 0; i < 40; i++) {
    const y = R() * 512;
    x.beginPath();
    x.moveTo(10 + R() * 30, y);
    x.lineTo(60 + R() * 60, y + (R() - 0.5) * 3);
    x.stroke();
  }
  // 琴弦
  for (let k = 0; k < 7; k++) {
    const px = 28 + k * 12;
    x.fillStyle = 'rgba(236,222,180,0.85)';
    x.fillRect(px, 20, 1.4, 472);
  }
  // 徽
  for (let k = 0; k < 13; k++) {
    const y = 60 + (k / 12) * 360;
    x.fillStyle = '#efe6cf';
    x.beginPath();
    x.arc(20, y, k === 6 ? 3.2 : 2.3, 0, TAU);
    x.fill();
  }
  // 岳山 / 龙龈
  x.fillStyle = '#0c0705';
  x.fillRect(16, 14, 96, 8);
  x.fillRect(22, 488, 84, 8);
  return canvasTex(c, false);
}
function qinGeo() {
  // 仲尼式：平面轮廓（腰部内收）+ 拱面
  const len = 1.18;
  const s = new THREE.Shape();
  const hw = (t) => (t < 0.1 ? 0.092 : t < 0.55 ? 0.098 : t < 0.62 ? 0.08 : t < 0.75 ? 0.085 : t < 0.8 ? 0.07 : 0.074) * (1 - t * 0.18);
  const pts = [];
  for (let i = 0; i <= 40; i++) pts.push([hw(i / 40), (i / 40) * len - len / 2]);
  s.moveTo(-pts[0][0], pts[0][1]);
  for (const p of pts) s.lineTo(p[0], p[1]);
  for (let i = pts.length - 1; i >= 0; i--) s.lineTo(-pts[i][0], pts[i][1]);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.03, bevelEnabled: true, bevelThickness: 0.012, bevelSize: 0.008, bevelSegments: 2, curveSegments: 4 });
  const p = g.attributes.position;
  const uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const y = p.getY(i);
    const z = p.getZ(i);
    const arch = z > 0.02 ? 0.018 * (1 - (x / 0.1) ** 2) : 0;
    p.setZ(i, z + arch);
    uv.setXY(i, 0.5 + x / 0.24, 0.5 + y / len);
  }
  g.computeVertexNormals();
  return g;
}

// ---------- 衣摆随腿 ----------
function drape(J) {
  const P = J.panels;
  if (!P) return;
  const hr = J.hipR.rotation.x;
  const hl = J.hipL.rotation.x;
  const fR = Math.min(0, hr);
  const fL = Math.min(0, hl);
  const bR = Math.max(0, hr);
  const bL = Math.max(0, hl);
  const k = 0.82;
  P[2].rotation.x = fR * k + bR * 0.2; // 右前
  P[3].rotation.x = fL * k + bL * 0.2; // 左前
  P[0].rotation.x = bR * 0.7 + fR * 0.22; // 右后
  P[5].rotation.x = bL * 0.7 + fL * 0.22; // 左后
  P[1].rotation.x = (fR * 0.5 + bR * 0.45) * 1;
  P[4].rotation.x = (fL * 0.5 + bL * 0.45) * 1;
  const spread = Math.abs(hr - hl);
  P[1].rotation.z = -spread * 0.1;
  P[4].rotation.z = spread * 0.1;
  P[2].rotation.z = -Math.max(0, -fR) * 0.12;
  P[3].rotation.z = Math.max(0, -fL) * 0.12;
}
// ---------- 二级动态（衣摆惯性） ----------
const _dv = V();
const _dv2 = V();
function dyn(model, dt, speed) {
  if (!dt) return;
  const J = model.J;
  const s = (model._dyn ||= { p: V(), v: V(), x: 0, vx: 0, z: 0, vz: 0, ok: false });
  const pos = model.root.getWorldPosition(_dv);
  if (!s.ok) {
    s.p.copy(pos);
    s.ok = true;
  }
  const h = Math.min(dt, 0.05);
  const vel = _dv2.subVectors(pos, s.p).multiplyScalar(1 / Math.max(h, 1e-3));
  s.p.copy(pos);
  const yaw = model.root.rotation.y;
  const fwd = Math.sin(yaw) * vel.x + Math.cos(yaw) * vel.z;
  const side = Math.cos(yaw) * vel.x - Math.sin(yaw) * vel.z;
  const tx = Math.max(-0.32, Math.min(0.32, fwd * 0.06));
  const tz = Math.max(-0.26, Math.min(0.26, -side * 0.05));
  s.vx += ((tx - s.x) * 60 - s.vx * 7) * h;
  s.vz += ((tz - s.z) * 60 - s.vz * 7) * h;
  s.x += s.vx * h;
  s.z += s.vz * h;
  // 外部（game.js）每帧会重置 skirt 旋转；若未重置（如标题场景），先撤去上一帧叠加量，避免累积
  const r = J.skirt.rotation;
  if (s.sx !== undefined && r.x === s.sx && r.z === s.sz) {
    r.x -= s.ax;
    r.z -= s.az;
  }
  r.x += s.x;
  r.z += s.z;
  s.ax = s.x;
  s.az = s.z;
  s.sx = r.x;
  s.sz = r.z;
  void speed;
}

// ---------- 木人桩 ----------
function buildDummy(st) {
  const root = new THREE.Group();
  const R = new Rig(root);
  const J = skeleton(R);
  const wood = charMat({ map: woodTex(st.robe ?? 0x8a6440, 41), rim: 0.15 });
  const mats = { wood, pal: charMat({ rim: 0.15 }), skin: charMat({ map: dummyFaceTex(st.robe ?? 0x8a6440), rim: 0.15 }) };
  const iron = 0x34302c;
  const rope = 0xb59a6a;
  const red = 0x9b2424;
  const OL = 0.012;
  // 底座
  for (const r of [0, Math.PI / 2]) R.add(xform(new THREE.BoxGeometry(0.95, 0.1, 0.14, 4, 1, 1), { p: [0, 0.05, 0], r: [0, r + 0.4, 0] }), 'wood', J.base, { ol: OL });
  R.add(lathe([[0.0, 0.14], [0.1, 0.14], [0.13, 0.1], [0.14, 0]], 14), 'wood', J.base, { ol: OL });
  // 立柱（随躯干摆动，下端为摆动支点）
  R.add(lathe([[-0.99, 0.072], [-0.6, 0.07], [-0.1, 0.068]], 12, { uv: (i, j, u, s) => [u, s * 0.7] }), 'wood', J.hips, { ol: OL });
  // 躯干原木
  const trunk = [[0.86, 0.0], [0.865, 0.1], [0.88, 0.128], [0.95, 0.136], [1.1, 0.134], [1.25, 0.13], [1.38, 0.127], [1.44, 0.118], [1.475, 0.09], [1.49, 0.05], [1.493, 0]];
  R.add(lathe(trunk.map(([y, r]) => [y, r, r * 0.92]), 20, { uv: (i, j, u, s) => [u * 2, s * 0.8] }), 'wood', null, { w: (x, y) => torsoW(J, y), ol: OL });
  for (const y of [0.92, 1.4])
    R.add(lathe([[y - 0.018, 0.136], [y - 0.014, 0.142], [y + 0.014, 0.142], [y + 0.018, 0.136]].map(([yy, r]) => [yy, r * (y > 1 ? 0.95 : 1.02), r * 0.92 * (y > 1 ? 0.95 : 1.02)]), 20), 'pal', null, { w: (x, yy) => torsoW(J, yy), col: iron, ol: 0.006 });
  // 胸前靶心
  for (const [r0, r1, c] of [
    [0.05, 0.068, red],
    [0.0, 0.022, red],
  ]) {
    const rg = new THREE.RingGeometry(r0, r1, 24);
    R.add(xform(rg, { p: [0, 1.27, 0.124] }), 'pal', null, { w: (x, y) => torsoW(J, y), col: c });
  }
  // 红布腰带
  R.add(lathe([[1.0, 0.139, 0.128], [1.005, 0.145, 0.134], [1.055, 0.145, 0.134], [1.06, 0.139, 0.128]], 20), 'pal', null, { w: (x, y) => torsoW(J, y), col: red, ol: 0.006 });
  R.add(tube([[0.07, 1.03, 0.12], [0.09, 0.95, 0.13], [0.1, 0.86, 0.12]], (t) => [0.02, 0.003], 5, { up: V(0, 0, 1) }), 'pal', null, { w: () => [[J.hips, 1]], col: red });
  // 肩横木
  R.add(xform(new THREE.CylinderGeometry(0.036, 0.036, 0.36, 10), { p: [0, 0.16, 0], r: [0, 0, Math.PI / 2] }), 'wood', J.chest, { ol: OL });
  // 头
  R.add(
    lathe([[-0.06, 0.05], [0.0, 0.055], [0.04, 0.08], [0.12, 0.085], [0.2, 0.08], [0.235, 0.06], [0.252, 0.03], [0.256, 0]], 18, {
      uv: (i, j, u, s, x, y) => {
        const ph = -Math.PI + u * TAU;
        const c = Math.cos(ph);
        const uu = c < 0 ? 0.5 + Math.sign(ph || 1) * lerp(Math.abs(x) / 0.2, 0.48, Math.min(1, -c * 3)) : 0.5 + x / 0.2;
        return [uu, (y + 0.02) / 0.3];
      },
    }),
    'skin',
    J.head,
    { ol: OL },
  );
  // 手臂（球铰 + 木杆）
  for (const s of ['R', 'L']) {
    const sh = J['sh' + s];
    const el = J['el' + s];
    const ha = J['ha' + s];
    R.add(ellip(0, 0, 0, 0.048, 0.048, 0.048), 'wood', sh, { ol: OL });
    R.add(lathe([[-0.27, 0.024], [-0.03, 0.028]], 10), 'wood', sh, { ol: OL });
    R.add(ellip(0, 0, 0, 0.036, 0.036, 0.036), 'wood', el, { ol: OL });
    R.add(lathe([[-0.23, 0.022], [-0.02, 0.026]], 10), 'wood', el, { ol: OL });
    for (const y of [-0.08, -0.12, -0.16]) R.add(lathe([[y - 0.008, 0.027], [y, 0.03], [y + 0.008, 0.027]], 10), 'pal', el, { col: rope });
    R.add(lathe([[-0.014, 0.031], [0.014, 0.031]], 10).translate(0, 0, 0), 'pal', el, { col: iron });
    let hg = handGeo(s === 'R' ? 'grip' : 'fist');
    if (s === 'L') hg = mirrorX(hg);
    setUV(hg, 0.3, 0.3);
    R.add(hg, 'wood', ha, { ol: 0.006 });
  }
  // 桩腿（右）
  R.add(ellip(0, 0, 0, 0.045, 0.045, 0.045), 'wood', J.hipR, { ol: OL });
  R.add(lathe([[-0.44, 0.03], [-0.02, 0.036]], 10), 'wood', J.hipR, { ol: OL });
  R.add(ellip(0, 0, 0, 0.04, 0.04, 0.04), 'wood', J.knR, { ol: OL });
  R.add(lathe([[-0.4, 0.028], [-0.02, 0.032]], 10), 'wood', J.knR, { ol: OL });
  R.add(xform(new THREE.BoxGeometry(0.08, 0.05, 0.17, 2, 1, 2), { p: [0, -0.43, 0.04] }), 'wood', J.knR, { ol: OL });
  R.finish(mats);
  const w = makeJian(charMat({ map: woodTex(0x9a7448, 77), rim: 0.15 }), charMat({ color: 0x3a2818 }), charMat({ color: 0x5a3c22 }), 0.8, { outline: 0.006, width: 0.024 });
  w.group.rotation.x = Math.PI - WT;
  w.group.position.copy(GF).addScaledVector(GD, -w.gripC);
  J.haR.add(w.group);
  if (st.scale) root.scale.setScalar(st.scale);
  const crown = new THREE.Object3D();
  crown.position.set(0, 0.32, 0);
  J.head.add(crown);
  const flashMats = [mats.wood, mats.pal, mats.skin];
  const model = { root, J, M: { robe: wood, robeD: wood, inner: wood, skin: mats.skin, dark: mats.pal, acc: mats.pal }, flashMats, bladeMat: w.blade.material, tip: w.tip, base: w.base, crown, ribbonAnchors: [], scale: st.scale || 1, rock: true, look: 'dummy' };
  model.drape = () => {};
  model.update = () => {};
  return model;
}
function dummyFaceTex(col) {
  const t = woodTex(col, 43);
  const c = t.image;
  const x = c.getContext('2d');
  // 头部贴图沿用木纹，正面以墨笔画出怒目
  const W = c.width;
  const H = c.height;
  const Y = (y) => H - ((y + 0.02) / 0.3) * H;
  const X = (xx) => W / 2 + (xx / 0.2) * W;
  x.strokeStyle = 'rgba(20,12,8,0.9)';
  x.lineCap = 'round';
  for (const s of [-1, 1]) {
    x.lineWidth = 9;
    x.beginPath();
    x.moveTo(X(s * 0.012), Y(0.15));
    x.lineTo(X(s * 0.052), Y(0.165));
    x.stroke();
    x.lineWidth = 6;
    x.beginPath();
    x.ellipse(X(s * 0.032), Y(0.128), 11, 5, 0, 0, TAU);
    x.stroke();
    x.fillStyle = 'rgba(20,12,8,0.9)';
    x.beginPath();
    x.arc(X(s * 0.032), Y(0.128), 3.5, 0, TAU);
    x.fill();
  }
  x.lineWidth = 5;
  x.beginPath();
  x.moveTo(X(-0.025), Y(0.072));
  x.quadraticCurveTo(X(0), Y(0.064), X(0.025), Y(0.072));
  x.stroke();
  x.fillStyle = 'rgba(155,36,36,0.85)';
  x.beginPath();
  x.arc(X(0), Y(0.2), 6, 0, TAU);
  x.fill();
  t.needsUpdate = true;
  return t;
}

// ---------- 姿势 ----------
const JN = ['spine', 'chest', 'head', 'shR', 'elR', 'haR', 'shL', 'elL', 'haL', 'hipR', 'knR', 'hipL', 'knL'];
function arm(x, y, z, bend = 0.25) {
  const v = new THREE.Vector3(x, y, z).normalize();
  const phi = Math.asin(THREE.MathUtils.clamp(v.x, -1, 1));
  let th = Math.atan2(-v.z, -v.y);
  if (th > 1.6) th -= Math.PI * 2;
  return { sh: [th, 0, phi], el: [-bend, 0, 0], ha: [bend, 0, 0] };
}
function mk(o) {
  const p = { hy: o.hy || 0, hz: o.hz || 0, ry: o.ry || 0 };
  p.spine = o.sp || [0, 0, 0];
  p.chest = o.ch || [0, 0, 0];
  p.head = o.hd || [0, 0, 0];
  const R = arm(...(o.R || [-0.2, -1, 0.1]));
  const L = arm(...(o.L || [0.2, -1, 0.1]));
  p.shR = R.sh;
  p.elR = R.el;
  p.haR = o.hR || R.ha;
  p.shL = L.sh;
  p.elL = L.el;
  p.haL = o.hL || L.ha;
  const lg = o.lg || [-0.45, 0.5, 0.3, 0.35];
  p.hipR = [lg[0], 0, lg[4] || 0];
  p.knR = [lg[1], 0, 0];
  p.hipL = [lg[2], 0, lg[5] || 0];
  p.knL = [lg[3], 0, 0];
  return p;
}
const CROUCH = [-1.25, 1.9, -0.35, 1.75];
const LUNGE = [-1.0, 1.0, 0.55, 0.15];
export const POSES = {
  idle: mk({ R: [-0.25, -1, 0.3, 0.3], L: [0.3, -1, -0.15, 0.4], sp: [0.04, -0.15, 0], hd: [0, 0.15, 0], lg: [-0.15, 0.2, 0.15, 0.15], hy: -0.01 }),
  guard: mk({ R: [-0.2, -0.05, 1, 0.35], L: [0.45, -0.55, -0.5, 0.8], sp: [0.08, -0.45, 0], ch: [0, -0.15, 0], hd: [0, 0.55, 0], hy: -0.08 }),
  windR: mk({ R: [-0.5, 0.75, -0.45, 0.2], L: [0.5, -0.3, 0.45, 0.6], sp: [-0.1, -0.75, 0], ch: [-0.1, -0.2, 0], hd: [0, 0.8, 0], hy: -0.06 }),
  slashR: mk({ R: [0.65, -0.55, 0.55, 0.1], L: [0.55, -0.5, -0.5, 0.6], sp: [0.25, 0.55, 0], ch: [0.1, 0.2, 0], hd: [0, -0.5, 0], lg: LUNGE, hz: 0.25, hy: -0.15 }),
  windL: mk({ R: [0.75, 0.45, -0.1, 0.3], L: [0.2, -0.6, -0.6, 0.8], sp: [-0.05, 0.75, 0], ch: [0, 0.25, 0], hd: [0, -0.7, 0], hy: -0.06 }),
  slashL: mk({ R: [-0.8, -0.4, 0.45, 0.1], L: [0.6, -0.4, 0.3, 0.5], sp: [0.25, -0.75, 0], ch: [0.1, -0.25, 0], hd: [0, 0.7, 0], lg: LUNGE, hz: 0.25, hy: -0.15 }),
  windO: mk({ R: [-0.15, 1, -0.4, 0.3], L: [0.15, 1, -0.3, 0.3], sp: [-0.3, -0.1, 0], ch: [-0.15, 0, 0], hd: [-0.1, 0, 0], hy: 0 }),
  chop: mk({ R: [0, -0.55, 1, 0.05], L: [0.1, -0.6, 0.9, 0.2], sp: [0.45, -0.1, 0], ch: [0.2, 0, 0], hd: [-0.3, 0, 0], lg: [-0.8, 0.8, 0.5, 0.2], hz: 0.3, hy: -0.22 }),
  windT: mk({ R: [-0.25, 0.05, 1, 1.1], L: [0.5, -0.2, 0.6, 0.6], sp: [-0.25, -0.9, 0], ch: [-0.1, -0.2, 0], hd: [0, 1.0, 0], lg: [0.3, 0.5, -0.5, 0.6], hz: -0.25, hy: -0.18 }),
  thrust: mk({ R: [-0.05, 0.02, 1, 0], L: [0.5, -0.1, -0.8, 0.2], sp: [0.35, -0.5, 0], ch: [0.1, -0.2, 0], hd: [-0.2, 0.6, 0], lg: [-1.1, 1.1, 0.6, 0.1], hz: 0.45, hy: -0.3 }),
  windS: mk({ R: [-0.95, -0.25, 0.15, 0.1], L: [0.5, -0.4, 0.6, 0.5], sp: [0.35, -0.8, 0], ch: [0, -0.2, 0], hd: [-0.2, 0.9, 0], lg: CROUCH, hy: -0.45 }),
  sweep: mk({ R: [0.9, -0.3, 0.35, 0.05], L: [-0.2, -0.4, -0.8, 0.4], sp: [0.35, 0.8, 0], ch: [0, 0.25, 0], hd: [-0.2, -0.9, 0], lg: CROUCH, hy: -0.48 }),
  windThrow: mk({ R: [-0.3, -0.9, 0.2, 0.3], L: [0.45, 0.55, -0.7, 0.6], sp: [-0.05, 0.6, 0], ch: [0, 0.2, 0], hd: [0, -0.7, 0] }),
  throw: mk({ R: [-0.4, -0.6, -0.6, 0.3], L: [0.05, 0.15, 1, 0.05], sp: [0.15, -0.4, 0], ch: [0.1, -0.15, 0], hd: [0, 0.5, 0], hz: 0.15, lg: LUNGE }),
  windCast: mk({ R: [-0.35, 0.9, 0.2, 0.4], L: [0.35, 0.9, 0.2, 0.4], sp: [-0.2, 0, 0], ch: [-0.15, 0, 0], hd: [-0.15, 0, 0] }),
  cast: mk({ R: [-0.25, -0.25, 1, 0.1], L: [0.25, -0.25, 1, 0.1], sp: [0.25, 0, 0], ch: [0.1, 0, 0], hd: [0.1, 0, 0], hz: 0.15, hy: -0.08 }),
  stagger: mk({ R: [-0.15, -1, 0.35, 0.2], L: [0.35, -0.8, 0.4, 0.5], sp: [0.55, 0, 0], ch: [0.3, 0, 0], hd: [0.5, 0, 0], lg: [0.15, 1.5, -1.35, 1.4], hy: -0.45 }),
  down: mk({ R: [-0.6, -0.6, -0.4, 0.2], L: [0.6, -0.6, -0.4, 0.2], sp: [-0.6, 0, 0], ch: [-0.3, 0, 0], hd: [-0.3, 0, 0], lg: [-1.4, 1.6, -1.2, 1.5], hy: -0.55 }),
  roar: mk({ R: [-0.7, 0.4, 0.2, 0.2], L: [0.7, 0.4, 0.2, 0.2], sp: [-0.35, 0, 0], ch: [-0.25, 0, 0], hd: [-0.4, 0, 0], lg: [-0.4, 0.4, 0.4, 0.2], hy: -0.05 }),
};

export function lerpPose(a, b, t, out = {}) {
  for (const n of JN) {
    const x = a[n];
    const y = b[n];
    out[n] = [lerp(x[0], y[0], t), lerp(x[1], y[1], t), lerp(x[2], y[2], t)];
  }
  out.hy = lerp(a.hy, b.hy, t);
  out.hz = lerp(a.hz, b.hz, t);
  return out;
}

export function applyPose(model, p, k) {
  const J = model.J;
  for (const n of JN) {
    const j = J[n].rotation;
    const e = p[n];
    j.x += (e[0] - j.x) * k;
    j.y += (e[1] - j.y) * k;
    j.z += (e[2] - j.z) * k;
  }
  const h = J.hips.position;
  if (model.rock) {
    // 木人桩：底座为支点前后摇摆，不平移
    const a0 = J.hips.rotation.x;
    const a = a0 + (p.hz * 0.45 - p.hy * 0.05 - a0) * k;
    const ht = 0.98 + p.hy * 0.12;
    J.hips.rotation.x = a;
    h.y = ht * Math.cos(a);
    h.z = ht * Math.sin(a);
  } else {
    h.y += (0.98 + p.hy - h.y) * k;
    h.z += (p.hz - h.z) * k;
  }
  if (model.drape) model.drape();
}

// ---------- 第一人称持剑 ----------
const _va = V();
const _vb = V();
const _vq = new THREE.Quaternion();
const UPV = V(0, 1, 0);
function aimAt(pivot, target) {
  target.getWorldPosition(_va);
  pivot.getWorldPosition(_vb);
  _va.sub(_vb);
  if (_va.lengthSq() < 1e-8) return;
  _va.normalize();
  pivot.parent.getWorldQuaternion(_vq).invert();
  _va.applyQuaternion(_vq);
  pivot.quaternion.setFromUnitVectors(UPV, _va);
  pivot.updateMatrixWorld(true);
}
const VMC = { robe: 0x33506a, inner: 0xe9e3d3, band: 0x1b2836, motif: 0xd9c08a, line: 0xc4a256, skin: 0xe0bf9e, leather: 0x3a2b22, strap: 0x8c6a3c };
function vmSleeveGeo() {
  const zs = [0.89, 0.86, 0.82, 0.74, 0.64, 0.52, 0.4, 0.28, 0.16, 0.04, -0.05];
  const N = 28;
  const rings = zs.map((z) => {
    const r = 0.06 + 0.036 * sst(0.25, 0.86, z);
    const out = [];
    for (let j = 0; j < N; j++) {
      const a = -Math.PI + (j / N) * TAU;
      const fold = 1 + 0.07 * Math.sin(a * 3 + z * 6) * sst(0.0, 0.6, z) + 0.035 * Math.sin(a * 6 - z * 11) + 0.025 * Math.sin(z * 34) * sst(0.1, 0.5, z) * sst(0.75, 0.5, z);
      let y = Math.cos(a) * r * fold * 1.06;
      if (Math.cos(a) < 0) y -= 0.026 * -Math.cos(a) * sst(0.35, 0.86, z);
      out.push([Math.sin(a) * r * fold, y, z]);
    }
    return out;
  });
  return loft(rings, { band: 1, uRep: 1, vLen: 1.2 });
}
function vmBracer(mats) {
  const g = new THREE.Group();
  const bg = lathe([[-0.004, 0.03], [0.0, 0.035], [0.012, 0.037], [0.13, 0.041], [0.15, 0.042], [0.155, 0.036]], 18);
  const b = new THREE.Mesh(bg, mats.leather);
  b.add(olMesh(bg, 0.004));
  g.add(b);
  const st = [];
  for (const y of [0.035, 0.1]) st.push(lathe([[y - 0.008, 0.039], [y - 0.006, 0.0405], [y + 0.006, 0.0415], [y + 0.008, 0.04]], 18));
  st.push(xform(ellip(0, 0, 0, 0.012, 0.016, 0.006, 8, 6), { p: [0, 0.068, 0.04] }));
  const s = new THREE.Mesh(merge(st), mats.strap);
  g.add(s);
  // 中衣白袖口自护腕后端露出
  const cg = lathe([[0.13, 0.044], [0.16, 0.05], [0.2, 0.05]], 18);
  const c = new THREE.Mesh(cg, mats.inner);
  g.add(c);
  return { g, mesh: b };
}
function gourdGeo() {
  const prof = [[-0.075, 0.0], [-0.0745, 0.016], [-0.072, 0.032], [-0.066, 0.047], [-0.057, 0.059], [-0.045, 0.067], [-0.03, 0.0705], [-0.014, 0.069], [0.0, 0.063], [0.012, 0.053], [0.022, 0.041], [0.03, 0.031], [0.035, 0.027], [0.041, 0.029], [0.05, 0.036], [0.062, 0.043], [0.074, 0.046], [0.086, 0.043], [0.097, 0.035], [0.106, 0.024], [0.112, 0.017], [0.118, 0.0135], [0.134, 0.0128], [0.138, 0.0145], [0.142, 0.012], [0.1435, 0.0]];
  return lathe(prof.map(([y, r]) => [y, r]), 30, { uv: (i, j, u, s) => [u * 2, s * 3] });
}
function gourdTex() {
  const [c, x] = mkCanvas(256, 256);
  // 老葫芦：藤黄→赭石，底部包浆更深；竖向瓜棱以柔和明暗表现
  const g = x.createLinearGradient(0, 0, 0, 256);
  g.addColorStop(0, '#d3a45c');
  g.addColorStop(0.45, '#c28d47');
  g.addColorStop(0.8, '#a66f34');
  g.addColorStop(1, '#7e4f22');
  x.fillStyle = g;
  x.fillRect(0, 0, 256, 256);
  for (let k = 0; k < 8; k++) {
    const cx = (k + 0.5) * 32;
    const rg = x.createLinearGradient(cx - 16, 0, cx + 16, 0);
    rg.addColorStop(0, 'rgba(90,48,16,0.16)');
    rg.addColorStop(0.5, 'rgba(255,230,170,0.08)');
    rg.addColorStop(1, 'rgba(90,48,16,0.16)');
    x.fillStyle = rg;
    x.fillRect(cx - 16, 0, 32, 256);
  }
  const R = rng(61);
  for (let i = 0; i < 70; i++) {
    x.fillStyle = `rgba(80,40,14,${0.06 + R() * 0.1})`;
    x.beginPath();
    x.ellipse(R() * 256, R() * 256, 1 + R() * 3, 0.6 + R() * 1.5, 0, 0, TAU);
    x.fill();
  }
  // 红纸"酒"签
  x.save();
  x.translate(64, 186);
  x.rotate(Math.PI / 4);
  x.fillStyle = '#a3262a';
  x.fillRect(-17, -17, 34, 34);
  x.strokeStyle = 'rgba(240,200,120,0.7)';
  x.lineWidth = 1.5;
  x.strokeRect(-14, -14, 28, 28);
  x.restore();
  x.fillStyle = '#1a0f0c';
  x.font = 'bold 26px "Ma Shan Zheng", "STKaiti", "KaiTi", serif';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.fillText('酒', 64, 188);
  const t = canvasTex(c);
  t.wrapT = THREE.RepeatWrapping;
  return t;
}

export function buildViewModel(o = {}) {
  const root = new THREE.Group();
  const rig = new THREE.Group();
  root.add(rig);
  const mats = {
    skin: charMat({ color: VMC.skin, grad: SGRAD, rim: 0.14 }),
    leather: charMat({ color: VMC.leather, rim: 0.2 }),
    strap: charMat({ color: VMC.strap, rim: 0.2 }),
    inner: charMat({ color: VMC.inner, rim: 0.15 }),
  };
  const sleeveM = charMat({ map: clothTex({ base: VMC.robe, seed: 9, kind: 'cloud', bandBg: VMC.band, motif: VMC.motif, line: VMC.line, damask: 1.12, dye: 0.18, tiles: 3 }), ds: true, back: 0.42, rim: 0.22 });
  const metal = new THREE.MeshStandardMaterial({ color: 0xe9edf1, metalness: 0.92, roughness: 0.2, vertexColors: true, emissive: 0x000000 });
  const bronze = new THREE.MeshStandardMaterial({ color: 0xa4824a, metalness: 0.85, roughness: 0.4 });
  const gripM = charMat({ map: wrapTex(0x1b2230, 0x7a6038), rim: 0.12 });
  // o.weapon='dao'：换成断岳刀（局外购得的兵器）
  const sw = o.weapon === 'dao' ? makeDao(metal, gripM, bronze, 1.0, { outline: 0.0034, tassel: 0xa8232a, tasselLen: 0.17 }) : makeJian(metal, gripM, bronze, 0.9, { outline: 0.0032, tassel: 0xa8232a, tasselLen: 0.17 });

  // 右手：握剑。hold 的 +y 即剑身方向
  const hold = new THREE.Group();
  rig.add(hold);
  hold.quaternion.setFromEuler(new THREE.Euler(0, 0, 0));
  const tw = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), VM_TWIST);
  hold.quaternion.multiplyQuaternions(tw, new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), -(Math.PI - WT)));
  hold.scale.setScalar(0.82);
  const hand = new THREE.Group();
  hand.position.copy(GF).multiplyScalar(-1).addScaledVector(GD, 0);
  hold.add(hand);
  const hg = handGeo('grip');
  const hm = new THREE.Mesh(hg, mats.skin);
  hm.add(olMesh(hg, 0.0032));
  hand.add(hm);
  sw.group.rotation.x = Math.PI - WT;
  sw.group.position.copy(GF).addScaledVector(GD, -sw.gripC);
  hand.add(sw.group);
  const wristR = new THREE.Group();
  wristR.position.set(0, 0.01, 0);
  hand.add(wristR);
  const brR = vmBracer(mats);
  wristR.add(brR.g);

  const mkArm = () => {
    const g = new THREE.Group();
    const sg = vmSleeveGeo();
    const m = new THREE.Mesh(sg, sleeveM);
    m.add(olMesh(sg, 0.0035));
    g.add(m);
    return { g, cm: m };
  };
  const armR = mkArm();
  root.add(armR.g);
  brR.mesh.onBeforeRender = () => aimAt(wristR, armR.g);

  // 左手：酒葫芦
  const lh = new THREE.Group();
  root.add(lh);
  const lhold = new THREE.Group();
  lh.add(lhold);
  lhold.quaternion.setFromEuler(new THREE.Euler(VM_LH[0], VM_LH[1], VM_LH[2]));
  lhold.scale.setScalar(0.66);
  // game.js 饮酒终态：lh 位于 (-0.06,-0.13,-0.3)、欧拉 (-0.2,0,-2.0)；此处在相机空间再上提一点，免得葫芦压在屏幕底边
  lhold.position.set(0.01, 0.05, -0.03).applyQuaternion(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.2, 0, -2.0)).invert());
  const lhand = new THREE.Group();
  lhold.add(lhand);
  const GH = 0.027;
  const GFL = gripCenter(GH);
  GFL.x = -GFL.x;
  lhand.position.copy(GFL).multiplyScalar(-1);
  const lg = mirrorX(handGeo('hold', GH));
  const lm = new THREE.Mesh(lg, mats.skin);
  lm.add(olMesh(lg, 0.003));
  lhand.add(lm);
  const gourd = new THREE.Group();
  const gg = gourdGeo();
  const gm = new THREE.Mesh(gg, charMat({ map: gourdTex(), rim: 0.3 }));
  gm.add(olMesh(gg, 0.0035));
  gourd.add(gm);
  const cord = merge([xform(new THREE.TorusGeometry(0.03, 0.005, 6, 18), { p: [0, 0.035, 0], r: [Math.PI / 2, 0, 0] }), lathe([[0.118, 0.016], [0.13, 0.018], [0.142, 0.017], [0.152, 0.0]], 10)]);
  gourd.add(new THREE.Mesh(cord, charMat({ color: 0xa8232a })));
  const gt = new THREE.Mesh(tasselGeo(0.13, 0.014), charMat({ color: 0xa8232a }));
  gt.position.set(0.03, 0.035, 0);
  swingOnRender(gt, 0.13);
  gourd.add(gt);
  // 葫芦口朝小指一侧（倒持，便于仰饮），握于束腰处
  gourd.rotation.x = -WT;
  gourd.position.copy(GFL).addScaledVector(GD, 0.035);
  lhand.add(gourd);
  const wristL = new THREE.Group();
  wristL.position.set(0, 0.01, 0);
  lhand.add(wristL);
  const brL = vmBracer(mats);
  wristL.add(brL.g);
  const armL = mkArm();
  root.add(armL.g);
  brL.mesh.onBeforeRender = () => aimAt(wristL, armL.g);
  lh.visible = false;
  armL.g.visible = false;
  return { root, rig, sword: sw, metal, armR, armL, lh, tip: sw.tip, base: sw.base };
}
const VM_TWIST = 2.2;
const VM_LH = [1.0, 0, 0];

export const VM_ANIMS = {
  slashA: [
    [0, [0.42, -0.02, -0.5], [-0.25, 0.25, -0.75]],
    [0.05, [0.4, 0.03, -0.52], [-0.18, 0.25, -0.88]],
    [0.13, [-0.38, -0.36, -0.58], [-1.45, -0.1, 1.95]],
    [0.3, [-0.3, -0.32, -0.6], [-1.3, 0, 1.8]],
  ],
  slashB: [
    [0, [-0.22, -0.04, -0.62], [-0.35, -0.2, 0.95]],
    [0.05, [-0.25, 0.0, -0.62], [-0.3, -0.2, 1.05]],
    [0.13, [0.48, -0.38, -0.55], [-1.35, 0.1, -1.7]],
    [0.3, [0.42, -0.34, -0.56], [-1.3, 0.1, -1.6]],
  ],
  parryHit: [
    [0, [0.02, -0.1, -0.5], [-0.1, 0, 1.5]],
    [0.04, [0.06, -0.06, -0.47], [0.1, 0.1, 1.35]],
    [0.18, [0.04, -0.12, -0.52], [-0.12, 0, 1.5]],
  ],
  parryFlick: [
    [0, [0.12, -0.2, -0.55], [-0.6, 0, 0.9]],
    [0.05, [0.03, -0.12, -0.52], [-0.12, 0, 1.5]],
    [0.22, [0.03, -0.12, -0.52], [-0.12, 0, 1.5]],
  ],
  thrust: [
    [0, [0.28, -0.26, -0.42], [-1.25, 0, 0.1]],
    [0.07, [0.1, -0.17, -0.95], [-1.55, 0, 0.02]],
    [0.25, [0.12, -0.18, -0.9], [-1.5, 0, 0.05]],
  ],
  heal: [
    [0, [0.45, -0.7, -0.45], [-0.5, 0, 0.3]],
    [0.9, [0.45, -0.7, -0.45], [-0.5, 0, 0.3]],
  ],
  death: [
    [0, [0.2, 0.15, -0.45], [-0.1, 0, 0.15]],
    [0.1, [0.2, 0.3, -0.42], [0.15, 0, 0.1]],
    [0.2, [0.0, -0.3, -0.95], [-2.3, 0, 0]],
    [0.6, [0.0, -0.32, -0.95], [-2.3, 0, 0]],
  ],
  ult: [
    [0, [0.15, -0.1, -0.55], [0.0, 0, 0.05]],
    [0.12, [0.12, 0.08, -0.55], [0.05, 0, 0.05]],
    [0.8, [0.12, 0.06, -0.55], [0.05, 0, 0.05]],
  ],
};
export const VM_IDLE = [[0.27, -0.25, -0.54], [-1.05, 0.16, 0.1]];
export const VM_GUARD = [[0.03, -0.12, -0.52], [-0.12, 0, 1.5]];

// 供小怪（mobs.js）、兵器（arsenal.js）与关卡道具（props.js）复用的建模工具
export { charMat, olMesh, handGeo, lathe, tube, loft, ellip, merge, xform, mirrorX, vmBracer, vmSleeveGeo, aimAt, woodTex, wrapTex, clothTex, tasselGeo, gripCenter, GF, GD, WT, SGRAD, VMC };
