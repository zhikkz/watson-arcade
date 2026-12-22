// =====================================================================
//  world.js —— 场景：天空 / 远山 / 地面 / 竹林听雨 / 雪夜断刀 / 月下水榭 / 庭院
//  水墨意境（层层远山、雾气、宣纸色）× 工笔重彩（石青 石绿 朱砂 赭石 藤黄）。
//  全部为程序化几何 + 画布贴图；画布按 key 缓存，重复进场不再重绘。
//  性能：静态物件按材质合并 / 实例化；雨雪花瓣全在 GPU 中运动。
// =====================================================================
import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { rng, mkCanvas } from './util.js';

const TAU = Math.PI * 2;
const UP = new THREE.Vector3(0, 1, 0);
const sst = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const lerp = (a, b, t) => a + (b - a) * t;

// ---------------------------------------------------------------------
//  噪声（画布绘制与地形共用）
// ---------------------------------------------------------------------
function hsh(i, j, s) {
  let h = (Math.imul(i, 374761393) + Math.imul(j, 668265263) + Math.imul(s, 1442695041)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function vn(x, y, s, px = 0, py = 0) {
  let ix = Math.floor(x);
  let iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  let ix1 = ix + 1;
  let iy1 = iy + 1;
  if (px) {
    ix = ((ix % px) + px) % px;
    ix1 = ((ix1 % px) + px) % px;
  }
  if (py) {
    iy = ((iy % py) + py) % py;
    iy1 = ((iy1 % py) + py) % py;
  }
  const a = hsh(ix, iy, s);
  const b = hsh(ix1, iy, s);
  const c = hsh(ix, iy1, s);
  const d = hsh(ix1, iy1, s);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}
function fbm(x, y, s, oct = 4, px = 0, py = 0) {
  let v = 0;
  let a = 0.5;
  let n = 0;
  let f = 1;
  for (let o = 0; o < oct; o++) {
    v += a * vn(x * f, y * f, s + o * 31, px * f, py * f);
    n += a;
    a *= 0.5;
    f *= 2;
  }
  return v / n;
}

// 预计算的可平铺噪声网格 + 双线性采样（比逐像素 fbm 快一个数量级）
function grid(nx, ny, fn) {
  const d = new Float32Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) d[j * nx + i] = fn(i / nx, j / ny);
  return { nx, ny, d };
}
function gs(G, u, v) {
  const x = u * G.nx - 0.5;
  const y = v * G.ny - 0.5;
  let x0 = Math.floor(x);
  let y0 = Math.floor(y);
  const fx = x - x0;
  const fy = y - y0;
  const nx = G.nx;
  const ny = G.ny;
  x0 = ((x0 % nx) + nx) % nx;
  y0 = ((y0 % ny) + ny) % ny;
  const x1 = (x0 + 1) % nx;
  const y1 = (y0 + 1) % ny;
  const d = G.d;
  const a = d[y0 * nx + x0];
  const b = d[y0 * nx + x1];
  const c = d[y1 * nx + x0];
  const e = d[y1 * nx + x1];
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + e) * fx * fy;
}

// ---------------------------------------------------------------------
//  画布缓存 / 贴图
// ---------------------------------------------------------------------
const CV = new Map();
function canvasOf(key, w, h, paint) {
  let c = CV.get(key);
  if (!c) {
    const [cc, x] = mkCanvas(w, h);
    paint(x, w, h);
    CV.set(key, cc);
    c = cc;
  }
  return c;
}
function T(c, o = {}) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = o.data ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  if (o.rep) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  if (o.repS) t.wrapS = THREE.RepeatWrapping;
  if (o.flip === false) t.flipY = false;
  t.anisotropy = o.an || 4;
  return t;
}
function pixels(x, w, h, fn) {
  const id = x.createImageData(w, h);
  const d = id.data;
  let o = 0;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++, o += 4) fn(i, j, d, o);
  x.putImageData(id, 0, 0);
}
// 可平铺贴图：在边缘附近补画环绕副本
function wrapDraw(w, h, x0, y0, rad, fn) {
  for (const dx of [-w, 0, w])
    for (const dy of [-h, 0, h]) {
      const X = x0 + dx;
      const Y = y0 + dy;
      if (X + rad < 0 || X - rad > w || Y + rad < 0 || Y - rad > h) continue;
      fn(X, Y);
    }
}
const rgba = (c, a = 1) => `rgba(${c[0] | 0},${c[1] | 0},${c[2] | 0},${a})`;
const hex3 = (h) => [(h >> 16) & 255, (h >> 8) & 255, h & 255];
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

// ---------------------------------------------------------------------
//  着色器片段
// ---------------------------------------------------------------------
const GL_HASH = `
float jlHash(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float jlNoise(vec2 p){ vec2 i = floor(p); vec2 f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(jlHash(i), jlHash(i+vec2(1.0,0.0)), f.x), mix(jlHash(i+vec2(0.0,1.0)), jlHash(i+vec2(1.0,1.0)), f.x), f.y); }
`;

// 摇曳：在实例变换之后、按世界高度二次方偏移（竹竿与竹叶使用同一函数，叶子始终挂在竿上）
const SWAY_VS = `
vec4 mvPosition = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
	mvPosition = instanceMatrix * mvPosition;
#endif
vec4 jw = modelMatrix * mvPosition;
float jh = max(jw.y - uSwayBase, 0.0);
float jph = jw.x * 0.13 + jw.z * 0.11;
jw.x += (sin(uT * 0.8 + jph) * 0.7 + sin(uT * 1.9 + jph * 2.3) * 0.3) * uSway * jh * jh;
jw.z += cos(uT * 0.65 + jph * 1.3) * 0.5 * uSway * jh * jh;
float jr = length(jw.xz);
jw.xz -= (jw.xz / max(jr, 1.0)) * uArch * jh * jh * smoothstep(12.0, 19.0, jr);
jw.y += sin(uT * 5.3 + jw.x * 2.1 + jw.z * 1.7) * uFlutter * uv.x;
vJw = jw.xyz;
mvPosition = viewMatrix * jw;
gl_Position = projectionMatrix * mvPosition;
`;
const WPOS_VS = `
#include <project_vertex>
{ vec4 jp = vec4(transformed, 1.0);
#ifdef USE_INSTANCING
  jp = instanceMatrix * jp;
#endif
  vJw = (modelMatrix * jp).xyz; }
`;

// 场景通用材质：Lambert + 可选（摇曳 / 墨色轮廓暗边 / 积雪覆顶）
function wm(U, o = {}) {
  const { sway = 0, swayBase = 0, flutter = 0, arch = 0, edge = 0, snow = 0, snowLo = 0.42, snowCol = 0xeef3fb, ...p } = o;
  const m = new THREE.MeshLambertMaterial(p);
  if (!sway && !flutter && !edge && !snow) return m;
  const mv = sway || flutter;
  const key = `jlw${mv ? 1 : 0}${edge ? 1 : 0}${snow ? 1 : 0}`;
  m.onBeforeCompile = (s) => {
    s.uniforms.uT = U.t;
    s.uniforms.uSway = { value: sway };
    s.uniforms.uSwayBase = { value: swayBase };
    s.uniforms.uFlutter = { value: flutter };
    s.uniforms.uArch = { value: arch };
    s.uniforms.uEdge = { value: edge };
    s.uniforms.uSnow = { value: snow };
    s.uniforms.uSnowLo = { value: snowLo };
    s.uniforms.uSnowCol = { value: new THREE.Color(snowCol) };
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nuniform float uT, uSway, uSwayBase, uFlutter, uArch;\nvarying vec3 vJw;')
      .replace('#include <project_vertex>', mv ? SWAY_VS : WPOS_VS);
    let f = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uEdge, uSnow, uSnowLo; uniform vec3 uSnowCol;\nvarying vec3 vJw;\n' + GL_HASH);
    if (snow)
      f = f.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        { vec3 jlWN = inverseTransformDirection(normal, viewMatrix);
          float jlSn = smoothstep(uSnowLo, uSnowLo + 0.22, jlWN.y + (jlNoise(vJw.xz * 2.7 + vJw.y) - 0.5) * 0.5);
          diffuseColor.rgb = mix(diffuseColor.rgb, uSnowCol, jlSn * uSnow); }`,
      );
    if (edge)
      f = f.replace(
        '#include <opaque_fragment>',
        `{ float jlE = 1.0 - abs(dot(normal, normalize(vViewPosition)));
          outgoingLight *= 1.0 - uEdge * jlE * jlE * jlE; }
        #include <opaque_fragment>`,
      );
    s.fragmentShader = f;
  };
  m.customProgramCacheKey = () => key;
  return m;
}

// ---------------------------------------------------------------------
//  按材质合并的静态几何
// ---------------------------------------------------------------------
class Batch {
  constructor() {
    this.m = new Map();
  }
  add(mat, geo, mtx) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    if (mtx) g.applyMatrix4(mtx);
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv' && k !== 'color') g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    if (!g.attributes.normal) g.computeVertexNormals();
    let a = this.m.get(mat);
    if (!a) this.m.set(mat, (a = []));
    a.push(g);
    return g;
  }
  build(parent, o = {}) {
    const out = [];
    for (const [mat, gs] of this.m) {
      const col = gs.some((g) => g.attributes.color);
      for (const g of gs) {
        if (col && !g.attributes.color) g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 3).fill(1), 3));
        if (!col && g.attributes.color) g.deleteAttribute('color');
      }
      const merged = mergeGeometries(gs);
      for (const g of gs) g.dispose();
      const mesh = new THREE.Mesh(merged, mat);
      mesh.castShadow = !!(o.cast && !mat.userData.noCast);
      mesh.receiveShadow = !!o.recv;
      parent.add(mesh);
      out.push(mesh);
    }
    this.m.clear();
    return out;
  }
}
const M4 = new THREE.Matrix4();
const Q = new THREE.Quaternion();
const E = new THREE.Euler();
const V1 = new THREE.Vector3();
const V2 = new THREE.Vector3();
const S1 = new THREE.Vector3();
function mtx(x, y, z, ry = 0, s = 1, rx = 0, rz = 0) {
  E.set(rx, ry, rz);
  Q.setFromEuler(E);
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), Q.clone(), typeof s === 'number' ? new THREE.Vector3(s, s, s) : s);
}
// 两点之间的锥台
function cylBetween(a, b, r0, r1, radial = 6, over = 0) {
  const d = V1.subVectors(b, a);
  const L = d.length() + over;
  const g = new THREE.CylinderGeometry(r1, r0, L, radial, 1, false);
  g.translate(0, L / 2 - over * 0.5, 0);
  g.applyQuaternion(Q.setFromUnitVectors(UP, d.normalize()));
  g.translate(a.x, a.y, a.z);
  return g;
}

// =====================================================================
//  天空：水彩渐变 + 日月与光晕 + 墨染云带 + 星（月下：下半球为倒影天空）
// =====================================================================
function cloudCanvas(key, o) {
  return canvasOf('cloud-' + key, 1024, 256, (x, w, h) => {
    const per = 6;
    const g1 = grid(384, 96, (u, v) => fbm(u * per, (1 - v) * o.fy + 3.1, o.seed, 5, per, 0));
    const g2 = grid(512, 128, (u, v) => fbm(u * per * 3, (1 - v) * o.fy * 2.2, o.seed + 9, 3, per * 3, 0));
    pixels(x, w, h, (i, j, d, k) => {
      const u = i / w;
      const vv = j / h;
      const v = 1 - vv;
      const n = gs(g1, u, vv);
      const n2 = gs(g2, u, vv);
      const band = sst(0.0, o.lo, v) * (1 - sst(o.hi, 1.0, v));
      const dens = Math.min(1, sst(o.thr, o.thr + o.soft, n * 0.8 + n2 * 0.25) * band);
      const edge = Math.min(1, dens * (1 - dens) * 4);
      d[k] = edge * 255;
      d[k + 1] = n2 * 255;
      d[k + 2] = 0;
      d[k + 3] = dens * 255;
    });
  });
}
function skyDome(C, U) {
  const o = C.sky;
  const m = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      top: { value: new THREE.Color(o.top) },
      mid: { value: new THREE.Color(o.mid) },
      hor: { value: new THREE.Color(o.hor) },
      bot: { value: new THREE.Color(o.bot) },
      sun: { value: new THREE.Vector3(...o.sunDir).normalize() },
      sunCol: { value: new THREE.Color(o.sunCol) },
      halo: { value: new THREE.Color(o.halo) },
      sunSize: { value: o.sunSize },
      haloAmt: { value: o.haloAmt },
      moonTex: { value: o.moonTex || 0 },
      stars: { value: o.stars || 0 },
      mirror: { value: o.mirror || 0 },
      camY: { value: 1.6 },
      cloudA: { value: new THREE.Color(o.cloudA) },
      cloudB: { value: new THREE.Color(o.cloudB) },
      cloudOp: { value: o.cloudOp },
      clouds: { value: T(cloudCanvas(C.id, o.cl), { repS: true, data: true }) },
      uT: U.t,
    },
    vertexShader: `varying vec3 vD; void main(){ vD = position; vec4 p = projectionMatrix * modelViewMatrix * vec4(position,1.0); gl_Position = p.xyww; }`,
    fragmentShader: `uniform vec3 top, mid, hor, bot, sunCol, sun, halo, cloudA, cloudB; uniform float sunSize, haloAmt, moonTex, stars, mirror, cloudOp, uT, camY; uniform sampler2D clouds; varying vec3 vD;
      ${GL_HASH}
      vec3 skyCol(vec3 d, float withClouds){
        float h = d.y;
        vec3 c = mix(hor, mid, smoothstep(0.0, 0.2, h));
        c = mix(c, top, smoothstep(0.16, 0.8, h));
        float s = clamp(dot(d, sun), -1.0, 1.0);
        float ang = acos(s);
        // 星
        if (stars > 0.0) {
          vec3 sd = d * 240.0; vec3 id = floor(sd);
          float r = fract(sin(dot(id, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
          vec3 f = fract(sd) - 0.5;
          float st = step(0.9955, r) * smoothstep(0.08, 0.4, h) * exp(-dot(f, f) * 22.0);
          c += st * stars * (0.55 + 0.45 * sin(uT * 1.7 + r * 90.0)) * vec3(0.9, 0.93, 1.0);
        }
        // 光晕
        c += halo * (exp(-ang * 14.0) * 0.6 + exp(-ang * 3.2) * 0.22) * haloAmt;
        // 日 / 月盘（月面斑驳 + 边缘略暗）
        float disc = 1.0 - smoothstep(sunSize * 0.94, sunSize, ang);
        if (disc > 0.0) {
          vec3 rt = normalize(cross(sun, vec3(0.0, 1.0, 0.0)));
          vec3 up = cross(rt, sun);
          vec2 q = vec2(dot(d, rt), dot(d, up)) / sunSize;
          float mt = jlNoise(q * 2.6 + 4.0) * 0.6 + jlNoise(q * 6.0 + 1.0) * 0.4;
          vec3 dc = sunCol * (1.0 - moonTex * smoothstep(0.42, 0.75, mt) * 0.22) * (1.0 - 0.18 * dot(q, q));
          c = mix(c, dc, disc);
        }
        // 墨云
        if (withClouds > 0.0 && h > -0.02) {
          float u = atan(d.x, -d.z) / 6.2831853 + 0.5 + uT * 0.0012;
          vec4 cl = texture2D(clouds, vec2(u, clamp(h / 0.55, 0.0, 1.0)));
          float a = cl.a * cloudOp * smoothstep(-0.02, 0.03, h);
          vec3 cc = mix(cloudA, cloudB, cl.r * 0.8 + cl.g * 0.2);
          cc += halo * haloAmt * exp(-ang * 4.5) * (0.35 + 0.9 * cl.r);
          c = mix(c, cc, a);
        }
        return c;
      }
      void main(){
        vec3 d = normalize(vD);
        vec3 c;
        if (d.y >= 0.0) c = skyCol(d, 1.0);
        else if (mirror > 0.5) {
          // 水面倒影：按水面交点做轻微波动
          float dist = camY / max(-d.y, 0.004);
          vec2 P = d.xz * dist;
          float wob = sin(P.y * 1.7 + uT * 1.3) * 0.55 + sin(P.x * 1.1 - uT * 0.9) * 0.3 + sin((P.x + P.y) * 3.3 + uT * 2.1) * 0.15;
          vec3 md = normalize(vec3(d.x + wob * 0.012 * (-d.y * 6.0 + 0.2), -d.y, d.z));
          c = skyCol(md, 1.0) * 0.62;
        } else c = mix(hor, bot, pow(clamp(-d.y * 3.0, 0.0, 1.0), 0.6));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.SphereGeometry(500, 48, 24), m);
  mesh.renderOrder = -10;
  mesh.frustumCulled = false;
  return mesh;
}

// =====================================================================
//  远山：脊线数据贴图 + 着色器（浓墨勾脊、淡墨晕染、山脚入雾、皴擦）
// =====================================================================
function ridgeTex(seed, n, peaks, rough) {
  const r = rng(seed);
  const P = [];
  // 主峰圆浑（指数 1.5~2.4），偶有尖峰；小峦多而低
  for (let k = 0; k < peaks; k++) P.push([r(), 0.45 + r() * 0.55, 0.022 + r() * 0.05, r() < 0.25 ? 1.15 + r() * 0.2 : 1.5 + r() * 0.9]);
  for (let k = 0; k < peaks * 3; k++) P.push([r(), 0.1 + r() * 0.35, 0.008 + r() * 0.024, 1.4 + r() * 0.8]);
  const main = new Float32Array(n);
  let mn = 1e9;
  let mx = -1e9;
  for (let i = 0; i < n; i++) {
    const u = i / n;
    let y = 0;
    for (const [c, hgt, w, pw] of P) {
      let du = Math.abs(u - c);
      du = Math.min(du, 1 - du);
      const t = du / w;
      y += Math.exp(14 * hgt * Math.exp(-Math.pow(t, pw)));
    }
    y = Math.log(y / P.length + 1e-6) / 14;
    y += (fbm(u * 24, 0.5, seed + 3, 4, 24, 0) - 0.5) * rough + (fbm(u * 90, 2.5, seed + 7, 3, 90, 0) - 0.5) * rough * 0.35;
    main[i] = y;
    mn = Math.min(mn, y);
    mx = Math.max(mx, y);
  }
  const d = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    const y = (main[i] - mn) / (mx - mn);
    const u = i / n;
    const s2 = y - 0.1 - 0.2 * fbm(u * 9, 7.7, seed + 11, 3, 9, 0);
    d[i * 4] = Math.round(y * 255);
    d[i * 4 + 1] = Math.round(Math.max(0, s2) * 255);
    d[i * 4 + 2] = 0;
    d[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(d, n, 1, THREE.RGBAFormat);
  t.wrapS = THREE.RepeatWrapping;
  t.magFilter = t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
function cunCanvas() {
  return canvasOf('cun', 512, 512, (x, w, h) => {
    x.fillStyle = '#fff';
    x.fillRect(0, 0, w, h);
    const r = rng(77);
    x.lineCap = 'round';
    // 披麻皴：顺山势下垂的长线
    for (let i = 0; i < 260; i++) {
      const x0 = r() * w;
      const y0 = r() * h;
      const L = 40 + r() * 120;
      const bend = (r() - 0.5) * 40;
      x.strokeStyle = `rgba(0,0,0,${0.12 + r() * 0.28})`;
      x.lineWidth = 0.8 + r() * 2.4;
      wrapDraw(w, h, x0, y0, L + 40, (X, Y) => {
        x.beginPath();
        x.moveTo(X, Y);
        x.quadraticCurveTo(X + bend, Y + L * 0.5, X + bend * 0.4 + (r() - 0.5) * 10, Y + L);
        x.stroke();
      });
    }
    // 苔点
    for (let i = 0; i < 700; i++) {
      const x0 = r() * w;
      const y0 = r() * h;
      x.fillStyle = `rgba(0,0,0,${0.15 + r() * 0.35})`;
      const rr = 0.8 + r() * 2.6;
      wrapDraw(w, h, x0, y0, 4, (X, Y) => {
        x.beginPath();
        x.ellipse(X, Y, rr * 1.6, rr, (r() - 0.5) * 0.5, 0, TAU);
        x.fill();
      });
    }
  });
}
let CUN = null;
function mountainLayer(o, U, mirrorY) {
  if (!CUN) {
    CUN = T(cunCanvas(), { rep: true, data: true });
    CUN.userData.keep = true;
  }
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    uniforms: {
      ridge: { value: ridgeTex(o.seed, 2048, o.peaks || 14, o.rough ?? 0.12) },
      cun: { value: CUN },
      ink: { value: new THREE.Color(o.ink) },
      mist: { value: new THREE.Color(o.mist) },
      op: { value: o.op ?? 1 },
      rep: { value: o.rep || 14 },
      repV: { value: o.repV || 1 },
      fadeLo: { value: o.fade ?? 0.35 },
      stroke: { value: o.stroke ?? 0.6 },
      edgeK: { value: o.edgeK ?? 1 },
    },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform sampler2D ridge, cun; uniform vec3 ink, mist; uniform float op, rep, repV, fadeLo, stroke, edgeK; varying vec2 vUv;
      void main(){
        vec4 R = texture2D(ridge, vec2(vUv.x, 0.5));
        float h = R.r * 0.92 + 0.04;
        float v = vUv.y;
        float aa = fwidth(v) * 1.2 + 1e-5;
        float inside = 1.0 - smoothstep(h - aa, h + aa, v);
        if (inside < 0.003) discard;
        float d = max(h - v, 0.0);
        float edge = exp(-d * 28.0 * edgeK);
        float wash = exp(-d * 5.0);
        float h2 = R.g * 0.92 + 0.04;
        float fold = exp(-max(v - h2, 0.0) * 70.0) * step(v, h2 + 0.01) * smoothstep(0.0, 0.02, h - h2) * 0.55;
        float fold2 = exp(-d * 14.0) * 0.0;
        float tx = texture2D(cun, vec2(vUv.x * rep, v * repV)).r;
        float dens = clamp(0.2 + 0.5 * wash + 0.4 * edge + fold * (0.4 + 0.6 * wash) + fold2, 0.0, 1.0);
        dens *= mix(1.0, 0.55 + 0.9 * (1.0 - tx), stroke * smoothstep(0.0, 0.5, wash));
        vec3 col = mix(mist, ink, clamp(dens, 0.0, 1.0));
        float a = inside * smoothstep(0.0, fadeLo, v) * op;
        gl_FragColor = vec4(col, a);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(o.r, o.r, o.h, 128, 1, true), m);
  mesh.position.y = o.y0 + o.h / 2;
  mesh.userData.follow = true;
  mesh.renderOrder = o.order;
  mesh.frustumCulled = false;
  return mesh;
}
// 雾带：软云贴图的环
function mistCanvas() {
  return canvasOf('mist', 1024, 128, (x, w, h) => {
    pixels(x, w, h, (i, j, d, k) => {
      const u = i / w;
      const v = j / h;
      const n = fbm(u * 8, v * 2.2, 51, 5, 8, 0);
      const a = sst(0.32, 0.75, n) * Math.sin(Math.PI * v) ** 0.8;
      d[k] = d[k + 1] = d[k + 2] = 255;
      d[k + 3] = a * 255;
    });
  });
}
function mistBand(o, U) {
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.BackSide,
    fog: false,
    uniforms: { map: { value: T(mistCanvas(), { repS: true, data: true }) }, col: { value: new THREE.Color(o.col) }, op: { value: o.op }, rep: { value: o.rep || 3 }, spd: { value: o.spd || 0.003 }, uT: U.t },
    vertexShader: `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 col; uniform float op, rep, spd, uT; varying vec2 vUv;
      void main(){
        float a = texture2D(map, vec2(vUv.x * rep + uT * spd, vUv.y)).a;
        float b = texture2D(map, vec2(vUv.x * rep * 1.7 - uT * spd * 0.6 + 0.37, vUv.y * 0.8 + 0.1)).a;
        float prof = smoothstep(0.0, 0.25, vUv.y) * (1.0 - smoothstep(0.35, 1.0, vUv.y));
        gl_FragColor = vec4(col, clamp((a * 0.7 + b * 0.5) * prof * op + prof * op * 0.35, 0.0, 1.0));
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(o.r, o.r, o.h, 96, 1, true), m);
  mesh.position.y = o.y0 + o.h / 2;
  mesh.userData.follow = o.follow !== false;
  mesh.renderOrder = o.order;
  mesh.frustumCulled = false;
  return mesh;
}

// =====================================================================
//  地面：两种细节贴图（世界坐标平铺，周期不同以破除重复）+ 宏观遮罩 + 凹凸 + 湿润反光 / 雪面闪烁
// =====================================================================
function groundMat(U, o) {
  const m = new THREE.MeshLambertMaterial({ color: o.tint ?? 0xffffff });
  const hasC = !!o.C;
  m.userData.tex = [o.A, o.B, o.C, o.M];
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, {
      tA: { value: o.A },
      tB: { value: o.B },
      tC: { value: o.C || o.A },
      tM: { value: o.M },
      sA: { value: o.sA },
      sB: { value: o.sB },
      sC: { value: o.sC || o.sA },
      sM: { value: o.sM },
      uBump: { value: o.bump ?? 1.5 },
      uWet: { value: o.wet || 0 },
      uWetLo: { value: o.wetLo ?? 0.4 },
      uWetCol: { value: new THREE.Color(o.wetCol ?? 0xffffff) },
      uSpark: { value: o.spark || 0 },
      uSparkCol: { value: new THREE.Color(o.sparkCol ?? 0xffffff) },
      uT: U.t,
    });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGw;').replace('#include <project_vertex>', '#include <project_vertex>\nvGw = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    s.fragmentShader = s.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D tA, tB, tC, tM; uniform float sA, sB, sC, sM, uBump, uWet, uWetLo, uSpark, uT; uniform vec3 uWetCol, uSparkCol; varying vec3 vGw;
        ${GL_HASH}
        vec3 jlBump(vec3 sp, vec3 sn, vec2 dh, float fd) { vec3 sx = normalize(dFdx(sp)); vec3 sy = normalize(dFdy(sp)); vec3 r1 = cross(sy, sn); vec3 r2 = cross(sn, sx); float det = dot(sx, r1) * fd; vec3 g = sign(det) * (dh.x * r1 + dh.y * r2); return normalize(abs(det) * sn - g); }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec4 gM = texture2D(tM, vGw.xz / sM + 0.5);
        vec4 gC = mix(texture2D(tA, vGw.xz / sA), texture2D(tB, vGw.xz / sB), gM.r);
        ${hasC ? 'gC = mix(gC, texture2D(tC, vGw.xz / sC), gM.b);' : ''}
        float gH = gC.a;
        float gWet = uWet * smoothstep(uWetLo, uWetLo - 0.14, gM.g) * smoothstep(0.98, 0.62, gH);
        diffuseColor.rgb *= gC.rgb * (0.72 + 0.56 * gM.g) * (1.0 - 0.35 * gWet);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        normal = jlBump(-vViewPosition, normal, vec2(dFdx(gH), dFdy(gH)) * uBump * (1.0 - gWet * 0.8), faceDirection);`,
      )
      .replace(
        '#include <opaque_fragment>',
        `{ vec3 gV = normalize(cameraPosition - vGw);
          float gFr = pow(1.0 - clamp(gV.y, 0.0, 1.0), 4.0);
          outgoingLight = mix(outgoingLight, uWetCol, gWet * (0.06 + 0.4 * gFr));
          if (uSpark > 0.0) {
            vec2 gq = vGw.xz * 22.0;
            vec2 gc = floor(gq);
            vec2 gf = fract(gq) - 0.5;
            float gs = jlHash(gc + floor(gV.xz * 9.0 + gV.y * 4.0) * 13.0);
            vec2 go = vec2(jlHash(gc + 3.1), jlHash(gc + 7.7)) - 0.5;
            float gd = length(cameraPosition - vGw);
            float gR = 0.08 + 0.12 * jlHash(gc + 1.7);
            float gDot = smoothstep(gR, gR * 0.25, length(gf - go * 0.6));
            float gFade = smoothstep(18.0, 2.0, gd) * (1.0 - smoothstep(0.2, 0.5, fwidth(gq.x)));
            outgoingLight += uSparkCol * step(0.985, gs) * gDot * uSpark * (0.3 + gM.g) * gFade;
          } }
        #include <opaque_fragment>`,
      );
  };
  m.customProgramCacheKey = () => 'jlground' + (hasC ? 'c' : '');
  return m;
}
// 极坐标网格地面（竞技场内平整，外圈起伏）
function groundGeo(hfn, hi, Rmax = 260) {
  const radii = [];
  let r = 0;
  while (r < Rmax) {
    radii.push(r);
    r += r < 15 ? 2.5 : r < 46 ? (hi ? 0.7 : 1.1) : r < 110 ? 3 : 18;
  }
  radii.push(Rmax);
  const seg = hi ? 200 : 120;
  const pos = [];
  const idx = [];
  for (let i = 0; i < radii.length; i++) {
    for (let j = 0; j <= seg; j++) {
      const a = (j / seg) * TAU;
      const x = Math.cos(a) * radii[i];
      const z = Math.sin(a) * radii[i];
      pos.push(x, hfn(x, z), z);
    }
  }
  const W = seg + 1;
  for (let i = 0; i < radii.length - 1; i++)
    for (let j = 0; j < seg; j++) {
      const a = i * W + j;
      const b = a + W;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}
function macroCanvas(key, S, fn) {
  return canvasOf('macro-' + key, 256, 256, (x, w, h) => {
    pixels(x, w, h, (i, j, d, k) => {
      const X = (i / w - 0.5) * S;
      const Z = (j / h - 0.5) * S;
      const [a, b, c] = fn(X, Z, Math.hypot(X, Z));
      d[k] = Math.max(0, Math.min(255, a * 255));
      d[k + 1] = Math.max(0, Math.min(255, b * 255));
      d[k + 2] = Math.max(0, Math.min(255, c * 255));
      d[k + 3] = 255;
    });
  });
}

// ---------- 地面细节贴图 ----------
// 不规则青石板（扭曲的抖动网格 Voronoi，可平铺）
function flagstoneCanvas(key, o) {
  return canvasOf('flag-' + key, o.size || 512, o.size || 512, (x, w, h) => {
    const G = o.cells;
    const pts = [];
    for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) pts.push([i + 0.08 + hsh(i, j, o.seed) * 0.84, j + 0.08 + hsh(i, j, o.seed + 1) * 0.84, hsh(i, j, o.seed + 2), hsh(i, j, o.seed + 3)]);
    const wx = grid(128, 128, (u, v) => fbm(u * 4, v * 4, o.seed + 11, 3, 4, 4) - 0.5);
    const wy = grid(128, 128, (u, v) => fbm(u * 4, v * 4, o.seed + 12, 3, 4, 4) - 0.5);
    const grain = grid(256, 256, (u, v) => fbm(u * 24, v * 24, o.seed + 5, 3, 24, 24));
    const big = grid(64, 64, (u, v) => fbm(u * 3, v * 3, o.seed + 6, 3, 3, 3));
    const lich = grid(128, 128, (u, v) => fbm(u * 12, v * 12, o.seed + 8, 3, 12, 12));
    const base = hex3(o.stone);
    const gapC = hex3(o.gap);
    const moss = hex3(o.moss);
    pixels(x, w, h, (i, j, d, k) => {
      const u = i / w;
      const v = j / h;
      const px = (u + gs(wx, u, v) * 0.09) * G;
      const py = (v + gs(wy, u, v) * 0.09) * G;
      const cx = Math.floor(px);
      const cy = Math.floor(py);
      let f1 = 9;
      let f2 = 9;
      let id = null;
      for (let oy = -1; oy <= 1; oy++)
        for (let ox = -1; ox <= 1; ox++) {
          const gx = cx + ox;
          const gy = cy + oy;
          const mx = ((gx % G) + G) % G;
          const my = ((gy % G) + G) % G;
          const p = pts[my * G + mx];
          const dx = gx + (p[0] - mx) - px;
          const dy = gy + (p[1] - my) - py;
          const dd = Math.sqrt(dx * dx + dy * dy);
          if (dd < f1) {
            f2 = f1;
            f1 = dd;
            id = p;
          } else if (dd < f2) f2 = dd;
        }
      const e = f2 - f1;
      const gr = gs(grain, u, v);
      const fine = hsh(i, j, 9) - 0.5;
      const gw = o.gw * (0.7 + id[3] * 0.8);
      const bevel = sst(gw, gw + 0.16, e);
      const tone = 0.8 + id[2] * 0.32 + (gr - 0.5) * 0.3 + fine * 0.07;
      const warm = id[3];
      let c = mix3(base, mix3(base, [150, 135, 112], 0.6), warm * 0.45).map((q) => q * tone * (0.72 + 0.28 * bevel));
      const li = sst(0.6, 0.72, gs(lich, u, v)) * id[2];
      c = mix3(c, [196, 200, 182], li * 0.3);
      c = mix3(c, moss, sst(0.58, 0.8, gs(big, u, v)) * 0.3 * (1 - bevel * 0.5));
      const inGap = 1 - sst(gw * 0.55, gw, e);
      const gc = mix3(gapC, moss, sst(0.35, 0.65, gr) * 0.85);
      c = mix3(c, gc, inGap);
      d[k] = c[0];
      d[k + 1] = c[1];
      d[k + 2] = c[2];
      d[k + 3] = 140 + 115 * (bevel * (0.88 + 0.12 * gr)) * (1 - inGap * 0.9);
    });
  });
}
// 落叶 / 泥土 / 苔藓（地面主体）
function litterCanvas(key, o) {
  return canvasOf('litter-' + key, 1024, 1024, (x, w, h) => {
    const b = hex3(o.base);
    const mo = hex3(o.moss);
    const n1 = grid(256, 256, (u, v) => fbm(u * 8, v * 8, o.seed, 5, 8, 8));
    const n2 = grid(64, 64, (u, v) => fbm(u * 3, v * 3, o.seed + 1, 3, 3, 3));
    const n3 = grid(256, 256, (u, v) => fbm(u * 28, v * 28, o.seed + 2, 2, 28, 28));
    pixels(x, w, h, (i, j, d, k) => {
      const u = i / w;
      const v = j / h;
      const n = gs(n1, u, v);
      const m2 = gs(n2, u, v);
      const f = hsh(i, j, 3) - 0.5;
      const g = gs(n3, u, v);
      let c = b.map((q) => q * (0.74 + n * 0.42 + (g - 0.5) * 0.25 + f * 0.1));
      const mm = sst(0.5, 0.68, m2 + (g - 0.5) * 0.25) * o.mossAmt;
      c = mix3(c, mo.map((q) => q * (0.8 + g * 0.4)), mm);
      d[k] = c[0];
      d[k + 1] = c[1];
      d[k + 2] = c[2];
      d[k + 3] = 150 + n * 40 + g * 25 + mm * 25;
    });
    const r = rng(o.seed + 5);
    // 卵石
    for (let i = 0; i < o.pebbles; i++) {
      const px = r() * w;
      const py = r() * h;
      const rr = 2.5 + r() * 7;
      const t = 0.6 + r() * 0.5;
      wrapDraw(w, h, px, py, rr + 4, (X, Y) => {
        x.fillStyle = `rgba(20,24,20,0.3)`;
        x.beginPath();
        x.ellipse(X + 1.2, Y + 1.6, rr, rr * 0.75, 0.3, 0, TAU);
        x.fill();
        x.fillStyle = rgba(o.pebble.map((q) => q * t));
        x.beginPath();
        x.ellipse(X, Y, rr, rr * 0.75, 0.3, 0, TAU);
        x.fill();
        x.fillStyle = 'rgba(255,255,255,0.1)';
        x.beginPath();
        x.ellipse(X - rr * 0.25, Y - rr * 0.25, rr * 0.45, rr * 0.3, 0.3, 0, TAU);
        x.fill();
      });
    }
    // 落叶：细长披针形竹叶（成簇散落）
    let cxp = r() * w;
    let cyp = r() * h;
    for (let i = 0; i < o.leaves; i++) {
      if (r() < 0.12) {
        cxp = r() * w;
        cyp = r() * h;
      }
      const px = cxp + (r() - 0.5) * 220;
      const py = cyp + (r() - 0.5) * 220;
      const L = o.leafL * (0.6 + r() * 0.7);
      const Wd = L * (0.1 + r() * 0.05);
      const a = r() * TAU;
      const col = o.leafCols[Math.floor(r() * o.leafCols.length)];
      const t = 0.75 + r() * 0.4;
      const al = 0.55 + r() * 0.45;
      wrapDraw(w, h, ((px % w) + w) % w, ((py % h) + h) % h, L, (X, Y) => {
        x.save();
        x.translate(X, Y);
        x.rotate(a);
        x.fillStyle = 'rgba(15,18,12,0.22)';
        x.beginPath();
        x.moveTo(-L / 2 + 1.5, 1.5);
        x.quadraticCurveTo(-L * 0.1, -Wd + 1.5, L / 2 + 1.5, 1.5);
        x.quadraticCurveTo(-L * 0.1, Wd + 1.5, -L / 2 + 1.5, 1.5);
        x.fill();
        x.fillStyle = rgba(col.map((q) => q * t), al);
        x.beginPath();
        x.moveTo(-L / 2, 0);
        x.quadraticCurveTo(-L * 0.1, -Wd, L / 2, 0);
        x.quadraticCurveTo(-L * 0.1, Wd, -L / 2, 0);
        x.fill();
        x.strokeStyle = 'rgba(30,25,10,0.3)';
        x.lineWidth = 0.8;
        x.beginPath();
        x.moveTo(-L / 2, 0);
        x.lineTo(L / 2, 0);
        x.stroke();
        x.restore();
      });
    }
  });
}
// 雪面：风纹 + 软起伏（A：踩踏过的场地，带脚印；B：平整新雪）
function snowCanvas(key, trampled) {
  return canvasOf('snow-' + key, 1024, 1024, (x, w, h) => {
    const n1 = grid(256, 256, (u, v) => fbm(u * 6, v * 6, 21, 5, 6, 6));
    const n2 = grid(128, 512, (u, v) => fbm(u * 3 + v * 0.0, v * 26, 22, 3, 3, 26));
    const n3 = grid(256, 256, (u, v) => fbm(u * 30, v * 30, 23, 2, 30, 30));
    pixels(x, w, h, (i, j, d, k) => {
      const u = i / w;
      const v = j / h;
      const n = gs(n1, u, v);
      const rip = gs(n2, u, v);
      const g = gs(n3, u, v);
      const f = hsh(i, j, 5) - 0.5;
      const sh = 0.86 + n * 0.14 + (rip - 0.5) * 0.12 + (g - 0.5) * 0.05 + f * 0.03;
      d[k] = 222 * sh;
      d[k + 1] = 230 * sh;
      d[k + 2] = Math.min(255, 246 * (sh + 0.02));
      d[k + 3] = 165 + n * 50 + (rip - 0.5) * 50 + (g - 0.5) * 20;
    });
    if (trampled) {
      const r = rng(31);
      // 脚印（成串、带蓝影）
      for (let i = 0; i < 70; i++) {
        let px = r() * w;
        let py = r() * h;
        let a = r() * TAU;
        const steps = 3 + Math.floor(r() * 6);
        for (let s = 0; s < steps; s++) {
          const side = s % 2 ? 1 : -1;
          const fx = px + Math.cos(a + Math.PI / 2) * 8 * side;
          const fy = py + Math.sin(a + Math.PI / 2) * 8 * side;
          wrapDraw(w, h, ((fx % w) + w) % w, ((fy % h) + h) % h, 24, (X, Y) => {
            x.save();
            x.translate(X, Y);
            x.rotate(a);
            const g = x.createRadialGradient(0, 0, 1, 0, 0, 13);
            g.addColorStop(0, 'rgba(112,132,178,0.38)');
            g.addColorStop(0.7, 'rgba(140,158,198,0.18)');
            g.addColorStop(1, 'rgba(140,158,198,0)');
            x.fillStyle = g;
            x.beginPath();
            x.ellipse(0, 0, 13, 6.5, 0, 0, TAU);
            x.fill();
            x.restore();
          });
          a += (r() - 0.5) * 0.3;
          px += Math.cos(a) * 30;
          py += Math.sin(a) * 30;
        }
      }
    }
  });
}
// 木甲板：错缝长板、木纹、钉、磨损
function plankCanvas(key, o) {
  return canvasOf('plank-' + key, 1024, 1024, (x, w, h) => {
    const rows = 16;
    const ph = h / rows;
    const base = hex3(o.wood);
    const r = rng(o.seed);
    const joints = [];
    for (let rI = 0; rI < rows; rI++) {
      const js = [];
      let p = r() * 300;
      while (p < w - 120) {
        js.push(p);
        p += 260 + r() * 420;
      }
      joints.push(js);
    }
    const grain = grid(64, 1024, (u, v) => fbm(u * 3, v * 64, o.seed + 2, 4, 3, 64));
    const wearG = grid(128, 128, (u, v) => fbm(u * 5, v * 5, o.seed + 3, 3, 5, 5));
    pixels(x, w, h, (i, j, d, k) => {
      const row = Math.floor(j / ph);
      const fy = (j - row * ph) / ph;
      const js = joints[row];
      let seg = js.length;
      let nearJ = 1e9;
      for (let q = 0; q < js.length; q++) {
        if (i < js[q] && seg === js.length) seg = q;
        nearJ = Math.min(nearJ, Math.abs(i - js[q]));
      }
      const tone = 0.82 + hsh(row, seg % js.length, o.seed) * 0.3;
      const u = i / w;
      const v = j / h;
      const gr = gs(grain, u + row * 0.37, v);
      const ring = Math.sin(gr * 40 + row) * 0.5 + 0.5;
      const wear = gs(wearG, u, v);
      let sh = tone * (0.84 + 0.12 * ring + 0.14 * (gr - 0.5)) * (0.9 + 0.2 * wear);
      const edge = Math.min(fy, 1 - fy);
      const gap = 1 - sst(0.012, 0.05, edge);
      const jg = 1 - sst(0.6, 2.2, nearJ);
      sh *= 1 - 0.18 * (1 - sst(0.02, 0.14, edge));
      let c = base.map((q) => q * sh);
      c = mix3(c, [22, 10, 8], Math.max(gap, jg) * 0.9);
      d[k] = c[0];
      d[k + 1] = c[1];
      d[k + 2] = c[2];
      d[k + 3] = 230 - Math.max(gap, jg) * 110 + (gr - 0.5) * 20;
    });
    // 铜钉
    for (let rI = 0; rI < rows; rI++)
      for (const q of joints[rI]) {
        for (const s of [-1, 1]) {
          const X = q + s * 7;
          const Y = rI * ph + ph * 0.5;
          for (const yy of [-ph * 0.28, ph * 0.28]) {
            x.fillStyle = 'rgba(25,14,10,0.8)';
            x.beginPath();
            x.arc(X, Y + yy, 2.6, 0, TAU);
            x.fill();
            x.fillStyle = 'rgba(190,150,90,0.35)';
            x.beginPath();
            x.arc(X - 0.6, Y + yy - 0.6, 1.2, 0, TAU);
            x.fill();
          }
        }
      }
  });
}
// 方砖地：缝、磨损、裂纹、缺角
function tileCanvas(key, o) {
  return canvasOf('tile-' + key, 1024, 1024, (x, w, h) => {
    const N = o.n;
    const ts = w / N;
    const base = hex3(o.stone);
    const gr = hex3(o.grout);
    const moss = hex3(o.moss);
    const grainG = grid(256, 256, (u, v) => fbm(u * 24, v * 24, o.seed + 1, 3, 24, 24));
    const stainG = grid(64, 64, (u, v) => fbm(u * 4, v * 4, o.seed + 2, 4, 4, 4));
    pixels(x, w, h, (i, j, d, k) => {
      const ti = Math.floor(i / ts);
      const tj = Math.floor(j / ts);
      const fx = (i - ti * ts) / ts;
      const fy = (j - tj * ts) / ts;
      const e = Math.min(fx, fy, 1 - fx, 1 - fy);
      const id = hsh(ti, tj, o.seed);
      const u = i / w;
      const v = j / h;
      const grain = gs(grainG, u, v);
      const stain = gs(stainG, u, v);
      const f = hsh(i, j, 7) - 0.5;
      const corner = Math.min(Math.hypot(fx, fy), Math.hypot(1 - fx, fy), Math.hypot(fx, 1 - fy), Math.hypot(1 - fx, 1 - fy));
      const chip = hsh(ti, tj, o.seed + 9) > 0.6 ? 1 - sst(0.05, 0.09 + 0.04 * grain, corner) : 0;
      const gw = 0.016;
      const inGap = Math.max(1 - sst(gw * 0.7, gw, e), chip);
      const bevel = sst(gw, gw + 0.06, e);
      let sh = (0.78 + id * 0.32 + (grain - 0.5) * 0.24 + f * 0.05) * (0.8 + 0.2 * bevel) * (0.78 + 0.34 * stain);
      sh *= 1 + 0.06 * sst(0.25, 0.05, Math.abs(fx - 0.5) * Math.abs(fy - 0.5) * 4);
      let c = base.map((q) => q * sh);
      c = mix3(c, moss, sst(0.62, 0.8, stain) * o.mossAmt * (1 - bevel * 0.7));
      c = mix3(c, mix3(gr, moss, o.mossAmt * sst(0.4, 0.7, grain)), inGap);
      d[k] = c[0];
      d[k + 1] = c[1];
      d[k + 2] = c[2];
      d[k + 3] = 140 + 110 * bevel * (1 - inGap) + (grain - 0.5) * 18;
    });
    const r = rng(o.seed + 3);
    x.lineCap = 'round';
    for (let c = 0; c < o.cracks; c++) {
      let px = r() * w;
      let py = r() * h;
      let a = r() * TAU;
      x.strokeStyle = `rgba(52,46,38,${0.18 + r() * 0.22})`;
      x.lineWidth = 1 + r() * 1.2;
      x.beginPath();
      x.moveTo(px, py);
      const n = 5 + Math.floor(r() * 8);
      for (let s = 0; s < n; s++) {
        a += (r() - 0.5) * 1.1;
        px += Math.cos(a) * (8 + r() * 14);
        py += Math.sin(a) * (8 + r() * 14);
        x.lineTo(px, py);
      }
      x.stroke();
    }
  });
}

// =====================================================================
//  场地墨圈：枯笔飞白的环形笔触
// =====================================================================
function strokeCanvas() {
  // 一笔墨环：实心笔肚 + 两侧飞白丝；笔压沿环起伏（可平铺）
  return canvasOf('ringstroke', 1024, 64, (x, w, h) => {
    const r = rng(5);
    x.fillStyle = '#000';
    x.fillRect(0, 0, w, h);
    const press = (u) => 0.62 + 0.22 * Math.sin(u * TAU * 2 + 0.7) + 0.1 * Math.sin(u * TAU * 5 + 2.1) + 0.06 * Math.sin(u * TAU * 11);
    // 笔肚
    for (let i = 0; i < w; i++) {
      const u = i / w;
      const p = press(u);
      const half = h * 0.4 * p;
      const c = h / 2 + Math.sin(u * TAU * 3) * 2;
      const g = x.createLinearGradient(0, c - half, 0, c + half);
      g.addColorStop(0, 'rgba(255,255,255,0.35)');
      g.addColorStop(0.2, 'rgba(255,255,255,0.92)');
      g.addColorStop(0.8, 'rgba(255,255,255,0.95)');
      g.addColorStop(1, 'rgba(255,255,255,0.4)');
      x.fillStyle = g;
      x.fillRect(i, c - half, 1, half * 2);
    }
    // 笔肚中的飞白（细暗丝）
    for (let s2 = 0; s2 < 18; s2++) {
      const off = (r() - 0.5) * 0.4;
      x.strokeStyle = `rgba(0,0,0,${0.25 + r() * 0.45})`;
      x.lineWidth = 0.8 + r() * 1.4;
      const ph = r() * TAU;
      let on = false;
      for (let i = 0; i <= w; i += 3) {
        const u = i / w;
        const y = h / 2 + off * h * press(u) + Math.sin(u * TAU * 3) * 2;
        const dry = fbm(u * 30, s2 * 1.9, 13, 2, 30, 0);
        if (dry < 0.5) {
          if (on) x.stroke();
          on = false;
          continue;
        }
        if (!on) {
          x.beginPath();
          x.moveTo(i, y);
          on = true;
        } else x.lineTo(i, y);
      }
      if (on) x.stroke();
    }
    // 两侧散丝
    for (let s2 = 0; s2 < 26; s2++) {
      const side = r() < 0.5 ? -1 : 1;
      const off = side * (0.36 + r() * 0.12);
      x.strokeStyle = `rgba(255,255,255,${0.3 + r() * 0.4})`;
      x.lineWidth = 0.8 + r() * 1.6;
      let on = false;
      for (let i = 0; i <= w; i += 3) {
        const u = i / w;
        const y = h / 2 + off * h * press(u) + Math.sin(u * TAU * 3) * 2;
        const dry = fbm(u * 24, s2 * 2.3 + 40, 14, 2, 24, 0);
        if (dry < 0.52) {
          if (on) x.stroke();
          on = false;
          continue;
        }
        if (!on) {
          x.beginPath();
          x.moveTo(i, y);
          on = true;
        } else x.lineTo(i, y);
      }
      if (on) x.stroke();
    }
  });
}
function inkRing(R, col, op, U) {
  const g = new THREE.Group();
  const tex = T(strokeCanvas(), { repS: true, data: true, an: 8 });
  const strip = (r0, r1, seg, rep) => {
    const pos = [];
    const uv = [];
    const idx = [];
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * TAU;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pos.push(c * r0, 0, s * r0, c * r1, 0, s * r1);
      uv.push((i / seg) * rep, 0, (i / seg) * rep, 1);
      if (i < seg) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx);
    return geo;
  };
  const m1 = new THREE.MeshBasicMaterial({ color: col, alphaMap: tex, transparent: true, opacity: op, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const m2 = m1.clone();
  m2.opacity = op * 0.55;
  const r1 = new THREE.Mesh(strip(R - 0.42, R + 0.42, 360, 6), m1);
  const r2 = new THREE.Mesh(strip(R + 0.62, R + 0.78, 360, 9), m2);
  r1.renderOrder = r2.renderOrder = -1;
  g.add(r1, r2);
  g.position.y = 0.015;
  g.userData.mats = [m1, m2];
  return g;
}

// =====================================================================
//  GPU 雨 / 涟漪 / 飘落物（雪、花瓣、竹叶）
// =====================================================================
function rainSystem(n, o, U) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const seed = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i++) seed[i] = Math.random();
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  g.instanceCount = n;
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uT: U.t, uCam: { value: new THREE.Vector3() }, col: { value: new THREE.Color(o.col) }, op: { value: o.op }, box: { value: o.box || 36 }, H: { value: o.H || 18 } },
    vertexShader: `uniform float uT, box, H; uniform vec3 uCam; attribute vec4 aSeed; varying float vA; varying vec2 vQ;
      void main(){
        float spd = 19.0 + aSeed.w * 8.0;
        vec3 p;
        p.y = mod(aSeed.y * H - uT * spd, H) - 1.0;
        vec2 xz = aSeed.xz * box + vec2(uT * 1.2, uT * 0.4);
        p.xz = mod(xz - uCam.xz + box * 0.5, box) - box * 0.5 + uCam.xz;
        vec3 dir = normalize(vec3(0.06, -1.0, 0.02));
        float dist = length(p - uCam);
        vec3 toC = normalize(uCam - p);
        vec3 side = normalize(cross(dir, toC));
        float wid = max(0.009, dist * 0.0021);
        float len = 0.55 + aSeed.w * 0.35;
        vec3 wp = p + side * position.x * wid - dir * (1.0 - position.y) * len;
        vA = smoothstep(0.6, 2.5, dist) * (1.0 - smoothstep(box * 0.32, box * 0.5, dist)) * (0.6 + 0.4 * aSeed.z);
        vQ = position.xy;
        gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
      }`,
    fragmentShader: `uniform vec3 col; uniform float op; varying float vA; varying vec2 vQ;
      void main(){
        float a = (1.0 - abs(vQ.x * 2.0)) * smoothstep(0.0, 0.6, vQ.y) * smoothstep(1.0, 0.9, vQ.y);
        gl_FragColor = vec4(col, a * vA * op);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.onBeforeRender = (r, s, cam) => m.uniforms.uCam.value.copy(cam.position);
  return mesh;
}
function rippleSystem(n, o, U) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1], 3));
  g.setIndex([0, 2, 1, 0, 3, 2]);
  const seed = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i++) seed[i] = Math.random();
  g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 4));
  g.instanceCount = n;
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: { uT: U.t, uCam: { value: new THREE.Vector3() }, col: { value: new THREE.Color(o.col) }, op: { value: o.op }, rad: { value: o.rad || 13 }, maxR: { value: o.maxR || 15.6 } },
    vertexShader: `uniform float uT, rad, maxR; uniform vec3 uCam; attribute vec4 aSeed; varying vec2 vQ; varying float vF; varying float vA;
      float h1(float n){ return fract(sin(n) * 43758.5453); }
      void main(){
        float cyc = uT * (0.9 + aSeed.w * 0.5) + aSeed.x * 10.0;
        float k = floor(cyc);
        vF = fract(cyc);
        vec2 c = uCam.xz + (vec2(h1(k * 12.9 + aSeed.y * 91.0), h1(k * 7.3 + aSeed.z * 57.0)) - 0.5) * 2.0 * rad;
        vA = 1.0 - smoothstep(maxR - 1.5, maxR, length(c));
        float s = 0.04 + vF * (0.11 + aSeed.y * 0.07);
        vQ = position.xz;
        gl_Position = projectionMatrix * viewMatrix * vec4(c.x + position.x * s, 0.03, c.y + position.z * s, 1.0);
      }`,
    fragmentShader: `uniform vec3 col; uniform float op; varying vec2 vQ; varying float vF; varying float vA;
      void main(){
        float r = length(vQ);
        float ring = smoothstep(0.7, 0.86, r) * (1.0 - smoothstep(0.88, 1.0, r));
        float ring2 = smoothstep(0.38, 0.48, r) * (1.0 - smoothstep(0.5, 0.6, r)) * 0.5;
        gl_FragColor = vec4(col, (ring + ring2) * (1.0 - vF) * op * vA);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  mesh.onBeforeRender = (r, s, cam) => m.uniforms.uCam.value.copy(cam.position);
  return mesh;
}
// kind: 0 雪（柔圆）1 花瓣（旋转翻飞）2 竹叶（细长旋转）
const _sz = new THREE.Vector2();
function fallSystem(n, o, U) {
  const g = new THREE.BufferGeometry();
  const seed = new Float32Array(n * 4);
  for (let i = 0; i < n * 4; i++) seed[i] = Math.random();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  g.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
  const cols = o.cols.map((c) => new THREE.Color(c));
  const m = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uT: U.t,
      uCam: { value: new THREE.Vector3() },
      uScale: { value: 400 },
      box: { value: o.box },
      H: { value: o.H },
      y0: { value: o.y0 ?? -0.5 },
      fall: { value: o.fall },
      size: { value: o.size },
      wind: { value: new THREE.Vector2(...(o.wind || [0.3, 0.1])) },
      c0: { value: cols[0] },
      c1: { value: cols[1] || cols[0] },
      op: { value: o.op ?? 1 },
      kind: { value: o.kind },
      blur: { value: o.blur || 0 },
    },
    vertexShader: `uniform float uT, uScale, box, H, y0, fall, size; uniform vec2 wind; uniform vec3 uCam; attribute vec4 aSeed;
      varying float vA; varying float vRot; varying float vFlip; varying float vMix;
      void main(){
        float f = fall * (0.65 + 0.7 * aSeed.w);
        vec3 p;
        p.y = mod(aSeed.y * H - uT * f, H) + y0;
        float sw = sin(uT * (0.6 + aSeed.w * 0.9) + aSeed.x * 40.0);
        vec2 xz = aSeed.xz * box + wind * uT + vec2(sw * 0.7, cos(uT * 0.5 + aSeed.z * 30.0) * 0.5);
        p.xz = mod(xz - uCam.xz + box * 0.5, box) - box * 0.5 + uCam.xz;
        vec4 mv = viewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        float d = -mv.z;
        gl_PointSize = min(64.0, size * (0.6 + 0.8 * aSeed.w) * uScale / max(d, 0.3));
        vA = smoothstep(0.25, 1.2, d) * (1.0 - smoothstep(box * 0.36, box * 0.5, length(p.xz - uCam.xz)));
        vRot = uT * (0.8 + aSeed.w * 2.2) + aSeed.x * 6.28;
        vFlip = cos(uT * (1.1 + aSeed.z * 1.7) + aSeed.y * 9.0);
        vMix = aSeed.z;
      }`,
    fragmentShader: `uniform vec3 c0, c1; uniform float op, kind, blur; varying float vA; varying float vRot; varying float vFlip; varying float vMix;
      void main(){
        vec2 q = gl_PointCoord - 0.5;
        float a;
        if (kind < 0.5) {
          a = 1.0 - smoothstep(0.12 - blur * 0.1, 0.5, length(q));
        } else {
          float cs = cos(vRot); float sn = sin(vRot);
          q = mat2(cs, -sn, sn, cs) * q;
          q.x /= max(abs(vFlip), 0.18);
          if (kind < 1.5) {
            float r = length(q * vec2(1.6, 1.0));
            a = 1.0 - smoothstep(0.3, 0.36, r + 0.12 * smoothstep(0.1, 0.4, q.y) * (1.0 - smoothstep(0.0, 0.08, abs(q.x))));
          } else {
            float w = 0.11 * (1.0 - pow(abs(q.y) * 2.1, 2.0));
            a = 1.0 - smoothstep(w - 0.02, w + 0.02, abs(q.x));
            a *= step(abs(q.y), 0.47);
          }
        }
        if (a < 0.02) discard;
        vec3 c = mix(c0, c1, vMix) * (kind > 0.5 ? (0.75 + 0.35 * abs(vFlip)) : 1.0);
        gl_FragColor = vec4(c, a * vA * op);
        #include <colorspace_fragment>
      }`,
  });
  const pts = new THREE.Points(g, m);
  pts.frustumCulled = false;
  pts.renderOrder = 2;
  pts.onBeforeRender = (r, s, cam) => {
    m.uniforms.uCam.value.copy(cam.position);
    r.getDrawingBufferSize(_sz);
    m.uniforms.uScale.value = _sz.y / (2 * Math.tan(((cam.fov || 60) * Math.PI) / 360));
  };
  return pts;
}

// =====================================================================
//  发光精灵 / 光晕贴图
// =====================================================================
let GLOW = null;
function glowTex() {
  if (GLOW) return GLOW;
  const c = canvasOf('glow', 128, 128, (x, w, h) => {
    const g = x.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0, 'rgba(255,255,255,1)');
    g.addColorStop(0.18, 'rgba(255,255,255,0.55)');
    g.addColorStop(0.45, 'rgba(255,255,255,0.16)');
    g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
  });
  GLOW = T(c);
  GLOW.userData.keep = true;
  return GLOW;
}
function glowSprite(col, s, op = 0.55) {
  const m = new THREE.SpriteMaterial({ map: glowTex(), color: col, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: op, fog: false });
  const sp = new THREE.Sprite(m);
  sp.scale.setScalar(s);
  sp.userData.base = op;
  sp.renderOrder = 3;
  return sp;
}

// =====================================================================
//  道具几何
// =====================================================================
// 山石：扰动的二十面体，块面分明；顶面着苔 / 积雪（顶点色）
// 松针云片：数个圆顶团块拼成扇形，底平顶圆（顶部积雪由 snow 着色）
function pinePad(seed) {
  const r = rng(seed);
  const parts = [];
  const n = 5 + Math.floor(r() * 3);
  for (let i = 0; i < n; i++) {
    let g = new THREE.IcosahedronGeometry(1, 2);
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    g = mergeVertices(g);
    const p = g.attributes.position;
    // 扇形排布的云头团块：中心高、外圈低，剪影成起伏的云片
    const a = (i / (n - 1 || 1) - 0.5) * 2.8 + (r() - 0.5) * 0.4;
    const L = i === 0 ? 0 : 0.5 + r() * 0.45;
    const ox = Math.sin(a) * L;
    const oz = Math.cos(a) * L * 0.7 - 0.1;
    const oy = i === 0 ? 0.1 : -L * 0.12 + (r() - 0.5) * 0.08;
    const sc = i === 0 ? 0.7 : 0.42 + r() * 0.26;
    const col = new Float32Array(p.count * 3);
    for (let k = 0; k < p.count; k++) {
      V1.fromBufferAttribute(p, k);
      const nz = 1 + (fbm(V1.x * 2.2 + seed + i * 5, V1.z * 2.2 + V1.y * 1.7, seed + i, 3) - 0.5) * 0.5;
      V1.multiplyScalar(nz);
      // 边缘松针簇：赤道附近的顶点按角度做锯齿外推，剪影呈放射状针丛
      const rim = 1 - Math.min(1, Math.abs(V1.y) * 2.2);
      const th = Math.atan2(V1.z, V1.x);
      const tuft = Math.pow(Math.abs(Math.sin(th * 7 + i * 1.7 + seed)), 3) * 0.32 + hsh(k, seed + i, 5) * 0.14;
      const rs = 1 + rim * tuft;
      const y = V1.y > 0 ? V1.y * 0.62 : Math.max(V1.y * 0.25, -0.14) - rim * tuft * 0.22;
      p.setXYZ(k, ox + V1.x * sc * rs, oy + y * sc + (r() - 0.5) * 0.02, oz + V1.z * sc * rs);
      // 底面深墨绿，侧缘石绿，略带针丛明暗
      const top = sst(-0.05, 0.35, V1.y);
      const f = 0.85 + tuft * 0.5;
      col[k * 3] = (0.07 + top * 0.1) * f;
      col[k * 3 + 1] = (0.14 + top * 0.2) * f;
      col[k * 3 + 2] = (0.12 + top * 0.12) * f;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    g.computeVertexNormals();
    parts.push(g);
  }
  const m = mergeGeometries(parts);
  for (const g of parts) g.dispose();
  return m;
}

function rockGeo(seed, s, o = {}) {
  // 平滑细分 + 斧劈皴式的层理与棱线（不再是低多边形块面）
  let g = new THREE.IcosahedronGeometry(1, o.detail ?? 3);
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position;
  const r = rng(seed);
  const sx = 0.8 + r() * 0.6;
  const sz = 0.7 + r() * 0.5;
  const sy = o.flat ?? 0.55 + r() * 0.35;
  const cut = 0.35 + r() * 0.4;
  const crev = new Float32Array(p.count);
  for (let i = 0; i < p.count; i++) {
    V1.fromBufferAttribute(p, i);
    const n = fbm(V1.x * 1.3 + seed, V1.z * 1.3 + V1.y * 0.7, seed, 3) - 0.5;
    const rid = 1 - Math.abs(fbm(V1.x * 2.6 + seed * 0.3, V1.y * 2.6 + V1.z * 1.9, seed + 9, 2) * 2 - 1);
    const k = 1 + n * 0.5 + rid * 0.1;
    crev[i] = sst(0.55, 0.95, rid) * 0.6 + sst(0, -0.25, n) * 0.6;
    V1.multiplyScalar(k);
    // 顶部斜削的平台面 + 细层理
    if (V1.y > cut) V1.y = cut + (V1.y - cut) * 0.35;
    V1.y += Math.sin(V1.y * 11 + n * 4) * 0.025;
    V1.set(V1.x * sx, Math.max(V1.y * sy, -0.25), V1.z * sz);
    p.setXYZ(i, V1.x * s, V1.y * s, V1.z * s);
  }
  g.computeVertexNormals();
  const n = g.attributes.normal;
  const col = new Float32Array(g.attributes.position.count * 3);
  const top = new THREE.Color(o.top ?? 0x5d7050);
  const side = new THREE.Color(o.side ?? 0x6a6e66);
  const dark = new THREE.Color(o.dark ?? 0x2f332e);
  const c = new THREE.Color();
  for (let i = 0; i < g.attributes.position.count; i++) {
    const ny = n.getY(i);
    const y = g.attributes.position.getY(i) / s;
    c.copy(side).lerp(dark, Math.min(1, sst(0.1, -0.5, y) * 0.8 + crev[i] * 0.55));
    c.lerp(top, sst(0.45, 0.8, ny) * (o.topAmt ?? 0.8));
    const f = 0.92 + hsh(i, seed, 7) * 0.16;
    col[i * 3] = c.r * f;
    col[i * 3 + 1] = c.g * f;
    col[i * 3 + 2] = c.b * f;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

// 中式屋顶：庑殿 / 攒尖 / 歇山式盝顶 / 墙帽。eave 与 apex 为对应角点（xz）
function roofGeo(o) {
  const { eave, apex, h, lift = 0.4, ext = 0.25, seg = 8, rings = 8, thick = 0.12, tile = 0.32 } = o;
  const n = eave.length;
  const cx = eave.reduce((a, p) => a + p[0], 0) / n;
  const cz = eave.reduce((a, p) => a + p[1], 0) / n;
  const cols = n * seg + 1;
  const P = [];
  const pt = (k, s, t) => {
    const e0 = eave[k % n];
    const e1 = eave[(k + 1) % n];
    const a0 = apex[k % n];
    const a1 = apex[(k + 1) % n];
    const ex = lerp(e0[0], e1[0], s);
    const ez = lerp(e0[1], e1[1], s);
    const ax = lerp(a0[0], a1[0], s);
    const az = lerp(a0[1], a1[1], s);
    let x = lerp(ex, ax, t);
    let z = lerp(ez, az, t);
    const cf = Math.pow(Math.abs(2 * s - 1), 3);
    const fall = Math.pow(1 - t, 3);
    const dx = x - cx;
    const dz = z - cz;
    const dl = Math.hypot(dx, dz) || 1;
    x += (dx / dl) * ext * cf * fall;
    z += (dz / dl) * ext * cf * fall;
    const y = h * (0.22 * t + 0.78 * t * t) + lift * cf * fall;
    return [x, y, z];
  };
  const pos = [];
  const uv = [];
  const idx = [];
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    let acc = 0;
    for (let c = 0; c < cols; c++) {
      const k = Math.min(n - 1, Math.floor(c / seg));
      const s = c === cols - 1 ? 1 : (c - k * seg) / seg;
      const p = pt(k, s, t);
      pos.push(...p);
      if (c > 0) {
        const q = pos.slice(pos.length - 6, pos.length - 3);
        acc += Math.hypot(p[0] - q[0], p[2] - q[2]);
      }
      const e0 = eave[k % n];
      const e1 = eave[(k + 1) % n];
      const sideLen = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]);
      uv.push(((k * sideLen + s * sideLen) * 1) / tile, (t * Math.max(h, 1)) / tile / 2.2);
    }
  }
  for (let r = 0; r < rings; r++)
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + cols;
      idx.push(a, a + 1, b, a + 1, b + 1, b);
    }
  const top = new THREE.BufferGeometry();
  top.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  top.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  top.setIndex(idx);
  top.computeVertexNormals();
  // 檐口封檐板 + 檐下（暗色）
  const up = [];
  const uidx = [];
  const tIn = o.tIn ?? 0.42;
  const ur = 3;
  for (let r = 0; r <= ur + 1; r++) {
    for (let c = 0; c < cols; c++) {
      const k = Math.min(n - 1, Math.floor(c / seg));
      const s = c === cols - 1 ? 1 : (c - k * seg) / seg;
      let p;
      if (r === 0) p = pt(k, s, 0);
      else {
        const t = ((r - 1) / ur) * tIn;
        p = pt(k, s, t);
        p[1] -= thick;
      }
      up.push(...p);
    }
  }
  for (let r = 0; r < ur + 1; r++)
    for (let c = 0; c < cols - 1; c++) {
      const a = r * cols + c;
      const b = a + cols;
      uidx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  const under = new THREE.BufferGeometry();
  under.setAttribute('position', new THREE.Float32BufferAttribute(up, 3));
  under.setIndex(uidx);
  under.computeVertexNormals();
  // 垂脊 + 正脊
  const ridges = [];
  const rr = o.ridgeR ?? Math.max(0.05, thick * 0.7);
  for (let k = 0; k < n; k++) {
    const pts = [];
    for (let i = 0; i <= 10; i++) {
      const p = pt(k, 0, (i / 10) * 0.985);
      pts.push(new THREE.Vector3(p[0], p[1] + rr * 0.6, p[2]));
    }
    ridges.push(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 16, rr, 5, false));
  }
  for (let k = 0; k < n; k++) {
    const a0 = apex[k];
    const a1 = apex[(k + 1) % n];
    const L = Math.hypot(a1[0] - a0[0], a1[1] - a0[1]);
    if (L > 0.05) {
      const b = new THREE.BoxGeometry(L + rr * 2, rr * 3.2, rr * 2.2);
      b.rotateY(-Math.atan2(a1[1] - a0[1], a1[0] - a0[0]));
      b.translate((a0[0] + a1[0]) / 2, h + rr * 1.2, (a0[1] + a1[1]) / 2);
      ridges.push(b);
      // 正脊两端起翘（鸱吻的抽象）
      for (const e of [a0, a1]) {
        const c = new THREE.CylinderGeometry(rr * 0.6, rr * 1.3, rr * 4.5, 5);
        c.translate(e[0], h + rr * 3.2, e[1]);
        ridges.push(c);
      }
      break;
    }
  }
  const rg = mergeGeometries(ridges.map((g) => (g.index ? g.toNonIndexed() : g)).map((g) => (g.deleteAttribute('uv'), g)));
  return { top, under, ridge: rg };
}
const sq = (a, b = a) => [
  [a, b],
  [-a, b],
  [-a, -b],
  [a, -b],
];
const poly = (n, r, rot = 0) => Array.from({ length: n }, (_, i) => [Math.cos(rot + (i / n) * TAU) * r, Math.sin(rot + (i / n) * TAU) * r]);
function roofTo(B, M, o, m) {
  const R = roofGeo(o);
  B.add(M.roof, R.top, m);
  B.add(M.under, R.under, m);
  B.add(M.ridge, R.ridge, m);
}

// 瓦面贴图（筒瓦竖条 + 瓦当阴影）
function roofTileCanvas(key, col) {
  return canvasOf('rooftile-' + key, 256, 256, (x, w, h) => {
    const c = hex3(col);
    x.fillStyle = rgba(c.map((v) => v * 0.62));
    x.fillRect(0, 0, w, h);
    const n = 8;
    for (let i = 0; i < n; i++) {
      const x0 = (i / n) * w;
      const g = x.createLinearGradient(x0, 0, x0 + w / n, 0);
      g.addColorStop(0, rgba(c.map((v) => v * 0.55)));
      g.addColorStop(0.35, rgba(c.map((v) => v * 1.12)));
      g.addColorStop(0.7, rgba(c.map((v) => v * 0.9)));
      g.addColorStop(1, rgba(c.map((v) => v * 0.5)));
      x.fillStyle = g;
      x.fillRect(x0 + w / n * 0.12, 0, (w / n) * 0.62, h);
      for (let j = 0; j < 4; j++) {
        x.fillStyle = 'rgba(0,0,0,0.25)';
        x.fillRect(x0 + (w / n) * 0.12, (j / 4) * h, (w / n) * 0.62, 3);
      }
    }
    const r = rng(3);
    for (let i = 0; i < 400; i++) {
      x.fillStyle = `rgba(${r() < 0.5 ? '255,255,255' : '0,0,0'},${r() * 0.06})`;
      x.fillRect(r() * w, r() * h, 2 + r() * 6, 2 + r() * 6);
    }
  });
}

// 石灯笼（六角：座 / 柱 / 中台 / 火袋 / 笠 / 宝珠）
function stoneLantern(B, M, x, y, z, s = 1, ry = 0) {
  const m = mtx(x, y, z, ry, s);
  const add = (mat, g) => B.add(mat, g, m);
  const cyl = (r0, r1, h, y0, seg = 6) => {
    const g = new THREE.CylinderGeometry(r1, r0, h, seg);
    g.translate(0, y0 + h / 2, 0);
    return g;
  };
  add(M.stone, cyl(0.36, 0.3, 0.12, 0));
  add(M.stone, cyl(0.26, 0.22, 0.08, 0.12));
  add(M.stone, cyl(0.12, 0.1, 0.62, 0.2, 8));
  add(M.stone, cyl(0.16, 0.3, 0.12, 0.82));
  add(M.stone, cyl(0.3, 0.3, 0.04, 0.94));
  add(M.fire, cyl(0.15, 0.15, 0.3, 0.98, 6));
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + Math.PI / 6;
    const g = new THREE.BoxGeometry(0.06, 0.3, 0.06);
    g.translate(Math.cos(a) * 0.21, 1.13, Math.sin(a) * 0.21);
    add(M.stone, g);
  }
  const R = roofGeo({ eave: poly(6, 0.5, Math.PI / 6), apex: poly(6, 0.02, Math.PI / 6), h: 0.32, lift: 0.08, ext: 0.06, seg: 4, rings: 5, thick: 0.06, tile: 0.2, tIn: 0.5, ridgeR: 0.025 });
  R.top.translate(0, 1.31, 0);
  R.under.translate(0, 1.31, 0);
  R.ridge.translate(0, 1.31, 0);
  add(M.stoneRoof || M.stone, R.top);
  add(M.stone, R.under);
  add(M.stone, R.ridge);
  const ball = new THREE.SphereGeometry(0.07, 8, 6);
  ball.scale(1, 1.3, 1);
  ball.translate(0, 1.72, 0);
  add(M.stone, ball);
  return new THREE.Vector3(x, y + 1.13 * s, z);
}

// 红灯笼（肋纹椭球 + 顶底木盖 + 流苏）
function lanternGeos() {
  const pts = [];
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const a = -Math.PI / 2 + t * Math.PI;
    pts.push(new THREE.Vector2(Math.cos(a) * 0.3 + 0.02, Math.sin(a) * 0.34));
  }
  const body = new THREE.LatheGeometry(pts, 24);
  const p = body.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i);
    const z = p.getZ(i);
    const a = Math.atan2(z, x);
    const k = 1 - 0.035 * Math.pow(Math.abs(Math.sin(a * 6)), 0.6);
    p.setX(i, x * k);
    p.setZ(i, z * k);
  }
  body.computeVertexNormals();
  const cap = new THREE.CylinderGeometry(0.13, 0.15, 0.07, 12);
  const capT = cap.clone().translate(0, 0.36, 0);
  const capB = cap.clone().translate(0, -0.36, 0);
  const hook = new THREE.CylinderGeometry(0.012, 0.012, 0.3, 4).translate(0, 0.52, 0);
  const tas = new THREE.CylinderGeometry(0.03, 0.07, 0.32, 8).translate(0, -0.56, 0);
  const knot = new THREE.SphereGeometry(0.045, 8, 6).translate(0, -0.4, 0);
  return { body, wood: mergeGeometries([capT, capB, hook].map((g) => g.toNonIndexed())), tas: mergeGeometries([tas, knot].map((g) => g.toNonIndexed())) };
}
function lanternTex(col) {
  return canvasOf('lantern-' + col, 256, 128, (x, w, h) => {
    const c = hex3(col);
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, rgba(c.map((v) => v * 0.55)));
    g.addColorStop(0.5, rgba(mix3(c, [255, 220, 160], 0.35)));
    g.addColorStop(1, rgba(c.map((v) => v * 0.55)));
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
    for (let i = 0; i < 12; i++) {
      x.fillStyle = 'rgba(60,10,6,0.35)';
      x.fillRect((i / 12) * w, 0, 2, h);
    }
    x.fillStyle = 'rgba(230,180,80,0.75)';
    x.fillRect(0, 10, w, 3);
    x.fillRect(0, h - 13, w, 3);
  });
}

// 树：曲折的枝干（梅 / 老树）。tips 收集枝梢位置（开花用）
function gnarledTree(B, mat, r, o, tips) {
  const radial = o.radial || 6;
  const seg = (p0, dir, len, rad, depth) => {
    let p = p0.clone();
    const d = dir.clone();
    const n = depth > 1 ? 3 : 2;
    for (let k = 0; k < n; k++) {
      d.x += (r() - 0.5) * o.kink;
      d.z += (r() - 0.5) * o.kink;
      d.y += (r() - 0.5) * o.kink * 0.6 + (depth < 2 ? -0.05 : 0.04);
      d.normalize();
      const l = (len / n) * (0.8 + r() * 0.4);
      const p1 = p.clone().addScaledVector(d, l);
      const r0 = rad * (1 - (k / n) * 0.35);
      const r1 = rad * (1 - ((k + 1) / n) * 0.35);
      B.add(mat, cylBetween(p, p1, r0, r1, radial, r1 * 1.5));
      if (depth <= 1 && tips && k > 0) tips.push(p.clone());
      p = p1;
    }
    if (depth === 0) {
      if (tips) tips.push(p.clone());
      // 梅之“徒长枝”：细直小枝
      if (o.twigs && tips) {
        for (let t = 0; t < 2; t++) {
          const td = new THREE.Vector3(d.x * 0.4 + (r() - 0.5) * 0.6, 0.9, d.z * 0.4 + (r() - 0.5) * 0.6).normalize();
          const p2 = p.clone().addScaledVector(td, len * 0.6);
          B.add(mat, cylBetween(p, p2, rad * 0.5, rad * 0.2, 4));
          tips.push(p2.clone(), p.clone().lerp(p2, 0.5));
        }
      }
      return;
    }
    const kids = depth >= o.depth ? 2 : 2 + (r() < o.extra ? 1 : 0);
    for (let i = 0; i < kids; i++) {
      const a = r() * TAU;
      const nd = d.clone().add(new THREE.Vector3(Math.cos(a) * o.spread, (r() - 0.3) * 0.4, Math.sin(a) * o.spread)).normalize();
      if (nd.y < o.minY) {
        nd.y = o.minY;
        nd.normalize();
      }
      seg(p, nd, len * (0.62 + r() * 0.16), rad * 0.62, depth - 1);
    }
  };
  const base = new THREE.Vector3(o.x, o.y, o.z);
  seg(base, new THREE.Vector3((r() - 0.5) * o.lean, 1, (r() - 0.5) * o.lean).normalize(), o.len, o.rad, o.depth);
  // 根部隆起
  const flare = new THREE.CylinderGeometry(o.rad * 0.9, o.rad * 1.7, o.rad * 2.2, radial);
  flare.translate(o.x, o.y + o.rad * 0.9, o.z);
  B.add(mat, flare);
}
function blossomTex(col, key) {
  return canvasOf('blossom-' + key, 64, 64, (x, w, h) => {
    const c = hex3(col);
    x.translate(32, 32);
    for (let i = 0; i < 5; i++) {
      x.save();
      x.rotate((i / 5) * TAU);
      const g = x.createRadialGradient(0, -14, 1, 0, -12, 15);
      g.addColorStop(0, rgba(mix3(c, [255, 235, 230], 0.35)));
      g.addColorStop(1, rgba(c.map((v) => v * 0.8)));
      x.fillStyle = g;
      x.beginPath();
      x.ellipse(0, -14, 10, 13, 0, 0, TAU);
      x.fill();
      x.restore();
    }
    x.fillStyle = 'rgba(250,215,120,1)';
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU;
      x.beginPath();
      x.arc(Math.cos(a) * 5, Math.sin(a) * 5, 1.6, 0, TAU);
      x.fill();
    }
    x.fillStyle = rgba(c.map((v) => v * 0.45));
    x.beginPath();
    x.arc(0, 0, 3, 0, TAU);
    x.fill();
  });
}
function blossoms(points, o) {
  const n = points.length;
  const pos = new Float32Array(n * 3);
  const sz = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    pos.set([points[i].x, points[i].y, points[i].z], i * 3);
    sz[i] = 0.6 + Math.random() * 0.8;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('aS', new THREE.BufferAttribute(sz, 1));
  const tex = T(blossomTex(o.col, o.key));
  const m = new THREE.ShaderMaterial({
    transparent: false,
    uniforms: { map: { value: tex }, uScale: { value: 400 }, size: { value: o.size }, tint: { value: new THREE.Color(o.tint ?? 0xffffff) }, fogColor: { value: new THREE.Color() }, fogNear: { value: 1 }, fogFar: { value: 1000 } },
    fog: true,
    vertexShader: `uniform float uScale, size; attribute float aS; varying float vFogDepth; varying float vR;
      void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; vFogDepth = -mv.z; gl_PointSize = min(48.0, size * aS * uScale / max(-mv.z, 0.5)); vR = aS * 17.0; }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 tint; uniform vec3 fogColor; uniform float fogNear, fogFar; varying float vFogDepth; varying float vR;
      void main(){ vec2 q = gl_PointCoord - 0.5; float cs = cos(vR), sn = sin(vR); q = mat2(cs, -sn, sn, cs) * q + 0.5;
        vec4 t = texture2D(map, q); if (t.a < 0.5) discard; gl_FragColor = vec4(t.rgb * tint, 1.0);
        #include <colorspace_fragment>
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, smoothstep(fogNear, fogFar, vFogDepth)); }`,
  });
  m.uniforms.fogColor.value.copy(o.fog.color);
  m.uniforms.fogNear.value = o.fog.near;
  m.uniforms.fogFar.value = o.fog.far;
  const pts = new THREE.Points(g, m);
  pts.onBeforeRender = (r, s, cam) => {
    r.getDrawingBufferSize(_sz);
    m.uniforms.uScale.value = _sz.y / (2 * Math.tan(((cam.fov || 60) * Math.PI) / 360));
  };
  return pts;
}

// =====================================================================
//  竹林：实例化竹竿（节 / 竹粉）+ 叶簇卡片（Alpha 测试，随风摇曳）+ 远景竹影环
// =====================================================================
function culmCanvas() {
  return canvasOf('culm', 64, 512, (x, w, h) => {
    for (let i = 0; i < w; i++) {
      const u = i / w;
      const sh = 0.74 + 0.26 * Math.cos((u - 0.28) * TAU) + 0.05 * Math.cos(u * TAU * 3);
      x.fillStyle = rgba([92 * sh, 128 * sh, 96 * sh]);
      x.fillRect(i, 0, 1, h);
    }
    const r = rng(11);
    for (let i = 0; i < 26; i++) {
      x.fillStyle = `rgba(${r() < 0.5 ? '20,40,25' : '200,215,180'},${0.05 + r() * 0.08})`;
      x.fillRect(r() * w, 0, 1 + r() * 2, h);
    }
    for (let i = 0; i < 140; i++) {
      x.fillStyle = `rgba(40,50,30,${r() * 0.18})`;
      x.fillRect(r() * w, r() * h, 1 + r() * 3, 1 + r() * 6);
    }
    for (const ny of [h * 0.5, h]) {
      // 节下白粉
      const g = x.createLinearGradient(0, ny - 70, 0, ny - 4);
      g.addColorStop(0, 'rgba(215,222,205,0)');
      g.addColorStop(1, 'rgba(215,222,205,0.42)');
      x.fillStyle = g;
      x.fillRect(0, ny - 70, w, 66);
      // 节环
      x.fillStyle = 'rgba(22,32,24,0.9)';
      x.fillRect(0, ny - 5, w, 4);
      x.fillStyle = 'rgba(185,198,160,0.7)';
      x.fillRect(0, ny - 9, w, 3);
      x.fillStyle = 'rgba(30,45,32,0.6)';
      x.fillRect(0, (ny + 2) % h, w, 3);
    }
  });
}
function leafCardCanvas(key, tones) {
  return canvasOf('leafcard-' + key, 512, 512, (x, w, h) => {
    const r = rng(tones.seed);
    x.lineCap = 'round';
    const leaf = (lx, ly, a, L, W, c0, c1) => {
      x.save();
      x.translate(lx, ly);
      x.rotate(a);
      const g = x.createLinearGradient(0, 0, L, 0);
      g.addColorStop(0, c0);
      g.addColorStop(1, c1);
      x.fillStyle = g;
      x.beginPath();
      x.moveTo(0, 0);
      x.quadraticCurveTo(L * 0.28, -W * 1.05, L * 0.6, -W * 0.6);
      x.quadraticCurveTo(L * 0.88, -W * 0.2, L, W * 0.12);
      x.quadraticCurveTo(L * 0.82, W * 0.42, L * 0.52, W * 0.55);
      x.quadraticCurveTo(L * 0.22, W * 0.62, 0, 0);
      x.fill();
      x.strokeStyle = 'rgba(210,225,180,0.14)';
      x.lineWidth = 1.4;
      x.beginPath();
      x.moveTo(L * 0.06, 0);
      x.quadraticCurveTo(L * 0.5, -W * 0.08, L * 0.92, W * 0.1);
      x.stroke();
      x.restore();
    };
    // 两簇小枝，每簇“个”“介”字叶组
    for (let pass = 0; pass < 2; pass++) {
      const twigs = 3;
      for (let t = 0; t < twigs; t++) {
        let px = 6;
        let py = h * (0.36 + t * 0.1) + (r() - 0.5) * 30;
        let ang = 0.15 + (t - 1) * 0.35 + (r() - 0.5) * 0.3;
        const pts = [];
        x.strokeStyle = pass ? tones.twig : 'rgba(70,80,60,0.5)';
        x.lineWidth = pass ? 3.2 : 2.4;
        x.beginPath();
        x.moveTo(px, py);
        const nseg = 5;
        for (let i = 0; i < nseg; i++) {
          ang += (r() - 0.5) * 0.35;
          const L = (w * (0.16 + r() * 0.04)) / (pass ? 1 : 1.1);
          px += Math.cos(ang) * L;
          py += Math.sin(ang) * L;
          x.lineTo(px, py);
          pts.push([px, py, ang]);
        }
        x.stroke();
        for (let i = 0; i < pts.length; i++) {
          const [lx, ly, la] = pts[i];
          const k = 2 + Math.floor(r() * 3);
          for (let j = 0; j < k; j++) {
            const L = 85 + r() * 80;
            const Wd = 9 + r() * 6;
            const a = la + 0.5 + (j - (k - 1) / 2) * 0.42 + (r() - 0.5) * 0.3;
            const pal = pass ? tones.front : tones.back;
            const c = pal[Math.floor(r() * pal.length)];
            leaf(lx, ly, a, L, Wd, c[0], c[1]);
          }
        }
      }
    }
  });
}
function farBambooCanvas(key, seed, dens) {
  // 远景竹影：淡墨竿 + 竿梢下垂的“个”字叶簇；越往下越淡（入雾）
  return canvasOf('farbamboo-' + key, 2048, 512, (x, w, h) => {
    const r = rng(seed);
    x.lineCap = 'round';
    for (let i = 0; i < dens; i++) {
      const px = r() * w;
      const wd = 1.6 + r() * 3.4;
      const a = 0.25 + r() * 0.55;
      const lean = (r() - 0.5) * 26;
      const top = h * (0.04 + r() * 0.3);
      wrapDraw(w, h, px, h / 2, 80, (X) => {
        const g = x.createLinearGradient(0, top, 0, h);
        g.addColorStop(0, `rgba(255,255,255,${a})`);
        g.addColorStop(0.55, `rgba(255,255,255,${a * 0.7})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        x.strokeStyle = g;
        x.lineWidth = wd;
        let y = h;
        while (y > top) {
          const seg = 22 + r() * 26;
          const y1 = Math.max(top, y - seg + 1.5);
          x.beginPath();
          x.moveTo(X + (lean * (h - y)) / h, y);
          x.lineTo(X + (lean * (h - y1)) / h, y1);
          x.stroke();
          y -= seg;
        }
        // 竿梢叶簇（下垂）
        const nc = 1 + Math.floor(r() * 3);
        for (let c = 0; c < nc; c++) {
          const cy = top + r() * h * 0.22;
          const cx = X + (lean * (h - cy)) / h;
          const side = r() < 0.5 ? -1 : 1;
          const nl = 3 + Math.floor(r() * 4);
          for (let k = 0; k < nl; k++) {
            const L = 12 + r() * 16;
            const an = Math.PI / 2 + side * (0.5 + k * 0.22 + r() * 0.2);
            x.fillStyle = `rgba(255,255,255,${a * (0.7 + r() * 0.3)})`;
            x.save();
            x.translate(cx + side * k * 2, cy + k * 3);
            x.rotate(an);
            x.beginPath();
            x.moveTo(0, 0);
            x.quadraticCurveTo(L * 0.4, -2.6, L, 0);
            x.quadraticCurveTo(L * 0.4, 2.6, 0, 0);
            x.fill();
            x.restore();
          }
        }
      });
    }
  });
}
function bambooGrove(scene, U, C, hi, o) {
  const R = rng(o.seed || 7);
  const n = o.n;
  const radial = hi ? 8 : 6;
  const geo = new THREE.CylinderGeometry(0.72, 1, 1, radial, 6, true);
  geo.translate(0, 0.5, 0);
  const uvA = geo.attributes.uv;
  for (let i = 0; i < uvA.count; i++) uvA.setY(i, uvA.getY(i) * 7);
  const ct = T(culmCanvas(), { rep: true, an: 8 });
  const mat = wm(U, { map: ct, sway: 0.0008, arch: o.arch ?? 0.014, edge: 0.5 });
  const im = new THREE.InstancedMesh(geo, mat, n);
  const tops = [];
  const col = new THREE.Color();
  const pos = [];
  // 成丛分布
  const clumps = [];
  let tries = 0;
  while (pos.length < n && tries++ < n * 20) {
    if (!clumps.length || R() < 0.22) {
      // 黄金角分布丛心，四周覆盖均匀，不会一侧空一侧密
      const a = clumps.length * 2.39996 + (R() - 0.5) * 0.6;
      const rr = o.r0 + Math.pow(R(), o.pow || 1.3) * (o.r1 - o.r0);
      clumps.push([Math.cos(a) * rr, Math.sin(a) * rr]);
    }
    const c = clumps[Math.floor(R() * clumps.length)];
    const x = c[0] + (R() - 0.5) * 3.2;
    const z = c[1] + (R() - 0.5) * 3.2;
    const rr = Math.hypot(x, z);
    if (rr < o.r0 - 0.4) continue;
    if (o.keep && !o.keep(x, z)) continue;
    pos.push([x, z, rr]);
  }
  for (let i = 0; i < pos.length; i++) {
    const [x, z, rr] = pos[i];
    const h = (o.hMin || 9) + R() * (o.hVar || 11) * (rr < o.r0 + 6 ? 1 : 0.85);
    const rad = 0.055 + R() * 0.07;
    E.set((R() - 0.5) * 0.1, R() * TAU, (R() - 0.5) * 0.1);
    Q.setFromEuler(E);
    const y = o.hfn ? o.hfn(x, z) - 0.15 : 0;
    M4.compose(V1.set(x, y, z), Q, S1.set(rad, h, rad));
    im.setMatrixAt(i, M4);
    col.setHSL(0.3 + (R() - 0.5) * 0.06, 0.18 + R() * 0.2, 0.36 + R() * 0.22);
    const tone = R();
    if (tone < 0.15) col.setRGB(0.62, 0.62, 0.42);
    else col.setRGB(0.78 + R() * 0.3, 0.82 + R() * 0.25, 0.72 + R() * 0.22);
    im.setColorAt(i, col);
    const ax = V2.copy(UP).applyQuaternion(Q);
    tops.push([x, y, z, h, rad, ax.x, ax.z, ax.y]);
  }
  im.count = pos.length;
  im.castShadow = hi;
  im.frustumCulled = false;
  scene.add(im);
  // 叶卡片
  const lt = T(leafCardCanvas(o.leafKey || 'jade', o.tones), { an: 4 });
  const lm = wm(U, { map: lt, alphaTest: 0.42, side: THREE.DoubleSide, sway: 0.0008, arch: o.arch ?? 0.014, flutter: 0.06 });
  const lg = new THREE.PlaneGeometry(2.6, 2.6);
  lg.translate(1.3, -0.25, 0);
  const nl = Math.min(o.leaves, tops.length * 6);
  const leaves = new THREE.InstancedMesh(lg, lm, nl);
  for (let i = 0; i < nl; i++) {
    const [x, y, z, h, , ax, az, ay] = tops[i % tops.length];
    const t = Math.min(1.0, 0.6 + Math.pow(R(), 0.4) * 0.42);
    const hy = y + h * t * ay;
    const yaw = R() * TAU;
    E.set((R() - 0.5) * 2.2, yaw, -0.45 - R() * 0.7, 'YXZ');
    Q.setFromEuler(E);
    const s = (0.8 + R() * 0.7) * (0.75 + t * 0.4);
    M4.compose(V1.set(x + ax * h * t + Math.cos(yaw) * 0.08, hy, z + az * h * t - Math.sin(yaw) * 0.08), Q, S1.set(s, s, s));
    leaves.setMatrixAt(i, M4);
    const k = 0.7 + R() * 0.45;
    col.setRGB(k * (0.95 + R() * 0.1), k, k * (0.92 + R() * 0.1));
    leaves.setColorAt(i, col);
  }
  leaves.frustumCulled = false;
  scene.add(leaves);
  E.order = 'XYZ';
  return { im, leaves, tops };
}
// 远景雪松林剪影（墨色树身 + 顶面积雪亮边），用于雪夜远景环
function farPineCanvas(key, seed, dens, ink, snow) {
  return canvasOf('farpine-' + key, 2048, 256, (x, w, h) => {
    const r = rng(seed);
    x.lineCap = 'round';
    // 底部雪坡
    const g0 = x.createLinearGradient(0, h * 0.78, 0, h);
    g0.addColorStop(0, 'rgba(0,0,0,0)');
    g0.addColorStop(1, snow);
    for (let i = 0; i < dens; i++) {
      const px = r() * w;
      const far = r();
      const S = (0.6 + r() * 0.4) * (1 - far * 0.3);
      const base = h - 6 - far * 26;
      const top = base - h * (0.3 + r() * 0.42) * S;
      x.globalAlpha = 0.55 + (1 - far) * 0.45;
      const plum = r() < 0.3;
      const sd = seed * 977 + i * 13;
      wrapDraw(w, h, px, h / 2, 90, (X) => {
        const r = rng(sd);
        // 树干（微曲）
        x.strokeStyle = ink;
        x.lineWidth = 3 + S * 5;
        const lean = (r() - 0.5) * 14;
        x.beginPath();
        x.moveTo(X, base);
        x.quadraticCurveTo(X + lean * 1.4, (base + top) / 2, X + lean, top);
        x.stroke();
        if (plum) {
          // 梅枝：细碎墨线
          x.lineWidth = 1.2;
          for (let k = 0; k < 7; k++) {
            const by = top + (base - top) * r() * 0.6;
            const bx = X + lean * (1 - (by - top) / (base - top));
            const an = -Math.PI / 2 + (r() - 0.5) * 2.4;
            const L = 10 + r() * 22 * S;
            x.beginPath();
            x.moveTo(bx, by);
            x.lineTo(bx + Math.cos(an) * L, by + Math.sin(an) * L);
            x.stroke();
          }
          return;
        }
        // 松：层叠云片（每片由数个云头团块组成；墨底 + 雪顶），上小下大
        const np = 3 + Math.floor(r() * 3);
        for (let k = 0; k < np; k++) {
          const t = k / (np - 1 || 1);
          const cy = top + (base - top) * (0.04 + t * 0.6);
          const cx = X + lean * (1 - (cy - top) / (base - top)) + (r() - 0.5) * 24 * S;
          const pw = (16 + t * 26 + r() * 10) * S;
          const ph = (6 + r() * 3) * S;
          const nb = 3 + Math.floor(r() * 3);
          const bl = [];
          for (let q = 0; q < nb; q++) {
            const u = (q / (nb - 1)) * 2 - 1;
            bl.push([cx + u * pw * 0.75 + (r() - 0.5) * 3, cy + Math.abs(u) * ph * 0.5 + (r() - 0.5) * 1.5, pw * (0.34 + r() * 0.12), ph * (0.85 + r() * 0.35) * (1 - Math.abs(u) * 0.25)]);
          }
          x.fillStyle = ink;
          for (const [bx, by, rx, ry] of bl) {
            x.beginPath();
            x.ellipse(bx, by, rx, ry, 0, 0, TAU);
            x.fill();
            for (let q = -rx * 0.8; q < rx * 0.8; q += 2.5) x.fillRect(bx + q, by, 1, ry * (0.7 + r() * 0.9));
          }
          x.fillStyle = snow;
          for (const [bx, by, rx, ry] of bl) {
            x.beginPath();
            x.ellipse(bx, by - ry * 0.35, rx * 0.9, ry * 0.55, 0, Math.PI, TAU);
            x.fill();
          }
        }
      });
    }
    x.globalAlpha = 1;
    x.fillStyle = g0;
    x.fillRect(0, h * 0.78, w, h * 0.22);
  });
}
function farPineRing(key, seed, r, h, op, dens, order, ink, snow) {
  const m = new THREE.MeshBasicMaterial({ map: T(farPineCanvas(key, seed, dens, ink, snow), { repS: true }), transparent: true, opacity: op, side: THREE.BackSide, fog: false, depthWrite: false });
  m.map.repeat.set(2, 1);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 96, 1, true), m);
  mesh.position.y = h / 2 - 1.5;
  mesh.renderOrder = order;
  mesh.frustumCulled = false;
  return mesh;
}
function farBambooRing(key, seed, r, h, col, op, dens, order) {
  const m = new THREE.MeshBasicMaterial({ map: T(farBambooCanvas(key, seed, dens), { repS: true }), color: col, transparent: true, opacity: op, side: THREE.BackSide, fog: false, depthWrite: false });
  m.map.repeat.set(3, 1);
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 96, 1, true), m);
  mesh.position.y = h / 2 - 2;
  mesh.renderOrder = order;
  mesh.frustumCulled = false;
  return mesh;
}
// 草丛卡片
function grassCanvas(key, cols, seed) {
  return canvasOf('grass-' + key, 256, 256, (x, w, h) => {
    const r = rng(seed);
    x.lineCap = 'round';
    for (let i = 0; i < 46; i++) {
      const bx = w * 0.5 + (r() - 0.5) * w * 0.55;
      const L = h * (0.35 + r() * 0.6);
      const lean = (r() - 0.5) * w * 0.7;
      const c = cols[Math.floor(r() * cols.length)];
      const g = x.createLinearGradient(0, h, 0, h - L);
      g.addColorStop(0, rgba(c.map((v) => v * 0.55)));
      g.addColorStop(1, rgba(c));
      x.fillStyle = g;
      const wd = 3 + r() * 4;
      x.beginPath();
      x.moveTo(bx - wd, h);
      x.quadraticCurveTo(bx + lean * 0.3, h - L * 0.6, bx + lean, h - L);
      x.quadraticCurveTo(bx + lean * 0.3 + wd * 0.3, h - L * 0.55, bx + wd, h);
      x.fill();
    }
  });
}
function grassField(scene, U, o) {
  const R = rng(o.seed);
  const tex = T(grassCanvas(o.key, o.cols, o.seed));
  const m = wm(U, { map: tex, alphaTest: 0.45, side: THREE.DoubleSide, sway: 0.03, swayBase: 0, flutter: 0.02 });
  const g1 = new THREE.PlaneGeometry(1, 1);
  g1.translate(0, 0.5, 0);
  const g2 = g1.clone().rotateY(Math.PI / 2);
  const geo = mergeGeometries([g1, g2]);
  const im = new THREE.InstancedMesh(geo, m, o.n);
  const col = new THREE.Color();
  let k = 0;
  for (let i = 0; i < o.n * 4 && k < o.n; i++) {
    const a = R() * TAU;
    const rr = o.r0 + Math.pow(R(), o.pow || 1.6) * (o.r1 - o.r0);
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    if (o.keep && !o.keep(x, z)) continue;
    const s = o.s * (0.6 + R() * 0.8);
    M4.compose(V1.set(x, o.hfn ? o.hfn(x, z) - 0.03 : 0, z), Q.setFromAxisAngle(UP, R() * TAU), S1.set(s * (0.8 + R() * 0.5), s, s));
    im.setMatrixAt(k, M4);
    const t = 0.75 + R() * 0.4;
    col.setRGB(t, t, t);
    im.setColorAt(k, col);
    k++;
  }
  im.count = k;
  im.frustumCulled = false;
  scene.add(im);
  return im;
}

// =====================================================================
//  建筑：亭 / 楼阁 / 殿（柱、枋、栏、窗、屋顶）
// =====================================================================
function latticeCanvas(key, o) {
  return canvasOf('lattice-' + key, 256, 256, (x, w, h) => {
    x.fillStyle = o.paper;
    x.fillRect(0, 0, w, h);
    if (o.glow) {
      const g = x.createRadialGradient(w / 2, h * 0.55, 10, w / 2, h * 0.55, w * 0.7);
      g.addColorStop(0, 'rgba(255,240,200,0.45)');
      g.addColorStop(1, 'rgba(255,240,200,0)');
      x.fillStyle = g;
      x.fillRect(0, 0, w, h);
    }
    x.strokeStyle = o.wood;
    x.lineWidth = 5;
    x.strokeRect(4, 4, w - 8, h - 8);
    x.lineWidth = 3;
    const n = 6;
    // 步步锦式窗格
    for (let i = 1; i < n; i++) {
      x.beginPath();
      x.moveTo((i / n) * w, 6);
      x.lineTo((i / n) * w, h * (o.panel ? 0.66 : 1) - 6);
      x.stroke();
      x.beginPath();
      x.moveTo(6, (i / n) * h * (o.panel ? 0.66 : 1));
      x.lineTo(w - 6, (i / n) * h * (o.panel ? 0.66 : 1));
      x.stroke();
    }
    x.lineWidth = 2;
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        if ((i + j) % 2) continue;
        const cx = ((i + 0.5) / n) * w;
        const cy = ((j + 0.5) / n) * h * (o.panel ? 0.66 : 1);
        x.strokeRect(cx - 7, cy - 7, 14, 14);
      }
    if (o.panel) {
      x.fillStyle = o.wood;
      x.fillRect(4, h * 0.66, w - 8, h * 0.34 - 4);
      x.strokeStyle = 'rgba(255,220,150,0.25)';
      x.lineWidth = 2;
      x.strokeRect(22, h * 0.72, w - 44, h * 0.2);
    }
  });
}
function beamCanvas() {
  // 额枋彩画：石青石绿退晕 + 朱砂箍头
  return canvasOf('beam', 512, 64, (x, w, h) => {
    x.fillStyle = '#2f5a68';
    x.fillRect(0, 0, w, h);
    const g = x.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, 'rgba(255,255,255,0.18)');
    g.addColorStop(0.5, 'rgba(255,255,255,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.3)');
    x.fillStyle = '#3d7a5c';
    x.fillRect(w * 0.18, 8, w * 0.64, h - 16);
    x.fillStyle = '#e9dfc4';
    x.beginPath();
    x.ellipse(w / 2, h / 2, w * 0.2, h * 0.3, 0, 0, TAU);
    x.fill();
    x.fillStyle = '#2f5a68';
    x.beginPath();
    x.ellipse(w / 2, h / 2, w * 0.17, h * 0.2, 0, 0, TAU);
    x.fill();
    x.fillStyle = '#a3322a';
    x.fillRect(0, 0, w * 0.06, h);
    x.fillRect(w * 0.94, 0, w * 0.06, h);
    x.strokeStyle = '#d9b45a';
    x.lineWidth = 2;
    x.strokeRect(w * 0.18, 8, w * 0.64, h - 16);
    for (const xx of [w * 0.1, w * 0.9]) {
      x.beginPath();
      x.arc(xx, h / 2, 12, 0, TAU);
      x.stroke();
    }
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
  });
}
// 亭 / 楼：n 边形，tiers 层
function pavilion(B, M, o) {
  const m = mtx(o.x, o.y || 0, o.z, o.ry || 0, o.s || 1);
  const add = (mat, g) => B.add(mat, g, m);
  const n = o.n || 4;
  const rot = Math.PI / n;
  const r = o.r || 2.2;
  let y = 0;
  // 台基
  if (o.base !== false) {
    const g = new THREE.CylinderGeometry(r * 1.35, r * 1.42, o.baseH || 0.6, n, 1);
    g.rotateY(rot);
    g.translate(0, (o.baseH || 0.6) / 2, 0);
    add(M.stone, g);
    y = o.baseH || 0.6;
  }
  for (let t = 0; t < (o.tiers || 1); t++) {
    const rr = r * (1 - t * 0.22);
    const ch = (o.colH || 2.6) * (1 - t * 0.12);
    // 柱
    for (let i = 0; i < n; i++) {
      const a = rot + (i / n) * TAU;
      const g = new THREE.CylinderGeometry(0.1, 0.12, ch, 8);
      g.translate(Math.cos(a) * rr, y + ch / 2, Math.sin(a) * rr);
      add(M.pillar, g);
    }
    // 墙 / 窗（楼阁）
    if (o.walls) {
      const side = 2 * rr * Math.sin(Math.PI / n);
      const ap = rr * Math.cos(Math.PI / n);
      for (let i = 0; i < n; i++) {
        const a = rot + ((i + 0.5) / n) * TAU;
        const g = new THREE.PlaneGeometry(side * 0.96, ch * 0.78);
        g.rotateY(-a + Math.PI / 2);
        g.translate(Math.cos(a) * ap * 0.98, y + ch * 0.42, Math.sin(a) * ap * 0.98);
        add(M.win, g);
      }
    } else if (o.rail !== false) {
      // 美人靠 / 坐凳栏杆
      const side = 2 * rr * Math.sin(Math.PI / n);
      const ap = rr * Math.cos(Math.PI / n);
      for (let i = 0; i < n; i++) {
        if (i === (o.open ?? 0)) continue;
        const a = rot + ((i + 0.5) / n) * TAU;
        const g = new THREE.BoxGeometry(side * 0.9, 0.08, 0.36);
        g.rotateY(-a + Math.PI / 2);
        g.translate(Math.cos(a) * ap, y + 0.48, Math.sin(a) * ap);
        add(M.wood, g);
        const g2 = new THREE.BoxGeometry(side * 0.9, 0.42, 0.05);
        g2.rotateY(-a + Math.PI / 2);
        g2.translate(Math.cos(a) * (ap + 0.12), y + 0.25, Math.sin(a) * (ap + 0.12));
        add(M.pillar, g2);
      }
    }
    // 额枋（彩画）
    {
      const side = 2 * rr * Math.sin(Math.PI / n);
      const ap = rr * Math.cos(Math.PI / n);
      for (let i = 0; i < n; i++) {
        const a = rot + ((i + 0.5) / n) * TAU;
        const g = new THREE.BoxGeometry(side + 0.2, 0.28, 0.16);
        g.rotateY(-a + Math.PI / 2);
        g.translate(Math.cos(a) * ap, y + ch - 0.12, Math.sin(a) * ap);
        add(M.beam, g);
        // 挂落（楣子）
        if (!o.walls) {
          const f = new THREE.PlaneGeometry(side * 0.9, 0.32);
          f.rotateY(-a + Math.PI / 2);
          f.translate(Math.cos(a) * ap * 0.99, y + ch - 0.42, Math.sin(a) * ap * 0.99);
          add(M.fret, f);
        }
      }
    }
    y += ch;
    const last = t === (o.tiers || 1) - 1;
    const er = rr * (o.eave || 1.55);
    const rh = (o.roofH || 1.7) * (1 - t * 0.15);
    const g = roofGeo({
      eave: poly(n, er / Math.cos(Math.PI / n), rot),
      apex: last ? poly(n, 0.04, rot) : poly(n, rr * 0.82 / Math.cos(Math.PI / n), rot),
      h: last ? rh : rh * 0.45,
      lift: o.lift ?? 0.55,
      ext: o.ext ?? 0.35,
      seg: hiSeg(o),
      rings: last ? 9 : 4,
      thick: 0.14,
      tile: 0.34,
      tIn: last ? 0.45 : 0.9,
      ridgeR: 0.07,
    });
    for (const k of ['top', 'under', 'ridge']) g[k].translate(0, y, 0);
    add(M.roof, g.top);
    add(M.under, g.under);
    add(M.ridge, g.ridge);
    if (last) {
      const f1 = new THREE.SphereGeometry(0.16, 10, 8);
      f1.scale(1, 1.4, 1);
      f1.translate(0, y + rh + 0.2, 0);
      const f2 = new THREE.CylinderGeometry(0.02, 0.09, 0.5, 6);
      f2.translate(0, y + rh + 0.55, 0);
      add(M.gold, f1);
      add(M.gold, f2);
    } else y += rh * 0.45 * 0.5;
    if (o.cornerLanterns) {
      for (let i = 0; i < n; i++) {
        const a = rot + (i / n) * TAU;
        o.cornerLanterns.push(new THREE.Vector3(Math.cos(a) * er * 1.04, y - 0.55, Math.sin(a) * er * 1.04).applyMatrix4(m));
      }
    }
  }
  return m;
}
const hiSeg = (o) => (o.lod ? 5 : 9);

// =====================================================================
//  公共：光照
// =====================================================================
function lights(scene, C, hi) {
  const hemi = new THREE.HemisphereLight(C.hemi[0], C.hemi[1], C.hemi[2]);
  scene.add(hemi);
  const key = new THREE.DirectionalLight(C.key[0], C.key[1]);
  key.position.set(...C.key[2]).normalize().multiplyScalar(32);
  // 低画质也保留角色投影（1024 贴图；低画质下静态场景不投影，阴影通道几乎只画角色）
  {
    key.castShadow = true;
    key.shadow.mapSize.set(hi ? 2048 : 1024, hi ? 2048 : 1024);
    const sc = key.shadow.camera;
    sc.left = -20;
    sc.right = 20;
    sc.top = 20;
    sc.bottom = -20;
    sc.near = 2;
    sc.far = 70;
    key.shadow.bias = -0.0008;
    key.shadow.normalBias = 0.03;
  }
  scene.add(key, key.target);
  scene.userData.key = key;
  if (C.rim) {
    const rim = new THREE.DirectionalLight(C.rim[0], C.rim[1]);
    rim.position.set(...C.rim[2]);
    scene.add(rim);
  }
  return { sky: C.hemi[0], ground: C.hemi[1], hemi: C.hemi[2], dirCol: C.key[0], dir: C.key[1], dirPos: C.key[2] };
}

// =====================================================================
//  各场景
// =====================================================================
const ENVS = {
  bamboo: {
    id: 'bamboo',
    sky: { top: 0xaab8ae, mid: 0xc9d1c5, hor: 0xe2e3d5, bot: 0xd4d6c8, sunDir: [-0.35, 0.3, -1], sunCol: 0xf7f2e2, halo: 0xfff8e6, sunSize: 0.035, haloAmt: 0.35, cloudA: 0xb9c2b8, cloudB: 0x8e9a90, cloudOp: 0.55, cl: { seed: 3, fy: 5, lo: 0.08, hi: 0.75, thr: 0.5, soft: 0.22 } },
    fog: [0xdcdfd1, 6, 72],
    hemi: [0xe8ede0, 0x5a6452, 1.3],
    key: [0xfff3df, 2.6, [-6, 14, 8]],
    rim: [0xd6e6dc, 0.5, [5, 7, -12]],
    mts: [
      { ink: 0xa9b3aa, mist: 0xdcdfd1, r: 240, h: 120, y0: -14, seed: 31, peaks: 8, op: 0.9, stroke: 0.25, order: -9.3 },
      { ink: 0x8d9a90, mist: 0xd8dccd, r: 185, h: 80, y0: -10, seed: 32, peaks: 11, op: 0.92, stroke: 0.4, order: -9.2 },
      { ink: 0x6e7d72, mist: 0xd4d8ca, r: 135, h: 48, y0: -6, seed: 33, peaks: 14, op: 0.94, stroke: 0.55, order: -9.1 },
    ],
    mist: [
      { col: 0xdfe2d4, r: 210, h: 40, y0: -6, op: 0.75, order: -9.25 },
      { col: 0xdadccd, r: 160, h: 26, y0: -4, op: 0.75, order: -9.15 },
      { col: 0xd8dbcd, r: 110, h: 16, y0: -2, op: 0.6, order: -9.05 },
    ],
    ring: [0x1b211c, 0.8],
  },
  snow: {
    id: 'snow',
    sky: { top: 0x070b16, mid: 0x18213a, hor: 0x3a4862, bot: 0x1c2232, sunDir: [0.3, 0.36, -1], sunCol: 0xf6f2e4, halo: 0x9fb4e0, sunSize: 0.05, haloAmt: 0.75, moonTex: 1, stars: 1.2, cloudA: 0x1f2840, cloudB: 0x0d121e, cloudOp: 0.75, cl: { seed: 5, fy: 6, lo: 0.05, hi: 0.7, thr: 0.52, soft: 0.2 } },
    fog: [0x2c3549, 14, 80],
    hemi: [0x9cb2da, 0x2a3142, 1.45],
    key: [0xd4e2ff, 1.8, [7, 10, -20]],
    rim: [0xffb878, 0.45, [-6, 3, 12]],
    mts: [
      { ink: 0x3c4a64, mist: 0x2e374c, r: 240, h: 110, y0: -14, seed: 41, peaks: 10, op: 0.9, stroke: 0.25, order: -9.3, edgeK: 0.6 },
      { ink: 0x232c40, mist: 0x2c3549, r: 180, h: 72, y0: -10, seed: 42, peaks: 13, op: 0.95, stroke: 0.4, order: -9.2 },
      { ink: 0x121827, mist: 0x2c3549, r: 128, h: 40, y0: -6, seed: 43, peaks: 16, op: 0.97, stroke: 0.55, order: -9.1 },
    ],
    mist: [
      { col: 0x34405a, r: 205, h: 34, y0: -6, op: 0.7, order: -9.25 },
      { col: 0x2e3850, r: 150, h: 20, y0: -3, op: 0.65, order: -9.15 },
    ],
    ring: [0x0c0f16, 0.7],
  },
  moon: {
    id: 'moon',
    sky: { top: 0x0b0716, mid: 0x2a1022, hor: 0x7a2c2c, bot: 0x140a10, sunDir: [-0.12, 0.24, -1], sunCol: 0xffa682, halo: 0xff5a3c, sunSize: 0.085, haloAmt: 0.95, moonTex: 1.4, stars: 0.4, mirror: 1, cloudA: 0x2a0f1a, cloudB: 0x10060c, cloudOp: 0.8, cl: { seed: 9, fy: 7, lo: 0.04, hi: 0.65, thr: 0.5, soft: 0.2 } },
    fog: [0x3a1620, 22, 130],
    hemi: [0xbd7c80, 0x1d0c14, 1.25],
    key: [0xffb79c, 1.75, [-4, 10, -18]],
    rim: [0xff6a44, 0.5, [8, 3, 10]],
    mts: [
      { ink: 0x4a1c26, mist: 0x6a2a2e, r: 245, h: 90, y0: -0.7, seed: 51, peaks: 9, op: 0.85, stroke: 0.25, order: -9.3, fade: 0.25 },
      { ink: 0x2a0e18, mist: 0x5a2228, r: 185, h: 55, y0: -0.7, seed: 52, peaks: 13, op: 0.92, stroke: 0.4, order: -9.2, fade: 0.25 },
      { ink: 0x14070d, mist: 0x4a1a22, r: 135, h: 30, y0: -0.7, seed: 53, peaks: 15, op: 0.95, stroke: 0.5, order: -9.1, fade: 0.2 },
    ],
    mist: [{ col: 0x6a2a2e, r: 165, h: 14, y0: -1.5, op: 0.55, order: -9.15 }],
    ring: [0xd8b070, 0.6],
  },
  court: {
    id: 'court',
    sky: { top: 0xb9c7c9, mid: 0xd9ddd4, hor: 0xefe9da, bot: 0xddd6c6, sunDir: [0.45, 0.5, -1], sunCol: 0xfff8e8, halo: 0xfff3da, sunSize: 0.03, haloAmt: 0.45, cloudA: 0xe4e2d8, cloudB: 0xb3b6ae, cloudOp: 0.5, cl: { seed: 7, fy: 5, lo: 0.1, hi: 0.8, thr: 0.52, soft: 0.25 } },
    fog: [0xe6e0d0, 24, 110],
    hemi: [0xf2efe6, 0x6b6455, 1.75],
    key: [0xfff0d8, 2.2, [8, 14, 6]],
    rim: [0xdfe6ee, 0.5, [-6, 8, -12]],
    mts: [
      { ink: 0x9ea6a2, mist: 0xe6e0d0, r: 240, h: 110, y0: -12, seed: 61, peaks: 9, op: 0.8, stroke: 0.25, order: -9.3 },
      { ink: 0x7b8682, mist: 0xe2ddcd, r: 180, h: 70, y0: -8, seed: 62, peaks: 12, op: 0.85, stroke: 0.45, order: -9.2 },
    ],
    mist: [{ col: 0xe8e2d3, r: 160, h: 24, y0: -4, op: 0.7, order: -9.15 }],
    ring: [0x22201c, 0.62],
  },
  // 雨夜听剑庐：与练功房同一座院子，夜色、冷雨、灯火（主线序章 / 终章）
  courtn: {
    id: 'courtn',
    rain: 1,
    sky: { top: 0x080b14, mid: 0x18202e, hor: 0x364454, bot: 0x1a2230, sunDir: [-0.4, 0.42, -1], sunCol: 0xcfe0f0, halo: 0x7f9cc0, sunSize: 0.03, haloAmt: 0.5, cloudA: 0x222c3c, cloudB: 0x0c1018, cloudOp: 0.9, cl: { seed: 12, fy: 5, lo: 0.05, hi: 0.85, thr: 0.44, soft: 0.25 } },
    fog: [0x26303e, 14, 80],
    hemi: [0x90a8c8, 0x2a2c34, 1.35],
    key: [0xc4d8f4, 1.7, [-8, 14, -6]],
    rim: [0xffb070, 0.6, [6, 5, -12]],
    mts: [
      { ink: 0x2a3648, mist: 0x26303e, r: 240, h: 110, y0: -12, seed: 61, peaks: 9, op: 0.9, stroke: 0.25, order: -9.3 },
      { ink: 0x18202c, mist: 0x263040, r: 180, h: 70, y0: -8, seed: 62, peaks: 12, op: 0.95, stroke: 0.45, order: -9.2 },
    ],
    mist: [{ col: 0x2e3a4a, r: 160, h: 24, y0: -4, op: 0.7, order: -9.15 }],
    ring: [0x0e1014, 0.7],
  },
  // 上元灯会：同一座院子，晴夜、灯火满城
  courtf: {
    id: 'courtf',
    sky: { top: 0x0b0d20, mid: 0x1e1c3a, hor: 0x5a3c4a, bot: 0x201828, sunDir: [0.3, 0.6, -1], sunCol: 0xfff4d8, halo: 0xffdca0, sunSize: 0.075, haloAmt: 0.9, moonTex: 1.1, stars: 1.3, cloudA: 0x2a2440, cloudB: 0x141024, cloudOp: 0.5, cl: { seed: 15, fy: 6, lo: 0.05, hi: 0.6, thr: 0.56, soft: 0.2 } },
    fog: [0x2c2238, 22, 120],
    hemi: [0xc8a8b8, 0x40303a, 1.45],
    key: [0xffd8a8, 1.7, [6, 14, 4]],
    rim: [0xff9a50, 0.7, [-6, 6, -12]],
    mts: [
      { ink: 0x342a48, mist: 0x3a2c42, r: 240, h: 110, y0: -12, seed: 61, peaks: 9, op: 0.9, stroke: 0.25, order: -9.3 },
      { ink: 0x201830, mist: 0x33263c, r: 180, h: 70, y0: -8, seed: 62, peaks: 12, op: 0.95, stroke: 0.45, order: -9.2 },
    ],
    mist: [{ col: 0x43324a, r: 160, h: 24, y0: -4, op: 0.6, order: -9.15 }],
    ring: [0xd8a860, 0.5],
  },
};

// ---------- 竹林听雨 ----------
function buildBamboo(ctx) {
  const { scene, U, C, hi, W } = ctx;
  const PATH = (x, z) => {
    // 场地后方（-z）留一条入林小径
    const a = Math.atan2(x, -z);
    return Math.abs(a) < 0.085 + 2.2 / Math.max(8, Math.hypot(x, z)) && z < 0;
  };
  const hfn = (x, z) => {
    const r = Math.hypot(x, z);
    const n = fbm(x * 0.06 + 10, z * 0.06, 13, 3);
    return sst(17.5, 26, r) * (n * 1.5 - 0.35) * (PATH(x, z) ? 0.3 : 1) + sst(45, 120, r) * fbm(x * 0.02, z * 0.02, 14, 3) * 10;
  };
  ctx.hfn = hfn;
  // 地面：A 场内压实的湿泥 + 稀疏落叶；B 林缘苔藓落叶；C 青石小径
  const leafCols = [
    [168, 140, 80],
    [140, 112, 62],
    [110, 118, 70],
    [96, 100, 66],
    [186, 160, 98],
  ];
  const A = T(litterCanvas('bambooA', { seed: 4, base: 0x666b5c, moss: 0x55703f, mossAmt: 0.28, pebbles: 70, pebble: [150, 150, 138], leaves: 260, leafL: 40, leafCols }), { rep: true, an: 8 });
  const Bt = T(litterCanvas('bambooB', { seed: 8, base: 0x575e4c, moss: 0x4f6b3c, mossAmt: 0.75, pebbles: 40, pebble: [140, 142, 130], leaves: 720, leafL: 44, leafCols }), { rep: true, an: 8 });
  const Ct = T(flagstoneCanvas('bamboo', { cells: 5, seed: 3, stone: 0x8a9086, gap: 0x3a4232, moss: 0x55703f, gw: 0.05 }), { rep: true, an: 8 });
  const Mt = T(
    macroCanvas('bamboo', 128, (x, z, r) => {
      const n = fbm(x * 0.12 + 5, z * 0.12, 21, 4);
      const edge = 15.5 + (n - 0.5) * 4;
      const b = sst(edge - 1.5, edge + 2, r) * 0.9 + sst(0.6, 0.75, n) * 0.25;
      const pathW = PATH(x * 0.97, z * 0.97) ? 1 : 0;
      const path = pathW * sst(12, 15.5, r) * (1 - sst(48, 56, r));
      const g = fbm(x * 0.07, z * 0.07, 22, 4) * 0.8 + fbm(x * 0.3, z * 0.3, 24, 2) * 0.2;
      return [Math.min(1, b), g, path];
    }),
    { data: true, flip: false },
  );
  const gm = groundMat(U, { A, B: Bt, C: Ct, M: Mt, sA: 6.2, sB: 7.3, sC: 5, sM: 128, bump: 2.0, wet: 0.9, wetLo: 0.42, wetCol: 0xb4bfb6, tint: 0xf2f6f2 });
  const ground = new THREE.Mesh(groundGeo(hfn, hi), gm);
  ground.receiveShadow = true;
  scene.add(ground);
  // 竹林
  bambooGrove(scene, U, C, hi, {
    seed: 7,
    n: hi ? 420 : 280,
    leaves: hi ? 1900 : 1000,
    r0: 18.2,
    r1: 46,
    pow: 1.4,
    hfn,
    keep: (x, z) => !PATH(x, z),
    tones: {
      seed: 5,
      twig: 'rgba(52,66,46,1)',
      back: [
        ['#4e6450', '#6f8668'],
        ['#56695a', '#7d8f76'],
      ],
      front: [
        ['#1d3024', '#3a5540'],
        ['#243829', '#47624a'],
        ['#2a3a25', '#5a6a40'],
        ['#1a2a20', '#33503a'],
      ],
    },
  });
  scene.add(farBambooRing('b1', 3, 60, 26, 0xa2aea3, 0.42, 420, -8.9));
  // 雾带（林间低雾）
  scene.add(mistBand({ col: 0xe2e4d8, r: 31, h: 6, y0: -0.5, op: hi ? 0.4 : 0.3, rep: 4, spd: 0.004, order: -8.8, follow: false }, U));
  scene.add(mistBand({ col: 0xe0e3d6, r: 44, h: 10, y0: -1, op: 0.5, rep: 3, spd: -0.003, order: -8.85, follow: false }, U));
  // 石头 / 石灯笼 / 小径
  const B = new Batch();
  const rockM = wm(U, { vertexColors: true, edge: 0.35 });
  const R = rng(99);
  for (let i = 0; i < (hi ? 26 : 14); i++) {
    const a = R() * TAU;
    const rr = 17 + Math.pow(R(), 1.5) * 14;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    if (PATH(x, z)) continue;
    const s = 0.35 + R() * (rr > 22 ? 1.3 : 0.8);
    B.add(rockM, rockGeo(100 + i, s, { top: 0x7c955f, side: 0x9da196, dark: 0x5f655a, detail: hi ? 3 : 2 }), mtx(x, hfn(x, z) - s * 0.15, z, R() * TAU));
  }
  const stoneM = wm(U, { color: 0x7d8078, edge: 0.45 });
  const fireM = new THREE.MeshLambertMaterial({ color: 0xffe0a8, emissive: 0xffb860, emissiveIntensity: 0.9 });
  fireM.userData.noCast = true;
  const lp = [
    [-2.6, -18.6],
    [2.6, -18.6],
  ];
  for (const [x, z] of lp) {
    const p = stoneLantern(B, { stone: stoneM, fire: fireM }, x, hfn(x, z), z, 1.15, 0.3);
    const gl = glowSprite(0xffc070, 1.6, 0.4);
    gl.position.copy(p);
    scene.add(gl);
    W.flicker.push(gl);
  }
  B.build(scene, { cast: hi, recv: true });
  // 草（林缘）
  grassField(scene, U, {
    key: 'bamboo',
    seed: 17,
    n: hi ? 900 : 300,
    r0: 16.9,
    r1: 34,
    pow: 1.8,
    s: 0.55,
    hfn,
    keep: (x, z) => !PATH(x, z),
    cols: [
      [92, 120, 76],
      [118, 142, 90],
      [78, 104, 66],
      [150, 152, 100],
    ],
  });
  // 雨 / 涟漪 / 落叶
  scene.add(rainSystem(hi ? 2600 : 1000, { col: 0xf2f6f2, op: 0.42, box: 34, H: 16 }, U));
  if (hi) scene.add(rippleSystem(120, { col: 0xeef3ee, op: 0.28, rad: 11 }, U));
  scene.add(fallSystem(hi ? 110 : 50, { kind: 2, cols: [0x3a5236, 0x8a8a52], box: 40, H: 16, fall: 1.0, size: 0.24, wind: [0.5, 0.15] }, U));
}

// ---------- 雪夜断刀 ----------
function buildSnow(ctx) {
  const { scene, U, C, hi, W } = ctx;
  const hfn = (x, z) => {
    const r = Math.hypot(x, z);
    const n = fbm(x * 0.07 + 3, z * 0.07, 33, 4);
    return sst(16.8, 24, r) * (n * 1.8 - 0.25) + sst(40, 120, r) * fbm(x * 0.018, z * 0.018, 34, 3) * 14;
  };
  ctx.hfn = hfn;
  const A = T(snowCanvas('a', true), { rep: true, an: 8 });
  const Bt = T(snowCanvas('b', false), { rep: true, an: 8 });
  const Mt = T(
    macroCanvas('snow', 128, (x, z, r) => {
      const n = fbm(x * 0.1, z * 0.1, 35, 4);
      return [sst(11 + n * 5, 17, r), 0.35 + 0.5 * fbm(x * 0.05, z * 0.05, 36, 4), 0.6 + 0.4 * n];
    }),
    { data: true, flip: false },
  );
  const gm = groundMat(U, { A, B: Bt, M: Mt, sA: 5.5, sB: 8.1, sM: 128, bump: 1.2, spark: hi ? 1.6 : 0.8, sparkCol: 0xe8f0ff, tint: 0xf4f7ff });
  const ground = new THREE.Mesh(groundGeo(hfn, hi), gm);
  ground.receiveShadow = true;
  scene.add(ground);
  const B = new Batch();
  const R = rng(202);
  // 梅树 + 老树
  const bark = wm(U, { color: 0x2a2221, edge: 0.4, snow: 1, snowLo: 0.38 });
  const tips = [];
  const trees = [
    [-21, -12, 1.1, true],
    [19.5, -15, 1.0, true],
    [-17.5, 13, 0.85, true],
    [24, 9, 0.95, true],
  ];
  for (let i = 0; i < (hi ? 16 : 8); i++) {
    const a = R() * TAU;
    const rr = 26 + R() * 30;
    trees.push([Math.cos(a) * rr, Math.sin(a) * rr, 0.9 + R() * 0.6, R() < 0.5]);
  }
  for (const [x, z, s, plum] of trees) {
    gnarledTree(B, bark, R, { x, y: hfn(x, z) - 0.2, z, len: 2.3 * s, rad: 0.2 * s, depth: hi ? 4 : 3, kink: 0.75, spread: 0.85, extra: 0.4, lean: 0.6, minY: -0.1, radial: hi ? 6 : 5, twigs: plum && hi }, plum ? tips : null);
  }
  // 松：曲干 + 云片状松针（顶面积雪）
  const pineM = wm(U, { color: 0x8a968e, vertexColors: true, edge: 0.35, snow: 1, snowLo: 0.3 });
  const pineN = hi ? 5 : 3;
  for (let i = 0; i < pineN; i++) {
    const a = -Math.PI / 2 + (i - (pineN - 1) / 2) * 0.62 + (R() - 0.5) * 0.2;
    const rr = 30 + R() * 14;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    const y0 = hfn(x, z) - 0.3;
    const H = 7 + R() * 5;
    let p = new THREE.Vector3(x, y0, z);
    const d = new THREE.Vector3((R() - 0.5) * 0.4, 1, (R() - 0.5) * 0.4).normalize();
    for (let k = 0; k < 5; k++) {
      d.x += (R() - 0.5) * 0.35;
      d.z += (R() - 0.5) * 0.35;
      d.normalize();
      const p1 = p.clone().addScaledVector(d, H / 5);
      B.add(bark, cylBetween(p, p1, 0.42 - k * 0.07, 0.42 - (k + 1) * 0.07, 7, 0.2));
      if (k >= 1) {
        const pads = k === 4 ? 1 : 2;
        for (let j = 0; j < pads; j++) {
          const pa = R() * TAU;
          const L = k === 4 ? 0 : 1.6 + R() * 1.8;
          const c = p1.clone().add(new THREE.Vector3(Math.cos(pa) * L, (R() - 0.3) * 0.5, Math.sin(pa) * L));
          if (L > 0) B.add(bark, cylBetween(p1, c, 0.12, 0.06, 5));
          const pad = pinePad(500 + i * 10 + k * 2 + j);
          const sc = 1.4 + R() * 1.0;
          B.add(pineM, pad, mtx(c.x, c.y + 0.1, c.z, pa + Math.PI / 2 + (R() - 0.5) * 0.5, new THREE.Vector3(sc * 1.2, sc * 0.9, sc)));
        }
      }
      p = p1;
    }
  }
  // 山石（覆雪）
  const rockM = wm(U, { vertexColors: true, edge: 0.45, snow: 1, snowLo: 0.3 });
  for (let i = 0; i < (hi ? 30 : 16); i++) {
    const a = R() * TAU;
    const rr = 17.2 + Math.pow(R(), 1.4) * 18;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    const s = 0.4 + R() * 1.4;
    B.add(rockM, rockGeo(300 + i, s, { top: 0x4a5060, side: 0x3b404c, dark: 0x1d2029, topAmt: 0.3, detail: hi ? 3 : 2 }), mtx(x, hfn(x, z) - s * 0.25, z, R() * TAU));
  }
  // 石灯笼（暖光）
  const stoneM = wm(U, { color: 0x6c707a, edge: 0.4, snow: 1, snowLo: 0.35 });
  const fireM = new THREE.MeshLambertMaterial({ color: 0xffd9a0, emissive: 0xff9a40, emissiveIntensity: 1.1 });
  fireM.userData.noCast = true;
  const lanterns = [];
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * TAU + 0.3;
    const x = Math.cos(a) * 17.6;
    const z = Math.sin(a) * 17.6;
    lanterns.push(stoneLantern(B, { stone: stoneM, fire: fireM }, x, hfn(x, z) - 0.1, z, 1.2, -a));
  }
  for (const p of lanterns) {
    const gl = glowSprite(0xffa050, 2.6, 0.5);
    gl.position.copy(p);
    scene.add(gl);
    W.flicker.push(gl);
  }
  W.beatMats.push([fireM, 1.1, 'em']);
  // 断刀：插在雪中的残刃
  const steel = wm(U, { color: 0xb9c3d0, edge: 0.3 });
  const hilt = wm(U, { color: 0x2a1c18, edge: 0.3 });
  for (let i = 0; i < (hi ? 9 : 5); i++) {
    const a = R() * TAU;
    const rr = 17.3 + R() * 4;
    const x = Math.cos(a) * rr;
    const z = Math.sin(a) * rr;
    const m = mtx(x, hfn(x, z) - 0.05, z, R() * TAU, 1, (R() - 0.5) * 0.5, (R() - 0.5) * 0.5);
    const L = 0.4 + R() * 0.5;
    const blade = new THREE.BoxGeometry(0.075, L, 0.012);
    blade.translate(0, L / 2 - 0.15, 0);
    B.add(steel, blade, m);
    const guard = new THREE.BoxGeometry(0.16, 0.035, 0.05);
    guard.translate(0, L - 0.13, 0);
    B.add(hilt, guard, m);
    const grip = new THREE.CylinderGeometry(0.018, 0.018, 0.2, 6);
    grip.translate(0, L - 0.02, 0);
    B.add(hilt, grip, m);
  }
  B.build(scene, { cast: hi, recv: true });
  // 梅花
  scene.add(blossoms(tips, { col: 0xc4283a, key: 'plum', size: 0.17, fog: scene.fog }));
  // 暖光点光
  const pl = new THREE.PointLight(0xffa060, 9, 14, 1.6);
  pl.position.set(Math.cos(0.3 + (4 / 6) * TAU) * 16, 2.2, Math.sin(0.3 + (4 / 6) * TAU) * 16);
  scene.add(pl);
  if (hi) {
    const p2 = new THREE.PointLight(0xffa060, 6, 12, 1.6);
    p2.position.set(Math.cos(0.3 + (1 / 6) * TAU) * 16, 2.2, Math.sin(0.3 + (1 / 6) * TAU) * 16);
    scene.add(p2);
  }
  // 雪：远近两层
  scene.add(fallSystem(hi ? 2600 : 1000, { kind: 0, cols: [0xffffff, 0xdfe8ff], box: 44, H: 18, fall: 1.05, size: 0.05, wind: [0.45, 0.12] }, U));
  if (hi) scene.add(fallSystem(90, { kind: 0, cols: [0xffffff, 0xe8efff], box: 9, H: 8, y0: -1, fall: 0.7, size: 0.09, wind: [0.4, 0.1], blur: 1, op: 0.65 }, U));
  // 远景雪松林（墨色剪影环，夹在远山与近雾之间）
  scene.add(farPineRing('s1', 7, 64, 16, 0.85, hi ? 46 : 34, -8.95, '#1d2433', '#7a87a2'));
  scene.add(mistBand({ col: 0x46526a, r: 48, h: 8, y0: -0.5, op: 0.45, rep: 3, spd: 0.003, order: -8.8, follow: false }, U));
}

// ---------- 月下琴魔：红月水榭 ----------
function buildMoon(ctx) {
  const { scene, U, C, hi, W } = ctx;
  const WL = -0.7;
  // 水面：深色 + 菲涅尔透出下半球倒影 + 月光碎银
  const nrm = canvasOf('waternrm', 256, 256, (x, w, h) => {
    const H = new Float32Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) H[j * w + i] = fbm((i / w) * 8, (j / h) * 8, 71, 4, 8, 8);
    pixels(x, w, h, (i, j, d, k) => {
      const dx = H[j * w + ((i + 1) % w)] - H[j * w + ((i + w - 1) % w)];
      const dy = H[((j + 1) % h) * w + i] - H[((j + h - 1) % h) * w + i];
      const v = new THREE.Vector3(-dx * 6, -dy * 6, 1).normalize();
      d[k] = (v.x * 0.5 + 0.5) * 255;
      d[k + 1] = (v.y * 0.5 + 0.5) * 255;
      d[k + 2] = (v.z * 0.5 + 0.5) * 255;
      d[k + 3] = 255;
    });
  });
  const wm2 = new THREE.ShaderMaterial({
    transparent: true,
    uniforms: {
      uT: U.t,
      nrm: { value: T(nrm, { rep: true, data: true }) },
      deep: { value: new THREE.Color(0x0c0610) },
      tint: { value: new THREE.Color(0x3a1420) },
      moon: { value: new THREE.Vector3(...C.sky.sunDir).normalize() },
      moonCol: { value: new THREE.Color(0xffb08a) },
      fogC: { value: new THREE.Color(C.fog[0]) },
    },
    vertexShader: `varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position,1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform float uT; uniform sampler2D nrm; uniform vec3 deep, tint, moon, moonCol, fogC; varying vec3 vW;
      void main(){
        vec3 V = normalize(vW - cameraPosition);
        float d = length(vW - cameraPosition);
        vec2 uv = vW.xz;
        vec3 n1 = texture2D(nrm, uv * 0.055 + vec2(uT * 0.011, uT * 0.006)).xyz * 2.0 - 1.0;
        vec3 n2 = texture2D(nrm, uv * 0.13 + vec2(-uT * 0.014, uT * 0.017)).xyz * 2.0 - 1.0;
        vec3 n3 = texture2D(nrm, uv * 0.4 + vec2(uT * 0.03, -uT * 0.021)).xyz * 2.0 - 1.0;
        vec3 nn = n1 + n2 * 0.7 + n3 * 0.35;
        float flat_ = smoothstep(8.0, 90.0, d);
        vec3 N = normalize(vec3(nn.x * mix(0.22, 0.08, flat_), 1.0, nn.y * mix(0.22, 0.08, flat_)));
        vec3 R = reflect(V, N);
        float fres = 0.04 + 0.96 * pow(1.0 - max(dot(-V, N), 0.0), 5.0);
        // 月光碎银：反射方向接近月亮时的高光 + 沿视线拉长的光路
        float sp = pow(max(dot(R, moon), 0.0), 600.0) * 6.0;
        vec2 rz = normalize(R.xz); vec2 mz = normalize(moon.xz);
        float path = smoothstep(0.985, 1.0, dot(rz, mz)) * smoothstep(0.0, 0.25, R.y) * (1.0 - smoothstep(0.25, 0.55, R.y));
        float glint = step(0.62, n3.x * 0.5 + 0.5 + n2.y * 0.3) * path * 0.9;
        vec3 c = mix(deep, tint, 0.35 + 0.3 * (1.0 - flat_));
        c += moonCol * (sp + glint);
        float a = mix(0.93, 0.32, fres);
        a = max(a, clamp(sp + glint, 0.0, 1.0));
        c = mix(c, fogC, smoothstep(60.0, 260.0, d) * 0.6);
        gl_FragColor = vec4(c, a);
        #include <colorspace_fragment>
      }`,
  });
  const water = new THREE.Mesh(new THREE.PlaneGeometry(800, 800), wm2);
  water.rotation.x = -Math.PI / 2;
  water.position.y = WL;
  water.renderOrder = -5;
  scene.add(water);

  // 甲板
  const A = T(plankCanvas('moon', { wood: 0x6a3426, seed: 8 }), { rep: true, an: 8 });
  const Mt = T(
    macroCanvas('moon', 40, (x, z, r) => [0, 0.35 + 0.5 * fbm(x * 0.2, z * 0.2, 81, 4), sst(0.55, 0.7, fbm(x * 0.25, z * 0.25, 82, 3)) * 0.6]),
    { data: true, flip: false },
  );
  const gm = groundMat(U, { A, B: A, M: Mt, sA: 4, sB: 4, sM: 40, bump: 1.4, wet: 0.5, wetCol: 0x8a3a38 });
  const deck = new THREE.Mesh(new THREE.CircleGeometry(17.1, 128), gm);
  deck.rotation.x = -Math.PI / 2;
  deck.receiveShadow = true;
  scene.add(deck);
  const B = new Batch();
  const lacquer = wm(U, { color: 0x5a1a16, edge: 0.35 });
  const dark = wm(U, { color: 0x24100e, edge: 0.3 });
  const gold = wm(U, { color: 0xc89a50, emissive: 0x402a10 });
  // 甲板边缘封板 + 立柱入水
  const fascia = new THREE.CylinderGeometry(17.1, 17.1, 0.55, 128, 1, true);
  fascia.translate(0, -0.27, 0);
  B.add(lacquer, fascia);
  const rimT = new THREE.TorusGeometry(17.12, 0.07, 6, 160);
  rimT.rotateX(Math.PI / 2);
  B.add(gold, rimT, mtx(0, -0.03, 0));
  for (let i = 0; i < 36; i++) {
    const a = (i / 36) * TAU;
    const g = new THREE.CylinderGeometry(0.16, 0.18, 1.4, 8);
    g.translate(Math.cos(a) * 16.85, -0.9, Math.sin(a) * 16.85);
    B.add(dark, g);
  }
  // 栏杆：望柱 + 寻杖扶手 + 回纹栏板
  const RR = 16.45;
  const nPost = 40;
  const gapA = 0.075;
  const bridgeA = -Math.PI / 2;
  const inGap = (a) => Math.abs(((a - bridgeA + Math.PI * 3) % TAU) - Math.PI) < gapA;
  for (let i = 0; i < nPost; i++) {
    const a = (i / nPost) * TAU + 0.02;
    if (inGap(a)) continue;
    const g = new THREE.BoxGeometry(0.16, 1.15, 0.16);
    g.translate(0, 0.575, 0);
    B.add(lacquer, g, mtx(Math.cos(a) * RR, 0, Math.sin(a) * RR, -a));
    const cap = new THREE.SphereGeometry(0.1, 8, 6);
    cap.scale(1, 1.3, 1);
    cap.translate(0, 1.22, 0);
    B.add(gold, cap, mtx(Math.cos(a) * RR, 0, Math.sin(a) * RR, -a));
  }
  const railSeg = (a0, a1, y, r0, kind) => {
    const segs = Math.max(4, Math.round((a1 - a0) * 60));
    const pts = [];
    for (let i = 0; i <= segs; i++) {
      const a = a0 + ((a1 - a0) * i) / segs;
      pts.push(new THREE.Vector3(Math.cos(a) * RR, y, Math.sin(a) * RR));
    }
    B.add(kind, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), segs * 2, r0, 6, false));
  };
  const a0 = bridgeA + gapA;
  const a1 = bridgeA - gapA + TAU;
  railSeg(a0, a1, 1.0, 0.05, lacquer);
  railSeg(a0, a1, 0.16, 0.06, lacquer);
  // 栏板（Alpha 测试的回纹格）
  const fretC = canvasOf('fret', 256, 128, (x, w, h) => {
    x.fillStyle = '#000';
    x.fillRect(0, 0, w, h);
    x.strokeStyle = '#fff';
    x.lineWidth = 7;
    x.strokeRect(4, 4, w - 8, h - 8);
    x.lineWidth = 5;
    const step = w / 4;
    for (let i = 0; i < 4; i++) {
      const cx = i * step + step / 2;
      x.beginPath();
      x.moveTo(cx - 22, h - 18);
      x.lineTo(cx - 22, 20);
      x.lineTo(cx + 22, 20);
      x.lineTo(cx + 22, h - 40);
      x.lineTo(cx - 6, h - 40);
      x.lineTo(cx - 6, 40);
      x.stroke();
    }
  });
  const fretM = wm(U, { color: 0x6a1e18, alphaMap: T(fretC, { repS: true, data: true }), alphaTest: 0.5, side: THREE.DoubleSide });
  {
    const segs = 200;
    const pos = [];
    const uv = [];
    const idx = [];
    for (let i = 0; i <= segs; i++) {
      const a = a0 + ((a1 - a0) * i) / segs;
      const c = Math.cos(a);
      const s = Math.sin(a);
      pos.push(c * RR, 0.22, s * RR, c * RR, 0.94, s * RR);
      const u = ((a - a0) * RR) / 1.7;
      uv.push(u, 0, u, 1);
      if (i < segs) idx.push(i * 2, i * 2 + 2, i * 2 + 1, i * 2 + 1, i * 2 + 2, i * 2 + 3);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx);
    g.computeVertexNormals();
    B.add(fretM, g);
  }
  // 曲桥：通向后方湖心亭
  const bw = 1.3;
  const bridgeL = [17, 44];
  {
    const L = bridgeL[1] - bridgeL[0];
    const deckG = new THREE.BoxGeometry(bw * 2, 0.16, L);
    deckG.translate(0, -0.08, -(bridgeL[0] + L / 2));
    B.add(lacquer, deckG);
    for (const sx of [-1, 1]) {
      const rail = new THREE.BoxGeometry(0.08, 0.08, L);
      rail.translate(sx * bw, 0.85, -(bridgeL[0] + L / 2));
      B.add(lacquer, rail);
      for (let z = bridgeL[0]; z <= bridgeL[1]; z += 2.2) {
        const p = new THREE.BoxGeometry(0.12, 0.95, 0.12);
        p.translate(sx * bw, 0.47, -z);
        B.add(lacquer, p);
        const leg = new THREE.CylinderGeometry(0.1, 0.1, 1.2, 6);
        leg.translate(sx * bw * 0.8, -0.7, -z);
        B.add(dark, leg);
      }
    }
  }
  // 亭阁
  const pm = {
    stone: wm(U, { color: 0x3a2a2a, edge: 0.3 }),
    pillar: wm(U, { color: 0x7a1c16, edge: 0.3 }),
    wood: wm(U, { color: 0x3a1610, edge: 0.3 }),
    beam: wm(U, { map: T(beamCanvas()), edge: 0.2 }),
    fret: wm(U, { color: 0x5a1812, alphaMap: T(fretC, { repS: true, data: true }), alphaTest: 0.5, side: THREE.DoubleSide }),
    roof: wm(U, { map: T(roofTileCanvas('moon', 0x2c2630), { rep: true }), side: THREE.DoubleSide, edge: 0.25 }),
    under: wm(U, { color: 0x1c0c0e, side: THREE.DoubleSide }),
    ridge: wm(U, { color: 0x1a1418, edge: 0.2 }),
    gold,
    win: new THREE.MeshLambertMaterial({ map: T(latticeCanvas('moonwin', { paper: '#f0b070', wood: '#3a1410', glow: true })), emissive: 0xffa060, emissiveIntensity: 0.55, emissiveMap: null }),
  };
  pm.win.emissiveMap = pm.win.map;
  pm.win.userData.noCast = true;
  const cl = [];
  // 岛
  const islands = [
    [0, -48, 6.5],
    [-40, -28, 9],
    [42, -22, 6],
    [10, 62, 7],
  ];
  for (const [x, z, r] of islands) {
    const g = new THREE.CylinderGeometry(r, r * 1.15, 1.2, 20);
    g.translate(x, WL - 0.3, z);
    B.add(pm.stone, g);
  }
  pavilion(B, pm, { x: 0, z: -48, y: WL + 0.25, n: 8, r: 2.5, tiers: 2, colH: 2.7, roofH: 2.0, s: 1.15, cornerLanterns: cl });
  pavilion(B, pm, { x: -40, z: -28, y: WL + 0.25, n: 4, r: 3.4, tiers: 2, colH: 3.4, roofH: 2.6, walls: true, s: 1.3, ry: 0.4, cornerLanterns: cl, lod: !hi });
  pavilion(B, pm, { x: 42, z: -22, y: WL + 0.25, n: 6, r: 2.3, tiers: 1, colH: 2.6, roofH: 2.0, s: 1.1, ry: -0.3, cornerLanterns: cl, lod: !hi });
  pavilion(B, pm, { x: 10, z: 62, y: WL + 0.25, n: 4, r: 3, tiers: 2, colH: 3.2, roofH: 2.4, walls: true, s: 1.2, ry: 2.8, lod: !hi });
  const built = B.build(scene, { cast: false, recv: false });
  for (const mesh of built) {
    if (mesh.material === gm) continue;
    mesh.castShadow = hi && mesh.material !== fretM && mesh.material !== pm.win;
    mesh.receiveShadow = true;
  }
  // 倒影：亭阁镜像（只镜像远处建筑，用同一几何）
  const mir = new THREE.Group();
  mir.scale.y = -1;
  mir.position.y = WL * 2;
  for (const mesh of built) {
    if (mesh.material === fretM || mesh.material === lacquer || mesh.material === dark) continue;
    const mm = new THREE.Mesh(mesh.geometry, mesh.material);
    mir.add(mm);
  }
  if (hi) scene.add(mir);
  // 檐角灯 + 光晕
  const LG = lanternGeos();
  const lanTex = T(lanternTex(0xd83a28));
  const lanM = new THREE.MeshLambertMaterial({ map: lanTex, emissive: 0xff5030, emissiveMap: lanTex, emissiveIntensity: 0.95 });
  const lanW = wm(U, { color: 0x1c0c0a });
  const lanT = wm(U, { color: 0xc23a28 });
  const LB = new Batch();
  const addLantern = (p, s) => {
    const m = mtx(p.x, p.y, p.z, 0, s);
    LB.add(lanM, LG.body, m);
    LB.add(lanW, LG.wood, m);
    LB.add(lanT, LG.tas, m);
  };
  // 甲板灯柱
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * TAU + 0.2;
    if (inGap(a)) continue;
    const x = Math.cos(a) * 16.95;
    const z = Math.sin(a) * 16.95;
    const pole = new THREE.CylinderGeometry(0.07, 0.09, 3.8, 8);
    pole.translate(x, 1.9, z);
    LB.add(lacquer, pole);
    const arm = new THREE.BoxGeometry(0.07, 0.07, 1.0);
    arm.lookAt(new THREE.Vector3(-x, 0, -z));
    arm.translate(x * 0.972, 3.65, z * 0.972);
    LB.add(lacquer, arm);
    const p = new THREE.Vector3(x * 0.955, 3.0, z * 0.955);
    addLantern(p, 1);
    const gl = glowSprite(0xff5a30, 3.4, 0.5);
    gl.position.copy(p);
    scene.add(gl);
    W.flicker.push(gl);
  }
  for (const p of cl) {
    addLantern(p, 1.5);
    const gl = glowSprite(0xff6a38, 3.6, 0.45);
    gl.position.copy(p);
    scene.add(gl);
    W.flicker.push(gl);
  }
  LB.build(scene, { cast: false });
  W.beatMats.push([lanM, 0.95, 'em']);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * TAU + 0.6;
    const pl = new THREE.PointLight(0xff5a35, 9, 18, 1.5);
    pl.position.set(Math.cos(a) * 15, 2.8, Math.sin(a) * 15);
    scene.add(pl);
  }
  // 荷叶
  const padC = canvasOf('lotuspad', 128, 128, (x, w, h) => {
    x.translate(64, 64);
    const g = x.createRadialGradient(0, 0, 4, 0, 0, 60);
    g.addColorStop(0, '#3e5a44');
    g.addColorStop(1, '#1c2c24');
    x.fillStyle = g;
    x.beginPath();
    x.moveTo(0, 0);
    x.arc(0, 0, 60, 0.25, TAU - 0.05);
    x.closePath();
    x.fill();
    x.strokeStyle = 'rgba(160,190,150,0.25)';
    x.lineWidth = 1.5;
    for (let i = 0; i < 14; i++) {
      const a = 0.25 + (i / 14) * (TAU - 0.3);
      x.beginPath();
      x.moveTo(0, 0);
      x.lineTo(Math.cos(a) * 58, Math.sin(a) * 58);
      x.stroke();
    }
  });
  const padM = new THREE.MeshLambertMaterial({ map: T(padC), alphaTest: 0.5, color: 0x9a8a90 });
  const nPads = hi ? 120 : 50;
  const pads = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), padM, nPads);
  const R = rng(91);
  for (let i = 0; i < nPads; i++) {
    const cl2 = i % 6;
    const ca = cl2 * 1.1 + 0.3;
    const cr = 20 + cl2 * 3;
    const a = ca + (R() - 0.5) * 0.5;
    const rr = cr + (R() - 0.5) * 7;
    const s = 0.6 + R() * 1.0;
    M4.compose(V1.set(Math.cos(a) * rr, WL + 0.02, Math.sin(a) * rr), Q.setFromAxisAngle(UP, R() * TAU), S1.set(s, s, s));
    pads.setMatrixAt(i, M4);
  }
  scene.add(pads);
  // 河灯：莲花灯 + 光晕 + 倒影光柱
  const nl = hi ? 46 : 22;
  const lotG = (() => {
    const gs = [];
    for (let i = 0; i < 8; i++) {
      const p = new THREE.SphereGeometry(0.12, 6, 4, 0, Math.PI);
      p.scale(0.7, 1.2, 1);
      p.rotateX(-0.5);
      p.translate(0, 0.08, 0.1);
      p.rotateY((i / 8) * TAU);
      gs.push(p.toNonIndexed());
    }
    return mergeGeometries(gs);
  })();
  const lotM = new THREE.MeshLambertMaterial({ color: 0xffc0a0, emissive: 0xff7050, emissiveIntensity: 0.8, side: THREE.DoubleSide });
  const lots = new THREE.InstancedMesh(lotG, lotM, nl);
  lots.frustumCulled = false;
  scene.add(lots);
  const gpos = new Float32Array(nl * 2 * 3);
  const gkind = new Float32Array(nl * 2);
  const gg = new THREE.BufferGeometry();
  gg.setAttribute('position', new THREE.BufferAttribute(gpos, 3));
  gg.setAttribute('aK', new THREE.BufferAttribute(gkind, 1));
  for (let i = 0; i < nl; i++) gkind[i * 2 + 1] = 1;
  const glowM = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: { uScale: { value: 400 }, col: { value: new THREE.Color(0xff9a50) } },
    vertexShader: `uniform float uScale; attribute float aK; varying float vK; void main(){ vK = aK; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = min(96.0, (aK > 0.5 ? 1.4 : 0.9) * uScale / max(-mv.z, 1.0)); }`,
    fragmentShader: `uniform vec3 col; varying float vK; void main(){ vec2 q = gl_PointCoord - 0.5; if (vK > 0.5) q.x *= 3.5; else q *= 1.0; float a = exp(-dot(q, q) * (vK > 0.5 ? 14.0 : 18.0)); gl_FragColor = vec4(col * a * (vK > 0.5 ? 0.5 : 0.9), 1.0);
      #include <colorspace_fragment>
      }`,
  });
  const glowPts = new THREE.Points(gg, glowM);
  glowPts.frustumCulled = false;
  glowPts.renderOrder = 3;
  glowPts.onBeforeRender = (r, s, cam) => {
    r.getDrawingBufferSize(_sz);
    glowM.uniforms.uScale.value = _sz.y / (2 * Math.tan(((cam.fov || 60) * Math.PI) / 360));
  };
  scene.add(glowPts);
  const lot = [];
  for (let i = 0; i < nl; i++) {
    const a = R() * TAU;
    const rr = 19.5 + Math.pow(R(), 0.8) * 45;
    lot.push({ a, rr, s: (0.02 + R() * 0.04) * (R() < 0.5 ? 1 : -1), ph: R() * 10, sc: 0.8 + R() * 0.5 });
  }
  W.ups.push((dt, b, cam, t) => {
    for (let i = 0; i < nl; i++) {
      const l = lot[i];
      l.a += l.s * dt * 0.15;
      const x = Math.cos(l.a) * l.rr;
      const z = Math.sin(l.a) * l.rr;
      const y = WL + 0.02 + Math.sin(t * 1.3 + l.ph) * 0.02;
      M4.compose(V1.set(x, y, z), Q.setFromAxisAngle(UP, l.ph + t * 0.05), S1.set(l.sc, l.sc, l.sc));
      lots.setMatrixAt(i, M4);
      gpos.set([x, y + 0.16, z, x, WL - 0.25, z], i * 6);
    }
    lots.instanceMatrix.needsUpdate = true;
    gg.attributes.position.needsUpdate = true;
  });
  // 花瓣
  scene.add(fallSystem(hi ? 170 : 70, { kind: 1, cols: [0xd23c4c, 0xf08a90], box: 40, H: 14, fall: 0.7, size: 0.15, wind: [0.35, 0.1] }, U));
}

// ---------- 庭院（练功房 / 对战场）----------
function plasterCanvas() {
  return canvasOf('plaster', 512, 512, (x, w, h) => {
    pixels(x, w, h, (i, j, d, k) => {
      const u = i / w;
      const v = j / h;
      const n = fbm(u * 6, v * 6, 91, 5, 6, 6);
      const streak = fbm(u * 30, v * 1.5, 92, 3, 30, 0);
      const damp = sst(0.55, 1, v) * 0.18 + sst(0.0, 0.1, 0.1 - v) * 0.0;
      let s = 0.93 + (n - 0.5) * 0.08 - streak * 0.05 * sst(0.0, 0.4, v) - damp * (0.6 + n);
      let c = [234 * s, 228 * s, 214 * s];
      // 墙脚青砖
      if (v > 0.8) {
        const row = Math.floor((v - 0.8) / 0.025);
        const fy = ((v - 0.8) / 0.025) % 1;
        const off = row % 2 ? 0.5 : 0;
        const fx = (u * 16 + off) % 1;
        const mort = fy < 0.12 || fx < 0.04;
        const t = 0.8 + hsh(Math.floor(u * 16 + off), row, 93) * 0.25 + (n - 0.5) * 0.2;
        c = mort ? [150, 148, 140] : [104 * t, 110 * t, 112 * t];
      } else if (v > 0.785) c = [70, 70, 68];
      // 墙头檐影
      c = c.map((q) => q * (1 - sst(0.06, 0, v) * 0.45));
      d[k] = c[0];
      d[k + 1] = c[1];
      d[k + 2] = c[2];
      d[k + 3] = 255;
    });
  });
}
function buildCourt(ctx) {
  const { scene, U, C, hi, W } = ctx;
  const hfn = () => 0;
  ctx.hfn = hfn;
  const A = T(tileCanvas('court', { n: 6, seed: 4, stone: 0xb0a998, grout: 0x6a655a, moss: 0x6f7a52, mossAmt: 0.25, cracks: 26 }), { rep: true, an: 8 });
  const Bt = T(tileCanvas('court2', { n: 6, seed: 7, stone: 0x9d9788, grout: 0x55524a, moss: 0x5f6e44, mossAmt: 0.7, cracks: 40 }), { rep: true, an: 8 });
  const Mt = T(
    macroCanvas('court', 80, (x, z, r) => {
      const n = fbm(x * 0.15, z * 0.15, 101, 4);
      const edge = Math.max(Math.abs(x), Math.abs(z));
      return [sst(15, 18.4, edge + (n - 0.5) * 4) * 0.9, 0.3 + 0.55 * fbm(x * 0.08, z * 0.08, 102, 4), 0];
    }),
    { data: true, flip: false },
  );
  const gm = groundMat(U, { A, B: Bt, M: Mt, sA: 4.8, sB: 4.8, sM: 80, bump: 1.6 });
  const ground = new THREE.Mesh(groundGeo(hfn, false, 200), gm);
  ground.receiveShadow = true;
  scene.add(ground);
  const B = new Batch();
  const plaster = T(plasterCanvas(), { repS: true });
  const wallM = wm(U, { map: plaster, edge: 0.15 });
  const roofTex = T(roofTileCanvas('court', 0x4a4c52), { rep: true });
  const RM = {
    roof: wm(U, { map: roofTex, side: THREE.DoubleSide, edge: 0.2 }),
    under: wm(U, { color: 0x2e2a28, side: THREE.DoubleSide }),
    ridge: wm(U, { color: 0x34363c, edge: 0.25 }),
  };
  const L = 37;
  const half = 18.5;
  const WH = 3.3;
  const WT = 0.5;
  // 墙段：沿 x 轴的墙，从 x0 到 x1，z 位置，带墙帽
  const wallSeg = (x0, x1, m, hole) => {
    const len = x1 - x0;
    const cx = (x0 + x1) / 2;
    let g;
    if (hole) {
      const sh = new THREE.Shape();
      sh.moveTo(-len / 2, 0);
      sh.lineTo(len / 2, 0);
      sh.lineTo(len / 2, WH);
      sh.lineTo(-len / 2, WH);
      sh.lineTo(-len / 2, 0);
      const hp = new THREE.Path();
      hp.absarc(hole.x - cx, hole.y, hole.r, 0, TAU, true);
      sh.holes.push(hp);
      g = new THREE.ExtrudeGeometry(sh, { depth: WT, bevelEnabled: false, curveSegments: 40 });
      g.translate(0, 0, -WT / 2);
      const uv = g.attributes.uv;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) / 4, uv.getY(i) / WH);
      // 门洞石框
      const fr = new THREE.TorusGeometry(hole.r + 0.06, 0.1, 6, 48);
      fr.translate(hole.x - cx, hole.y, WT / 2 + 0.02);
      B.add(RM.ridge, fr, m.clone().multiply(mtx(cx, 0, 0)));
      const fr2 = fr.clone().translate(0, 0, -WT - 0.04);
      B.add(RM.ridge, fr2, m.clone().multiply(mtx(cx, 0, 0)));
    } else {
      g = new THREE.BoxGeometry(len, WH, WT);
      g.translate(0, WH / 2, 0);
      const uv = g.attributes.uv;
      const p = g.attributes.position;
      for (let i = 0; i < uv.count; i++) uv.setXY(i, (p.getX(i) + len / 2 + p.getZ(i)) / 4, p.getY(i) / WH);
    }
    B.add(wallM, g, m.clone().multiply(mtx(cx, 0, 0)));
    const R = roofGeo({ eave: sq(len / 2 + 0.25, WT / 2 + 0.42), apex: [[len / 2 + 0.25, 0], [-len / 2 - 0.25, 0], [-len / 2 - 0.25, 0], [len / 2 + 0.25, 0]], h: 0.42, lift: 0.22, ext: 0.1, seg: Math.max(4, Math.round(len)), rings: 4, thick: 0.1, tile: 0.3, tIn: 0.8, ridgeR: 0.07 });
    const rm = m.clone().multiply(mtx(cx, WH, 0));
    B.add(RM.roof, R.top, rm);
    B.add(RM.under, R.under, rm);
    B.add(RM.ridge, R.ridge, rm);
  };
  // 东西南三面墙；北面为正厅
  const mS = mtx(0, 0, half);
  wallSeg(-half, -2.2, mS);
  wallSeg(2.2, half, mS);
  const mE = mtx(half, 0, 0, Math.PI / 2);
  wallSeg(-half, half, mE, { x: 1.5, y: 1.45, r: 1.35 });
  const mW = mtx(-half, 0, 0, Math.PI / 2);
  wallSeg(-half, half, mW);
  const mN = mtx(0, 0, -half);
  wallSeg(-half, -11.4, mN);
  wallSeg(11.4, half, mN);
  // 南门：门楼
  {
    const gm2 = mtx(0, 0, half);
    const doorM = wm(U, { color: 0x7a2018, edge: 0.3 });
    const studM = wm(U, { color: 0xc8a050 });
    for (const sx of [-1, 1]) {
      const p = new THREE.BoxGeometry(0.5, 3.9, 0.7);
      p.translate(sx * 2.25, 1.95, 0);
      B.add(wallM, p, gm2);
      const d = new THREE.BoxGeometry(2.0, 3.0, 0.12);
      d.translate(sx * 1.02, 1.5, 0.05);
      B.add(doorM, d, gm2);
      for (let i = 0; i < 5; i++)
        for (let j = 0; j < 4; j++) {
          const s = new THREE.SphereGeometry(0.045, 6, 4);
          s.translate(sx * (0.42 + j * 0.38), 0.8 + i * 0.45, -0.04);
          B.add(studM, s, gm2);
        }
    }
    const R = roofGeo({ eave: sq(3.3, 1.3), apex: [[3.3, 0], [-3.3, 0], [-3.3, 0], [3.3, 0]], h: 1.0, lift: 0.35, ext: 0.15, seg: 8, rings: 6, thick: 0.12, tile: 0.3, tIn: 0.7, ridgeR: 0.09 });
    const rm = gm2.clone().multiply(mtx(0, 3.9, 0));
    B.add(RM.roof, R.top, rm);
    B.add(RM.under, R.under, rm);
    B.add(RM.ridge, R.ridge, rm);
    const beam = new THREE.BoxGeometry(4.6, 0.35, 0.3);
    beam.translate(0, 3.55, 0.2);
    B.add(wm(U, { map: T(beamCanvas()) }), beam, gm2);
  }
  // 正厅（北）：台基、踏步、朱柱、格扇门、彩画额枋、庑殿顶
  {
    const hm = mtx(0, 0, -half - 0.2);
    const stone = wm(U, { color: 0x9a958a, edge: 0.25 });
    const plinth = new THREE.BoxGeometry(23, 0.7, 8);
    plinth.translate(0, 0.35, -4);
    B.add(stone, plinth, hm);
    for (let i = 0; i < 3; i++) {
      const st = new THREE.BoxGeometry(5, 0.233, 0.4);
      st.translate(0, 0.233 * i + 0.116, 0.6 - i * 0.4);
      B.add(stone, st, hm);
    }
    const pillar = wm(U, { color: 0x8c2418, edge: 0.3 });
    const bays = [-9, -5.4, -1.8, 1.8, 5.4, 9];
    for (const x of bays) {
      const c = new THREE.CylinderGeometry(0.22, 0.25, 4.3, 12);
      c.translate(x, 0.7 + 2.15, -1.2);
      B.add(pillar, c, hm);
      const base = new THREE.CylinderGeometry(0.34, 0.38, 0.22, 12);
      base.translate(x, 0.81, -1.2);
      B.add(stone, base, hm);
    }
    const doorTex = T(latticeCanvas('hall', { paper: '#e8d6b0', wood: '#5a2a1a', panel: true }));
    const doorM = wm(U, { map: doorTex, edge: 0.1 });
    for (let b = 0; b < 5; b++) {
      const x0 = bays[b];
      const x1 = bays[b + 1];
      const n = 4;
      for (let k = 0; k < n; k++) {
        const w = (x1 - x0 - 0.44) / n;
        const d = new THREE.PlaneGeometry(w * 0.96, 3.4);
        d.translate(x0 + 0.22 + w * (k + 0.5), 0.7 + 1.7, -2.4);
        B.add(doorM, d, hm);
      }
    }
    const back = new THREE.BoxGeometry(19, 4.3, 5);
    back.translate(0, 0.7 + 2.15, -5);
    B.add(wm(U, { color: 0x6a2a20 }), back, hm);
    const beamM = wm(U, { map: T(beamCanvas()), edge: 0.15 });
    const beam = new THREE.BoxGeometry(19, 0.55, 0.35);
    beam.translate(0, 0.7 + 4.05, -1.2);
    B.add(beamM, beam, hm);
    const beam2 = new THREE.BoxGeometry(19.4, 0.4, 0.5);
    beam2.translate(0, 0.7 + 4.55, -1.3);
    B.add(wm(U, { color: 0x2f5a68, edge: 0.2 }), beam2, hm);
    const R = roofGeo({ eave: sq(11.8, 4.6), apex: [[6.6, 0], [-6.6, 0], [-6.6, 0], [6.6, 0]], h: 4.6, lift: 0.9, ext: 0.7, seg: hi ? 14 : 8, rings: 12, thick: 0.2, tile: 0.36, tIn: 0.35, ridgeR: 0.16 });
    const rm = hm.clone().multiply(mtx(0, 5.05, -4.2));
    B.add(RM.roof, R.top, rm);
    B.add(RM.under, R.under, rm);
    B.add(RM.ridge, R.ridge, rm);
    // 匾额
    const plaqueC = canvasOf('plaque', 512, 160, (x, w, h) => {
      x.fillStyle = '#1e2430';
      x.fillRect(0, 0, w, h);
      x.strokeStyle = '#c8a050';
      x.lineWidth = 10;
      x.strokeRect(8, 8, w - 16, h - 16);
      x.fillStyle = '#d8b464';
      x.font = `110px "Ma Shan Zheng","STKaiti","KaiTi",serif`;
      x.textAlign = 'center';
      x.textBaseline = 'middle';
      x.fillText('听 律 堂', w / 2, h / 2 + 6);
    });
    const pl = new THREE.PlaneGeometry(3.2, 1.0);
    pl.translate(0, 0.7 + 4.4, -0.98);
    B.add(new THREE.MeshLambertMaterial({ map: T(plaqueC) }), pl, hm);
  }
  // 兵器架（西墙）
  {
    const wood = wm(U, { color: 0x4a2e1c, edge: 0.35 });
    const steel = wm(U, { color: 0xc6ccd4 });
    const red = wm(U, { color: 0xa82a20 });
    for (const zc of [-7, 6]) {
      const m = mtx(-17.4, 0, zc, Math.PI / 2);
      for (const sx of [-1, 1]) {
        const p = new THREE.BoxGeometry(0.14, 2.2, 0.14);
        p.translate(sx * 1.6, 1.1, 0);
        B.add(wood, p, m);
        const f = new THREE.BoxGeometry(0.14, 0.1, 0.7);
        f.translate(sx * 1.6, 0.05, 0);
        B.add(wood, f, m);
      }
      for (const y of [0.55, 1.75]) {
        const b = new THREE.BoxGeometry(3.4, 0.1, 0.12);
        b.translate(0, y, 0.0);
        B.add(wood, b, m);
      }
      for (let i = 0; i < 6; i++) {
        const x = -1.3 + i * 0.52;
        const sh = new THREE.CylinderGeometry(0.022, 0.026, 2.5, 6);
        sh.translate(x, 1.3, 0.12);
        B.add(wood, sh, m);
        const kind = i % 3;
        if (kind === 0) {
          const hd = new THREE.ConeGeometry(0.045, 0.32, 4);
          hd.translate(x, 2.7, 0.12);
          B.add(steel, hd, m);
          const tas = new THREE.ConeGeometry(0.07, 0.16, 8);
          tas.rotateX(Math.PI);
          tas.translate(x, 2.48, 0.12);
          B.add(red, tas, m);
        } else if (kind === 1) {
          const hd = new THREE.BoxGeometry(0.22, 0.3, 0.02);
          hd.translate(x + 0.08, 2.62, 0.12);
          B.add(steel, hd, m);
        } else {
          const hd = new THREE.BoxGeometry(0.06, 0.5, 0.02);
          hd.translate(x, 2.78, 0.12);
          B.add(steel, hd, m);
          const cr = new THREE.BoxGeometry(0.2, 0.04, 0.05);
          cr.translate(x, 2.52, 0.12);
          B.add(steel, cr, m);
        }
      }
    }
  }
  // 木人桩
  {
    const wood = wm(U, { color: 0x6a4428, edge: 0.4 });
    const dark = wm(U, { color: 0x3a2618, edge: 0.3 });
    for (const [x, z, ry] of [
      [13.5, -11.5, -0.8],
      [14.2, 9.5, -2.2],
      [-13.8, 11, 2.3],
    ]) {
      const m = mtx(x, 0, z, ry);
      const post = new THREE.CylinderGeometry(0.17, 0.19, 1.75, 12);
      post.translate(0, 0.87 + 0.15, 0);
      B.add(wood, post, m);
      for (const [y, a, l] of [
        [1.45, 0.35, 0.5],
        [1.45, -0.35, 0.5],
        [1.1, 0, 0.55],
      ]) {
        const arm = new THREE.CylinderGeometry(0.035, 0.045, l, 6);
        arm.rotateX(Math.PI / 2);
        arm.translate(0, 0, l / 2);
        arm.rotateY(a);
        arm.translate(0, y, 0.12);
        B.add(dark, arm, m);
      }
      const leg = new THREE.CylinderGeometry(0.04, 0.05, 0.7, 6);
      leg.rotateX(1.0);
      leg.translate(0, 0.55, 0.32);
      B.add(dark, leg, m);
      for (const sx of [-1, 1]) {
        const fr = new THREE.BoxGeometry(0.1, 1.9, 0.1);
        fr.translate(sx * 0.45, 0.95, -0.15);
        B.add(dark, fr, m);
      }
      const bar = new THREE.BoxGeometry(1.0, 0.1, 0.12);
      bar.translate(0, 1.85, -0.15);
      B.add(dark, bar, m);
      const bar2 = bar.clone().translate(0, -1.6, 0);
      B.add(dark, bar2, m);
    }
  }
  // 大鼓（鼓架）
  {
    const m = mtx(7.5, 0, -17.2, 0.2);
    const skin = wm(U, { color: 0xe6d2a8, edge: 0.2 });
    const red = wm(U, { color: 0x8c2418, edge: 0.3 });
    const gold = wm(U, { color: 0xc8a050 });
    const body = new THREE.CylinderGeometry(0.78, 0.78, 0.9, 24, 1, true);
    const p = body.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const k = 1 + 0.12 * (1 - (y / 0.45) ** 2);
      p.setX(i, p.getX(i) * k);
      p.setZ(i, p.getZ(i) * k);
    }
    body.computeVertexNormals();
    body.rotateX(Math.PI / 2);
    body.translate(0, 1.5, 0);
    B.add(red, body, m);
    for (const sz of [-1, 1]) {
      const sk = new THREE.CircleGeometry(0.78, 24);
      if (sz < 0) sk.rotateY(Math.PI);
      sk.translate(0, 1.5, sz * 0.45);
      B.add(skin, sk, m);
      const rim = new THREE.TorusGeometry(0.79, 0.04, 6, 32);
      rim.translate(0, 1.5, sz * 0.45);
      B.add(gold, rim, m);
    }
    for (const sx of [-1, 1]) {
      const leg = new THREE.BoxGeometry(0.12, 1.6, 0.12);
      leg.rotateZ(sx * 0.35);
      leg.translate(sx * 0.62, 0.75, 0);
      B.add(wm(U, { color: 0x3a2618 }), leg, m);
    }
  }
  // 石灯 + 石鼓墩
  const stoneM = wm(U, { color: 0x8e8a80, edge: 0.4 });
  const fireM = new THREE.MeshLambertMaterial({ color: 0xffe2b0, emissive: 0xffb060, emissiveIntensity: 0.6 });
  fireM.userData.noCast = true;
  for (const x of [-4, 4]) {
    const p = stoneLantern(B, { stone: stoneM, fire: fireM }, x, 0, -17.4, 1.15);
    const gl = glowSprite(0xffc070, 1.4, 0.3);
    gl.position.copy(p);
    scene.add(gl);
    W.flicker.push(gl);
  }
  // 梅树（西北角）
  const bark = wm(U, { color: 0x2a201c, edge: 0.45 });
  const tips = [];
  const Rr = rng(303);
  gnarledTree(B, bark, Rr, { x: -14.5, y: 0, z: -14, len: 2.0, rad: 0.2, depth: 4, kink: 0.7, spread: 0.8, extra: 0.4, lean: 0.8, minY: 0.0, radial: 6, twigs: true }, tips);
  gnarledTree(B, bark, Rr, { x: 15.5, y: 0, z: 15, len: 1.8, rad: 0.18, depth: 4, kink: 0.7, spread: 0.8, extra: 0.3, lean: 0.8, minY: 0.0, radial: 6, twigs: true }, tips);
  // 花坛
  const bedM = wm(U, { color: 0x8a8478, edge: 0.3 });
  for (const [x, z] of [
    [-14.5, -14],
    [15.5, 15],
  ]) {
    const g = new THREE.CylinderGeometry(1.5, 1.55, 0.45, 8, 1, true);
    g.translate(x, 0.22, z);
    B.add(bedM, g);
    const soil = new THREE.CircleGeometry(1.5, 8);
    soil.rotateX(-Math.PI / 2);
    soil.translate(x, 0.3, z);
    B.add(wm(U, { color: 0x4a3c2c }), soil);
  }
  // 墙外：竹丛与远屋
  const outside = (x, z) => Math.max(Math.abs(x), Math.abs(z)) > half + 1.2;
  B.build(scene, { cast: hi, recv: true });
  scene.add(blossoms(tips, { col: 0xc8323a, key: 'plumc', size: 0.15, fog: scene.fog }));
  bambooGrove(scene, U, C, hi, {
    seed: 21,
    n: hi ? 150 : 70,
    leaves: hi ? 700 : 280,
    r0: 22,
    r1: 48,
    pow: 1.2,
    hMin: 8,
    hVar: 8,
    keep: (x, z) => outside(x, z) && !(z < -half - 0.5 && Math.abs(x) < 14),
    tones: {
      seed: 6,
      twig: 'rgba(52,66,46,1)',
      back: [['#5d7262', '#7d9078']],
      front: [
        ['#22362a', '#41604a'],
        ['#2a3d2c', '#56704c'],
      ],
    },
    leafKey: 'court',
  });
  // 远处屋脊
  const far = new Batch();
  const farRoof = { roof: wm(U, { map: roofTex, side: THREE.DoubleSide }), under: RM.under, ridge: RM.ridge };
  for (const [x, z, ry, w] of [
    [-30, -38, 0.1, 9],
    [26, -42, -0.15, 11],
    [44, 6, 1.4, 8],
    [-46, 14, 1.7, 10],
    [8, 48, 3.1, 12],
  ]) {
    const R = roofGeo({ eave: sq(w, 3.8), apex: [[w - 3.8, 0], [-(w - 3.8), 0], [-(w - 3.8), 0], [w - 3.8, 0]], h: 3.6, lift: 0.7, ext: 0.5, seg: 6, rings: 7, thick: 0.18, tile: 0.4, tIn: 0.4, ridgeR: 0.14 });
    const m = mtx(x, 5.5, z, ry);
    far.add(farRoof.roof, R.top, m);
    far.add(farRoof.under, R.under, m);
    far.add(farRoof.ridge, R.ridge, m);
    const body = new THREE.BoxGeometry(w * 1.6, 5.5, 6);
    body.translate(0, 2.75, 0);
    far.add(wallM, body, mtx(x, 0, z, ry));
  }
  far.build(scene, {});
  if (C.rain) {
    // 雨夜：雨丝 + 石板上的涟漪 + 檐下灯火
    scene.add(rainSystem(hi ? 1300 : 420, { col: 0xb8c8dc, op: 0.42 }, U));
    scene.add(rippleSystem(hi ? 220 : 70, { col: 0xc8d8ea, op: 0.42 }, U));
  }
  if (C.rain || C.id === 'courtf')
    for (const [x, y, z, s, o] of [[-7.2, 4.4, -19, 3.4, 0.5], [-3.6, 4.4, -19, 3.4, 0.5], [0, 4.6, -19, 3.8, 0.45], [3.6, 4.4, -19, 3.4, 0.5], [7.2, 4.4, -19, 3.4, 0.5], [-2.9, 3.2, 17.9, 2.4, 0.5], [2.9, 3.2, 17.9, 2.4, 0.5]]) {
      const gl = glowSprite(0xffa850, s, o);
      gl.position.set(x, y, z);
      scene.add(gl);
      W.flicker.push(gl);
    }
  if (!C.rain) scene.add(fallSystem(hi ? 70 : 30, { kind: 1, cols: [0xd04a56, 0xf0a0a8], box: 40, H: 12, fall: 0.6, size: 0.13, wind: [0.3, 0.1] }, U));
}

// =====================================================================
//  入口
// =====================================================================
export function buildWorld(scene, env, quality = 'high', opts = {}) {
  const hi = quality !== 'low';
  const W = { arenaR: 16, ups: [], light: {}, beatMats: [], flicker: [], env };
  const C = ENVS[env] || ENVS.court;
  const U = { t: { value: 0 } };
  scene.userData.jlEnv = ENVS[env] ? env : 'court';
  scene.background = new THREE.Color(C.fog[0]);
  scene.fog = new THREE.Fog(C.fog[0], C.fog[1], C.fog[2]);
  const sky = skyDome(C, U);
  scene.add(sky);
  const follow = [];
  for (const o of C.mts) {
    const m = mountainLayer(o, U);
    scene.add(m);
    follow.push(m);
    if (C.sky.mirror) {
      const mm = new THREE.Mesh(m.geometry, m.material);
      mm.scale.y = -1;
      mm.position.y = 2 * -0.7 - m.position.y;
      mm.renderOrder = o.order - 0.5;
      mm.frustumCulled = false;
      mm.userData.follow = true;
      scene.add(mm);
      follow.push(mm);
    }
  }
  for (const o of C.mist || []) {
    const m = mistBand(o, U);
    scene.add(m);
    follow.push(m);
  }
  W.light = lights(scene, C, hi);
  W.key = scene.userData.key;
  W.keyOff = W.key.position.clone();
  const ring = inkRing(W.arenaR, C.ring[0], C.ring[1], U);
  scene.add(ring);
  W.beatMats.push(...ring.userData.mats.map((m) => [m, m.opacity]));
  const ctx = { scene, U, C, hi, W, opts };
  if (env === 'bamboo') buildBamboo(ctx);
  else if (env === 'snow') buildSnow(ctx);
  else if (env === 'moon') buildMoon(ctx);
  else buildCourt(ctx);
  for (const f of W.flicker) f.userData.ph = Math.random() * 10;
  const t0 = performance.now();
  W.update = (dt, beat, cam) => {
    const t = (performance.now() - t0) / 1000;
    U.t.value = t;
    sky.position.copy(cam.position);
    for (const m of follow) {
      if (!m.userData.follow) continue;
      m.position.x = cam.position.x;
      m.position.z = cam.position.z;
    }
    const fr = beat - Math.floor(beat);
    const pulse = beat > 0 ? Math.exp(-fr * 6) : 0;
    for (const [m, base, kind] of W.beatMats) {
      if (kind === 'em') m.emissiveIntensity = base + pulse * 0.5;
      else m.opacity = base * (0.75 + pulse * 0.6);
    }
    for (const f of W.flicker) f.material.opacity = (f.userData.base ?? 0.5) * (0.9 + Math.sin(t * 9 + f.userData.ph) * 0.06 + Math.sin(t * 23 + f.userData.ph * 3) * 0.04 + pulse * 0.3);
    for (const u of W.ups) u(dt, beat, cam, t);
  };
  return W;
}

export function makeEnvMap(renderer) {
  const pm = new THREE.PMREMGenerator(renderer);
  const t = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  pm.dispose();
  return t;
}

// 释放场景：几何、材质、材质上的贴图（含着色器 uniforms 中的贴图），共享资源以 userData.keep 标记
export function disposeScene(scene) {
  const seen = new Set();
  const dTex = (t) => {
    if (!t || !t.isTexture || seen.has(t) || t.userData.keep) return;
    seen.add(t);
    t.dispose();
  };
  scene.traverse((o) => {
    if (o.geometry && !seen.has(o.geometry)) {
      seen.add(o.geometry);
      o.geometry.dispose();
    }
    if (o.material) {
      const ms = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of ms) {
        if (seen.has(m)) continue;
        seen.add(m);
        for (const k of ['map', 'alphaMap', 'emissiveMap', 'normalMap', 'bumpMap']) dTex(m[k]);
        if (m.uniforms) for (const u of Object.values(m.uniforms)) dTex(u && u.value);
        if (m.userData.tex) m.userData.tex.forEach(dTex);
        if (m.userData.keep) continue;
        m.dispose();
      }
    }
  });
}
