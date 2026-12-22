import * as THREE from 'three';
import { STAGES, P } from './data.js';
import * as Q from './props.js';
import { clamp } from './util.js';

// =====================================================================
//  《剑律》主线：剧情、关卡剧本、修行、烽烟
//  每关：build(g) 布景 → *run(g) 剧本（yield 条件 / 拍数，yield* g.waves(...) 出兵）
// =====================================================================
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;
const byId = Object.fromEntries(STAGES.map((s) => [s.id, s]));

// ---------- 人物 ----------
export const CAST = {
  me: { name: '你', glyph: '律' },
  gu: {
    name: '顾长歌', glyph: '师',
    style: { look: 'scholar', robe: 0x24262c, inner: 0xcfc6b2, skin: 0xd8bb9c, dark: 0x141416, accent: 0x8a6a2c, hat: 'none', weapon: 'jian', ribbon: 'sash', ribbonColor: 0x6a5426, hair: 0xd8d8dc, beard: true, trim: { bandBg: 0x16181c, motif: 0xc8a050, line: 0xb8934a, edge: 0x0a0b0c } },
  },
  lin: { name: '林听竹', glyph: '竹', style: byId.bamboo.boss.style },
  xiao: { name: '萧断雪', glyph: '雪', style: byId.snow.boss.style },
  liu: { name: '柳无弦', glyph: '弦', style: byId.moon.boss.style },
  sheng: { name: '阿笙', glyph: '笙', style: { look: 'blade', robe: 0x8a5a34, inner: 0xd8c8a0, skin: 0xe0c0a0, dark: 0x2a2018, accent: 0xc8783a, hat: 'none', weapon: 'dao', ribbon: 'scarf', ribbonColor: 0xd08a3c, fur: false } },
};

// ---------- 修行 ----------
export const UPS = [
  { id: 'hp', name: '强身', glyph: '体', desc: '气血上限 +15', max: 4, cost: [90, 160, 250, 360] },
  { id: 'gourd', name: '酒囊', glyph: '酒', desc: '每关多带一壶酒', max: 2, cost: [150, 320] },
  { id: 'qi', name: '养气', glyph: '气', desc: '内力积蓄 +25%', max: 3, cost: [110, 200, 320] },
  { id: 'eye', name: '眼力', glyph: '目', desc: '打中要害伤害 +12%', max: 4, cost: [120, 210, 320, 450] },
  { id: 'foot', name: '身法', glyph: '步', desc: '移速 +5%，体力消耗 −18%', max: 3, cost: [100, 190, 300] },
  { id: 'luck', name: '财运', glyph: '财', desc: '拾得金钱 +15%', max: 3, cost: [140, 240, 380] },
];

// ---------- 乐曲 ----------
const SONG = {
  rain: { bpm: 90, root: 45, mode: [0, 3, 5, 7, 10], lead: 'qin', seed: 41, prog: [0, 0, 2, 3, 0, 4, 2, 0] },
  wood: { bpm: 98, root: 50, mode: [0, 2, 5, 7, 9], lead: 'zheng', seed: 12, prog: [0, 0, 3, 2, 0, 4, 3, 0] },
  bell: { bpm: 84, root: 50, mode: [0, 2, 4, 7, 9], lead: 'zheng', seed: 17, prog: [0, 3, 0, 4], calm: true },
  fair: { bpm: 112, root: 53, mode: [0, 2, 4, 7, 9], lead: 'zheng', seed: 61, prog: [0, 3, 4, 0, 2, 3, 4, 0] },
  snow: { bpm: 106, root: 45, mode: [0, 3, 5, 7, 10], lead: 'pipa', seed: 27, prog: [0, 0, 2, 3, 0, 4, 2, 0] },
  fire: { bpm: 110, root: 47, mode: [0, 3, 5, 7, 10], lead: 'pipa', seed: 29, prog: [0, 2, 3, 0, 4, 2, 3, 0] },
  lake: { bpm: 92, root: 52, mode: [0, 2, 5, 7, 9], lead: 'zheng', seed: 35, prog: [0, 0, 3, 2, 0, 4, 3, 0] },
  sneak: { bpm: 96, root: 49, mode: [0, 3, 5, 8, 10], lead: 'pipa', seed: 37, prog: [0, 0, 1, 0, 0, 3, 1, 0] },
  tide: { bpm: 118, root: 45, mode: [0, 3, 5, 8, 10], lead: 'pipa', seed: 43, prog: [0, 0, 1, 3, 0, 2, 4, 0] },
  gu: { bpm: 112, bpm2: 124, root: 47, mode: [0, 3, 5, 8, 10], lead: 'qin', seed: 47, prog: [0, 0, 1, 3, 0, 2, 4, 0] },
};
for (const k in SONG) SONG[k].bpm2 ||= SONG[k].bpm;

// ---------- 工具 ----------
const rand = (a, b) => a + Math.random() * (b - a);
const ring = (n, r, a0 = 0) => Array.from({ length: n }, (_, i) => [Math.sin(a0 + (i / n) * TAU) * r, Math.cos(a0 + (i / n) * TAU) * r]);
const fmtT = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
// 沿途陶罐
function jars(g, list, val = 5) {
  for (const [x, z, y] of list) Q.jar(g, x, z, val, y || 0);
}
const introB = (g) => {
  // 头目入场
  g.boss.state = 'idle';
  g.boss.nextDec = Math.ceil(g.b) + 3;
};

// ---------- 主线头目 ----------
const BOSS = {
  lin: {
    ...byId.bamboo.boss, hp: 2700, dmgMul: 0.7, post: 140, ward: 'leaf', wardN: 4, wardRate: 4, wards: [0.75, 0.32], wardName: '竹影护体', coin: 90,
    adds: [[0.6, [['dao', 2]]], [0.4, [['gong', 2]]], [0.2, [['dao', 2]]]],
  },
  xiao: {
    ...byId.snow.boss, hp: 3700, dmgMul: 0.72, post: 160, ward: 'snow', wardN: 5, wardRate: 3, wards: [0.78, 0.4], wardName: '冰魄护体', coin: 120,
    adds: [[0.65, [['dun', 1], ['dao', 1]]], [0.48, [['gong', 2]]], [0.25, [['lei', 1], ['dao', 2]]]],
  },
  liu: {
    ...byId.moon.boss, hp: 4300, dmgMul: 0.75, post: 170, ward: 'string', wardN: 5, wardRate: 3, wards: [0.8, 0.5, 0.22], wardName: '七弦护体', coin: 150,
    adds: [[0.68, [['yuan', 3]]], [0.45, [['ying', 2]]], [0.3, [['yuan', 4]]]],
  },
  gu: {
    name: '顾长歌', title: '听剑庐主', hp: 7000, dmgMul: 0.8, post: 220, pref: 4.5, lead: 2, teleport: true, style: { ...CAST.gu.style, scale: 1.05 },
    ward: 'note', wardN: 6, wardRate: 2.5, wards: [0.82, 0.52, 0.25], wardName: '天魔音障', coin: 260,
    adds: [[0.7, [['dao', 2], ['gong', 1]]], [0.45, [['ying', 2]]], [0.3, [['jiang', 1]]]],
    p1: [
      P('起手', 3, 'm', 2, 'slashR@0 slashL@1 slashR@2'),
      P('听竹', 2, 'm', 2, 'slashL@0 thrust@2'),
      P('断雪', 2, 'm', 2, 'chop@0 chop@1 sweep@2.5'),
      P('无弦', 3, 'r', 1, 'blade@0 blade@1 ring@2.5'),
      P('点落', 2, 'r', 1, 'dart@0 dart@0.5 dart@1'),
      P('回风', 2, 'm', 2, 'sweep@0 slashR@1.5'),
    ],
    p2: [
      P('剑律·宫', 3, 'm', 2, 'slashR@0 slashL@0.5 slashR@1 thrust@2.5'),
      P('剑律·商', 2, 'r', 1, 'needle@0 blade@1 blade@1.5 ring@3'),
      P('剑律·角', 2, 'any', 2, 'leap@0 sweep@1.5 chop@2.5'),
      P('剑律·徵', 2, 'm', 2, 'chop@0 chop@0.5 sweep@2 thrust@3'),
      P('剑律·羽', 2, 'r', 1, 'ring@0 blade@1 ring@2 needle@3'),
    ],
  },
};

// =====================================================================
//  关卡
// =====================================================================
export const LEVELS = [
  // ------------------------------------------------ 序 ------------------------------------------------
  {
    id: '0', chapter: '序章', title: '雨夜剑庐', node: '序', kind: '教学', env: 'courtn', song: SONG.rain, calm: 0,
    verse: '听剑庐的雨，下了一整夜。', at: [0, 0, 8], loadout: { m: 'jian', a: 'feidao' }, reward: 60, par: 260, hpMul: 0.8, dmgMul: 0.6, pace: 1.35, maxTok: 1, maxRng: 1, intro: false,
    brief: '听剑庐的最后一课。',
    seals: [['碎面八次', (s) => s.heads >= 8], ['弹开三招', (s) => s.parries >= 3], ['受创不过四十', (s) => s.taken <= 40]],
    build(g) {
      jars(g, [[-9, 11], [9.5, 10.5], [-12.5, -3], [12.5, -4]]);
      for (const x of [-5.5, 5.5]) Q.banner(g, x, -13.5, '剑', 0x2c4a52, 3.6);
    },
    *run(g) {
      const L = g;
      yield 1.5;
      yield g.talk([
        ['gu', '来得正好。雨声是最好的节拍——今夜是你出师前的最后一课。'],
        ['gu', '剑谱你都背熟了，可你的眼睛还跟不上手。剑客先要看得准，才谈得上打得中。'],
        ['me', '弟子听着。'],
      ]);
      // 一：瞄准
      let n = 0;
      const pts = [[-3.2, 2.4, -5], [3.4, 2.1, -7], [0.4, 3.6, -10]];
      for (const p of pts) Q.lantern(g, p[0], p[1], p[2], { col: 'gold', s: 1.25, onHit: () => n++ });
      yield () => (L.objective('用准星瞄住灯笼，按【左键】掷出飞刀', `打碎灯笼 ${n} / 3`), n >= 3);
      yield g.talk([['gu', '手稳了。再来——这回它们会动。'], ['gu', '拍子收拢时出手，力道更足。准星外那一圈金弧合上的一瞬，就是拍点。']]);
      n = 0;
      let on = 0;
      const mv = [];
      for (let i = 0; i < 5; i++) {
        const t = Q.lantern(g, 0, 2 + (i % 3) * 0.8, -6 - i * 1.6, { col: 'red', s: 1.15, onHit: (_, inf) => (n++, (on += inf.shot && inf.shot.beat !== 'miss' ? 1 : 0)) });
        mv.push([t, i]);
      }
      g.moveL = (tt) => mv.forEach(([t, i]) => (t.pos.x = Math.sin(tt * (0.55 + i * 0.12) + i * 2) * (4.5 + i)));
      yield () => (L.objective('打落移动的灯笼——打不中就提前瞄', `灯笼 ${n} / 5 · 合拍 ${on}`), n >= 5);
      g.moveL = null;
      // 二：要害 / 近战
      yield g.talk([['gu', '人比灯笼难打。要害只有一处——头。一刀中头，抵得上三刀中身。']]);
      const D = [Q.dummy(g, -4, -6), Q.dummy(g, 4, -7), Q.dummy(g, 0, -11)];
      yield () => {
        const h = D.filter((d) => d.heads > 0).length;
        L.objective('打草人的头：伤害翻倍不止', `命中头部 ${h} / 3`);
        return h >= 3;
      };
      D.slice(1).forEach((d) => d.remove());
      g.giveHint = true;
      let cut = 0;
      D[0].onHit = ((f) => (z, i) => (f(z, i), i.shot && i.shot.melee && cut++))(D[0].onHit);
      yield () => (L.objective('按【1】或滚轮换成长剑，走近了【左键】挥剑', `近身斩中 ${Math.min(3, cut)} / 3`), cut >= 3);
      D[0].remove();
      yield g.talk([
        ['gu', '好。记住：远了用飞刀，近了用剑，手里的家伙随时换。'],
        ['gu', '……嘘。'],
        ['me', '师父？'],
        ['gu', '雨声里，多了一拍脚步。'],
      ]);
      // 三：实战
      g.c.level = 1;
      g.hud.big('夜袭', 'phase2', 1600);
      g.shake = 0.4;
      g.e.gong(g.e.T, 0.5, 73, g.e.sfx);
      g.addMob('dao', 0, -10, { hp: 1.5, tag: 'first' });
      g.bark('顾长歌', '墨傀！它们没有骨头，只有脸上那张纸面具——打碎它！', 5200);
      yield () => (L.objective('金弧亮起时面向敌人按【右键】弹开，再趁它失衡反击', `弹开 ${Math.min(2, g.stats.parries)} / 2`), g.stats.parries >= 2 || g.mobsAlive() === 0);
      yield () => (L.objective('击破墨傀', `余 ${g.mobsAlive()}`), g.mobsAlive() === 0);
      g.bark('顾长歌', '又来了。红的闪（Shift），青的跳（空格），金的弹。', 5200);
      yield 2;
      yield* g.waves([[['dao', 3]], { g: [['dao', 2], ['gong', 1]], say: ['顾长歌', '屋檐下有弓手！先收拾远处的。', 4200] }], { label: '守住剑庐' });
      g.p.qi = 100;
      yield () => (L.objective('内力已满：【E】剑气　【Q】万剑归宗', ''), g.stats.ults > 0 || (g.stats.skills || 0) > 0 || (g.qT = (g.qT || 0) + 1) > 60 * 9);
      yield* g.waves([[['dao', 4], ['gong', 2]]], { label: '守住剑庐' });
      g.c.level = 0;
      yield 2;
      g.shake = 0.6;
      g.e.gong(g.e.T, 0.6, 55, g.e.sfx);
      yield g.talk([
        ['', '一支黑羽箭从雨里来，没有人听见它的声音。'],
        ['gu', '……别过来。'],
        ['gu', '《剑律》的谱子……被他们撕走了。三份……林听竹、萧断雪、柳无弦……'],
        ['me', '师父！'],
        ['gu', '你三个……好师兄师姐。去，把谱子……拿回来。'],
        ['', '火从藏剑阁烧起来，雨也没能浇灭。天亮时，听剑庐只剩一地纸面具。'],
        ['', '你在镇外的听雨客栈醒来。床头放着师父的剑，和一壶还温着的酒。'],
      ]);
    },
    tick(g) {
      g.moveL?.(g.fT);
    },
    doneText: '出师',
  },
  // ------------------------------------------------ 1-1 ------------------------------------------------
  {
    id: '1-1', chapter: '第一章', title: '林中伏影', node: '伏影', kind: '剿敌', env: 'bamboo', song: SONG.wood,
    verse: '竹林深处，敲梆的人没有影子。', at: [0, 0, 9], reward: 110, par: 190, hpMul: 0.9, dmgMul: 0.8, pace: 1.15,
    brief: '清剿竹林里的墨傀，打开去大师兄竹庐的路。',
    pre: [
      ['sheng', '醒啦？我是阿笙，这客栈掌柜，兼铁匠，兼大夫，兼……算了，反正都是我。'],
      ['sheng', '你那剑我擦过了。人先别急着下床——想报仇，得先弄明白那些纸脸人是什么。'],
      ['me', '墨傀。师父说，它们没有骨头。'],
      ['sheng', '有人在竹林里见过它们，一到夜里就排着队，踩着拍子走路。林听竹的竹庐，就在那片林子后头。'],
      ['me', '大师兄……'],
      ['sheng', '去吧。路上捡到的钱别乱花，回来找我打把像样的家伙。'],
    ],
    seals: [['碎面十二次', (s) => s.heads >= 12], ['受创不过五十', (s) => s.taken <= 50], ['三分钟内清完', (s) => s.time <= 180]],
    build(g) {
      Q.rock(g, -5.5, 1.5, 1.4, 1);
      Q.rock(g, 6.2, -1, 1.25, 2);
      Q.rock(g, 0.8, -6.8, 1.5, 3);
      Q.rock(g, -10, -5, 1.2, 4);
      Q.rock(g, 10.5, 7, 1.15, 5);
      jars(g, [[-6.8, 3], [7.8, -1.9], [2.4, -8], [-11, -6.2], [11.8, 7.7], [-3, 12.6]], 6);
      Q.coinString(g, -8.4, 4.6, -10, 14);
      Q.coinString(g, 11.4, 5, -4, 14);
    },
    *run(g) {
      yield 3;
      g.bark('你', '梆子声……从左边绕过来了。', 3500);
      yield* g.waves([
        { g: [['dao', 4]], left: 1 },
        { g: [['dao', 3], ['gong', 2]], left: 1, say: ['', '竹影后有弓弦声——听方位，先射弓手。', 4200] },
        { g: [['dao', 4], ['yuan', 3]], left: 1, say: ['', '头顶有东西在飞！', 3000] },
        { g: [['dao', 4], ['gong', 3]], left: 1 },
        { g: [['dao', 5], ['gong', 2], ['yuan', 2]] },
      ]);
      yield 2;
      yield g.talk([
        ['me', '面具里……写着字？'],
        ['', '你捡起一张碎面具。背面是一行蝇头小楷，抄的是琴谱——《剑律》第一叠。'],
        ['me', '拿曲子来驱使墨傀……是谱子让它们动的。'],
      ]);
    },
  },
  // ------------------------------------------------ 1-2 听声辨位 ------------------------------------------------
  {
    id: '1-2', chapter: '第一章', title: '听声辨位', node: '辨音', kind: '解谜', env: 'bamboo', song: SONG.bell, calm: 0,
    verse: '师门旧阵：曲不成调，门不开。', at: [0, 0, 3], reward: 120, par: 200, hpMul: 0.9, dmgMul: 0.8, big: false,
    brief: '听一遍旋律，再按顺序射响同样的编钟。',
    pre: [
      ['sheng', '竹庐外头有座编钟阵，你师父当年布的。外人进去，走一宿都是原地打转。'],
      ['me', '听声辨位……小时候大师兄带我玩过。钟响一遍，我用石子照样打一遍。'],
      ['sheng', '那你现在打得还准吗？'],
    ],
    seals: [['一音不错', (s) => (s.wrong || 0) === 0], ['命中率七成', (s) => s.shots === 0 || s.shotHits / s.shots >= 0.7], ['不曾重听', (s) => (s.replays || 0) === 0]],
    build(g) {
      const notes = [62, 64, 67, 69, 74];
      g.bells = notes.map((n, i) => {
        const a = (-0.5 + i / 4) * 2.5;
        return Q.bell(g, Math.sin(a) * 10.5, -Math.cos(a) * 10.5 + 1, n, i, 3 + (i % 2) * 0.7);
      });
      Q.rock(g, -6, 9, 1.1, 8);
      Q.rock(g, 7, 9, 1.2, 9);
      jars(g, [[-7.2, 10.2], [8.2, 10.2], [0, 13]], 6);
    },
    *run(g) {
      yield 2;
      yield g.talk([['', '五口编钟，高低错落。风一过，钟自己响了起来——像是有人在等你应和。'], ['me', '听它怎么响，就怎么打回去。飞刀敲钟，正好。']]);
      const B = g.bells;
      const COL = 0xffd070;
      const rounds = [
        { seq: [0, 2, 4], sway: 0 },
        { seq: [1, 3, 2, 4], sway: 0, foe: [['dao', 4]] },
        { seq: [4, 2, 3, 0, 1], sway: 1.6, foe: [['yuan', 5]] },
        { seq: [0, 3, 1, 4, 2, 3], sway: 2.6, foe: [['ying', 2], ['gong', 2]] },
      ];
      for (let r = 0; r < rounds.length; r++) {
        const R = rounds[r];
        for (const b of B) b.sway = R.sway;
        let ok = false;
        let first = true;
        while (!ok) {
          if (!first) g.stats.replays = (g.stats.replays || 0) + 1;
          first = false;
          g.objective('听——记住编钟响起的顺序', `第 ${r + 1} / 4 叠`);
          for (const b of B) b.cb = (t) => t.ring(0x9aa8b0);
          yield 1.5;
          for (const i of R.seq) {
            const at = Math.ceil(g.b);
            yield () => g.b >= at;
            B[i].ring(COL);
            yield 0.6;
          }
          yield 0.6;
          let k = 0;
          let bad = false;
          for (const b of B)
            b.cb = (t, inf) => {
              if (bad || ok) return;
              if (inf && inf.boom) return;
              if (t.idx === R.seq[k]) {
                t.ring(0x8fffb0);
                k++;
                g.gainQi(5);
                g.addCombo();
                if (k >= R.seq.length) ok = true;
              } else {
                t.ring(0xff4a30);
                bad = true;
                g.e.clangDull();
                g.breakCombo();
                g.stats.wrong = (g.stats.wrong || 0) + 1;
                g.hud.judge('音错了', '#ff7a5a');
              }
            };
          yield () => (g.objective('按刚才的顺序射响编钟', `第 ${r + 1} / 4 叠 · ${k} / ${R.seq.length}`), ok || bad);
          if (bad) yield 1.5;
        }
        for (const b of B) b.cb = null;
        g.hud.big('合', 'tpass', 900);
        g.e.chime();
        g.dropCoins(V(0, 2, -2), 14 + r * 6, 10);
        yield 1;
        if (R.foe) {
          g.c.level = 1;
          g.bark('', ['', '钟声惊动了林子里的东西。', '纸鸢！打落它们，风才停。', '影傀会躲准星——甩枪，别跟枪。'][r], 3600);
          yield* g.waves([R.foe], { label: '护住钟阵' });
          g.c.level = 0;
        }
      }
      yield g.talk([['', '最后一声钟响，竹林无风自开，露出一条小径。小径尽头有灯，灯下有人在煮茶。'], ['me', '大师兄。']]);
    },
  },
  // ------------------------------------------------ 1-3 林听竹 ------------------------------------------------
  {
    id: '1-3', chapter: '第一章', title: '竹林听雨', node: '林听竹', kind: '决战', env: 'bamboo', song: byId.bamboo.song, bossId: 'lin',
    verse: byId.bamboo.verse, at: [0, 0, 7], reward: 180, par: 240, boss: BOSS.lin, phase2: '风雨满楼', maxTok: 1, maxRng: 1, hpMul: 0.8, dmgMul: 0.9,
    brief: '大师兄林听竹守着第一叠谱。射落护体音珠，打他的穴位与头颈。',
    seals: [['点穴五次', (s) => (s.weak || 0) >= 5], ['受创不过七十', (s) => s.taken <= 70], ['绝杀两次', (s) => s.deathblows >= 2]],
    build(g) {
      jars(g, [[-12.5, 4], [12.5, 3], [-11, -8], [11.5, -8.5]], 6);
    },
    *run(g) {
      g.bossHide = true;
      yield 1;
      yield g.talk([
        ['lin', '茶刚好。坐。'],
        ['me', '师父死了，剑庐烧了。你坐在这里煮茶。'],
        ['lin', '……我知道。那天夜里，箭离弦的声音，我在这里都听见了。'],
        ['me', '谱子在你手上。'],
        ['lin', '在。可我不能给你——谱子合起来那天，死的就不止师父一个了。'],
        ['me', '那就得罪了，大师兄。'],
        ['lin', '还是这个脾气。也好，让我听听，你的拍子学全了没有。'],
      ]);
      g.bossHide = false;
      g.hud.banner({ chapter: '第一章', title: '竹林听雨', boss: { title: '青衫客', name: '林听竹' }, verse: byId.bamboo.verse });
      introB(g);
      g.bark('', '他身上会亮起金色穴位，稍纵即逝——打中它，架势崩得最快。', 5200);
      yield () => (g.objective('击败林听竹', g.boss.warded ? `射落音珠 ${g.boss.wards.filter((w) => w.alive).length}` : ''), g.felled);
      yield 4;
      const v = yield g.talk([
        ['lin', '……好剑法。比我强，也比师父以为的强。'],
        ['lin', '第一叠，拿去吧。听我一句：别把三叠谱子放在一起。'],
        ['me', '为什么？'],
        ['lin', '你就没想过，师父那样的人，怎么会躲不开一支箭？'],
        { once: 'lin', q: '林听竹弃了剑，等你落手。', o: [['收剑', 'spare', '他欠师父一条命，也许还有用得着的一天'], ['断剑', 'break', '毁去他的佩剑换钱：立得 200 金']] },
      ]);
      g.choose('lin', v);
      yield g.talk(v === 'spare' ? [['lin', '……多谢。真到了那一天，吹这支竹笛，我会来。']] : [['lin', '断得好。剑没了，倒像是轻了。'], ['', '你把断剑收进行囊。上好的精铁，阿笙会识货的。']]);
    },
  },
  // ------------------------------------------------ 间章 灯会 ------------------------------------------------
  {
    id: 'f', chapter: '间章', title: '上元灯会', node: '灯会', kind: '射灯', env: 'courtf', song: SONG.fair, side: true, repeat: true, calm: 2,
    verse: '花市灯如昼，赏钱当场付。', at: [0, 0, 11], reward: 0, par: 999, goldMul: 1,
    brief: '九十息内射落花灯换赏钱。金灯最贵，白灯射不得。可反复来玩。',
    pre: [
      ['sheng', '愁眉苦脸的做什么？今晚上元灯会！城隍庙射灯换赏钱，去年的头彩是我呢。'],
      ['me', '我要去雪原。'],
      ['sheng', '雪原又不会跑。去赢点钱，回来我给你弄把连弩——徒手上雪原，你当自己是熊？'],
    ],
    seals: [['八百分', (s) => (s.score || 0) >= 800], ['一千五百分', (s) => (s.score || 0) >= 1500], ['连中十五', (s) => (s.bestChain || 0) >= 15]],
    build(g) {
      for (const [x, z, c] of [[-13, 3, '灯'], [13, 3, '灯'], [-13, -9, '福'], [13, -9, '福']]) Q.banner(g, x, z, c, 0x9c2a22, 4);
      Q.table(g, -2.4, 9.3);
      Q.table(g, 2.4, 9.3);
      Q.table(g, 0, 9.3);
      for (const x of [-4, 4]) Q.crate(g, x, 9.2, 1, 0.2);
    },
    bounds(p, m) {
      p.x = clamp(p.x, -5, 5);
      p.z = clamp(p.z, 9.9, 14);
      return m;
    },
    *run(g) {
      g.fair = { t: 90, score: 0, chain: 0, live: [], next: 0 };
      const F = g.fair;
      yield 1;
      yield g.talk([['sheng', '规矩简单：红灯十分，蓝灯跑得快二十分，金灯五十。连着中，分越滚越高。'], ['sheng', '白灯是给亡人祈福的，射了要倒扣。踩着拍子射，有彩头！']]);
      for (const n of ['三', '二', '一']) {
        g.hud.big(n, 'count', 480);
        g.e.drum(g.e.T, 0.8, 0.6, g.e.sfx);
        yield 1;
      }
      g.hud.big('开', 'fight', 700);
      g.wst.ammo = g.wst.mag;
      F.on = true;
      yield () => (g.objective('射落花灯，白灯莫碰', `余 ${Math.ceil(F.t)} 息 · ${F.score} 分${F.chain > 2 ? ` · 连中 ${F.chain}` : ''}`), F.t <= 0);
      F.on = false;
      for (const q of F.live) if (q.t.alive) q.t.remove();
      g.stats.score = F.score;
      g.stats.scoreGold = Math.round(F.score / (g.replay ? 11 : 8));
      g.dropCoins(V(0, 2.4, 6), g.stats.scoreGold / g.goldMul / (g.replay ? 0.6 : 1), 40);
      g.e.chime();
      yield g.talk([['sheng', F.score >= 1500 ? '……你把我去年的头彩比下去了。这钱我付得心疼！' : F.score >= 800 ? '不赖嘛，给，赏钱！' : '手生了吧？多来两回就好，灯又不咬人。']]);
    },
    tick(g, dt) {
      const F = g.fair;
      if (!F || !F.on) return;
      F.t -= dt;
      F.next -= dt;
      const el = 90 - F.t;
      if (F.next <= 0 && F.live.length < 11) {
        F.next = Math.max(0.42, 1.15 - el * 0.009);
        const r = Math.random();
        const col = r < 0.07 + el * 0.0008 ? 'gold' : r < 0.32 ? 'blue' : r < 0.45 ? 'white' : 'red';
        const kind = col === 'blue' ? 'dash' : ['rise', 'slide', 'swing'][Math.floor(Math.random() * 3)];
        const side = Math.random() < 0.5 ? -1 : 1;
        const z = rand(-13, 1);
        const pts = { red: 10, blue: 20, gold: 50, white: -30 }[col];
        const q = { kind, side, z, x0: rand(-9, 9), y0: rand(1.4, 4.6), t0: 0, sp: rand(0.7, 1.2) * (1 + el / 130), col };
        q.t = Q.lantern(g, kind === 'rise' ? q.x0 : side * 15, kind === 'rise' ? 0.2 : q.y0, z, {
          col, s: col === 'gold' ? 0.72 : col === 'blue' ? 0.85 : 1.05,
          onHit: (t, inf) => {
            if (pts < 0) {
              F.chain = 0;
              F.score = Math.max(0, F.score + pts);
              g.hud.judge('误射！', '#ff7a5a');
              g.breakCombo();
              return;
            }
            F.chain++;
            g.stats.bestChain = Math.max(g.stats.bestChain || 0, F.chain);
            const bt = inf.shot && inf.shot.beat && inf.shot.beat !== 'miss';
            const v = Math.round(pts * (1 + Math.min(20, F.chain) * 0.05) * (bt ? 1.3 : 1));
            F.score += v;
            g.addCombo();
            g.nums.push({ p: t.pos.clone(), t: 0, s: '+' + v, c: bt ? '#ffd257' : '#fff', k: col === 'gold' ? 1.8 : 1.2 });
          },
        });
        F.live.push(q);
      }
      for (const q of F.live) {
        if (!q.t.alive) continue;
        q.t0 += dt;
        const p = q.t.pos;
        if (q.kind === 'rise') {
          p.y += dt * 0.9 * q.sp;
          p.x = q.x0 + Math.sin(q.t0 * 1.3) * 0.8;
          if (p.y > 7.5) q.t.remove(), (F.chain = q.col === 'white' ? F.chain : 0);
        } else if (q.kind === 'slide') {
          p.x -= q.side * dt * 2.6 * q.sp;
          if (p.x * q.side < -15) q.t.remove(), (F.chain = q.col === 'white' ? F.chain : 0);
        } else if (q.kind === 'dash') {
          p.x -= q.side * dt * (4.2 + 3 * Math.max(0, Math.sin(q.t0 * 3))) * q.sp;
          p.y = q.y0 + Math.sin(q.t0 * 4) * 0.5;
          if (p.x * q.side < -15) q.t.remove(), (F.chain = 0);
        } else {
          p.x = q.side * (15 - Math.min(1, q.t0 / 1.4) * 11) + Math.sin(q.t0 * 1.6) * 3.2;
          p.y = q.y0 + Math.cos(q.t0 * 3.2) * 0.4;
          if (q.t0 > 7) q.t.remove(), (F.chain = q.col === 'white' ? F.chain : 0);
        }
      }
      F.live = F.live.filter((q) => q.t.alive);
    },
    doneText: '收灯',
  },
  // ------------------------------------------------ 2-1 护镖 ------------------------------------------------
  {
    id: '2-1', chapter: '第二章', title: '风雪护镖', node: '护镖', kind: '守护', env: 'snow', song: SONG.snow,
    verse: '镖在人在。镖师们都死了，镖还在。', at: [0, 0, 5], reward: 150, par: 230, pace: 1, hpMul: 1, dmgMul: 0.9,
    brief: '守住镖车一百息，别让墨傀砸烂它。',
    pre: [
      ['sheng', '去雪原的镖队昨夜遭了劫，车还陷在山口。车上是送往雪原驿站的药——也有给萧断雪的。'],
      ['me', '给他？他病了？'],
      ['sheng', '三师弟寒毒入骨，十年了。你师父没告诉过你？'],
      ['me', '……没有。'],
    ],
    seals: [['镖车完好六成', (s) => (s.cart || 0) >= 0.6], ['碎面十五次', (s) => s.heads >= 15], ['受创不过六十', (s) => s.taken <= 60]],
    build(g) {
      g.cart = Q.cart(g, 0, 0);
      g.cart.hp = g.cart.maxHp = 260;
      for (const [x, z, s, i] of [[-8, -5, 1.4, 21], [8.5, -3, 1.3, 22], [-6.5, 8, 1.2, 23], [7, 9, 1.35, 24], [0, -11.5, 1.6, 25]]) Q.rock(g, x, z, s, i);
      Q.crate(g, 2.8, 2.2, 0.95, 0.4);
      Q.crate(g, -2.6, 2.4, 0.9, -0.3);
      g.perches = [];
      for (const [x, z] of [[-11, -9.5], [11.5, -9]]) {
        const t = Q.tower(g, x, z, 3.8, 0.5);
        g.perches.push({ x, z, y: t.h });
      }
      jars(g, [[-9.4, -6], [9.8, -3.8], [-7.6, 9], [8.2, 10], [1.8, -12.4]], 7);
      g.marks = [{ pos: V(0, 2.6, 0), label: '镖车' }];
    },
    *run(g) {
      yield 2;
      yield g.talk([['me', '车轴断了，走不了。得守到驿站的人来。'], ['', '风雪里传来整齐的脚步声，一步一拍，踩得雪地发颤。']]);
      const C = g.cart;
      g.left = 100;
      g.guard = true;
      const plan = [
        [0, [['dao', 3]]], [12, [['dao', 2], ['gong', 1]]], [26, [['dun', 1], ['dao', 2]]], [40, [['gong', 2], ['yuan', 3]]],
        [54, [['lei', 1], ['dao', 3]]], [68, [['dun', 2], ['gong', 1], ['dao', 1]]], [82, [['dao', 4], ['lei', 1], ['yuan', 2]]],
      ];
      const says = { 26: ['', '盾傀来了：射脸，或弹开它的刀再打。', 4200], 54: ['', '背火雷的那个——等它挤进人堆再打。', 4200] };
      while (g.left > 0) {
        const el = 100 - g.left;
        // 场上空了就提前出下一拨
        while (plan.length && (el >= plan[0][0] || (g.mobsAlive() === 0 && el > plan[0][0] - 9)) && g.mobsAlive() < 8) {
          const [t, l] = plan.shift();
          g.spawnGroup(l, { far: true });
          if (says[t]) g.bark(...says[t]);
          if (plan.length === 2) g.c.level = 2;
        }
        g.objective('守住镖车', `余 ${Math.ceil(g.left)} 息 · 镖车 ${Math.max(0, Math.round((C.hp / C.maxHp) * 100))}%`);
        if (C.hp <= 0) return g.failLevel('镖车毁了');
        yield 0.25;
        g.left -= 0.25 * g.c.bd;
      }
      g.guard = false;
      g.objective('清掉剩下的', '');
      yield () => (g.objective('清掉剩下的墨傀', `余 ${g.mobsAlive()}`), g.mobsAlive() === 0);
      g.stats.cart = C.hp / C.maxHp;
      g.dropCoins(V(0, 1.6, 0), 20 + Math.round(30 * g.stats.cart), 16);
      yield 2;
      yield g.talk([['', '驿丞带着人赶来，把药箱一只只扛走。最底下那只写着「断雪亲启」，字迹你认得——是师父的。'], ['me', '师父……一直在给他送药？']]);
    },
    onHitTarget(g, mob, dmg) {
      const C = g.cart;
      C.hp -= dmg * 0.42;
      C.shake = 1;
      g.fx.sparks(V(C.pos.x, 1, C.pos.z), 6, 0xc89860, 3);
      g.sfxAt(C.pos, (e, d) => (e.block(e.T, 0.5, 0.6, d), e.nz(e.T, 'lowpass', 700, 0.8, 0.5, 0.1, d)));
      if (g.now > (g.cartT || 0)) {
        g.cartT = g.now + 6;
        g.bark('', '镖车在挨打！', 1800);
      }
    },
    // 近战傀一半冲车一半冲人
    target(g, m) {
      return g.guard && !m.def.range && !m.def.fly && m.uid % 5 < 3 ? g.cart.pos : null;
    },
  },
  // ------------------------------------------------ 2-2 烽火 ------------------------------------------------
  {
    id: '2-2', chapter: '第二章', title: '烽火传书', node: '烽火', kind: '夺点', env: 'snow', song: SONG.fire,
    verse: '三堆火，一堆比一堆难点。', at: [0, 0, 11], reward: 170, par: 250, hpMul: 1, dmgMul: 0.85, maxRng: 2, tier: 2,
    brief: '在箭楼的冷箭下点燃三座烽火台。站进火圈才能点火。',
    pre: [
      ['sheng', '驿丞说，要上断刀崖，得先点起山口三座烽火——那是萧断雪跟人约的暗号，见火才下吊桥。'],
      ['me', '有人守着？'],
      ['sheng', '箭楼上全是弓傀。这回你得学会：先抬头，再低头。'],
    ],
    seals: [['返矢或斩矢五次', (s) => s.reflects >= 5 || s.parries >= 8], ['碎面十五次', (s) => s.heads >= 15], ['四分钟内', (s) => s.time <= 240]],
    build(g) {
      g.perches = [];
      for (const [x, z, h] of [[-12.5, -3, 4.4], [12.5, -5, 4.8], [0, -14, 5.2], [-9, 11.5, 4]]) {
        const t = Q.tower(g, x, z, h, Math.atan2(-x, -z));
        g.perches.push({ x, z, y: t.h });
      }
      g.beacons = [Q.beacon(g, -7.5, 3.5), Q.beacon(g, 8, 1.5), Q.beacon(g, 0, -8)];
      for (const [x, z, s, i] of [[-3.8, 5, 1.3, 31], [4.5, 4.4, 1.35, 32], [-5, -3.5, 1.5, 33], [5.2, -5.4, 1.4, 34], [10.8, 8, 1.2, 35], [-11.5, 6.5, 1.2, 36]]) Q.rock(g, x, z, s, i);
      Q.crate(g, 0.2, 0.4, 1.1, 0.3);
      Q.crate(g, 1.3, 0.2, 0.8, 0.9);
      jars(g, [[-12, 8], [12, 9], [6.6, -6.4], [-6.4, -4.6]], 8);
    },
    *run(g) {
      yield 3;
      g.bark('你', '箭楼上有人。先打掉弓手，不然站不住。', 4200);
      const W = [
        [[['gong', 2], ['dao', 2]], [['dao', 3], ['yuan', 2]], [['dao', 3]]],
        [[['gong', 3], ['dun', 1]], [['dao', 4]], [['gong', 2], ['lei', 1]], [['dun', 1], ['dao', 2]]],
        [[['gong', 3], ['dun', 1], ['dao', 2]], [['lei', 1], ['dao', 3]], [['jiang', 1], ['gong', 1]]],
      ];
      for (let i = 0; i < 3; i++) {
        const T = g.beacons[i];
        g.marks = [{ pos: V(T.pos.x, 2.1, T.pos.z), label: '烽火台' }];
        g.c.level = i === 2 ? 2 : 1;
        const q = W[i].slice();
        g.spawnGroup(q.shift());
        let t0 = g.b;
        while (T.p < 1) {
          const P = g.p.pos;
          const inn = Math.hypot(P.x - T.pos.x, P.z - T.pos.z) < T.R;
          if (inn && !g.p.dead) T.p = Math.min(1, T.p + (0.25 * g.c.bd) / 14);
          if (q.length && (g.mobsAlive() <= 2 || (g.b - t0 > 26 && g.mobsAlive() < 5))) {
            t0 = g.b;
            g.spawnGroup(q.shift());
          }
          g.objective(inn ? '点火中——撑住！' : '站进火圈点燃烽火', `烽火 ${i} / 3 · ${Math.round(T.p * 100)}%`);
          yield 0.25;
        }
        T.lit = true;
        g.hud.big('燃', 'tpass', 1000);
        g.e.drum(g.e.T, 1, 0.5, g.e.sfx);
        g.fx.shock(V(T.pos.x, 0.1, T.pos.z), 0xffa040, 6, 0.8);
        g.p.hp = Math.min(g.p.maxHp, g.p.hp + 30); // 火暖回气
        g.dropCoins(V(T.pos.x, 2, T.pos.z), 14 + i * 6, 10);
        for (const w of q) if (g.mobsAlive() < 6) g.spawnGroup(w);
        yield 2;
      }
      g.marks = [];
      yield () => (g.objective('清掉剩下的墨傀', `余 ${g.mobsAlive()}`), g.mobsAlive() === 0);
      yield 2;
      yield g.talk([['', '三道火光映红山口。对岸的吊桥缓缓放下，桥那头站着一个扛刀的人。'], ['xiao', '上来。风大，别让我等。']]);
    },
  },
  // ------------------------------------------------ 2-3 萧断雪 ------------------------------------------------
  {
    id: '2-3', chapter: '第二章', title: '雪夜断刀', node: '萧断雪', kind: '决战', env: 'snow', song: byId.snow.song, bossId: 'xiao',
    verse: byId.snow.verse, at: [0, 0, 7], reward: 220, par: 260, boss: BOSS.xiao, phase2: '断雪无痕', maxTok: 1, maxRng: 1, dmgMul: 0.95,
    brief: '断刀客萧断雪。冰魄悬得更高更散，抬头射落它们。',
    seals: [['点穴五次', (s) => (s.weak || 0) >= 5], ['受创不过八十', (s) => s.taken <= 80], ['绝杀两次', (s) => s.deathblows >= 2]],
    build(g) {
      jars(g, [[-12.5, 4], [12.5, 3], [-11, -8], [11.5, -8.5]], 7);
    },
    *run(g) {
      g.bossHide = true;
      yield 1;
      yield g.talk([
        ['xiao', '药收到了。那老东西倒还记得。'],
        ['me', '师父已经死了。'],
        ['xiao', '死？哈哈哈……咳……你亲眼看见他断气了？'],
        ['me', '……你什么意思。'],
        ['xiao', '我这一身寒毒，是十年前替他试谱试出来的。《剑律》不是剑谱——那是拿活人当弦的琴谱。'],
        ['xiao', '第二叠我烧过三回，烧不掉。你要拿，就用刀来拿。赢了我，你自己看着办。'],
      ]);
      g.bossHide = false;
      g.hud.banner({ chapter: '第二章', title: '雪夜断刀', boss: { title: '断刀客', name: '萧断雪' }, verse: byId.snow.verse });
      introB(g);
      yield () => (g.objective('击败萧断雪', g.boss.warded ? `射落冰魄 ${g.boss.wards.filter((w) => w.alive).length}` : ''), g.felled);
      yield 4;
      const v = yield g.talk([
        ['xiao', '痛快……十年没打得这么痛快了。'],
        ['xiao', '谱子在刀鞘里。小师弟，去问问柳无弦——那天夜里，是谁教她射的那一箭。'],
        ['me', '黑羽箭……是师姐？'],
        { once: 'xiao', q: '萧断雪把断刀插在雪里。', o: [['收剑', 'spare', '寒毒缠身的人，不该死在雪里'], ['断刀', 'break', '取走刀上百炼钢：立得 200 金']] },
      ]);
      g.choose('xiao', v);
      yield g.talk(v === 'spare' ? [['xiao', '欠你一刀。要用的时候，喊一声。']] : [['xiao', '拿去！反正也砍不动那老东西了。']]);
    },
  },
  // ------------------------------------------------ 3-1 渡湖 ------------------------------------------------
  {
    id: '3-1', chapter: '第三章', title: '踏月渡湖', node: '渡湖', kind: '轻功', env: 'moon', song: SONG.lake, calm: 1, water: true,
    verse: '湖心有琴声，岸边没有船。', at: [9.2, -0.4, 56.9], face: 0.62, reward: 170, par: 150, hpMul: 0.9, dmgMul: 0.7, maxRng: 2, lead: 0.15, arrowSpeed: 21,
    brief: '踩着木桩、荷叶与小舟渡过月湖，沿途射落残音。空中可再踏一步。',
    pre: [
      ['sheng', '柳无弦住在湖心水榭，三年没人见她出来过。每到月圆，她弹一夜琴，湖边的人就做一夜噩梦。'],
      ['me', '船呢？'],
      ['sheng', '琴声一起，船都自己沉了。你不是会轻功嘛——空中还能再踏一步的那种。'],
      ['me', '……谁跟你说我会的。'],
    ],
    seals: [['残音拾满十二', (s) => (s.shards || 0) >= 12], ['落水不过两次', (s) => (s.falls || 0) <= 2], ['两分半内', (s) => s.time <= 150]],
    ground(x, z) {
      let h = -Infinity;
      for (const [ix, iz, r, y] of ISLES) {
        const d = Math.hypot(x - ix, z - iz);
        if (d < r) h = Math.max(h, y - Math.max(0, (d / r - 0.72) / 0.28) * 0.24);
      }
      if (Math.hypot(x, z) < 17.1) h = Math.max(h, 0);
      if (Math.abs(x) < 1.3 && z < -16 && z > -45) h = Math.max(h, 0);
      return h;
    },
    bounds() {},
    build(g) {
      const pd = Q.pad;
      // 起点岛 (10,62) → 石桩 → 莲叶 → 平台 A
      const path = [
        ['post', 7, 53.5], ['post', 3.6, 50.6], ['post', -0.4, 48.4], ['post', -4.6, 47.4],
        ['lotus', -8.2, 45.6], ['lotus', -11.4, 43], ['lotus', -13.6, 39.4], ['deck', -16.4, 35.4],
        ['boat', -20.5, 30.6, { mx: 2.4, spd: 0.7, ry: 1.2 }], ['post', -25.4, 27.2], ['boat', -29, 22.4, { mz: 2.2, spd: 0.8 }], ['lotus', -31.6, 17], ['lotus', -30.4, 13.2], ['deck', -31.6, 8.6],
        ['post', -34, 3.6, { r: 0.6 }], ['post', -31.4, 0.2, { r: 0.6, top: 0.5 }], ['post', -34.6, -3.4, { r: 0.6, top: 0.95 }], ['post', -32.2, -7.2, { r: 0.6, top: 0.6 }], ['lotus', -34.6, -11.4], ['lotus', -37, -15],
      ];
      for (const [k, x, z, o] of path) pd(g, x, z, k, { ...(o || {}), flower: Math.random() < 0.6 });
      // 大岛 (-40,-28) → 湖心亭 (0,-48)
      for (const [k, x, z, o] of [['post', -29.4, -33], ['boat', -24.6, -35.6, { mx: 2.4, spd: 0.75, ry: 1.3 }], ['lotus', -19.4, -38], ['lotus', -15.6, -40.4], ['post', -11.8, -42.8, { top: 0.4 }], ['post', -8.6, -45.2, { top: 0.2 }]]) pd(g, x, z, k, o || {});
      // 两座岛上的楼阁：台基能站，墙挡人
      for (const [x, z, r, ry] of [[10, 62, 3.6, 2.8], [-40, -28, 4.42, 0.4]]) {
        const h = r * Math.SQRT1_2;
        g.solids.push({ k: 'box', x, z, hx: h * 1.35, hz: h * 1.35, ry, y0: -1, y1: 0.1, stand: true }, { k: 'box', x, z, hx: h, hz: h, ry, y0: 0.1, y1: 6 });
      }
      const S = [[3.6, 2, 50.6], [-4.6, 2.2, 47.4], [-11.4, 1.6, 43], [-19, 4.4, 37], [-25.4, 1.8, 27.2], [-35, 4.6, 20], [-31, 1.7, 15], [-31.4, 2.3, 0.2], [-28, 5, -6], [-37, 1.6, -15], [-47, 1.9, -31.6], [-19.4, 1.8, -38], [-13, 4.6, -46], [-8.6, 2, -45.2]];
      S.forEach(([x, y, z], i) =>
        Q.shard(g, x, y, z, i, () => {
          g.stats.shards = (g.stats.shards || 0) + 1;
          g.addGold(3);
          g.gainQi(8);
          g.hud.judge(`残音 ${g.stats.shards}`, '#8ff0e0');
        }),
      );
      jars(g, [[15, 60, -0.4], [-45, -23, -0.4], [-37, -34.5, -0.4], [-47, -29.5, -0.4]], 8);
      g.goal = Q.marker(g, -16.4, 35.4, 0x8fe8ff, -0.4);
    },
    *run(g) {
      yield 1.5;
      yield g.talk([['', '湖面如镜，月亮碎在荷叶之间。远处水榭里传来琴声，一声一声，像在数人的心跳。'], ['me', '石桩稳，荷叶撑不过两步，小舟会漂。看准了再跳——【空格】起跳，空中再按一次踏空。']]);
      const stops = [
        { p: [-16.4, 35.4], t: '踏桩过湖', foe: [['yuan', 2]] },
        { p: [-31.6, 8.6], t: '小心漂舟与沉叶', foe: [['yuan', 3]] },
        { p: [-38.5, -20.4], t: '登上大岛', isle: 1 },
        { p: [0, -48], t: '去往湖心亭' },
      ];
      for (let i = 0; i < stops.length; i++) {
        const s = stops[i];
        const y = i === 3 ? 0.24 : -0.4;
        g.goal.move(s.p[0], s.p[1], y);
        g.marks = [{ pos: V(s.p[0], 1.6, s.p[1]), label: '落脚处', col: '#9fe8ff' }];
        const R = i === 2 ? 3 : i === 3 ? 4.5 : 2;
        yield () => (g.objective(s.t, `残音 ${g.stats.shards || 0} / 14 · ${fmtT((performance.now() - g.stats.t0) / 1000)}`), g.p.ground && Math.hypot(g.p.pos.x - s.p[0], g.p.pos.z - s.p[1]) < R);
        if (i === 3) break;
        g.checkpoint.set(s.p[0], g.p.pos.y + 0.05, s.p[1]);
        g.hud.judge('落定', '#9fe8ff');
        g.e.chime();
        if (s.foe) {
          g.bark('', i ? '纸鸢又来了，先打落再走。' : '纸鸢扑过来了——站稳了，抬手就打。', 3200);
          g.kiteAt = V(s.p[0], 0, s.p[1]);
          g.spawnGroup(s.foe, { at: [[s.p[0] - 6, s.p[1] - 6], [s.p[0] + 6, s.p[1] - 7], [s.p[0], s.p[1] - 9]] });
          yield () => (g.objective('打落纸鸢', `余 ${g.mobsAlive()}`), g.mobsAlive() === 0);
        }
        if (s.isle) {
          g.c.level = 2;
          yield* g.waves([{ g: [['dao', 2], ['gong', 2]], o: { at: [[-44, -34], [-35, -33], [-47, -27], [-32.8, -26]] } }, { g: [['ying', 1], ['dao', 2]], o: { at: [[-46.5, -31], [-33.4, -24.5], [-47, -26]] } }], { label: '夺下大岛' });
          g.c.level = 1;
        }
      }
      g.goal.show(false);
      g.marks = [];
    },
    doneText: '渡湖',
  },
  // ------------------------------------------------ 3-2 夜探 ------------------------------------------------
  {
    id: '3-2', chapter: '第三章', title: '夜探水榭', node: '夜探', kind: '潜行', env: 'moon', song: SONG.sneak, calm: 0, big: true,
    verse: '提灯的不是人，是谱子。', at: [0, 0, 14.6], reward: 180, par: 220, hpMul: 1, dmgMul: 1, tier: 2, maxTok: 2,
    brief: '躲开灯光，背后一击毙敌，偷走三页残谱。惊动守卫也能打，但赏金减半。',
    pre: [
      ['me', '她在水榭正厅。三页残谱分开藏着，守夜的墨傀提着灯。'],
      ['sheng', '硬闯？'],
      ['me', '先摸进去。按住【C】蹲行，脚步轻；灯光照不到的地方，它们就是瞎子。'],
      ['sheng', '背后来一下，或者一刀中头，它连叫都叫不出来。小心点。'],
    ],
    seals: [['从未惊动', (s) => s.alarms === 0], ['暗杀四名', (s) => (s.silent || 0) >= 4], ['受创不过三十', (s) => s.taken <= 30]],
    build(g) {
      const sc = [[-6, 9, 0.2, 3.4], [6, 9.4, -0.2, 3.4], [0, 5.8, 0, 3.2], [-9.6, 2, 1.4, 3.4], [9.6, 2, -1.4, 3.4], [-4, -0.6, 0.5, 3.4], [4.4, -0.8, -0.5, 3.4], [-10, -7, 0.8, 3.4], [10, -7.4, -0.8, 3.4], [0, -5.6, 0, 3.6], [-4.6, -10.6, 1.2, 3], [5, -10.4, -1.2, 3]];
      for (const [x, z, r, w] of sc) Q.screen(g, x, z, r, w);
      for (const [x, z] of [[-12, 6], [12, 6], [-2, -13], [12.5, -2]]) Q.crate(g, x, z, 1.15, 0.4);
      g.scrolls = [[-12.4, -3.6], [12.4, -9.6 + 1], [0, -13.6]].map(([x, z]) => {
        Q.table(g, x, z);
        return Q.scroll(g, x, 1.15, z);
      });
      jars(g, [[-13, 7.4], [13.2, 7], [-13.6, -5], [13.6, -3.4]], 8);
      const R = [
        [[-3, 7.4], [3.4, 7.4], [3.4, 2.4], [-3, 2.4]],
        [[-12, -1], [-7, 5.2], [-12.5, 3.6]],
        [[12.4, -5], [7.2, 4.6], [12.6, 4]],
        [[-7, -3.4], [-7.2, -12], [-11, -10]],
        [[7.4, -3.6], [7.6, -12], [11.4, -9.8]],
        [[-2.6, -8.4], [2.6, -8.4], [2.4, -11.6], [-2.4, -11.6]],
      ];
      g.patrols = R;
    },
    *run(g) {
      for (const r of g.patrols) g.addMob('dao', r[0][0], r[0][1], { pat: r, instant: true, hp: 0.9 });
      for (const m of g.mobs) {
        m.sus = 0;
        m.lamp = Q.glow(0xffd080, 1.5, 0.75);
        g.scene.add(m.lamp);
        m.cone = Q.visionCone(g, 7.6, 0.55);
      }
      g.sneaking = true;
      yield 1;
      g.bark('你', '灯光之外，屏风之后。看准它转身再动。', 4200);
      let n = 0;
      for (;;) {
        g.marks = g.scrolls.filter((s) => !s.got).map((s) => ({ pos: V(s.pos.x, 1.7, s.pos.z), label: '残谱' }));
        yield () => {
          g.objective(g.alarmed ? '被发现了！夺下残谱' : '借屏风掩护，盗取残谱', `残谱 ${n} / 3${g.stats.alarms ? '' : ' · 未惊动'}`);
          const P = g.p.pos;
          for (const s of g.scrolls)
            if (!s.got && Math.hypot(P.x - s.pos.x, P.z - s.pos.z) < 1.5) {
              s.got = true;
              s.take();
              n++;
              g.e.chime();
              g.hud.judge(`残谱 ${n}`, '#ffd88a');
              g.dropCoins(V(s.pos.x, 1.2, s.pos.z), 12);
              return true;
            }
          return false;
        };
        if (n >= 3) break;
      }
      g.sneaking = false;
      const clean = g.stats.alarms === 0;
      if (clean) {
        g.hud.big('无影', 'tpass', 1100);
        g.dropCoins(V(g.p.pos.x, 2, g.p.pos.z), 60, 24);
      }
      for (const m of g.mobs) if (m.alive) g.wake(m, true);
      g.marks = [];
      g.c.level = 2;
      g.bark('柳无弦', '小师弟，拿了我的东西，不打声招呼就走？', 4200);
      yield 2;
      yield* g.waves(clean ? [[['ying', 2], ['yuan', 2]]] : [[['ying', 2], ['yuan', 2]], [['ying', 1], ['dao', 3], ['gong', 1]]], { label: '杀出水榭' });
    },
    tick(g) {
      for (const m of g.mobs) {
        if (!m.lamp) continue;
        const v = m.alive && m.alert < 1;
        m.lamp.visible = m.cone.visible = v;
        if (!v) continue;
        const s = Math.sin(m.yaw);
        const c = Math.cos(m.yaw);
        m.lamp.position.set(m.pos.x + s * 0.5 + c * 0.3, m.pos.y + 0.95, m.pos.z + c * 0.5 - s * 0.3);
        m.cone.position.set(m.pos.x, 0.07, m.pos.z);
        m.cone.rotation.y = m.yaw;
        m.cone.material.color.set(m.sus > 0.02 ? 0xff6a30 : 0xffd070);
        m.cone.material.opacity = 0.17 + 0.3 * m.sus;
      }
    },
  },
  // ------------------------------------------------ 3-3 柳无弦 ------------------------------------------------
  {
    id: '3-3', chapter: '第三章', title: '月下琴魔', node: '柳无弦', kind: '决战', env: 'moon', song: byId.moon.song, bossId: 'liu',
    verse: byId.moon.verse, at: [0, 0, 7], reward: 260, par: 280, boss: BOSS.liu, phase2: '天魔琴音', maxTok: 1, maxRng: 1, dmgMul: 0.95, hpMul: 1.05,
    brief: '琴魔柳无弦善远攻、会移形。护体弦珠忽正忽逆，跟稳了再放。',
    seals: [['点穴六次', (s) => (s.weak || 0) >= 6], ['受创不过九十', (s) => s.taken <= 90], ['绝杀两次', (s) => s.deathblows >= 2]],
    build(g) {
      jars(g, [[-13, 4], [13, 3], [-11.5, -8.5], [12, -8]], 8);
    },
    *run(g) {
      g.bossHide = true;
      yield 1;
      yield g.talk([
        ['liu', '三页谱子都让你拿走了，还来做什么？'],
        ['me', '问你一件事。黑羽箭，是不是你射的。'],
        ['liu', '是。'],
        ['me', '……为什么。'],
        ['liu', '因为他让我射。他说，要让最后一个徒弟恨我们三个，恨到肯替他把谱子一份一份收齐。'],
        ['liu', '小师弟，你这一路杀过来，踩的每一拍——都是他写好的谱。'],
        ['me', '我不信。'],
        ['liu', '那就打。打完了，自己回剑庐去看。'],
      ]);
      g.bossHide = false;
      g.hud.banner({ chapter: '第三章', title: '月下琴魔', boss: { title: '琴魔', name: '柳无弦' }, verse: byId.moon.verse });
      introB(g);
      yield () => (g.objective('击败柳无弦', g.boss.warded ? `射落弦珠 ${g.boss.wards.filter((w) => w.alive).length}` : ''), g.felled);
      yield 4;
      const v = yield g.talk([
        ['liu', '弦断了……好清净。原来没有琴声的夜里，是能睡着的。'],
        ['liu', '三叠都在你手里了。它自己会响的，你听——'],
        ['', '你怀里的谱子无人翻动，却一页一页哗哗作响。远处天边，墨色从听剑庐的方向漫上来。'],
        { once: 'liu', q: '柳无弦闭着眼，怀里抱着断弦的琴。', o: [['收剑', 'spare', '她也不过是谱子上的一根弦'], ['断琴', 'break', '取走琴上七枚玉徽：立得 200 金']] },
      ]);
      g.choose('liu', v);
      yield g.talk(v === 'spare' ? [['liu', '傻孩子。……等我把弦续上，就去寻你。']] : [['liu', '也好。这样，它就再也弹不出那支曲子了。']]);
    },
  },
  // ------------------------------------------------ 4-1 墨潮 ------------------------------------------------
  {
    id: '4-1', chapter: '终章', title: '墨潮', node: '墨潮', kind: '剿敌', env: 'courtn', song: SONG.tide, tier: 3,
    verse: '剑庐还是那座剑庐，雨也还是那场雨。', at: [0, 0, 12], reward: 260, par: 300, hpMul: 1.15, pace: 0.85, maxTok: 2, maxRng: 2,
    brief: '听剑庐已成墨傀之海。杀到正堂前。',
    pre: [
      ['sheng', '镇上的人都在往外跑。说听剑庐那边，天上在下墨。'],
      ['me', '阿笙，你也走。'],
      ['sheng', '客栈我守着。你总得有个地方回来喝酒吧？'],
      ['sheng', '……喂。不管那人是不是你师父，别手软，也别死。'],
    ],
    seals: [['碎面二十五次', (s) => s.heads >= 25], ['五连斩', (s) => (s.bestStreak || 0) >= 5], ['受创不过九十', (s) => s.taken <= 90]],
    build(g) {
      for (const [x, z] of [[-7, 3], [7, 2], [-4, -5], [4.4, -5.4]]) Q.crate(g, x, z, 1.25, rand(0, 1.5));
      Q.crate(g, -6, 4, 0.9, 0.6);
      Q.crate(g, 5.8, 1.3, 0.85, 0.2);
      Q.screen(g, -10.5, -2, 1.2, 3.2);
      Q.screen(g, 10.5, -2.4, -1.2, 3.2);
      g.perches = [];
      for (const [x, z] of [[-12, -11], [12, -11]]) {
        const t = Q.tower(g, x, z, 4, 0);
        g.perches.push({ x, z, y: t.h });
      }
      jars(g, [[-13, 8], [13, 8.4], [-13.5, -5], [13.4, -5.4], [0, -13]], 9);
    },
    *run(g) {
      yield 3;
      g.bark('你', '练功的木桩、挂灯的老槐……全是墨。', 3800);
      yield* g.waves([
        [['dao', 4], ['gong', 2]],
        { g: [['dun', 2], ['dao', 2], ['yuan', 3]] },
        { g: [['lei', 2], ['dao', 4], ['gong', 1]], say: ['', '人堆里有火雷。', 2600] },
        { g: [['ying', 3], ['gong', 2]] },
        { g: [['jiang', 1], ['dao', 3], ['yuan', 2]], say: ['', '正堂的门开了，走出来一个高大的影子。', 4200] },
        { g: [['jiang', 2], ['gong', 2], ['lei', 1]], say: ['', '最后一拨！', 2400] },
      ]);
      yield 2;
      yield g.talk([['', '最后一张面具落地。正堂里亮起一盏灯，有人在抚琴，弹的是你入门那天听的第一支曲子。'], ['gu', '进来吧。鞋上的泥，在门口蹭一蹭。']]);
    },
  },
  // ------------------------------------------------ 4-2 顾长歌 ------------------------------------------------
  {
    id: '4-2', chapter: '终章', title: '剑律', node: '顾长歌', kind: '决战', env: 'courtn', song: SONG.gu, bossId: 'gu', tier: 3,
    verse: '一生只写一支曲子，曲终要用人来填。', at: [0, 0, 8], reward: 400, par: 330, boss: BOSS.gu, phase2: '天魔音', maxTok: 1, maxRng: 1, hpMul: 1.05, dmgMul: 1,
    brief: '最后一课。',
    seals: [['点穴八次', (s) => (s.weak || 0) >= 8], ['受创不过一百', (s) => s.taken <= 100], ['绝杀三次', (s) => s.deathblows >= 3]],
    build(g) {
      jars(g, [[-13, 8], [13, 8], [-13.4, -6], [13.4, -6]], 8);
    },
    *run(g) {
      g.bossHide = true;
      yield 1;
      yield g.talk([
        ['gu', '瘦了。阿笙的饭不好吃？'],
        ['me', '……师父。'],
        ['gu', '三叠谱子，一叠不少。你比他们三个都强，我没看错。'],
        ['me', '大师兄不敢说，二师兄笑我，师姐替你背了这个名。你写的到底是什么曲子？'],
        ['gu', '一支能让死人站起来的曲子。你见过的墨傀，只是它的头一个音。'],
        ['gu', '还差最后一叠。剑客的心跳，要在恨到极处、又下不去手的那一刻，才合得上拍。'],
        ['me', '所以你教我听拍，教了十年。'],
        ['gu', '所以我教了你十年。拔剑吧——让为师听听，这曲子完整的样子。'],
      ]);
      g.bossHide = false;
      g.hud.banner({ chapter: '终章', title: '剑律', boss: { title: '听剑庐主', name: '顾长歌' }, verse: '一生只写一支曲子' });
      introB(g);
      const ch = g.save.choice || {};
      const HELP = [
        ['lin', 0.62, '林听竹', '笛声响了。小师弟，左边交给我！', -9, 4],
        ['xiao', 0.42, '萧断雪', '老东西！十年的账，今天一起算！', 9, 4],
        ['liu', 0.22, '柳无弦', '弦，我续上了。这一曲，换我们来弹。', 0, 11],
      ];
      for (const [k, at, name, say, x, z] of HELP) {
        yield () => (g.objective('击败顾长歌', g.boss.warded ? `射落音珠 ${g.boss.wards.filter((w) => w.alive).length}` : ''), g.felled || g.boss.hp / g.boss.maxHp <= at);
        if (g.felled) break;
        if (ch[k] !== 'spare') continue;
        yield () => g.felled || !g.boss.invuln;
        if (g.felled) break;
        g.addAlly({ ...CAST[k].style }, x, z);
        g.bark(name, say, 4800);
        g.hud.big('助阵', 'phase2', 1200);
        g.assist(k);
        yield 3;
      }
      yield () => (g.objective('击败顾长歌', g.boss.warded ? `射落音珠 ${g.boss.wards.filter((w) => w.alive).length}` : ''), g.felled);
      yield 5;
      const v = yield g.talk([
        ['gu', '……最后一下，你慢了半拍。'],
        ['me', '是我故意的。'],
        ['gu', '哈……好。原来这一拍，该是这样填的。'],
        ['', '他的手从琴上滑落。雨停了，满院的墨色一点点褪成水。三叠残谱在你手里发着烫。'],
        { q: '《剑律》还在你手里。', o: [['焚谱', 'burn', '一把火烧干净，这支曲子到此为止'], ['续谱', 'keep', '改掉最后一叠，留给后来听雨的人']] },
      ]);
      g.save.end = v;
      const n = ['lin', 'xiao', 'liu'].filter((k) => ch[k] === 'spare').length;
      const L =
        v === 'burn'
          ? [['', '谱子烧得很慢，每一页都要响一声才肯化灰。最后一页烧完，天亮了。'], ['', '江湖上再没有人听过那支曲子。只是有时下雨，客栈的伙计会看见你用筷子轻轻敲着碗沿。']]
          : [['', '你坐在废墟里，把最后一叠改了七遍。改到第七遍，曲子里再没有一声哭。'], ['', '后来听剑庐重新有了灯。新来的弟子问，剑律是什么。你说：先听雨。']];
      if (n === 3) L.push(['', '那年除夕，听雨客栈坐满了一桌。林听竹煮茶，萧断雪抢肉，柳无弦弹琴，阿笙骂骂咧咧地收碗。'], ['sheng', '下回来，记得自己带酒！']);
      else if (n > 0) L.push(['', '那年除夕，客栈的门被敲响了。来的人不多，但碗筷够了。'], ['sheng', '愣着干嘛？坐啊，菜要凉了。']);
      else L.push(['', '那年除夕，你一个人坐在客栈窗边。阿笙多摆了四副碗筷，什么也没说。'], ['sheng', '……喝酒。']);
      L.push(['', '—— 剑律 · 终 ——'], ['', '「墨潮无尽」已开启：在江湖图上可反复挑战，看看你能撑过几波。']);
      yield g.talk(L);
    },
    doneText: '曲终',
  },
  // ------------------------------------------------ 无尽 ------------------------------------------------
  {
    id: 'inf', chapter: '余韵', title: '墨潮无尽', node: '无尽', kind: '无尽', env: 'snow', song: SONG.tide, side: true, repeat: true, tier: 3,
    verse: '谱子没了，拍子还在。', at: [0, 0, 6], reward: 0, par: 9999, hpMul: 1, pace: 0.9, maxTok: 2, maxRng: 2,
    brief: '一波强过一波，倒下为止。每五波回一壶酒。金钱照拿。',
    seals: [['撑过五波', (s) => (s.waves || 0) >= 5], ['撑过十波', (s) => (s.waves || 0) >= 10], ['撑过十五波', (s) => (s.waves || 0) >= 15]],
    build(g) {
      for (const [x, z, s, i] of [[-7, -4, 1.5, 51], [7.5, -2, 1.4, 52], [-5, 7, 1.3, 53], [6, 8, 1.35, 54], [0, -10, 1.6, 55]]) Q.rock(g, x, z, s, i);
      g.perches = [];
      for (const [x, z] of [[-12, -8], [12.4, -7], [0, 14.4]]) {
        const t = Q.tower(g, x, z, 4.2, 0.4);
        g.perches.push({ x, z, y: t.h });
      }
    },
    *run(g) {
      yield 3;
      const cost = { dao: 1, gong: 1.4, yuan: 0.8, dun: 1.8, lei: 1.8, ying: 2.2, jiang: 5 };
      const from = { dao: 1, gong: 1, yuan: 2, dun: 3, lei: 4, ying: 5, jiang: 6 };
      for (let n = 1; ; n++) {
        let bud = 3 + n * 1.35;
        const l = {};
        let c = 0;
        while (bud > 0.7 && c < 11) {
          const pool = Object.keys(cost).filter((k) => from[k] <= n && cost[k] <= bud + 0.4 && !(k === 'jiang' && (l.jiang || 0) >= Math.floor(n / 5)));
          if (!pool.length) break;
          const k = pool[Math.floor(Math.random() * pool.length)];
          l[k] = (l[k] || 0) + 1;
          bud -= cost[k];
          c++;
        }
        g.lv2 = n;
        g.lv.hpMul = 1 + n * 0.05;
        g.lv.dmgMul = 0.85 + n * 0.03;
        g.c.level = n > 3 ? 2 : 1;
        g.hud.big(`第 ${n} 波`, 'wave', 1100);
        g.spawnGroup(Object.entries(l));
        yield () => (g.objective(`墨潮 · 第 ${n} 波`, `余 ${g.mobsAlive()}`), g.mobsAlive() === 0);
        g.stats.waves = n;
        g.dropCoins(V(g.p.pos.x, 2.2, g.p.pos.z), 6 + n * 2, 12);
        if (n % 5 === 0) {
          g.p.gourds = Math.min(g.maxGourds, g.p.gourds + 1);
          g.p.hp = Math.min(g.p.maxHp, g.p.hp + 30);
          g.hud.judge('添酒一壶', '#9fe0a0');
        }
        yield 3;
      }
    },
  },
];
const ISLES = [[10, 62, 7, -0.4], [-40, -28, 9, -0.4], [42, -22, 6, -0.4], [0, -48, 6.5, -0.4], [0, -48, 3.4, 0.24]];

export const levelById = (id) => LEVELS.find((l) => l.id === id);
export const MAIN = LEVELS.filter((l) => !l.side).map((l) => l.id);
export const KIND_COL = { 教学: '#4f7a62', 剿敌: '#7d2a24', 解谜: '#2c5a6a', 决战: '#b8322a', 射灯: '#b8862c', 守护: '#4a5a7a', 夺点: '#8a4a1c', 轻功: '#2c7a78', 潜行: '#4a3a6a', 无尽: '#17130f' };

// 某关是否可进
export function unlocked(cp, id) {
  const l = levelById(id);
  if (!l) return false;
  if (id === 'inf') return !!cp.done['4-2'];
  if (id === 'f') return !!cp.done['1-3'];
  const i = MAIN.indexOf(id);
  return i === 0 || !!cp.done[MAIN[i - 1]];
}
export const nextId = (cp) => MAIN.find((id) => !cp.done[id]) || null;

// 新存档
export const newCamp = () => ({ v: 1, gold: 0, owned: ['jian', 'feidao'], load: { m: 'jian', a: 'feidao', b: null }, lv: {}, up: {}, done: {}, choice: {}, end: null, seen: {}, met: {}, endless: 0, spent: 0, fair: 0 });
export function fixCamp(c) {
  const n = newCamp();
  if (!c || typeof c !== 'object') return n;
  const o = Object.assign(n, c);
  if (!Array.isArray(o.owned)) o.owned = ['jian', 'feidao'];
  for (const k of ['lv', 'up', 'done', 'choice', 'seen', 'met']) if (!o[k] || typeof o[k] !== 'object') o[k] = {};
  if (!o.load || !o.owned.includes(o.load.m)) o.load = { m: 'jian', a: 'feidao', b: null };
  for (const k of ['a', 'b']) if (o.load[k] && !o.owned.includes(o.load[k])) o.load[k] = null;
  if (!o.load.a) o.load.a = 'feidao';
  o.gold = Math.max(0, Math.round(+o.gold || 0));
  return o;
}
