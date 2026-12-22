import * as THREE from 'three';
import { charMat, olMesh, handGeo, lathe, tube, ellip, merge, xform, mirrorX, vmBracer, vmSleeveGeo, aimAt, woodTex, wrapTex, clothTex, tasselGeo, gripCenter, GF, GD, SGRAD, VMC, buildViewModel, makeJian, makeDao } from './models.js';
import { dotTex } from './fx.js';
import { clamp, lerp, ease } from './util.js';

// =====================================================================
//  兵器谱：八件兵器的数值、第一人称模型、动作与音效
//  slot: m=近战 r=远程。dmg 为身体伤害，head 为要害倍率，合拍再乘 1.25
// =====================================================================
export const WEAPONS = {
  jian: {
    id: 'jian', slot: 'm', name: '青锋剑', kind: '近身 · 剑', price: 0, dmg: 34, head: 1.8, cd: 0.3, range: 3.6, arc: 0.3, max: 2, post: 9, st: 5,
    desc: '出山时师父所赠。剑随准星走，削到头颈才算剑法。', skill: '剑气', skillDesc: '沿准星斩出一道剑气，贯穿一线之敌',
  },
  dao: {
    id: 'dao', slot: 'm', name: '断岳刀', kind: '近身 · 重刀', price: 360, dmg: 66, head: 1.5, cd: 0.62, range: 3.9, arc: 0.85, max: 6, post: 16, st: 13, breaks: true,
    desc: '一刀横扫，身前之敌尽在刀下，专破盾阵。出手慢，要算准拍子。', skill: '裂地', skillDesc: '刀劲贴地裂开，掀翻身前一片',
  },
  feidao: {
    id: 'feidao', slot: 'r', name: '柳叶飞刀', kind: '投掷 · 单发', price: 0, dmg: 30, head: 2.5, cd: 0.27, mag: 8, reload: 0.95, speed: 52, grav: 3.2, spread: 0, post: 4,
    desc: '例不虚发。身上只伤皮肉，眉心一刀毙命。', skill: '天女散花', skillDesc: '九刀齐出，扇面而去',
  },
  nu: {
    id: 'nu', slot: 'r', name: '诸葛连弩', kind: '机括 · 连发', price: 420, dmg: 12, head: 1.8, cd: 0.105, auto: true, mag: 26, reload: 1.6, speed: 66, grav: 2.4, spread: 0.006, bloom: 0.0052, bloomMax: 0.045, post: 1.4,
    desc: '按住不放，弩箭如雨。越射越散，点射才准。', skill: '火矢', skillDesc: '接下来八支弩箭落处炸开',
  },
  lihua: {
    id: 'lihua', slot: 'r', name: '暴雨梨花针', kind: '机括 · 散射', price: 680, dmg: 11, pellets: 10, head: 1.5, cd: 0.62, mag: 4, reload: 1.35, speed: 72, grav: 0, spread: 0.075, fall: [7, 18], post: 2.2,
    desc: '一匣廿七针，三步之内神仙难救，十步之外不过挠痒。', skill: '暴雨', skillDesc: '尽放匣中银针，震退四周',
  },
  gong: {
    id: 'gong', slot: 'r', name: '穿云弓', kind: '弓 · 蓄力', price: 900, dmg: 34, full: 105, head: 2.4, cd: 0.32, charge: 0.72, speed: 48, fullSpeed: 98, grav: 7, spread: 0.02, pierce: 3, post: 12, breaks: true,
    desc: '按住拉弦，满弓如月再放。一箭可贯三人，连盾带人。', skill: '穿云裂石', skillDesc: '不必蓄力，射出一支炸裂重箭',
  },
  chong: {
    id: 'chong', slot: 'r', name: '霹雳火铳', kind: '火器 · 狙击', price: 1300, dmg: 128, head: 2.2, cd: 0.5, mag: 2, reload: 1.7, hitscan: true, spread: 0.0015, post: 14, breaks: true,
    desc: '西域火器，声若霹雳，弹出即至。装药费时，务求一击。', skill: '霹雳子', skillDesc: '掷出一枚火雷，落地开花',
  },
  qin: {
    id: 'qin', slot: 'r', name: '无弦琴', kind: '音律 · 合拍', price: 1700, need: '3-3', dmg: 22, onBeat: 2.6, head: 1.3, cd: 0.24, speed: 34, grav: 0, spread: 0, wide: 0.75, pierce: 9, post: 6,
    desc: '琴上无弦，以拍为弦。合拍一拨，音浪穿营；乱弹，不过清风。', skill: '定风波', skillDesc: '一声长音，定住四周之敌',
  },
};
export const WEAPON_ORDER = ['jian', 'dao', 'feidao', 'nu', 'lihua', 'gong', 'chong', 'qin'];
export const FORGE_COST = [160, 320, 560]; // 淬炼三重
export const forgeMul = (lv) => 1 + 0.16 * lv;
export const forgeMag = (w, lv) => (w.mag ? Math.round(w.mag * (1 + 0.15 * lv)) : 0);

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;

// ---------- 共用材质 ----------
let M = null;
function mats() {
  if (M) return M;
  M = {
    skin: charMat({ color: VMC.skin, grad: SGRAD, rim: 0.14 }),
    leather: charMat({ color: VMC.leather, rim: 0.2 }),
    strap: charMat({ color: VMC.strap, rim: 0.2 }),
    inner: charMat({ color: VMC.inner, rim: 0.15 }),
    sleeve: charMat({ map: clothTex({ base: VMC.robe, seed: 9, kind: 'cloud', bandBg: VMC.band, motif: VMC.motif, line: VMC.line, damask: 1.12, dye: 0.18, tiles: 3 }), ds: true, back: 0.42, rim: 0.22 }),
    steel: new THREE.MeshStandardMaterial({ color: 0xe4e9ee, metalness: 0.92, roughness: 0.24 }),
    iron: new THREE.MeshStandardMaterial({ color: 0x5c6068, metalness: 0.85, roughness: 0.42 }),
    bronze: new THREE.MeshStandardMaterial({ color: 0xb48c4c, metalness: 0.85, roughness: 0.38 }),
    wood: charMat({ map: woodTex(0x7a4a2a, 51), rim: 0.22 }),
    lacquer: charMat({ map: woodTex(0x5a1c16, 57), rim: 0.3 }),
    black: charMat({ color: 0x15120f, rim: 0.3 }),
    red: charMat({ color: 0xa8232a }),
    grip: charMat({ map: wrapTex(0x1b2230, 0x7a6038), rim: 0.12 }),
    string: new THREE.MeshBasicMaterial({ color: 0xe8dcc0 }),
    glow: new THREE.MeshBasicMaterial({ color: 0x8ff0ff, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }),
    ember: new THREE.MeshBasicMaterial({ color: 0xff8a3a }),
  };
  return M;
}
function box(w, h, d, x = 0, y = 0, z = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.translate(x, y, z);
  return g;
}
// 沿 z 轴的回转体：prof [[z, r], ...]
const zLathe = (prof, N = 14) => xform(lathe(prof.map(([z, r]) => [z, r]), N), { r: [Math.PI / 2, 0, 0] });
function part(parent, geo, mat, ol = 0.0028) {
  const m = new THREE.Mesh(geo, mat);
  if (ol) m.add(olMesh(geo, ol));
  parent.add(m);
  return m;
}

// ---------- 手 ----------
const GEO = {};
const geo = (k, f) => (GEO[k] ||= f());
// 握把手：握把轴朝上，前臂自后下方来
const Q_GRIP = (() => {
  const c = Math.cos(0.7);
  const s = Math.sin(0.7);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(-1, 0, 0), V(0, -c, s), V(0, s, c)));
})();
// 左手托：掌心朝上托住前部
const Q_HOLD = (() => {
  const c = Math.cos(0.7);
  const s = Math.sin(0.7);
  // 镜像手：x→-Y（掌心 -x 朝上），握轴→-Z，e→-X
  const e = V(-1, 0, 0);
  const gd = V(0, 0, -1);
  const y = e.clone().multiplyScalar(s).addScaledVector(gd, -c);
  const z = e.clone().multiplyScalar(c).addScaledVector(gd, s);
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(0, -1, 0), y, z));
})();
function hand(rig, side, kind, hr, q, pos, scale, arm) {
  const m = mats();
  const hold = new THREE.Group();
  rig.add(hold);
  hold.position.copy(pos);
  hold.quaternion.copy(q);
  hold.scale.setScalar(scale);
  const h = new THREE.Group();
  const gc = kind === 'grip' || kind === 'hold' ? gripCenter(hr) : GF.clone();
  if (side < 0) gc.x = -gc.x;
  h.position.copy(gc).multiplyScalar(-1);
  hold.add(h);
  const g = geo(`hand${side}${kind}${hr}`, () => (side < 0 ? mirrorX(handGeo(kind, hr)) : handGeo(kind, hr)));
  part(h, g, m.skin, 0.0032);
  const wrist = new THREE.Group();
  wrist.position.set(0, 0.01, 0);
  h.add(wrist);
  const br = vmBracer(m);
  wrist.add(br.g);
  br.mesh.onBeforeRender = () => aimAt(wrist, arm.g);
  return { hold, wrist };
}
export function makeArm() {
  const g = new THREE.Group();
  const sg = geo('sleeve', vmSleeveGeo);
  const m = new THREE.Mesh(sg, mats().sleeve);
  m.add(olMesh(sg, 0.0035));
  g.add(m);
  g.visible = false;
  return { g, cm: m };
}

// ---------- 兵器模型（不含手）。枪口朝 -z，握把中心在原点 ----------
function mdlKnife(parent, k = 1) {
  const m = mats();
  const sh = new THREE.Shape();
  sh.moveTo(0, 0.16);
  sh.quadraticCurveTo(0.022, 0.1, 0.017, 0.045);
  sh.lineTo(0.008, 0.02);
  sh.lineTo(-0.008, 0.02);
  sh.lineTo(-0.017, 0.045);
  sh.quadraticCurveTo(-0.022, 0.1, 0, 0.16);
  const bl = new THREE.ExtrudeGeometry(sh, { depth: 0.0035, bevelEnabled: true, bevelThickness: 0.002, bevelSize: 0.002, bevelSegments: 1, curveSegments: 8 });
  bl.translate(0, 0, -0.0018);
  const g = new THREE.Group();
  part(g, bl, m.steel, 0.0022);
  part(g, merge([lathe([[-0.05, 0.007], [-0.045, 0.0085], [0.015, 0.0075], [0.022, 0.011], [0.026, 0.006]], 8), xform(new THREE.TorusGeometry(0.011, 0.0032, 6, 14), { p: [0, -0.06, 0] })]), m.iron, 0.002);
  const t = new THREE.Mesh(tasselGeo(0.09, 0.009), m.red);
  t.position.y = -0.07;
  g.add(t);
  g.scale.setScalar(k);
  parent.add(g);
  return g;
}
function mdlNu(p) {
  const m = mats();
  // 弩臂与握把
  part(p, merge([box(0.036, 0.042, 0.5, 0, 0.06, -0.1), box(0.03, 0.05, 0.07, 0, 0.05, 0.17), xform(box(0.028, 0.12, 0.036), { r: [0.22, 0, 0], p: [0, -0.005, 0.005] })]), m.lacquer);
  // 箭匣
  part(p, merge([box(0.046, 0.1, 0.2, 0, 0.13, -0.1)]), m.wood);
  part(p, merge([box(0.05, 0.012, 0.21, 0, 0.186, -0.1), box(0.05, 0.008, 0.21, 0, 0.083, -0.1), box(0.052, 0.1, 0.008, 0, 0.13, -0.19), box(0.052, 0.1, 0.008, 0, 0.13, -0.01), xform(new THREE.TorusGeometry(0.026, 0.005, 6, 14), { p: [0, 0.0, -0.05], r: [0, Math.PI / 2, 0] })]), m.bronze, 0.002);
  // 扳杆
  const lever = new THREE.Group();
  lever.position.set(0, 0.07, 0.05);
  p.add(lever);
  part(lever, merge([box(0.006, 0.17, 0.014, 0.03, 0.08, 0), box(0.006, 0.17, 0.014, -0.03, 0.08, 0), xform(new THREE.CylinderGeometry(0.009, 0.009, 0.085, 8), { r: [0, 0, Math.PI / 2], p: [0, 0.165, 0] })]), m.iron, 0.002);
  // 弓片
  const bow = [];
  for (const s of [-1, 1]) bow.push(tube([[0, 0.055, -0.315], [s * 0.08, 0.058, -0.325], [s * 0.16, 0.06, -0.3], [s * 0.225, 0.062, -0.25]], (t) => [0.009 - t * 0.004, 0.016 - t * 0.008], 8, { caps: true }));
  part(p, merge(bow), m.black);
  part(p, merge([-1, 1].map((s) => tube([[s * 0.222, 0.062, -0.252], [0, 0.07, -0.12]], 0.0018, 5))), m.string, 0);
  part(p, merge([zLathe([[-0.36, 0.0], [-0.33, 0.006], [-0.3, 0.004], [-0.1, 0.0035]], 8).translate(0, 0.086, 0)]), m.steel, 0.0015);
  const t = new THREE.Mesh(tasselGeo(0.11, 0.012), m.red);
  t.position.set(0.026, 0.05, -0.24);
  p.add(t);
  return { lever, muzzle: V(0, 0.086, -0.36) };
}
function mdlLihua(p) {
  const m = mats();
  part(p, xform(zLathe([[-0.3, 0.0], [-0.3, 0.05], [-0.285, 0.056], [-0.26, 0.052], [-0.06, 0.05], [0.02, 0.046], [0.05, 0.036], [0.062, 0.0]], 20), { p: [0, 0.075, 0] }), m.steel);
  const rings = [];
  for (const z of [-0.27, -0.2, -0.13, -0.06, 0.02]) rings.push(xform(new THREE.TorusGeometry(z < -0.2 ? 0.054 : 0.0515, 0.0042, 6, 24), { p: [0, 0.075, z] }));
  rings.push(xform(box(0.016, 0.03, 0.05), { p: [0, 0.136, -0.02] }));
  part(p, merge(rings), m.bronze, 0.0018);
  part(p, xform(box(0.028, 0.12, 0.036), { r: [0.22, 0, 0], p: [0, -0.005, 0.005] }), m.lacquer);
  // 针孔
  const holes = [];
  for (let i = 0; i < 10; i++) {
    const r = i === 0 ? 0 : i < 4 ? 0.017 : 0.034;
    const a = i < 4 ? (i / 3) * TAU : ((i - 4) / 6) * TAU + 0.3;
    holes.push(new THREE.CircleGeometry(0.0062, 10).rotateY(Math.PI).translate(Math.cos(a) * r, 0.075 + Math.sin(a) * r, -0.3012));
  }
  part(p, merge(holes), m.black, 0);
  // 梅花纹
  const fl = [];
  for (let i = 0; i < 5; i++) fl.push(ellip(0.05, 0.078 + Math.cos((i / 5) * TAU) * 0.011, -0.165 + Math.sin((i / 5) * TAU) * 0.011, 0.003, 0.007, 0.007, 8, 6));
  part(p, merge(fl), m.red, 0);
  return { muzzle: V(0, 0.075, -0.31) };
}
function mdlChong(p) {
  const m = mats();
  part(p, xform(zLathe([[-0.72, 0.0], [-0.72, 0.012], [-0.715, 0.0185], [-0.69, 0.0185], [-0.68, 0.0135], [-0.3, 0.0145], [-0.02, 0.0175], [0.03, 0.018], [0.035, 0.0]], 14), { p: [0, 0.085, 0] }), m.iron);
  part(p, merge([
    tube([[0, 0.052, -0.56], [0, 0.056, -0.3], [0, 0.056, -0.04], [0, 0.04, 0.05], [0, 0.0, 0.13], [0, -0.03, 0.2]], (t) => [0.017 + 0.008 * Math.sin(t * 3), 0.02 + t * 0.012], 10, { caps: true }),
    xform(box(0.026, 0.11, 0.034), { r: [0.3, 0, 0], p: [0, -0.012, 0.012] }),
  ]), m.wood);
  part(p, merge([-0.52, -0.38, -0.2].map((z) => xform(new THREE.TorusGeometry(0.024, 0.004, 6, 18), { p: [0, 0.072, z], s: [0.95, 1.35, 1] })).concat([box(0.006, 0.03, 0.09, 0.022, 0.075, -0.02), box(0.005, 0.016, 0.005, 0, 0.108, -0.7), box(0.014, 0.012, 0.01, 0, 0.108, 0.0)])), m.bronze, 0.0018);
  // 火绳龙头
  const cock = new THREE.Group();
  cock.position.set(0.026, 0.08, 0.03);
  p.add(cock);
  part(cock, tube([[0, 0, 0], [0, 0.03, 0.008], [0, 0.05, -0.012], [0, 0.044, -0.032]], 0.0045, 6, { caps: true }), m.bronze, 0.0016);
  const em = new THREE.Mesh(ellip(0, 0.042, -0.038, 0.006, 0.006, 0.006, 8, 6), m.ember);
  cock.add(em);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: dotTex(), color: 0xff8a3a, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, opacity: 0.8 }));
  sp.scale.setScalar(0.05);
  sp.position.set(0, 0.042, -0.038);
  cock.add(sp);
  return { cock, muzzle: V(0, 0.085, -0.73) };
}
function mdlGong(p) {
  // 弓：握把在原点，弓臂沿 y，朝向 -z
  const m = mats();
  const limb = [];
  for (const s of [-1, 1]) limb.push(tube([[0, s * 0.05, 0], [0, s * 0.16, 0.012], [0, s * 0.28, 0.06], [0, s * 0.36, 0.1], [0, s * 0.42, 0.085]], (t) => [0.013 - t * 0.006, 0.011 - t * 0.004], 8, { caps: true }));
  part(p, merge(limb), m.lacquer);
  part(p, merge([lathe([[-0.055, 0.013, 0.016], [-0.02, 0.0165, 0.019], [0.02, 0.0165, 0.019], [0.055, 0.013, 0.016]], 10)]), m.grip, 0.0025);
  part(p, merge([-1, 1].flatMap((s) => [lathe([[s * 0.058 - 0.004, 0.016, 0.019], [s * 0.058 + 0.004, 0.016, 0.019]], 10), ellip(0, s * 0.42, 0.085, 0.008, 0.012, 0.008, 8, 6)])), m.bronze, 0.002);
  const top = V(0, 0.415, 0.088);
  const bot = V(0, -0.415, 0.088);
  const sg = new THREE.CylinderGeometry(0.0016, 0.0016, 1, 5).translate(0, 0.5, 0);
  const s1 = new THREE.Mesh(sg, m.string);
  const s2 = new THREE.Mesh(sg, m.string);
  p.add(s1, s2);
  const arrow = new THREE.Group();
  p.add(arrow);
  part(arrow, zLathe([[-0.56, 0.0045], [0.0, 0.0045]], 6), m.wood, 0.0016);
  part(arrow, zLathe([[-0.66, 0.0], [-0.6, 0.011], [-0.56, 0.005]], 4), m.steel, 0.0016);
  part(arrow, merge([0, 1, 2].map((i) => xform(box(0.002, 0.02, 0.08), { p: [0, 0.013, -0.05], r: [0, 0, 0] }).applyMatrix4(new THREE.Matrix4().makeRotationZ((i / 3) * TAU)))), m.red, 0);
  const nock = V(0.014, 0.012, 0.09);
  const set = (pull) => {
    nock.set(0.014, 0.012, 0.09 + pull * 0.3);
    for (const [s, a] of [[s1, top], [s2, bot]]) {
      const d = nock.clone().sub(a);
      s.position.copy(a);
      s.scale.set(1, d.length(), 1);
      s.quaternion.setFromUnitVectors(V(0, 1, 0), d.normalize());
    }
    arrow.position.copy(nock);
    arrow.position.x = 0.02;
  };
  set(0);
  return { arrow, nock, set, muzzle: V(0.02, 0.012, -0.55) };
}
function mdlQin(p) {
  const m = mats();
  const sh = new THREE.Shape();
  const top = [[-0.46, 0.066], [-0.4, 0.075], [-0.22, 0.082], [-0.18, 0.07], [-0.12, 0.07], [-0.08, 0.084], [0.2, 0.092], [0.24, 0.08], [0.3, 0.08], [0.34, 0.092], [0.46, 0.088]];
  sh.moveTo(top[0][0], top[0][1]);
  for (const [x, y] of top.slice(1)) sh.lineTo(x, y);
  sh.quadraticCurveTo(0.49, 0, 0.46, -0.088);
  for (const [x, y] of top.slice(0, -1).reverse()) sh.lineTo(x, -y);
  sh.quadraticCurveTo(-0.485, 0, top[0][0], top[0][1]);
  const g = new THREE.ExtrudeGeometry(sh, { depth: 0.026, bevelEnabled: true, bevelThickness: 0.007, bevelSize: 0.006, bevelSegments: 2, curveSegments: 10 });
  g.rotateX(-Math.PI / 2);
  part(p, g, m.lacquer, 0.003);
  part(p, merge([box(0.012, 0.014, 0.16, 0.4, 0.04, 0), box(0.01, 0.01, 0.13, -0.46, 0.037, 0), ...Array.from({ length: 13 }, (_, i) => new THREE.CylinderGeometry(0.0045, 0.0045, 0.002, 10).translate(-0.4 + i * 0.062, 0.0345, 0.07))]), m.bronze, 0);
  const strings = [];
  for (let i = 0; i < 7; i++) {
    const s = new THREE.Mesh(geo('qstr', () => new THREE.BoxGeometry(0.86, 0.0022, 0.0022)), new THREE.MeshBasicMaterial({ color: 0x8ff0ff, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
    s.position.set(-0.03, 0.05, -0.054 + i * 0.018);
    p.add(s);
    strings.push(s);
  }
  return { strings, muzzle: V(0, 0.08, -0.2) };
}

// 局外兵器图鉴 / 图标用：返回只含兵器的 Group 与取景参数
export function weaponShowcase(id) {
  const m = mats();
  const g = new THREE.Group();
  const metal = new THREE.MeshStandardMaterial({ color: 0xe9edf1, metalness: 0.92, roughness: 0.2, vertexColors: true });
  if (id === 'jian' || id === 'dao') {
    const w = id === 'jian' ? makeJian(metal, m.grip, m.bronze, 0.86, { outline: 0.005, tassel: 0xa8232a, tasselLen: 0.2, width: 0.026 }) : makeDao(metal, m.grip, m.bronze, 0.95, { outline: 0.005, tassel: 0xa8232a });
    w.group.rotation.z = -1.02;
    w.group.position.set(-0.36, -0.22, 0);
    g.add(w.group);
    g.userData.size = 1.02;
    return g;
  }
  const h = new THREE.Group();
  g.add(h);
  if (id === 'feidao') {
    for (let i = 0; i < 3; i++) {
      const k = mdlKnife(h, 1);
      k.rotation.z = -0.9 + (i - 1) * 0.42;
      k.position.set((i - 1) * 0.012, 0, i * 0.01);
    }
    g.userData.size = 0.36;
    h.position.set(-0.06, -0.03, 0);
    return g;
  }
  ({ nu: mdlNu, lihua: mdlLihua, chong: mdlChong, gong: mdlGong, qin: mdlQin })[id](h);
  if (id === 'gong') {
    h.rotation.set(0, 1.1, 0);
    h.rotation.z = -0.35;
    g.userData.size = 0.98;
  } else if (id === 'qin') {
    h.rotation.set(0.95, 0.0, 0.28);
    g.userData.size = 0.98;
  } else {
    h.rotation.set(0.28, 1.12, 0.12);
    h.position.set(id === 'chong' ? 0.24 : 0.1, id === 'lihua' ? -0.06 : -0.06, 0);
    g.userData.size = { nu: 0.6, lihua: 0.42, chong: 0.9 }[id];
  }
  return g;
}

// ---------- 第一人称 ----------
const IDLE = {
  feidao: [[0.25, -0.17, -0.5], [-0.2, 0.05, -0.12]],
  nu: [[0.17, -0.235, -0.42], [0.02, 0.05, 0]],
  lihua: [[0.17, -0.235, -0.42], [0.02, 0.06, 0]],
  chong: [[0.155, -0.225, -0.42], [0.015, 0.035, 0]],
  gong: [[-0.12, -0.12, -0.62], [0, 0, -0.32]],
  qin: [[0.02, -0.3, -0.6], [0.42, 0, 0.04]],
};
const GUARD = {
  feidao: [[0.08, -0.12, -0.46], [0.2, 0.2, 0.9]],
  nu: [[0.05, -0.2, -0.42], [0.25, 0.75, 0.75]],
  lihua: [[0.05, -0.2, -0.42], [0.25, 0.75, 0.75]],
  chong: [[0.18, -0.2, -0.4], [0.35, 0.95, 0.65]],
  gong: [[-0.02, -0.1, -0.5], [0, 0.35, -1.15]],
  qin: [[0.0, -0.16, -0.52], [1.25, 0, 0.12]],
};
export class Arsenal {
  constructor(g, ids) {
    this.g = g;
    this.scene = g.vmScene;
    this.vms = {};
    this.armR = makeArm();
    this.armL = makeArm();
    this.scene.add(this.armR.g, this.armL.g);
    for (const id of ids) if (id) this.vms[id] = this.build(id);
    // 饮酒的左手始终来自基础模型，任何兵器在手都能喝
    this.lh = g.vm.lh;
    this.lhArm = g.vm.armL;
    this.scene.add(this.lh, this.lhArm.g);
  }
  build(id) {
    if (id === 'jian') {
      const vm = this.g.vm;
      return { id, blade: true, root: vm.root, rig: vm.rig, vm };
    }
    if (id === 'dao') {
      const vm = buildViewModel({ weapon: 'dao' });
      vm.lh.removeFromParent();
      vm.armL.g.removeFromParent();
      this.scene.add(vm.root);
      vm.root.visible = false;
      return { id, blade: true, root: vm.root, rig: vm.rig, vm };
    }
    const root = new THREE.Group();
    const rig = new THREE.Group();
    root.add(rig);
    this.scene.add(root);
    root.visible = false;
    const v = { id, root, rig, x: {} };
    const S = 0.82;
    if (id === 'feidao') {
      const h = hand(rig, 1, 'grip', 0.011, Q_GRIP, V(), S, this.armR);
      v.wr = h.wrist;
      v.knives = new THREE.Group();
      rig.add(v.knives);
      for (let i = 0; i < 3; i++) {
        const k = mdlKnife(v.knives, 1.05);
        k.rotation.set(-0.35, 0, (i - 1) * 0.3);
        k.position.set((i - 1) * 0.012, 0.03, -i * 0.006);
      }
      v.muzzle = V(0, 0.12, -0.08);
    } else if (id === 'gong') {
      v.x = mdlGong(rig);
      v.muzzle = v.x.muzzle;
      const h = hand(rig, -1, 'hold', 0.018, Q_GRIP, V(), S, this.armL);
      v.wl = h.wrist;
      v.rh = hand(rig, 1, 'fist', 0.016, Q_GRIP.clone().multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, 1.2))), V(0.02, 0, 0.12), S, this.armR);
      v.wr = v.rh.wrist;
    } else if (id === 'qin') {
      v.x = mdlQin(rig);
      v.muzzle = v.x.muzzle;
      const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.15, 0, -1.25));
      v.rh = hand(rig, 1, 'open', 0.016, q, V(0.25, 0.09, 0.1), S, this.armR);
      const q2 = new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.15, 0, 1.25));
      v.lhd = hand(rig, -1, 'open', 0.016, q2, V(-0.24, 0.085, 0.1), S, this.armL);
      v.wr = v.rh.wrist;
      v.wl = v.lhd.wrist;
    } else {
      v.x = { nu: mdlNu, lihua: mdlLihua, chong: mdlChong }[id](rig);
      v.muzzle = v.x.muzzle;
      const h = hand(rig, 1, 'grip', 0.017, Q_GRIP, V(0, -0.01, 0.005), S, this.armR);
      v.wr = h.wrist;
      const roll = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), 0.55);
      const lp = { nu: V(-0.004, 0.035, -0.25), lihua: V(-0.004, 0.03, -0.2), chong: V(-0.004, 0.045, -0.34) }[id];
      const h2 = hand(rig, -1, 'hold', id === 'lihua' ? 0.04 : 0.024, roll.multiply(Q_HOLD), lp, S, this.armL);
      v.wl = h2.wrist;
      v.lhold = h2.hold;
      v.lp = lp;
    }
    return v;
  }
  // 开火瞬间枪口的世界坐标（弹道从准星走，光效从枪口出）
  muzzle(o, cam) {
    const v = this.vms[this.g.wid];
    if (!v || v.blade) return o.set(0.25, -0.2, -0.6).applyMatrix4(cam.matrixWorld);
    o.copy(v.muzzle).applyMatrix4(v.rig.matrixWorld);
    // 视图模型相机与主相机视角不同，只借用大致方位
    o.x *= 0.8;
    o.y *= 0.8;
    return o.applyMatrix4(cam.matrixWorld);
  }
  show(id) {
    for (const k in this.vms) this.vms[k].root.visible = k === id;
    const v = this.vms[id];
    this.armR.g.visible = !!v && !v.blade && !!v.wr;
    this.armL.g.visible = !!v && !v.blade && !!v.wl;
  }
  // 非刀剑类兵器的动作：st = 当前兵器状态
  update(dt, st, o) {
    const v = this.vms[this.g.wid];
    if (!v || v.blade) return;
    const P = this.g.p;
    const id = v.id;
    v.kick = Math.max(0, (v.kick || 0) - dt * (id === 'chong' ? 3.2 : id === 'nu' ? 12 : 5));
    v.up = v.up === undefined ? 0 : Math.min(1, v.up + dt * 5);
    v.flick = Math.max(0, (v.flick || 0) - dt * 4.5);
    v.par = Math.max(0, (v.par || 0) - dt * 5);
    const base = IDLE[id];
    const gd = GUARD[id];
    const gk = (v.gk = (v.gk || 0) + ((P.guard || v.flick > 0.4 ? 1 : 0) - (v.gk || 0)) * (1 - Math.exp(-dt * 26)));
    const p = [0, 1, 2].map((i) => lerp(base[0][i], gd[0][i], gk));
    const r = [0, 1, 2].map((i) => lerp(base[1][i], gd[1][i], gk));
    const k = v.kick;
    const rel = st.reloadT > 0 ? 1 - st.reloadT / st.reloadMax : -1;
    const dip = rel >= 0 ? Math.sin(clamp(rel, 0, 1) * Math.PI) : 0;
    const low = 1 - ease(v.up) + (o.low || 0);
    if (id === 'feidao') {
      const t = 1 - k; // 0 → 1
      const sw = k > 0 ? Math.sin(Math.min(1, t * 2.2) * Math.PI) : 0;
      p[0] -= sw * 0.1;
      p[1] += sw * 0.07;
      p[2] -= sw * 0.22;
      r[0] -= sw * 1.15;
      r[2] += sw * 0.35;
      v.knives.visible = rel < 0 ? k < 0.45 && st.ammo > 0 : rel > 0.7;
      v.knives.children.forEach((c, i) => (c.visible = i < Math.min(3, Math.max(1, st.ammo))));
      p[1] -= dip * 0.22;
    } else if (id === 'gong') {
      const c = st.charge || 0;
      v.x.set(ease(c));
      v.x.arrow.visible = st.cd <= 0.05 || c > 0;
      v.rh.hold.position.set(0.024, -0.0, v.x.nock.z + 0.03);
      p[0] += c * 0.06;
      p[2] += c * 0.04;
      r[2] += c * 0.12;
      if (c >= 1) {
        p[0] += Math.sin(o.t * 40) * 0.0012;
        p[1] += Math.cos(o.t * 37) * 0.0012;
      }
      p[2] += k * 0.05;
      r[0] += k * 0.06;
    } else if (id === 'qin') {
      for (let i = 0; i < 7; i++) {
        const s = v.x.strings[i];
        const vib = (s.userData.v = Math.max(0, (s.userData.v || 0) - dt * 3));
        s.material.opacity = 0.28 + o.pulse * 0.3 + vib * 0.6;
        s.position.y = 0.05 + Math.sin(o.t * 90 + i) * 0.003 * vib;
      }
      v.rh.hold.position.set(0.25 - k * 0.05, 0.09 - Math.sin(k * Math.PI) * 0.03, 0.1 - k * 0.09);
      p[1] += k * 0.012;
    } else {
      p[2] += k * (id === 'chong' ? 0.12 : id === 'lihua' ? 0.09 : 0.03);
      r[0] += k * (id === 'chong' ? 0.32 : id === 'lihua' ? 0.24 : 0.03);
      p[1] += k * 0.02 - dip * 0.07;
      r[0] += dip * 0.35;
      r[2] -= dip * 0.5;
      if (v.lhold) {
        // 换弹：左手离开弩身再回来
        const m = rel >= 0 ? Math.sin(clamp((rel - 0.12) / 0.7, 0, 1) * Math.PI) : 0;
        v.lhold.position.set(v.lp.x - m * 0.08, v.lp.y - m * 0.2, v.lp.z + m * 0.18);
      }
      if (id === 'nu') v.x.lever.rotation.x = -k * 0.6 - dip * 0.8;
      if (id === 'chong') v.x.cock.rotation.x = k > 0.6 ? -0.7 : dip * 0.4;
    }
    p[0] += o.bx;
    p[1] -= o.by + low * 0.42;
    r[0] -= low * 0.8;
    p[2] += v.par * 0.05;
    r[2] += v.par * 0.12;
    const e = 1 - Math.exp(-dt * 38);
    v.p = v.p || V(...p);
    v.r = v.r || V(...r);
    v.p.lerp(V(...p), e);
    v.r.lerp(V(...r), e);
    v.rig.position.copy(v.p);
    v.rig.rotation.set(v.r.x, v.r.y, v.r.z);
    v.root.updateMatrixWorld(true);
    this.placeArm(this.armR, v.wr, id === 'gong' ? V(0.62, -0.55, 0.25) : V(0.55, -0.85, 0.16));
    this.placeArm(this.armL, v.wl, id === 'gong' ? V(-0.75, -0.85, 0.05) : V(-0.55, -0.9, 0.05));
  }
  placeArm(arm, w, E) {
    if (!w) return;
    const t = w.getWorldPosition(new THREE.Vector3());
    arm.g.position.copy(E);
    arm.g.lookAt(t);
    arm.g.scale.set(1, 1, E.distanceTo(t));
    arm.g.updateMatrixWorld(true);
  }
  fired(id) {
    const v = this.vms[id];
    if (!v || v.blade) return;
    v.kick = 1;
    if (id === 'qin') {
      const i = Math.floor(Math.random() * 7);
      v.x.strings[i].userData.v = 1;
      v.x.strings[(i + 2) % 7].userData.v = 0.7;
    }
  }
}

// ---------- 音效（全部即时合成） ----------
export function weaponSfx(e, id, onBeat, dest) {
  if (!e.ctx) return;
  const t = e.T;
  const d = dest || e.sfx;
  switch (id) {
    case 'feidao':
      e.nz(t, 'bandpass', 2600, 2.4, 0.32, 0.12, d, 5200);
      e.tone(t, 'sine', 2900, 0.04, 0.1, d, 3600);
      break;
    case 'nu':
      e.nz(t, 'bandpass', 1500, 1.4, 0.34, 0.05, d, 600);
      e.tone(t, 'square', 210, 0.09, 0.04, d, 120);
      break;
    case 'lihua':
      e.nz(t, 'lowpass', 2600, 0.8, 0.85, 0.2, d, 400);
      e.tone(t, 'sine', 150, 0.7, 0.18, d, 50);
      for (let i = 0; i < 4; i++) e.tone(t + i * 0.012, 'sine', 4200 + i * 700, 0.035, 0.12, d);
      break;
    case 'gong':
      e.tone(t, 'triangle', 230, 0.4, 0.22, d, 120);
      e.nz(t, 'bandpass', 1100, 1.2, 0.4, 0.2, d, 3400);
      break;
    case 'chong':
      e.nz(t, 'lowpass', 3800, 0.6, 1.1, 0.34, d, 180);
      e.tone(t, 'sine', 120, 1.0, 0.36, d, 34);
      e.nz(t, 'highpass', 3000, 0.7, 0.5, 0.08, d);
      break;
  }
  if (onBeat && id !== 'nu') e.tone(t, 'sine', 1568, 0.05, 0.35, d);
}
