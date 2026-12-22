import * as THREE from 'three';
import { mkCanvas, BRUSH, rng } from './util.js';

// =====================================================================
//  特效：火星拖光、泼墨（干笔溶解）、墨滴落地成渍、笔触冲击环、尘/雪/花尘团
//  接口保持：FX(scene, quality).sparks/glow/drops/ink/shock/update，新增 puff；
//  Trail / glyphTex / dotTex / inkTex 签名不变。
// =====================================================================
const TAU = Math.PI * 2;
const V1 = new THREE.Vector3();
const V2 = new THREE.Vector3();
const TMPC = new THREE.Color();
const DBS = new THREE.Vector2();

function ctex(c, data) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = data ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  return t;
}
function h2(i, j, s) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(s, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vn2(x, y, s) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = h2(ix, iy, s);
  const b = h2(ix + 1, iy, s);
  const c = h2(ix, iy + 1, s);
  const d = h2(ix + 1, iy + 1, s);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

let DOT = null;
export function dotTex() {
  if (DOT) return DOT;
  const [c, x] = mkCanvas(64, 64);
  const g = x.createRadialGradient(32, 32, 0, 32, 32, 31);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.75)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, 64, 64);
  DOT = ctex(c);
  DOT.userData.keep = true;
  return DOT;
}

// 不规则墨团（叶瓣叠加），供泼墨与地面墨渍共用
function blot(x, r, C, R0, lobes, a0 = 0.9, a1 = 0.72) {
  for (let l = 0; l < lobes; l++) {
    const aa = r() * TAU;
    const d0 = l ? R0 * (0.3 + r() * 0.5) : 0;
    const cx = C + Math.cos(aa) * d0;
    const cy = C + Math.sin(aa) * d0;
    const rr0 = l ? R0 * (0.45 + r() * 0.4) : R0;
    const ph = r() * TAU;
    const ph2 = r() * TAU;
    x.globalAlpha = l ? a1 : a0;
    x.beginPath();
    const n = 32;
    for (let i = 0; i <= n; i++) {
      const a = (i / n) * TAU;
      const rr = rr0 * (1 + 0.16 * Math.sin(a * 3 + ph) + 0.09 * Math.sin(a * 7 + ph2) + (r() - 0.5) * 0.1);
      const px = cx + Math.cos(a) * rr;
      const py = cy + Math.sin(a) * rr;
      i ? x.lineTo(px, py) : x.moveTo(px, py);
    }
    x.closePath();
    x.fill();
  }
}
// 宣纸洇墨质感：alpha 乘上低频 + 纤维噪声，使溶解（alphaTest 上升）从飞白处先断开
function paperAlpha(x, S, seed, k = 0.3) {
  const id = x.getImageData(0, 0, S, S);
  const d = id.data;
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      const o = (j * S + i) * 4 + 3;
      if (!d[o]) continue;
      const n = vn2(i / 9, j / 9, seed) * 0.6 + vn2(i / 3.5, j / 3.5, seed + 1) * 0.25 + vn2(i / 22, j / 1.6, seed + 2) * 0.15;
      d[o] = Math.round(d[o] * (1 - k + k * n * 1.25));
    }
  x.putImageData(id, 0, 0);
}

// 泼墨：浓墨团 + 放射状飞溅笔触 + 末端墨点 + 散点
export function inkTex(seed, col) {
  const r = rng(seed);
  const S = 256;
  const C = S / 2;
  const [c, x] = mkCanvas(S, S);
  x.fillStyle = col;
  blot(x, r, C, 38 + r() * 8, 4 + Math.floor(r() * 3));
  const ns = 8 + Math.floor(r() * 6);
  for (let s = 0; s < ns; s++) {
    const a = r() * TAU;
    const L = 34 + r() * 58;
    const w0 = 4 + r() * 8;
    const bend = (r() - 0.5) * 0.6;
    const pts = [];
    const steps = 14;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const aa = a + bend * t * t;
      const dd = 22 + t * L;
      pts.push([C + Math.cos(aa) * dd, C + Math.sin(aa) * dd, w0 * (1 - t * 0.88) * (0.85 + 0.3 * Math.sin(t * 9 + s)), aa]);
    }
    x.globalAlpha = 0.62 + r() * 0.3;
    x.beginPath();
    pts.forEach(([px, py, w, aa], i) => {
      const nx = -Math.sin(aa) * w * 0.5;
      const ny = Math.cos(aa) * w * 0.5;
      i ? x.lineTo(px + nx, py + ny) : x.moveTo(px + nx, py + ny);
    });
    for (let i = pts.length - 1; i >= 0; i--) {
      const [px, py, w, aa] = pts[i];
      x.lineTo(px + Math.sin(aa) * w * 0.5, py - Math.cos(aa) * w * 0.5);
    }
    x.closePath();
    x.fill();
    const [ex, ey, , ea] = pts[pts.length - 1];
    const dd = 5 + r() * 8;
    x.globalAlpha = 0.7;
    x.beginPath();
    x.arc(ex + Math.cos(ea) * dd, ey + Math.sin(ea) * dd, 1.6 + r() * 3.4, 0, TAU);
    x.fill();
  }
  for (let i = 0; i < 34; i++) {
    const a = r() * TAU;
    const d = 30 + Math.pow(r(), 0.7) * 90;
    x.globalAlpha = 0.5 + r() * 0.35;
    x.beginPath();
    x.arc(C + Math.cos(a) * d, C + Math.sin(a) * d, Math.max(0.7, (0.8 + r() * 3.4) * (1.1 - d / 130)), 0, TAU);
    x.fill();
  }
  x.globalAlpha = 1;
  paperAlpha(x, S, seed, 0.32);
  const t = ctex(c);
  t.userData.keep = true;
  return t;
}

let BLOT = null;
function blotTex() {
  if (BLOT) return BLOT;
  const S = 128;
  const [c, x] = mkCanvas(S, S);
  const r = rng(91);
  x.fillStyle = '#fff';
  blot(x, r, S / 2, 30, 5, 0.95, 0.8);
  for (let i = 0; i < 14; i++) {
    const a = r() * TAU;
    const d = 36 + r() * 24;
    x.globalAlpha = 0.7;
    x.beginPath();
    x.arc(S / 2 + Math.cos(a) * d, S / 2 + Math.sin(a) * d, 1 + r() * 3, 0, TAU);
    x.fill();
  }
  x.globalAlpha = 1;
  paperAlpha(x, S, 92, 0.25);
  BLOT = ctex(c, true);
  BLOT.userData.keep = true;
  return BLOT;
}

// 笔触圆环（冲击波）：一圈干笔，笔压与飞白沿环变化
let RINGT = null;
function ringTex() {
  if (RINGT) return RINGT;
  const S = 256;
  const C = S / 2;
  const [c, x] = mkCanvas(S, S);
  const r = rng(57);
  x.strokeStyle = '#fff';
  x.lineCap = 'round';
  for (let k = 0; k < 3; k++) {
    const R0 = C * (0.86 - k * 0.05);
    const ph = r() * TAU;
    const seg = 180;
    for (let i = 0; i < seg; i++) {
      const a = (i / seg) * TAU + ph;
      const p = 0.55 + 0.45 * Math.sin(a * 2 + k) * Math.sin(a * 3.3 + ph);
      const dry = vn2(Math.cos(a) * 6 + 10, Math.sin(a) * 6 + k * 7, 58);
      if (dry < 0.28 && k > 0) continue;
      x.globalAlpha = (k ? 0.45 : 0.85) * (0.6 + 0.4 * dry);
      x.lineWidth = (k ? 3 : 9) * Math.max(0.25, p);
      x.beginPath();
      x.arc(C, C, R0 + (vn2(i * 0.15, k, 59) - 0.5) * 4, a, a + (TAU / seg) * 1.6);
      x.stroke();
    }
  }
  x.globalAlpha = 1;
  RINGT = ctex(c);
  RINGT.userData.keep = true;
  return RINGT;
}

// 软团（尘、雪粉）
let PUFFT = null;
function puffTex() {
  if (PUFFT) return PUFFT;
  const S = 64;
  const [c, x] = mkCanvas(S, S);
  const id = x.createImageData(S, S);
  for (let j = 0; j < S; j++)
    for (let i = 0; i < S; i++) {
      const dx = (i + 0.5) / S - 0.5;
      const dy = (j + 0.5) / S - 0.5;
      const d = Math.hypot(dx, dy) * 2;
      const n = vn2(i / 7, j / 7, 61) * 0.6 + vn2(i / 3, j / 3, 62) * 0.4;
      const a = Math.max(0, 1 - d * (0.8 + 0.5 * n)) ** 1.6;
      const o = (j * S + i) * 4;
      id.data[o] = id.data[o + 1] = id.data[o + 2] = 255;
      id.data[o + 3] = Math.round(a * 255);
    }
  x.putImageData(id, 0, 0);
  PUFFT = ctex(c);
  PUFFT.userData.keep = true;
  return PUFFT;
}

// 剑光拖尾的飞白纹（沿时间方向的丝）
let TRAILT = null;
function trailTex() {
  if (TRAILT) return TRAILT;
  const W = 128;
  const H = 64;
  const [c, x] = mkCanvas(W, H);
  const id = x.createImageData(W, H);
  for (let j = 0; j < H; j++) {
    const v = j / H;
    const line = 0.75 + 0.25 * vn2(v * 26, 0.5, 71);
    for (let i = 0; i < W; i++) {
      const u = i / W;
      const dry = vn2(u * 5 + 3, v * 34, 72);
      const a = line * (dry < 0.32 && u > 0.25 ? 0.45 + dry : 1) * (0.88 + 0.12 * vn2(u * 20, v * 8, 73));
      const o = (j * W + i) * 4;
      id.data[o] = id.data[o + 1] = id.data[o + 2] = Math.round(Math.min(1, a) * 255);
      id.data[o + 3] = 255;
    }
  }
  x.putImageData(id, 0, 0);
  TRAILT = ctex(c, true);
  TRAILT.userData.keep = true;
  return TRAILT;
}

const glyphCache = new Map();
export function glyphTex(ch, col, ring) {
  const k = ch + col + (ring || '');
  if (glyphCache.has(k)) return glyphCache.get(k);
  const [c, x] = mkCanvas(256, 256);
  if (ring) {
    x.fillStyle = ring;
    x.beginPath();
    x.arc(128, 128, 112, 0, Math.PI * 2);
    x.fill();
  }
  x.font = `200px ${BRUSH}`;
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.lineWidth = 14;
  x.strokeStyle = 'rgba(10,8,8,0.85)';
  x.strokeText(ch, 128, 138);
  x.fillStyle = col;
  x.fillText(ch, 128, 138);
  const t = ctex(c);
  t.userData.keep = true;
  glyphCache.set(k, t);
  return t;
}

// ---------------------------------------------------------------------
//  点精灵粒子（光晕 / 尘团）
// ---------------------------------------------------------------------
class PSys {
  constructor(scene, cap, blending, o = {}) {
    this.cap = cap;
    this.n = 0;
    this.grow = !!o.grow;
    this.drag = o.drag ?? 2.5;
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 3);
    this.al = new Float32Array(cap);
    this.sz = new Float32Array(cap);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('pcol', new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('palpha', new THREE.BufferAttribute(this.al, 1).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('psize', new THREE.BufferAttribute(this.sz, 1).setUsage(THREE.DynamicDrawUsage));
    this.vel = new Float32Array(cap * 3);
    this.life = new Float32Array(cap);
    this.max = new Float32Array(cap);
    this.s0 = new Float32Array(cap);
    this.a0 = new Float32Array(cap);
    this.grav = new Float32Array(cap);
    this.m = new THREE.ShaderMaterial({
      uniforms: { map: { value: o.map || dotTex() }, scale: { value: 600 }, maxPx: { value: 200 } },
      // 贴近镜头的粒子按屏幕高度封顶（招架点常在眼前 1 米内，不封顶会糊满半屏）
      vertexShader: `uniform float scale, maxPx; attribute float psize; attribute float palpha; attribute vec3 pcol; varying float vA; varying vec3 vC;
        void main(){ vA = palpha; vC = pcol; vec4 mv = modelViewMatrix * vec4(position,1.0); float ps = psize * scale / max(0.1, -mv.z);
          vA *= mix(1.0, 0.55, smoothstep(maxPx * 0.6, maxPx * 1.6, ps)); gl_PointSize = min(ps, maxPx); gl_Position = projectionMatrix * mv; }`,
      fragmentShader: `uniform sampler2D map; varying float vA; varying vec3 vC;
        void main(){ vec4 t = texture2D(map, gl_PointCoord); gl_FragColor = vec4(vC * t.rgb, t.a * vA);
        #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      blending,
    });
    this.pts = new THREE.Points(g, this.m);
    this.pts.frustumCulled = false;
    // 点大小按实际绘制缓冲高度与视角换算（高 DPI 下也一致）
    this.pts.onBeforeRender = (r, s, cam) => {
      r.getDrawingBufferSize(DBS);
      this.m.uniforms.scale.value = (DBS.y * 0.4) / Math.tan(((cam.fov || 50) * Math.PI) / 360);
      this.m.uniforms.maxPx.value = DBS.y * this.maxFrac;
    };
    this.maxFrac = o.maxFrac ?? 0.2;
    scene.add(this.pts);
    this.g = g;
  }
  emit(p, vx, vy, vz, life, size, color, grav = 0, alpha = 1) {
    let i = this.n;
    if (i >= this.cap) i = Math.floor(Math.random() * this.cap);
    else this.n++;
    this.pos[i * 3] = p.x;
    this.pos[i * 3 + 1] = p.y;
    this.pos[i * 3 + 2] = p.z;
    this.vel[i * 3] = vx;
    this.vel[i * 3 + 1] = vy;
    this.vel[i * 3 + 2] = vz;
    this.life[i] = life;
    this.max[i] = life;
    this.s0[i] = size;
    this.a0[i] = alpha;
    this.grav[i] = grav;
    const c = TMPC.set(color);
    this.col[i * 3] = c.r;
    this.col[i * 3 + 1] = c.g;
    this.col[i * 3 + 2] = c.b;
  }
  update(dt) {
    let i = 0;
    const dr = Math.exp(-dt * this.drag);
    while (i < this.n) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        const j = --this.n;
        if (j !== i) {
          for (let k = 0; k < 3; k++) {
            this.pos[i * 3 + k] = this.pos[j * 3 + k];
            this.vel[i * 3 + k] = this.vel[j * 3 + k];
            this.col[i * 3 + k] = this.col[j * 3 + k];
          }
          this.life[i] = this.life[j];
          this.max[i] = this.max[j];
          this.s0[i] = this.s0[j];
          this.a0[i] = this.a0[j];
          this.grav[i] = this.grav[j];
        }
        continue;
      }
      const u = this.life[i] / this.max[i];
      this.vel[i * 3 + 1] -= this.grav[i] * dt;
      this.vel[i * 3] *= dr;
      this.vel[i * 3 + 1] *= dr;
      this.vel[i * 3 + 2] *= dr;
      this.pos[i * 3] += this.vel[i * 3] * dt;
      this.pos[i * 3 + 1] += this.vel[i * 3 + 1] * dt;
      this.pos[i * 3 + 2] += this.vel[i * 3 + 2] * dt;
      if (this.grow) {
        this.al[i] = this.a0[i] * Math.min(1, (1 - u) * 6) * u * u;
        this.sz[i] = this.s0[i] * (1.7 - 0.9 * u * u);
      } else {
        this.al[i] = this.a0[i] * u;
        this.sz[i] = this.s0[i] * (0.4 + 0.6 * u);
      }
      i++;
    }
    this.g.setDrawRange(0, this.n);
    if (this.n || this.was) for (const k of ['position', 'pcol', 'palpha', 'psize']) this.g.attributes[k].needsUpdate = true;
    this.was = this.n > 0;
  }
}

// ---------------------------------------------------------------------
//  拖光粒子：按速度在屏幕上拉成细长光丝（火星 / 墨滴）
// ---------------------------------------------------------------------
const STREAK_VS = /* glsl */ `
  attribute vec3 iP; attribute vec3 iV; attribute vec4 iC; attribute float iW;
  uniform float uK, uPx;
  varying vec2 vUv; varying vec4 vC; varying float vR;
  void main() {
    vec3 h = (modelViewMatrix * vec4(iP, 1.0)).xyz;
    // 至少约 1.8 像素宽，远处也不细到消失
    float wd = max(iW, uPx * 1.6 * max(-h.z, 0.1));
    vec3 v = (modelViewMatrix * vec4(iV, 0.0)).xyz;
    float sp = length(v);
    vec3 dir = sp > 1e-4 ? v / sp : vec3(0.0, 1.0, 0.0);
    float L = min(sp * uK, 0.45) + wd * 1.5;
    vec3 hd = h + dir * wd * 0.5;
    vec3 tl = h - dir * L;
    vec2 sd = hd.xy - tl.xy;
    float sl = length(sd);
    vec2 n2 = sl > 1e-5 ? vec2(sd.y, -sd.x) / sl : vec2(1.0, 0.0);
    vec3 p = mix(tl, hd, position.y) + vec3(n2 * position.x * wd, 0.0);
    vUv = vec2(position.x * 2.0, position.y);
    vR = max(2.0, sl / (wd * 0.5));
    vC = iC;
    gl_Position = projectionMatrix * vec4(p, 1.0);
  }`;
const STREAK_FS = /* glsl */ `
  uniform float uHot, uOcc;
  varying vec2 vUv; varying vec4 vC; varying float vR;
  void main() {
    // 水滴形：圆头 + 渐细的尾（单位：半宽）
    float Y = vUv.y * vR;
    float Yh = vR - 1.0;
    float d = Y > Yh ? length(vec2(vUv.x, Y - Yh)) : abs(vUv.x) / max(0.04, pow(Y / Yh, 0.6));
    float a = 1.0 - smoothstep(0.5, 1.0, d);
    float hd = vUv.y;
    float al = vC.a * a * mix(0.3, 1.0, hd);
    // 预乘输出：rgb 叠加，alpha*uOcc 压暗背景（亮底上也看得清）
    gl_FragColor = vec4(vC.rgb * (1.0 + uHot * hd * hd * hd) * al, al * uOcc);
    #include <colorspace_fragment>
  }`;

class Streaks {
  // occ：对背景的遮挡（0 = 纯叠加发光，1 = 普通覆盖）
  constructor(scene, cap, occ, hot, k = 0.034) {
    this.cap = cap;
    this.n = 0;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.P = new Float32Array(cap * 3);
    this.Vv = new Float32Array(cap * 3);
    this.C = new Float32Array(cap * 4);
    this.W = new Float32Array(cap);
    const mk = (arr, k, name) => {
      const a = new THREE.InstancedBufferAttribute(arr, k);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(name, a);
      return a;
    };
    this.attrs = [mk(this.P, 3, 'iP'), mk(this.Vv, 3, 'iV'), mk(this.C, 4, 'iC'), mk(this.W, 1, 'iW')];
    g.instanceCount = 0;
    this.life = new Float32Array(cap);
    this.max = new Float32Array(cap);
    this.w0 = new Float32Array(cap);
    this.a0 = new Float32Array(cap);
    this.grav = new Float32Array(cap);
    this.kind = new Uint8Array(cap);
    this.m = new THREE.ShaderMaterial({
      uniforms: { uK: { value: k }, uHot: { value: hot }, uOcc: { value: occ }, uPx: { value: 0.002 } },
      vertexShader: STREAK_VS,
      fragmentShader: STREAK_FS,
      transparent: true,
      depthWrite: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor,
      blendDstAlpha: THREE.OneFactor,
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.onBeforeRender = (r, sc, cam) => {
      r.getDrawingBufferSize(DBS);
      this.m.uniforms.uPx.value = (2 * Math.tan(((cam.fov || 50) * Math.PI) / 360)) / Math.max(1, DBS.y);
    };
    scene.add(this.mesh);
    this.g = g;
  }
  // kind: 0 自由，1 落地弹跳（火星），2 落地成渍（墨滴）
  emit(p, vx, vy, vz, life, w, color, alpha, grav, kind) {
    let i = this.n;
    if (i >= this.cap) i = Math.floor(Math.random() * this.cap);
    else this.n++;
    this.P[i * 3] = p.x;
    this.P[i * 3 + 1] = p.y;
    this.P[i * 3 + 2] = p.z;
    this.Vv[i * 3] = vx;
    this.Vv[i * 3 + 1] = vy;
    this.Vv[i * 3 + 2] = vz;
    const c = TMPC.set(color);
    this.C[i * 4] = c.r;
    this.C[i * 4 + 1] = c.g;
    this.C[i * 4 + 2] = c.b;
    this.C[i * 4 + 3] = alpha;
    this.W[i] = w;
    this.life[i] = this.max[i] = life;
    this.w0[i] = w;
    this.a0[i] = alpha;
    this.grav[i] = grav;
    this.kind[i] = kind;
  }
  kill(i) {
    const j = --this.n;
    if (j === i) return;
    for (let k = 0; k < 3; k++) {
      this.P[i * 3 + k] = this.P[j * 3 + k];
      this.Vv[i * 3 + k] = this.Vv[j * 3 + k];
    }
    for (let k = 0; k < 4; k++) this.C[i * 4 + k] = this.C[j * 4 + k];
    this.W[i] = this.W[j];
    this.life[i] = this.life[j];
    this.max[i] = this.max[j];
    this.w0[i] = this.w0[j];
    this.a0[i] = this.a0[j];
    this.grav[i] = this.grav[j];
    this.kind[i] = this.kind[j];
  }
  update(dt, onLand) {
    const dr = Math.exp(-dt * 1.6);
    let i = 0;
    while (i < this.n) {
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.kill(i);
        continue;
      }
      const o = i * 3;
      this.Vv[o + 1] -= this.grav[i] * dt;
      this.Vv[o] *= dr;
      this.Vv[o + 1] *= dr;
      this.Vv[o + 2] *= dr;
      this.P[o] += this.Vv[o] * dt;
      this.P[o + 1] += this.Vv[o + 1] * dt;
      this.P[o + 2] += this.Vv[o + 2] * dt;
      if (this.P[o + 1] < 0.015 && this.Vv[o + 1] < 0) {
        const k = this.kind[i];
        if (k === 2) {
          onLand?.(this.P[o], this.P[o + 2], this.w0[i], this.C, i * 4);
          this.kill(i);
          continue;
        }
        if (k === 1) {
          this.P[o + 1] = 0.015;
          this.Vv[o + 1] *= -0.3;
          this.Vv[o] *= 0.55;
          this.Vv[o + 2] *= 0.55;
          if (this.Vv[o + 1] < 0.5) this.life[i] = Math.min(this.life[i], 0.1);
        }
      }
      const u = this.life[i] / this.max[i];
      this.C[i * 4 + 3] = this.a0[i] * Math.pow(u, 0.6);
      this.W[i] = this.w0[i] * (0.45 + 0.55 * u);
      i++;
    }
    this.g.instanceCount = this.n;
    if (this.n || this.was) for (const a of this.attrs) a.needsUpdate = true;
    this.was = this.n > 0;
  }
}

// ---------------------------------------------------------------------
//  地面墨渍（墨滴落地留下，数秒淡去）
// ---------------------------------------------------------------------
class Stains {
  constructor(scene, cap) {
    this.cap = cap;
    this.i = 0;
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, -0.5, 0, 0.5], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
    g.setIndex([0, 2, 1, 0, 3, 2]);
    this.O = new Float32Array(cap * 4);
    this.C = new Float32Array(cap * 4);
    this.aO = new THREE.InstancedBufferAttribute(this.O, 4).setUsage(THREE.DynamicDrawUsage);
    this.aC = new THREE.InstancedBufferAttribute(this.C, 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iO', this.aO);
    g.setAttribute('iC', this.aC);
    g.instanceCount = cap;
    this.life = new Float32Array(cap);
    this.a0 = new Float32Array(cap);
    this.m = new THREE.ShaderMaterial({
      uniforms: { map: { value: blotTex() } },
      vertexShader: /* glsl */ `
        attribute vec4 iO; attribute vec4 iC; varying vec2 vUv; varying vec4 vC;
        void main() {
          float c = cos(iO.z), s = sin(iO.z);
          vec2 q = mat2(c, -s, s, c) * position.xz * iO.w;
          vUv = uv; vC = iC;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(iO.x + q.x, 0.018, iO.y + q.y, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D map; varying vec2 vUv; varying vec4 vC;
        void main() {
          float a = texture2D(map, vUv).a * vC.a;
          if (a < 0.01) discard;
          gl_FragColor = vec4(vC.rgb, a);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -4,
      polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -0.5;
    this.mesh.visible = false;
    scene.add(this.mesh);
    this.g = g;
    this.alive = 0;
  }
  add(x, z, size, r, g, b, a) {
    const i = this.i;
    this.i = (this.i + 1) % this.cap;
    this.O.set([x, z, Math.random() * TAU, size], i * 4);
    this.C.set([r, g, b, a], i * 4);
    if (this.life[i] <= 0) this.alive++;
    this.life[i] = 5 + Math.random() * 2;
    this.a0[i] = a;
    this.aO.needsUpdate = true;
    this.mesh.visible = true;
  }
  update(dt) {
    if (!this.alive) return;
    for (let i = 0; i < this.cap; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      if (this.life[i] <= 0) {
        this.alive--;
        this.C[i * 4 + 3] = 0;
        continue;
      }
      this.C[i * 4 + 3] = this.a0[i] * Math.min(1, this.life[i] / 2);
    }
    this.aC.needsUpdate = true;
    this.mesh.visible = this.alive > 0;
  }
}

// ---------------------------------------------------------------------
//  剑光拖尾（飞白丝纹）
// ---------------------------------------------------------------------
export class Trail {
  constructor(scene, n = 14) {
    this.n = n;
    this.a = [];
    this.b = [];
    for (let i = 0; i < n; i++) {
      this.a.push(new THREE.Vector3());
      this.b.push(new THREE.Vector3());
    }
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(n * 6);
    this.col = new Float32Array(n * 8);
    const uv = new Float32Array(n * 4);
    for (let i = 0; i < n; i++) uv.set([i / (n - 1), 0, i / (n - 1), 1], i * 4);
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    const idx = [];
    for (let i = 0; i < n - 1; i++) {
      const k = i * 2;
      idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
    g.setIndex(idx);
    this.m = new THREE.MeshBasicMaterial({ vertexColors: true, alphaMap: trailTex(), transparent: true, side: THREE.DoubleSide, depthWrite: false, blending: THREE.AdditiveBlending });
    this.mesh = new THREE.Mesh(g, this.m);
    this.mesh.frustumCulled = false;
    this.g = g;
    this.init = false;
    this.c = new THREE.Color(1, 1, 1);
    scene.add(this.mesh);
  }
  push(base, tip, alpha, color) {
    const now = performance.now() / 1000;
    if (!this.init) {
      this.t = new Float32Array(this.n);
      for (let i = 0; i < this.n; i++) {
        this.a[i].copy(base);
        this.b[i].copy(tip);
        this.t[i] = -1;
      }
      this.init = true;
    }
    // 按时间采样：两次采样至少间隔 1/60 秒，拖尾只保留最近 0.14 秒，低帧率下也不会拖成大片
    if (now - this.t[0] >= 1 / 62 || this.t[0] < 0) {
      const la = this.a.pop();
      const lb = this.b.pop();
      this.a.unshift(la);
      this.b.unshift(lb);
      this.t.copyWithin(1, 0, this.n - 1);
    }
    this.t[0] = now;
    this.a[0].lerpVectors(base, tip, 0.38);
    this.b[0].copy(tip);
    if (color !== undefined) this.c.set(color);
    const life = 0.14;
    for (let i = 0; i < this.n; i++) {
      const age = now - this.t[i];
      if (this.t[i] < 0 || age > life) {
        // 过期的点折叠到最新的点上，避免拉出长条
        this.a[i].copy(this.a[Math.max(0, i - 1)]);
        this.b[i].copy(this.b[Math.max(0, i - 1)]);
      }
      this.pos.set([this.a[i].x, this.a[i].y, this.a[i].z, this.b[i].x, this.b[i].y, this.b[i].z], i * 6);
      const f = Math.max(0, 1 - age / life);
      const fa = f * f * (3 - 2 * f) * alpha;
      this.col.set([this.c.r, this.c.g, this.c.b, fa * 0.06, this.c.r, this.c.g, this.c.b, fa * 0.7], i * 8);
    }
    this.g.attributes.position.needsUpdate = true;
    this.g.attributes.color.needsUpdate = true;
  }
}

// ---------------------------------------------------------------------
//  FX 总管
// ---------------------------------------------------------------------
const PUFF_COL = { bamboo: 0x8d917c, snow: 0xf4f7ff, moon: 0xb88a86, court: 0xcdc3ae, courtn: 0x59626e, courtf: 0x8d7884 };

export class FX {
  constructor(scene, quality) {
    this.scene = scene;
    this.hi = quality !== 'low';
    this.add = new PSys(scene, this.hi ? 300 : 140, THREE.AdditiveBlending);
    this.dust = new PSys(scene, this.hi ? 160 : 60, THREE.NormalBlending, { map: puffTex(), grow: true, drag: 3, maxFrac: 0.3 });
    this.spk = new Streaks(scene, this.hi ? 900 : 360, 0.7, 1.4);
    this.drp = new Streaks(scene, this.hi ? 300 : 120, 1, 0, 0.012);
    this.stains = new Stains(scene, this.hi ? 64 : 24);
    this.inkT = [inkTex(7, '#0b0a0a'), inkTex(19, '#0b0a0a'), inkTex(23, '#7e0d10'), inkTex(41, '#a3151a')];
    this.inks = [];
    this.rings = [];
    this.v = new THREE.Vector3();
    this.onLand = (x, z, w, C, o) => {
      if (Math.hypot(x, z) > (this.stainR ?? 17.5)) return;
      this.stains.add(x, z, Math.min(0.32, 0.05 + w * 2.6 * (0.6 + Math.random() * 0.8)), C[o], C[o + 1], C[o + 2], 0.85);
    };
  }
  get puffCol() {
    return PUFF_COL[this.scene.userData.jlEnv] ?? 0xbdb6a6;
  }
  // 火星：沿速度拉长的光丝，落地弹跳
  sparks(p, n, col, spd = 6, size = 0.09) {
    if (!this.hi) n = Math.ceil(n * 0.6);
    for (let i = 0; i < n; i++) {
      const v = this.v.randomDirection().multiplyScalar(spd * (0.3 + Math.random()));
      const w = size * (0.07 + Math.random() * 0.09);
      this.spk.emit(p, v.x, v.y + spd * 0.3, v.z, 0.22 + Math.random() * 0.4, w, col, 1, 9.8, 1);
    }
    // 中心一点短暂白热
    this.add.emit(p, 0, 0, 0, 0.09, size * 4, col, 0, 0.9);
  }
  glow(p, col, size = 1, life = 0.25) {
    this.add.emit(p, 0, 0, 0, life, size, col, 0);
  }
  // 墨滴：落地成渍
  drops(p, n, col, spd = 3) {
    if (!this.hi) n = Math.ceil(n * 0.6);
    for (let i = 0; i < n; i++) {
      const v = this.v.randomDirection().multiplyScalar(spd * (0.4 + Math.random()));
      this.drp.emit(p, v.x, Math.abs(v.y) + 1, v.z, 1.3 + Math.random() * 0.5, 0.02 + Math.random() * 0.03, col, 0.95, 9.8, 2);
    }
  }
  // 泼墨：笔触墨花迅速绽开，随后从飞白处干涸溶解
  ink(p, red, size = 1) {
    let s = this.inks.find((x) => x.life <= 0);
    if (!s) {
      if (this.inks.length > 24) s = this.inks.reduce((a, b) => (a.life < b.life ? a : b));
      else {
        const sp = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, alphaTest: 0.02 }));
        sp.renderOrder = 2;
        const rec = { sp, life: 0, p: new THREE.Vector3() };
        // 渲染前朝镜头方向挪一点，墨花不被身体吞掉
        sp.onBeforeRender = (r, sc, cam) => {
          V2.setFromMatrixPosition(cam.matrixWorld).sub(rec.p);
          const d = V2.length();
          V2.multiplyScalar(Math.min(0.35, d * 0.3) / Math.max(d, 1e-4)).add(rec.p);
          sp.matrixWorld.setPosition(V2);
        };
        this.scene.add(sp);
        s = rec;
        this.inks.push(s);
      }
    }
    const m = s.sp.material;
    m.map = this.inkT[(red ? 2 : 0) + (Math.random() < 0.5 ? 1 : 0)];
    m.rotation = Math.random() * TAU;
    m.alphaTest = 0.02;
    m.opacity = 1;
    m.needsUpdate = true;
    s.p.copy(p);
    s.sp.position.copy(p);
    s.size = size;
    s.spin = (Math.random() - 0.5) * 0.6;
    s.life = s.max = 0.75;
    s.sp.visible = true;
    s.sp.scale.setScalar(0.01);
    this.drops(p, Math.round(7 * size), red ? 0x6e0b0e : 0x0b0a0a, 2.6 * Math.sqrt(size));
  }
  // 冲击：笔触圆环；贴地时扬起尘团
  shock(p, col, maxR = 3, dur = 0.5) {
    let r = this.rings.find((x) => x.life <= 0);
    if (!r) {
      const m = new THREE.Mesh(
        new THREE.PlaneGeometry(2, 2),
        new THREE.MeshBasicMaterial({ map: ringTex(), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
      );
      m.rotation.x = -Math.PI / 2;
      this.scene.add(m);
      r = { m, life: 0 };
      this.rings.push(r);
    }
    r.m.material.color.set(col);
    r.m.position.copy(p);
    r.m.position.y = Math.max(0.05, p.y);
    r.m.rotation.z = Math.random() * TAU;
    r.maxR = maxR;
    r.life = r.max = dur;
    r.m.visible = true;
    if (p.y < 0.6) this.puff(V1.set(p.x, 0.05, p.z), this.hi ? 12 : 6, undefined, Math.min(1.2, 0.25 + maxR * 0.12), maxR * 0.9);
  }
  // 新增：尘 / 雪粉 / 花尘团（col 缺省取当前场景的地面色）
  puff(p, n = 8, col, size = 0.5, spread = 1.5) {
    const c = col ?? this.puffCol;
    for (let i = 0; i < n; i++) {
      const a = Math.random() * TAU;
      const s = spread * (0.5 + Math.random() * 0.8);
      this.dust.emit(p, Math.cos(a) * s, 0.25 + Math.random() * 0.5, Math.sin(a) * s, 0.7 + Math.random() * 0.5, size * (0.7 + Math.random() * 0.6), c, -0.15, 0.45);
    }
  }
  update(dt) {
    this.add.update(dt);
    this.dust.update(dt);
    this.spk.update(dt);
    this.drp.update(dt, this.onLand);
    this.stains.update(dt);
    for (const s of this.inks) {
      if (s.life <= 0) continue;
      s.life -= dt;
      const u = 1 - s.life / s.max;
      const pop = Math.min(1, u * 8);
      const e = 1 - (1 - pop) * (1 - pop) * (1 - pop);
      s.sp.scale.setScalar(s.size * 0.62 * (0.45 + 0.55 * e) * (1 + 0.1 * u));
      s.sp.material.rotation += s.spin * dt;
      // 干涸：alphaTest 抬升，淡墨/飞白先断开，浓墨最后消失
      s.sp.material.alphaTest = u < 0.3 ? 0.02 : 0.02 + Math.pow((u - 0.3) / 0.7, 1.3) * 0.96;
      if (s.life <= 0) s.sp.visible = false;
    }
    for (const r of this.rings) {
      if (r.life <= 0) continue;
      r.life -= dt;
      const u = Math.min(1, 1 - r.life / r.max);
      const e = 1 - Math.pow(1 - u, 2.4);
      r.m.scale.setScalar(0.2 + r.maxR * e);
      r.m.material.opacity = Math.pow(1 - u, 1.3);
      if (r.life <= 0) r.m.visible = false;
    }
  }
}
