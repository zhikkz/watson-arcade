// 后期处理：让整幅画面像一张活的水墨画
//   场景 → 离屏（MSAA，带深度纹理）；第一人称手剑接着画进同一离屏，投影的深度被压进 [0, VM_Z]，
//   因此手剑永远在最前、场景其余像素的深度原样保留（不需要第二张全屏离屏）
//   合成一趟完成：水墨描边（深度二阶差分，笔触粗细随噪声与距离变化） → 低空流雾 → 辉光
//   → 受击 / 绝杀 / 死亡 → 分场景调色 → 宣纸纤维 → 暗角 → 抖动
//   高画质：8 邻域描边 + 流雾噪声 + 半分辨率两级辉光；低画质：4 邻域描边，无辉光，仅一趟合成
// 所有离屏均保存“显示空间”（sRGB 编码后）的颜色，与原先直接画到屏幕时的透明混合结果一致，不改变各场景原有观感。
//
// 用法：app.post = new Post(renderer, S)；post.render(scene, cam, vmScene?, vmCam?, { dead })；post.pulse('hurt' | 'perfect' | 'mikiri' | 'deathblow')
// 调试：__jl.post.enabled = false 关闭后期对比；__jl.post.grades.bamboo.edge = 0.8 实时调参
import * as THREE from 'three';

const v3 = (h) => new THREE.Vector3(((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255);

// 分场景调色（显示空间数值）。lift/gain：黑白场映射到墨色 / 纸色；gamma：中间调分通道偏色；curve：S 曲线；sat：饱和度
export const GRADES = {
  // 竹林：冷调玉灰
  bamboo: { lift: 0x090f0f, gain: 0xf6f6ee, gamma: [1.0, 1.0, 0.99], sat: 0.84, curve: 0.2, sh: 0xc4e0dc, shAmt: 0.25, ink: 0x16201b, edge: 0.6, fade: [4, 30], vigCol: 0x66766c, vig: 0.38, paper: 0.14, thr: 0.86, bloom: 0.45, mist: [0.3, 1.3, 7, 0] },
  // 雪夜：蓝调夜色
  snow: { lift: 0x070a16, gain: 0xf0f2fb, gamma: [1.03, 1.0, 0.975], sat: 0.86, curve: 0.22, sh: 0xb8c8ff, shAmt: 0.22, ink: 0x04060d, edge: 0.6, fade: [8, 40], vigCol: 0x3c4866, vig: 0.48, paper: 0.1, thr: 0.7, bloom: 0.7, mist: [0.22, 1.6, 8, 0] },
  // 血月：朱红与靛青
  moon: { lift: 0x090614, gain: 0xfff0e4, gamma: [0.99, 1.0, 1.015], sat: 0.96, curve: 0.2, sh: 0x8c8cff, shAmt: 0.4, ink: 0x0a0308, edge: 0.6, fade: [10, 50], vigCol: 0x3a2038, vig: 0.52, paper: 0.1, thr: 0.72, bloom: 0.7, mist: [0.26, 1.1, 10, -0.6] },
  // 演武场：暖调宣纸
  court: { lift: 0x120d09, gain: 0xf8f1e2, gamma: [0.99, 1.0, 1.025], sat: 0.92, curve: 0.16, sh: 0xffe8c8, shAmt: 0.2, ink: 0x2a1e15, edge: 0.65, fade: [10, 45], vigCol: 0x8b7a62, vig: 0.32, paper: 0.15, thr: 0.86, bloom: 0.4, mist: [0.12, 1.2, 10, 0] },
  // 雨夜听剑庐：青黑
  courtn: { lift: 0x070a12, gain: 0xeef0f4, gamma: [1.02, 1.0, 0.985], sat: 0.82, curve: 0.2, sh: 0xa8c0e8, shAmt: 0.25, ink: 0x04060a, edge: 0.6, fade: [8, 40], vigCol: 0x2c3646, vig: 0.5, paper: 0.1, thr: 0.68, bloom: 0.75, mist: [0.24, 1.4, 9, 0] },
  // 上元灯会：灯火暖金
  courtf: { lift: 0x0c0812, gain: 0xfff2de, gamma: [0.98, 1.0, 1.01], sat: 1.0, curve: 0.18, sh: 0xc8a0ff, shAmt: 0.25, ink: 0x0c060c, edge: 0.6, fade: [10, 48], vigCol: 0x3e2a3c, vig: 0.42, paper: 0.1, thr: 0.66, bloom: 0.85, mist: [0.16, 1.2, 10, 0] },
};

// ---------- 宣纸纹理：R 纤维与细颗粒，G 低频噪声（晕染 / 流雾），B 中频噪声（笔触粗细） ----------
function periodicNoise(N, cells, seed) {
  // 可平铺值噪声
  let s = seed >>> 0;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const g = new Float32Array(cells * cells);
  for (let i = 0; i < g.length; i++) g[i] = rnd();
  const out = new Float32Array(N * N);
  const k = cells / N;
  for (let y = 0; y < N; y++) {
    const fy = y * k;
    const iy = Math.floor(fy);
    let ty = fy - iy;
    ty = ty * ty * (3 - 2 * ty);
    const y0 = (iy % cells) * cells;
    const y1 = ((iy + 1) % cells) * cells;
    for (let x = 0; x < N; x++) {
      const fx = x * k;
      const ix = Math.floor(fx);
      let tx = fx - ix;
      tx = tx * tx * (3 - 2 * tx);
      const x0 = ix % cells;
      const x1 = (ix + 1) % cells;
      const a = g[y0 + x0] + (g[y0 + x1] - g[y0 + x0]) * tx;
      const b = g[y1 + x0] + (g[y1 + x1] - g[y1 + x0]) * tx;
      out[y * N + x] = a + (b - a) * ty;
    }
  }
  return out;
}
function fbm(N, cellList, seed) {
  const out = new Float32Array(N * N);
  let amp = 1;
  let tot = 0;
  cellList.forEach((c, i) => {
    const n = periodicNoise(N, c, seed + i * 977);
    for (let j = 0; j < out.length; j++) out[j] += n[j] * amp;
    tot += amp;
    amp *= 0.5;
  });
  // 拉伸对比到 0..1
  let lo = 1e9;
  let hi = -1e9;
  for (let j = 0; j < out.length; j++) {
    out[j] /= tot;
    lo = Math.min(lo, out[j]);
    hi = Math.max(hi, out[j]);
  }
  for (let j = 0; j < out.length; j++) out[j] = (out[j] - lo) / (hi - lo);
  return out;
}
function paperTexture() {
  const N = 512;
  const cv = document.createElement('canvas');
  cv.width = cv.height = N;
  const c = cv.getContext('2d');
  c.fillStyle = '#808080';
  c.fillRect(0, 0, N, N);
  let s = 12345;
  const R = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const wrap = (fn, x, y, r) => {
    for (const ox of [-N, 0, N]) for (const oy of [-N, 0, N]) if (x + ox > -r && x + ox < N + r && y + oy > -r && y + oy < N + r) fn(x + ox, y + oy);
  };
  // 纸面云絮状的厚薄
  for (let i = 0; i < 70; i++) {
    const x = R() * N;
    const y = R() * N;
    const r = 18 + R() * 70;
    const lightC = R() < 0.55;
    const a = 0.03 + R() * 0.05;
    wrap(
      (px, py) => {
        const gr = c.createRadialGradient(px, py, 0, px, py, r);
        gr.addColorStop(0, lightC ? `rgba(255,255,255,${a})` : `rgba(0,0,0,${a})`);
        gr.addColorStop(1, 'rgba(128,128,128,0)');
        c.fillStyle = gr;
        c.fillRect(px - r, py - r, r * 2, r * 2);
      },
      x,
      y,
      r,
    );
  }
  // 纤维：细长、微弯，以亮纤维为主（宣纸里透光的长纤维）
  c.lineCap = 'round';
  for (let i = 0; i < 1100; i++) {
    const x = R() * N;
    const y = R() * N;
    const L = 5 + Math.pow(R(), 2) * 55;
    const ang = R() * Math.PI * 2;
    const bend = (R() - 0.5) * L * 0.6;
    const lightF = R() < 0.72;
    const a = lightF ? 0.05 + R() * 0.14 : 0.04 + R() * 0.08;
    const w = 0.35 + R() * (lightF ? 1.1 : 0.7);
    const dx = Math.cos(ang) * L;
    const dy = Math.sin(ang) * L;
    wrap(
      (px, py) => {
        c.strokeStyle = lightF ? `rgba(255,255,255,${a})` : `rgba(20,20,20,${a})`;
        c.lineWidth = w;
        c.beginPath();
        c.moveTo(px, py);
        c.quadraticCurveTo(px + dx * 0.5 - dy * bend * 0.02, py + dy * 0.5 + dx * bend * 0.02, px + dx, py + dy);
        c.stroke();
      },
      x,
      y,
      L + 2,
    );
  }
  const img = c.getImageData(0, 0, N, N).data;
  const lo = fbm(N, [4, 8, 16, 32], 71);
  const mid = fbm(N, [16, 32, 64], 191);
  const data = new Uint8Array(N * N * 4);
  for (let i = 0; i < N * N; i++) {
    const grain = (R() - 0.5) * 22;
    data[i * 4] = Math.max(0, Math.min(255, img[i * 4] + grain));
    data[i * 4 + 1] = Math.round(lo[i] * 255);
    data[i * 4 + 2] = Math.round(mid[i] * 255);
    data[i * 4 + 3] = 255;
  }
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  return t;
}

// ---------- 着色器 ----------
// 手剑深度被压进 [0, VM_Z]：主相机 near=0.05 时，离镜头 5.004cm 以外的场景深度都大于它
const VM_Z = 0.0008;
const VS = `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }`;

// 亮部提取（含手剑），4 次双线性 = 下采样到 1/2
const FS_BRIGHT = `varying vec2 vUv; uniform sampler2D tA, tD; uniform vec2 uPx; uniform float uThr;
vec3 bright(vec3 c, float thr){
  float m = max(c.r, max(c.g, c.b));
  float sat = (m - min(c.r, min(c.g, c.b))) / max(m, 1e-3);
  // 发光物多是有色的（灯笼 / 剑气 / 火花）；近白的纸色天空、雪地只有真正过曝时才发光
  float w = clamp((m - thr - (1.0 - sat) * 0.12) / 0.22, 0.0, 1.0);
  return c * w * w;
}
vec3 tap(vec2 uv){
  // 手剑像素（深度被压到最前）：白亮的剑身本身不发光，只有饱和的自发光（蓄满真气）进辉光
  float vm = step(texture2D(tD, uv).x, ${VM_Z.toFixed(5)});
  return bright(texture2D(tA, uv).rgb, mix(uThr, 0.97, vm));
}
void main(){
  vec3 c = (tap(vUv + uPx * vec2(-0.5, -0.5)) + tap(vUv + uPx * vec2(0.5, -0.5)) + tap(vUv + uPx * vec2(-0.5, 0.5)) + tap(vUv + uPx * vec2(0.5, 0.5))) * 0.25;
  gl_FragColor = vec4(min(c, vec3(4.0)), 1.0);
}`;
const FS_DOWN = `varying vec2 vUv; uniform sampler2D tS; uniform vec2 uPx;
void main(){ gl_FragColor = (texture2D(tS, vUv + uPx * vec2(-0.5, -0.5)) + texture2D(tS, vUv + uPx * vec2(0.5, -0.5)) + texture2D(tS, vUv + uPx * vec2(-0.5, 0.5)) + texture2D(tS, vUv + uPx * vec2(0.5, 0.5))) * 0.25; }`;
const FS_BLUR = `varying vec2 vUv; uniform sampler2D tS; uniform vec2 uDir;
void main(){
  vec3 c = texture2D(tS, vUv).rgb * 0.2270270;
  c += (texture2D(tS, vUv + uDir * 1.3846154).rgb + texture2D(tS, vUv - uDir * 1.3846154).rgb) * 0.3162162;
  c += (texture2D(tS, vUv + uDir * 3.2307692).rgb + texture2D(tS, vUv - uDir * 3.2307692).rgb) * 0.0702703;
  gl_FragColor = vec4(c, 1.0);
}`;

const FS_FINAL = `varying vec2 vUv;
uniform sampler2D tA, tD, tP;
#ifdef HIGH
uniform sampler2D tB1, tB2, tB3; uniform float uBloom;
#endif
uniform vec2 uRes; uniform float uAsp, uPaperS;
uniform float uNear, uFar, uTime;
uniform vec3 uInk; uniform float uEdge, uEdgeW; uniform vec2 uFade;
uniform mat4 uInvVP; uniform vec3 uMistCol; uniform vec4 uMist;
uniform vec3 uLift, uGain, uGamma, uSh; uniform float uSat, uCurve, uShAmt;
uniform vec3 uVigCol; uniform float uVig, uPaper;
uniform float uHurt, uPerf, uKill, uDead; uniform vec3 uPerfCol, uKillInk, uKillPaper;

float invZ(float d){ return (uFar - d * (uFar - uNear)) / (uNear * uFar); }
float iz(vec2 uv){ return invZ(texture2D(tD, uv).x); }
float luma(vec3 c){ return dot(c, vec3(0.299, 0.587, 0.114)); }
float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main(){
  vec2 uv = vUv;
  vec2 px = 1.0 / uRes;
  vec2 q = (uv - 0.5) * vec2(uAsp, 1.0);
  vec4 P = texture2D(tP, gl_FragCoord.xy / (512.0 * uPaperS));
  vec4 Pl = texture2D(tP, uv * vec2(uAsp, 1.0) * 0.7 + vec2(0.13, 0.41));

  vec3 col;
  if (uPerf > 0.02) {
    // 弹反：向心径向模糊
    vec2 dir = (uv - 0.5) * 0.006 * uPerf;
    col = vec3(0.0);
    for (int i = 0; i < 6; i++) col += texture2D(tA, uv - dir * float(i)).rgb;
    col *= 1.0 / 6.0;
  } else col = texture2D(tA, uv).rgb;

  // ---- 水墨描边：1/z 在屏幕空间对平面是线性的，取二阶差分；负值 = 本像素比两侧更近 = 前景轮廓 / 凸折
  float d = texture2D(tD, uv).x;
  float ic = invZ(d);
  float z = 1.0 / ic;
  float w = uEdgeW * (0.55 + 1.0 * Pl.b) * mix(1.4, 0.7, smoothstep(2.0, 26.0, z));
  vec2 o = px * w;
  float sH = 1.0 - (iz(uv + vec2(o.x, 0.0)) + iz(uv - vec2(o.x, 0.0))) / (2.0 * ic);
  float sV = 1.0 - (iz(uv + vec2(0.0, o.y)) + iz(uv - vec2(0.0, o.y))) / (2.0 * ic);
  float sMax = max(sH, sV);
  float sMin = min(sH, sV);
#ifdef HIGH
  vec2 o2 = o * 0.7071;
  float sA = 1.0 - (iz(uv + o2) + iz(uv - o2)) / (2.0 * ic);
  float sB = 1.0 - (iz(uv + vec2(o2.x, -o2.y)) + iz(uv - vec2(o2.x, -o2.y))) / (2.0 * ic);
  sMax = max(sMax, max(sA, sB) * 0.9);
  sMin = min(sMin, min(sA, sB));
#endif
  float fade = 1.0 - smoothstep(uFade.x, uFade.y, z);
  float e = smoothstep(0.018, 0.12, sMax) + smoothstep(0.08, 0.9, -sMin) * 0.28;
  e = clamp(e, 0.0, 1.0) * fade * uEdge * (0.7 + 0.5 * Pl.g);
  col = mix(col, mix(uInk, col * 0.3, 0.28), e);

  // ---- 低空流雾（只在地面附近、离开一段距离后出现，噪声随时间漂移）
  if (d < 0.99999 && uMist.x > 0.0) {
    vec4 wp = uInvVP * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
    wp.xyz /= wp.w;
#ifdef HIGH
    float n = texture2D(tP, wp.xz * 0.016 + uTime * vec2(0.005, 0.002)).g;
    n = 0.35 + 1.1 * n;
#else
    float n = 0.9;
#endif
    float m = uMist.x * (1.0 - exp(-max(z - uMist.z, 0.0) * 0.05)) * exp(-max(wp.y - uMist.w, 0.0) / uMist.y) * n;
    col = mix(col, uMistCol, clamp(m, 0.0, 0.8));
  }

#ifdef HIGH
  vec3 bl = texture2D(tB1, uv).rgb * 0.25 + texture2D(tB2, uv).rgb * 0.65 + texture2D(tB3, uv).rgb * 0.9;
  col += bl * uBloom * (1.0 - 0.5 * clamp(col, 0.0, 1.0));
#endif
  // 高光肩部：超过 1 的部分柔和压回
  col = mix(col, 0.92 + 0.08 * (1.0 - exp(-(col - 0.92) / 0.08)), step(0.92, col));

  // ---- 受击 / 死亡：去色
  float l = luma(col);
  col = mix(col, vec3(l) * vec3(1.03, 0.98, 0.94), max(uHurt * 0.7, uDead * 0.8));
  // ---- 绝杀：墨与纸的双色调，只留朱砂
  if (uKill > 0.0) {
    float red = clamp((col.r - max(col.g, col.b)) * 2.5, 0.0, 1.0);
    vec3 duo = mix(uKillInk, uKillPaper, smoothstep(0.08, 0.78, l));
    col = mix(col, mix(duo, col * vec3(1.2, 0.85, 0.8), red), uKill * 0.72);
  }

  // ---- 调色
  col = uLift + (uGain - uLift) * clamp(col, 0.0, 1.0);
  col = pow(max(col, vec3(0.0)), uGamma);
  col = mix(col, col * col * (3.0 - 2.0 * col), uCurve);
  // 暗部分色（保持亮度）：血月的暗处偏靛青、竹林偏玉青……
  col = mix(col, col * uSh / max(luma(uSh), 1e-3), uShAmt * (1.0 - smoothstep(0.04, 0.55, luma(col))));
  // 类“自然饱和度”：灰调的地面 / 远景收敛，本就鲜明的重彩点缀（灯笼、朱砂、石青石绿）保留甚至略提
  float lg = luma(col);
  float mx = max(col.r, max(col.g, col.b));
  float cs = (mx - min(col.r, min(col.g, col.b))) / max(mx, 1e-3);
  col = mix(vec3(lg), col, mix(uSat, 1.06, smoothstep(0.4, 0.8, cs)));

  // ---- 宣纸：亮处纤维压暗 / 提亮，暗处只隐约透出亮纤维
  float fib = P.r - 0.5;
  col *= 1.0 + fib * uPaper * (0.5 + 0.9 * lg);
  col += max(fib, 0.0) * uPaper * 0.12 * (1.0 - lg);

  // ---- 暗角（边缘略带墨晕的不规则感）
  float rr = length(q) / length(vec2(uAsp, 1.0) * 0.5);
  float vg = smoothstep(0.38, 1.08, rr + (Pl.g - 0.5) * 0.14);
  col = mix(col, col * uVigCol, vg * (uVig + uKill * 0.35 + uDead * 0.25));

  // ---- 受击：墨从四周洇进来（沿纸纤维走的毛边 + 水渍线 + 外圈淡朱砂）
  if (uHurt > 0.01) {
    float n2 = texture2D(tP, uv * vec2(uAsp, 1.0) * 0.45 + vec2(0.37, 0.11)).g;
    float x = rr + (n2 - 0.5) * 0.5 + (P.b - 0.5) * 0.07 + (P.r - 0.5) * 0.03 - (1.13 - uHurt * 0.4);
    float a = min(1.0, uHurt * 1.6);
    float core = smoothstep(0.0, 0.09, x);
    col = mix(col, vec3(0.42, 0.08, 0.06), smoothstep(-0.16, 0.0, x) * (1.0 - core) * 0.24 * a);
    col = mix(col, vec3(0.055, 0.04, 0.045), core * 0.82 * a);
    col = mix(col, vec3(0.02, 0.012, 0.015), exp(-pow((x - 0.012) / 0.018, 2.0)) * 0.4 * a);
  }
  // ---- 弹反：金色环由中心荡开
  if (uPerf > 0.01) {
    float t = 1.0 - uPerf;
    float R = 0.03 + t * 0.6;
    float ring = exp(-pow((length(q) - R) / (0.012 + t * 0.05), 2.0)) * (0.6 + 0.8 * Pl.b);
    col += uPerfCol * (ring * 0.3 + exp(-dot(q, q) * 22.0) * 0.1) * uPerf;
  }

  col += (hash(gl_FragCoord.xy + fract(uTime * 7.31) * 61.0) - 0.5) / 255.0;
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

const pass = (fs, uniforms, defines) => new THREE.ShaderMaterial({ vertexShader: VS, fragmentShader: fs, uniforms, defines: defines || {}, depthTest: false, depthWrite: false, toneMapped: false });

const _sz = new THREE.Vector2();
const _c = new THREE.Color();
const _m = new THREE.Matrix4();

export class Post {
  constructor(renderer, S) {
    this.r = renderer;
    this.S = S;
    this.enabled = true;
    this.grades = GRADES;
    this.st = { calls: 0, tris: 0 };
    this.paper = paperTexture();
    this.paper.userData.keep = true;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(g, null);
    this.quad.frustumCulled = false;
    this.qScene = new THREE.Scene();
    this.qScene.add(this.quad);
    this.qCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    this.hurt = 0;
    this.perf = 0;
    this.killT = 9;
    this.dead = 0;
    this.perfCol = v3(0xffd98a);
    this.t0 = performance.now();
    this.last = this.t0;
    this.q = null;
    this.w = 0;
    this.h = 0;
  }

  // 反馈脉冲：hurt 受击 / perfect 完美弹反 / mikiri 见切 / deathblow 绝杀
  pulse(kind, k = 1) {
    if (kind === 'hurt') this.hurt = Math.min(1, Math.max(this.hurt, 0.55 + 0.45 * k));
    else if (kind === 'perfect') {
      this.perf = 1;
      this.perfCol.copy(v3(0xffd98a));
    } else if (kind === 'mikiri') {
      this.perf = 0.8;
      this.perfCol.copy(v3(0xc8ecff));
    } else if (kind === 'deathblow') this.killT = 0;
  }

  _rt(w, h, type, msaa, depthTex) {
    const rt = new THREE.WebGLRenderTarget(w, h, { type, samples: msaa ? 4 : 0, depthBuffer: !!depthTex || msaa, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    if (depthTex) {
      rt.depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType);
      rt.depthTexture.minFilter = rt.depthTexture.magFilter = THREE.NearestFilter;
    }
    return rt;
  }
  // 场景离屏：着色器按 sRGB 输出（借用 XR 离屏的输出色彩空间规则），透明混合与直接上屏一致
  _sceneRT(w, h, type, depthTex) {
    const rt = this._rt(w, h, type, true, depthTex);
    rt.texture.colorSpace = THREE.SRGBColorSpace;
    // 8 位时显式用 RGBA8：多重采样缓冲与解析纹理格式一致，数值按显示空间原样保存
    if (type === THREE.UnsignedByteType) rt.texture.internalFormat = 'RGBA8';
    rt.isXRRenderTarget = true;
    return rt;
  }

  _build() {
    this._free();
    const hi = this.S.quality !== 'low';
    this.q = this.S.quality;
    this.hi = hi;
    const w = this.w;
    const h = this.h;
    // 8 位显示空间存储：与原先直接上屏的精度一致，显存 / 带宽只有半精度的一半
    const type = THREE.UnsignedByteType;
    this.rtA = this._sceneRT(w, h, type, true);
    const U = {
      tA: { value: this.rtA.texture },
      tD: { value: this.rtA.depthTexture },
      tP: { value: this.paper },
      uRes: { value: new THREE.Vector2(w, h) },
      uAsp: { value: w / h },
      uPaperS: { value: 1 },
      uNear: { value: 0.1 },
      uFar: { value: 100 },
      uTime: { value: 0 },
      uInk: { value: new THREE.Vector3() },
      uEdge: { value: 0.7 },
      uEdgeW: { value: 1 },
      uFade: { value: new THREE.Vector2(10, 40) },
      uInvVP: { value: new THREE.Matrix4() },
      uMistCol: { value: new THREE.Vector3() },
      uMist: { value: new THREE.Vector4() },
      uLift: { value: new THREE.Vector3() },
      uGain: { value: new THREE.Vector3(1, 1, 1) },
      uGamma: { value: new THREE.Vector3(1, 1, 1) },
      uSat: { value: 1 },
      uSh: { value: new THREE.Vector3(1, 1, 1) },
      uShAmt: { value: 0 },
      uCurve: { value: 0 },
      uVigCol: { value: new THREE.Vector3() },
      uVig: { value: 0 },
      uPaper: { value: 0 },
      uHurt: { value: 0 },
      uPerf: { value: 0 },
      uKill: { value: 0 },
      uDead: { value: 0 },
      uPerfCol: { value: this.perfCol },
      uKillInk: { value: v3(0x120a0a) },
      uKillPaper: { value: v3(0xefe6d2) },
    };
    if (hi) {
      const hw = Math.max(1, w >> 1);
      const hh = Math.max(1, h >> 1);
      const mk = (a, b) => this._rt(Math.max(1, a), Math.max(1, b), THREE.HalfFloatType, false, false);
      this.b1 = mk(hw, hh);
      this.b2 = mk(w >> 2, h >> 2);
      this.t2 = mk(w >> 2, h >> 2);
      this.b3 = mk(w >> 3, h >> 3);
      this.t3 = mk(w >> 3, h >> 3);
      U.tB1 = { value: this.b1.texture };
      U.tB2 = { value: this.b2.texture };
      U.tB3 = { value: this.b3.texture };
      U.uBloom = { value: 0.5 };
      this.mBright = pass(FS_BRIGHT, { tA: { value: this.rtA.texture }, tD: { value: this.rtA.depthTexture }, uPx: { value: new THREE.Vector2(1 / w, 1 / h) }, uThr: { value: 0.9 } });
      this.mDown = pass(FS_DOWN, { tS: { value: null }, uPx: { value: new THREE.Vector2() } });
      this.mBlur = pass(FS_BLUR, { tS: { value: null }, uDir: { value: new THREE.Vector2() } });
    }
    this.U = U;
    this.mFinal = pass(FS_FINAL, U, hi ? { HIGH: 1 } : {});
  }
  _free() {
    for (const k of ['rtA', 'b1', 'b2', 't2', 'b3', 't3']) {
      if (this[k]) {
        this[k].depthTexture?.dispose();
        this[k].dispose();
      }
      this[k] = null;
    }
    for (const k of ['mBright', 'mDown', 'mBlur', 'mFinal']) {
      this[k]?.dispose();
      this[k] = null;
    }
  }
  // 一帧内多次 render，renderer.info 每次都会自动清零：累加后写回，外部看到的是整帧统计
  _acc() {
    const R = this.r.info.render;
    this.st.calls += R.calls;
    this.st.tris += R.triangles;
    R.calls = this.st.calls;
    R.triangles = this.st.tris;
  }
  _draw(mat, target) {
    this.quad.material = mat;
    this.r.setRenderTarget(target);
    this.r.render(this.qScene, this.qCam);
    this._acc();
  }

  _grade(scene, cam) {
    const G = this.grades[scene.userData.jlEnv] || this.grades.court;
    const U = this.U;
    const set = (vec, hex) => vec.copy(v3(hex));
    set(U.uLift.value, G.lift);
    set(U.uGain.value, G.gain);
    U.uGamma.value.set(...G.gamma);
    U.uSat.value = G.sat;
    set(U.uSh.value, G.sh || 0xffffff);
    U.uShAmt.value = G.shAmt || 0;
    U.uCurve.value = G.curve;
    set(U.uInk.value, G.ink);
    U.uEdge.value = G.edge;
    U.uFade.value.set(G.fade[0], G.fade[1]);
    set(U.uVigCol.value, G.vigCol);
    U.uVig.value = G.vig;
    U.uPaper.value = G.paper;
    U.uMist.value.set(...G.mist);
    const fc = scene.fog ? scene.fog.color : scene.background && scene.background.isColor ? scene.background : _c.set(0xdddddd);
    fc.getRGB(_c, THREE.SRGBColorSpace);
    U.uMistCol.value.set(_c.r, _c.g, _c.b);
    U.uNear.value = cam.near;
    U.uFar.value = cam.far;
    U.uInvVP.value.multiplyMatrices(cam.matrixWorld, cam.projectionMatrixInverse);
    if (this.hi) {
      U.uBloom.value = G.bloom;
      this.mBright.uniforms.uThr.value = G.thr;
    }
  }

  // 预先建好离屏目标并返回场景所画的那张：加载阶段预编译着色器时要用与正式渲染相同的渲染目标，
  // 否则 three.js 会按「画到屏幕」生成另一套着色器变体，正式渲染时还得再编译一次
  prepare() {
    if (!this.enabled) return null;
    this.r.getDrawingBufferSize(_sz);
    if (_sz.x !== this.w || _sz.y !== this.h || this.q !== this.S.quality) {
      this.w = _sz.x;
      this.h = _sz.y;
      this._build();
    }
    return this.rtA;
  }

  render(scene, cam, vmScene = null, vmCam = null, opts = {}) {
    const r = this.r;
    this.st.calls = this.st.tris = 0;
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.last) / 1000);
    this.last = now;
    if (!this.hold) {
      // hold：调试用，冻结反馈脉冲以便截图
      this.hurt = Math.max(0, this.hurt - dt * 1.5);
      this.perf = Math.max(0, this.perf - dt * 2.3);
      this.killT += dt;
    }
    this.dead = opts.dead ? Math.min(1, this.dead + dt * 0.7) : Math.max(0, this.dead - dt * 2);
    if (!this.enabled) {
      r.setRenderTarget(null);
      r.clear();
      r.render(scene, cam);
      if (vmScene) {
        vmCam.updateProjectionMatrix();
        r.clearDepth();
        r.render(vmScene, vmCam);
      }
      return;
    }
    r.getDrawingBufferSize(_sz);
    if (_sz.x !== this.w || _sz.y !== this.h || this.q !== this.S.quality) {
      this.w = _sz.x;
      this.h = _sz.y;
      this._build();
    }
    const U = this.U;
    // 1. 场景
    r.setRenderTarget(this.rtA);
    r.setClearColor(scene.background && scene.background.isColor ? scene.background : _c.set(0), 1);
    r.clear();
    r.render(scene, cam);
    this._acc();
    // 2. 手剑：同一离屏、不清深度；投影矩阵的 z 行改写为 z' = VM_Z·z + (VM_Z − 1)·w，
    //    NDC 深度 [-1,1] → [-1, 2·VM_Z−1]，即深度缓冲 [0, VM_Z]：永远压在场景之上，自身仍正常遮挡
    if (vmScene) {
      vmCam.updateProjectionMatrix();
      const e = vmCam.projectionMatrix.elements;
      for (let c = 0; c < 4; c++) e[c * 4 + 2] = VM_Z * e[c * 4 + 2] + (VM_Z - 1) * e[c * 4 + 3];
      r.render(vmScene, vmCam);
      this._acc();
    }
    this._grade(scene, cam);
    // 3. 辉光
    if (this.hi) {
      this._draw(this.mBright, this.b1);
      const down = (src, dst) => {
        this.mDown.uniforms.tS.value = src.texture;
        this.mDown.uniforms.uPx.value.set(1 / src.width, 1 / src.height);
        this._draw(this.mDown, dst);
      };
      const blur = (src, tmp) => {
        this.mBlur.uniforms.tS.value = src.texture;
        this.mBlur.uniforms.uDir.value.set(1 / src.width, 0);
        this._draw(this.mBlur, tmp);
        this.mBlur.uniforms.tS.value = tmp.texture;
        this.mBlur.uniforms.uDir.value.set(0, 1 / src.height);
        this._draw(this.mBlur, src);
      };
      down(this.b1, this.b2);
      blur(this.b2, this.t2);
      down(this.b2, this.b3);
      blur(this.b3, this.t3);
    }
    // 4. 合成上屏
    U.uRes.value.set(this.w, this.h);
    U.uAsp.value = this.w / this.h;
    U.uPaperS.value = Math.max(1, this.h / 1100);
    U.uEdgeW.value = Math.max(1, (this.h / 1080) * 1.35);
    U.uTime.value = (now - this.t0) / 1000;
    U.uHurt.value = Math.pow(this.hurt, 1.3);
    U.uPerf.value = this.perf;
    const k = this.killT;
    U.uKill.value = k < 0.07 ? k / 0.07 : k < 0.7 ? 1 : Math.max(0, 1 - (k - 0.7) / 0.55);
    U.uDead.value = this.dead;
    this._draw(this.mFinal, null);
  }

  dispose() {
    this._free();
    this.paper.dispose();
    this.quad.geometry.dispose();
  }
}
