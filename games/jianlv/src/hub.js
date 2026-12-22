import * as THREE from 'three';
import { WEAPONS, WEAPON_ORDER, FORGE_COST, forgeMul, forgeMag, weaponShowcase } from './arsenal.js';
import { LEVELS, MAIN, CAST, UPS, KIND_COL, levelById, unlocked, nextId } from './campaign.js';
import { buildHumanoid, POSES, applyPose } from './models.js';
import { buildMob, MOBS } from './mobs.js';
import { DIFFS } from './data.js';
import { disposeScene } from './world.js';

// =====================================================================
//  听雨客栈（局外）：江湖图、兵器铺、修行、卷宗；对话框与结算也在这里
// =====================================================================
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const NUM = '零一二三四五六七八九十';
const TABS = [
  ['map', '江湖图'],
  ['shop', '兵器铺'],
  ['train', '修行'],
  ['book', '卷宗'],
];
// 江湖图节点位置（百分比）
const POS = {
  '0': [7, 74], '1-1': [15, 50], '1-2': [24, 68], '1-3': [32, 40], f: [38, 80], '2-1': [43, 56], '2-2': [51, 28], '2-3': [59, 50],
  '3-1': [67, 74], '3-2': [75, 52], '3-3': [82, 26], '4-1': [89, 54], '4-2': [94, 24], inf: [92, 84],
};

// ---------- 三维小像：离屏渲染成带透明底的图片 ----------
export class Snap {
  constructor(renderer, env) {
    this.r = renderer;
    this.env = env;
    this.cache = {};
  }
  shot(key, w, h, make) {
    if (this.cache[key]) return this.cache[key];
    const sc = new THREE.Scene();
    sc.environment = this.env;
    const cam = new THREE.PerspectiveCamera(28, w / h, 0.05, 50);
    sc.add(new THREE.HemisphereLight(0xfff4e0, 0x6a5a48, 1.5));
    const k = new THREE.DirectionalLight(0xfff0d8, 2.6);
    k.position.set(-1.4, 2.2, 2.4);
    sc.add(k);
    const rim = new THREE.DirectionalLight(0x9fc0e0, 1.4);
    rim.position.set(2, 1.5, -2);
    sc.add(rim);
    const end = make(sc, cam);
    const S = 2;
    const rt = new THREE.WebGLRenderTarget(w * S, h * S, { type: THREE.FloatType, samples: 4 });
    const r = this.r;
    const old = r.getRenderTarget();
    const cc = r.getClearColor(new THREE.Color());
    const ca = r.getClearAlpha();
    r.setClearColor(0, 0);
    r.setRenderTarget(rt);
    r.clear();
    r.render(sc, cam);
    const px = new Float32Array(w * S * h * S * 4);
    let url = '';
    try {
      r.readRenderTargetPixels(rt, 0, 0, w * S, h * S, px);
      const c = document.createElement('canvas');
      c.width = w * S;
      c.height = h * S;
      const x = c.getContext('2d');
      const im = x.createImageData(w * S, h * S);
      const W = w * S;
      for (let y = 0; y < h * S; y++)
        for (let i = 0; i < W; i++) {
          const s = ((h * S - 1 - y) * W + i) * 4;
          const d = (y * W + i) * 4;
          const a = Math.min(1, px[s + 3]);
          for (let q = 0; q < 3; q++) {
            let v = a > 0.001 ? Math.max(0, px[s + q]) / a : 0;
            v = (v * (1 + v * 0.16)) / (1 + v * 0.55); // 轻微压高光
            im.data[d + q] = 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055);
          }
          im.data[d + 3] = a * 255;
        }
      x.putImageData(im, 0, 0);
      url = c.toDataURL('image/png');
    } catch (e) {
      console.warn('snapshot', e);
    }
    r.setRenderTarget(old);
    r.setClearColor(cc, ca);
    rt.dispose();
    end?.();
    disposeScene(sc);
    return (this.cache[key] = url);
  }
  weapon(id) {
    return this.shot('w:' + id, 300, 170, (sc, cam) => {
      const g = weaponShowcase(id);
      sc.add(g);
      g.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(g);
      const c = b.getCenter(new THREE.Vector3());
      const s = b.getSize(new THREE.Vector3());
      const d = Math.max(s.x / (300 / 170), s.y) / 2 / Math.tan((14 * Math.PI) / 180);
      cam.position.set(c.x, c.y, c.z + d * 1.16 + s.z / 2);
      cam.lookAt(c);
    });
  }
  face(id) {
    const st = CAST[id]?.style;
    if (!st) return '';
    return this.shot('f:' + id, 220, 260, (sc, cam) => {
      const m = buildHumanoid({ ...st });
      sc.add(m.root);
      applyPose(m, POSES.idle, 1);
      m.update?.(0.016, 0);
      m.root.rotation.y = 0.32;
      m.root.updateMatrixWorld(true);
      const p = m.J.head.getWorldPosition(new THREE.Vector3());
      cam.position.set(0, p.y + 0.06, 1.62);
      cam.lookAt(0, p.y - 0.02, 0);
    });
  }
  mob(id) {
    return this.shot('m:' + id, 180, 200, (sc, cam) => {
      const m = buildMob(id, true);
      sc.add(m.root);
      const fly = MOBS[id].fly;
      m.root.rotation.y = fly ? 0.5 : 0.35;
      m.root.updateMatrixWorld(true);
      cam.position.set(0, fly ? 0.5 : 1.15, fly ? 3 : 4.1);
      cam.lookAt(0, fly ? 0.05 : 0.95, 0);
    });
  }
}

export class Hub {
  constructor(app, store) {
    this.app = app;
    this.st = store; // {S, PR, save}
    this.tab = 'map';
    this.sel = null;
    this.wsel = 'feidao';
    this.snap = new Snap(app.renderer, app.envMap);
    $('h-tabs').addEventListener('click', (e) => {
      const b = e.target.closest('[data-t]');
      if (!b) return;
      this.app.audio.ui();
      this.tab = b.dataset.t;
      this.render();
    });
    $('h-body').addEventListener('click', (e) => this.click(e));
    $('tk').addEventListener('click', (e) => {
      const o = e.target.closest('.tk-o');
      if (e.target.closest('#tk-skip')) return this.skip();
      if (o) return this.pick(+o.dataset.i);
      this.advance();
    });
  }
  get cp() {
    return this.st.PR.camp;
  }
  // ---------- 客栈 ----------
  open(tab) {
    if (tab) this.tab = tab;
    this.sel = null;
    this.render();
  }
  render() {
    const cp = this.cp;
    $('h-gold').textContent = cp.gold;
    $('h-tabs').innerHTML =
      TABS.map(([k, n]) => `<button data-t="${k}" class="${this.tab === k ? 'on' : ''}">${n}${k === 'shop' && this.canBuy() ? '<i></i>' : ''}</button>`).join('') + '<span></span>';
    const nx = nextId(cp);
    const l = nx && levelById(nx);
    $('h-goal').innerHTML = l ? `<b>${l.chapter}</b>${esc(GOALS[nx] || l.brief)}` : `<b>余韵</b>曲终人未散。${cp.end === 'burn' ? '谱子烧了，雨还在下。' : '听剑庐的灯又亮了。'}`;
    const B = $('h-body');
    B.className = 'h-' + this.tab;
    this['r_' + this.tab](B);
  }
  canBuy() {
    const cp = this.cp;
    return WEAPON_ORDER.some((id) => !cp.owned.includes(id) && this.open4(id) && WEAPONS[id].price <= cp.gold);
  }
  open4(id) {
    const n = WEAPONS[id].need;
    return !n || !!this.cp.done[n];
  }
  // 江湖图
  r_map(B) {
    const cp = this.cp;
    const nx = nextId(cp);
    this.sel ||= nx || 'inf';
    if (!unlocked(cp, this.sel)) this.sel = nx || '0';
    const seg = [];
    const pt = (id) => POS[id];
    MAIN.forEach((id, i) => {
      if (!i) return;
      const [x0, y0] = pt(MAIN[i - 1]);
      const [x1, y1] = pt(id);
      const mx = (x0 + x1) / 2;
      seg.push(`<path d="M${x0} ${y0}C${mx} ${y0} ${mx} ${y1} ${x1} ${y1}" class="${cp.done[MAIN[i - 1]] ? 'on' : ''}"/>`);
    });
    for (const [a, b] of [['1-3', 'f'], ['4-2', 'inf']]) {
      const [x0, y0] = pt(a);
      const [x1, y1] = pt(b);
      seg.push(`<path d="M${x0} ${y0}Q${x0 + (a === 'f' ? 0 : 1)} ${y1} ${x1} ${y1}" class="sd${cp.done[a] ? ' on' : ''}"/>`);
    }
    const nodes = LEVELS.map((l) => {
      const [x, y] = pt(l.id);
      const d = cp.done[l.id];
      const op = unlocked(cp, l.id);
      const s = d ? d.seals.filter(Boolean).length : 0;
      const cls = [l.bossId ? 'boss' : '', l.side ? 'side' : '', op ? 'op' : 'lk', d ? 'dn' : '', l.id === nx ? 'nx' : '', l.id === this.sel ? 'sel' : ''].join(' ');
      return `<button class="nd ${cls}" data-n="${l.id}" style="left:${x}%;top:${y}%" ${op ? '' : 'disabled'} aria-label="${l.title}"><i>${op ? l.kind[0] : '？'}</i><b>${op ? l.node : '未明'}</b>${d ? `<em>${'●'.repeat(s)}${'○'.repeat(3 - s)}</em>` : ''}</button>`;
    }).join('');
    const l = levelById(this.sel);
    const d = cp.done[l.id];
    const seals = l.seals.map(([t], i) => `<li class="${d && d.seals[i] ? 'on' : ''}">${t}</li>`).join('');
    B.innerHTML = `<div class="mp"><div class="mp-c"><span style="left:3%">竹林</span><span style="left:40%">雪原</span><span style="left:65%">月湖</span><span style="left:auto;right:2%">剑庐</span></div><svg viewBox="0 0 100 100" preserveAspectRatio="none">${seg.join('')}</svg>${nodes}</div>
      <div class="nb c-${l.env}"><div class="nb-t"><small>${l.chapter} · <em style="background:${KIND_COL[l.kind]}">${l.kind}</em></small><h3>${l.title}</h3><p>${l.brief}</p><q>${l.verse}</q></div>
      <div class="nb-s"><h4>三印</h4><ul>${seals}</ul><p>${l.id === 'f' ? '赏金按分数兑付' : l.id === 'inf' ? `最远 第 ${cp.endless || 0} 波` : `赏金 ${d ? Math.round(l.reward * 0.35) + '（重玩）' : l.reward} · 每印另赏 40`}</p></div>
      <div class="nb-g"><button class="dgo" data-go2="${l.id}">${d ? '再走一遭' : '启程'}</button><span>兵器：${['m', 'a', 'b'].map((k) => cp.load[k] && WEAPONS[cp.load[k]].name).filter(Boolean).join(' · ')}</span></div></div>`;
  }
  // 兵器铺
  r_shop(B) {
    const cp = this.cp;
    const w = WEAPONS[this.wsel];
    const own = cp.owned.includes(w.id);
    const lv = cp.lv[w.id] || 0;
    const items = WEAPON_ORDER.map((id) => {
      const q = WEAPONS[id];
      const o = cp.owned.includes(id);
      const eq = Object.values(cp.load).includes(id);
      const op = this.open4(id);
      const src = this.snap.cache['w:' + id];
      return `<button class="it ${o ? 'own' : ''} ${eq ? 'eq' : ''} ${id === this.wsel ? 'sel' : ''} ${op ? '' : 'lk'}" data-w="${id}"><img data-i="${id}" ${src ? `src="${src}"` : ''} alt=""><b>${q.name}</b><small>${o ? (eq ? '已佩' : '已有') : op ? `<i class="cn"></i>${q.price}` : '第三章后'}</small></button>`;
    }).join('');
    const dps = w.pellets ? w.dmg * w.pellets : w.full || w.dmg * (w.id === 'qin' ? w.onBeat : 1);
    const bars = [
      ['威力', dps / 130],
      ['要害', (w.head - 1) / 1.6],
      ['射速', Math.min(1, 0.16 / (w.cd + (w.charge || 0) * 0.6) + (w.auto ? 0.1 : 0))],
      ['射程', w.slot === 'm' ? 0.14 : w.fall ? 0.32 : w.hitscan ? 1 : Math.min(0.95, (w.fullSpeed || w.speed) / 100)],
    ];
    const mul = (n) => `×${forgeMul(n).toFixed(2)}`;
    let act = '';
    if (!own) act = this.open4(w.id) ? `<button class="dgo" data-buy="${w.id}" ${cp.gold < w.price ? 'disabled' : ''}>买下 <i class="cn"></i>${w.price}</button>${cp.gold < w.price ? `<span class="sm">还差 ${w.price - cp.gold} 金</span>` : ''}` : '<span class="sm">无弦之琴，须先听过柳无弦的曲子（通过「月下琴魔」）。</span>';
    else {
      const sl = w.slot === 'm' ? [['m', '佩于腰间 [1]']] : [['a', '挂在左手 [2]'], ['b', '挂在右手 [3]']];
      act = sl.map(([k, t]) => `<button class="bt ${cp.load[k] === w.id ? 'on' : ''}" data-eq="${k}">${cp.load[k] === w.id ? '已' : ''}${t}</button>`).join('');
      act += lv >= 3 ? '<span class="sm">已淬三重，火候到顶。</span>' : `<button class="bt fg" data-fg="${w.id}" ${cp.gold < FORGE_COST[lv] ? 'disabled' : ''}>淬炼第${NUM[lv + 1]}重　<i class="cn"></i>${FORGE_COST[lv]}　<small>威力 ${mul(lv)} → ${mul(lv + 1)}${w.mag ? `　弹匣 ${forgeMag(w, lv)} → ${forgeMag(w, lv + 1)}` : ''}</small></button>`;
    }
    B.innerHTML = `<div class="sh-l">${items}</div><div class="sh-r"><div class="sh-p"><img data-i="${w.id}" ${this.snap.cache['w:' + w.id] ? `src="${this.snap.cache['w:' + w.id]}"` : ''} alt=""></div><h3>${w.name}${lv ? `<sup>淬${NUM[lv]}重</sup>` : ''}<small>${w.kind}</small></h3><p>${w.desc}</p><div class="brs">${bars.map(([n, v]) => `<label>${n}<u><s style="width:${Math.round(Math.max(0.06, Math.min(1, v)) * 100)}%"></s></u></label>`).join('')}${w.mag ? `<label>弹匣<em>${forgeMag(w, lv)}</em></label>` : ''}</div><p class="sk"><kbd>E</kbd><b>${w.skill}</b>${w.skillDesc}</p><div class="ac">${act}</div></div>`;
    this.lazyIcons(B);
  }
  // 图标逐帧补，免得一次卡住
  lazyIcons(B) {
    clearTimeout(this.lz);
    const step = () => {
      const im = [...B.querySelectorAll('img[data-i]')].find((i) => !i.getAttribute('src'));
      if (!im) return;
      const id = im.dataset.i;
      const u = id.length > 5 && id.startsWith('mob:') ? this.snap.mob(id.slice(4)) : this.snap.weapon(id);
      B.querySelectorAll(`img[data-i="${id}"]`).forEach((i) => (i.src = u || 'data:,'));
      this.lz = setTimeout(step, 16);
    };
    this.lz = setTimeout(step, 30);
  }
  // 修行
  r_train(B) {
    const cp = this.cp;
    B.innerHTML =
      UPS.map((u) => {
        const n = cp.up[u.id] || 0;
        const c = u.cost[n];
        return `<div class="up"><i>${u.glyph}</i><div><h3>${u.name}<em>${'●'.repeat(n)}${'○'.repeat(u.max - n)}</em></h3><p>${u.desc}</p></div>${n >= u.max ? '<span class="sm">圆满</span>' : `<button class="bt" data-up="${u.id}" ${cp.gold < c ? 'disabled' : ''}><i class="cn"></i>${c}</button>`}</div>`;
      }).join('') +
      `<div class="tr-x"><button class="bt big" data-x="tut"><b>练功房</b><small>木人桩 · 弹反、闪避、跃起的节拍入门</small></button><button class="bt big" data-x="duel" ${this.duelOpen() ? '' : 'disabled'}><b>论剑台</b><small>${this.duelOpen() ? '与 AI 剑客三局两胜，纯剑术' : '通过「竹林听雨」后开放'}</small></button></div>`;
  }
  duelOpen() {
    const d = this.st.PR.duel;
    return !!this.cp.done['1-3'] || !!(d && Object.keys(d).length);
  }
  // 卷宗：难度、敌谱、剧情
  r_book(B) {
    const cp = this.cp;
    const S = this.st.S;
    const mobs = Object.keys(MOBS)
      .map((k) => (cp.met[k] || (k === 'dao' && cp.done['0']) || (k === 'gong' && cp.done['0']) ? `<div class="mb"><img data-i="mob:${k}" ${this.snap.cache['m:' + k] ? `src="${this.snap.cache['m:' + k]}"` : ''} alt=""><b>${MOBS[k].name}</b><small>${MTIP[k]}</small></div>` : '<div class="mb lk"><b>？</b><small>未曾遇见</small></div>'))
      .join('');
    const story = LEVELS.filter((l) => cp.done[l.id] && STORY[l.id])
      .map((l) => `<p><b>${l.title}</b>${typeof STORY[l.id] === 'function' ? STORY[l.id](cp) : STORY[l.id]}</p>`)
      .join('');
    B.innerHTML = `<div class="bk-l"><h4 class="dlab">难度</h4><div class="dopts" id="h-diff">${Object.entries(DIFFS)
      .map(([k, d]) => `<button class="${S.diff === k ? 'on' : ''}" data-d="${k}"><b>${d.name}</b><small>${d.desc}</small></button>`)
      .join('')}</div><h4 class="dlab">往事</h4><div class="st">${story || '<p>还没有什么可写的。</p>'}</div></div><div class="bk-r"><h4 class="dlab">墨傀谱</h4><div class="mbs">${mobs}</div></div>`;
    this.lazyIcons(B);
  }
  click(e) {
    const t = e.target.closest('button');
    if (!t || t.disabled) return;
    const cp = this.cp;
    const d = t.dataset;
    const A = this.app.audio;
    const coin = () => {
      if (!A.ctx) return;
      for (let i = 0; i < 3; i++) A.tone(A.T + i * 0.05, 'sine', 1568 * 1.122 ** i, 0.06, 0.18, A.sfx);
    };
    if (d.n) {
      A.ui();
      this.sel = d.n;
    } else if (d.go2) {
      A.ui();
      return this.app.startLevel(d.go2);
    } else if (d.w) {
      A.ui();
      this.wsel = d.w;
    } else if (d.buy) {
      const w = WEAPONS[d.buy];
      if (cp.gold < w.price || cp.owned.includes(w.id)) return;
      cp.gold -= w.price;
      cp.spent += w.price;
      cp.owned.push(w.id);
      coin();
      // 买来就佩上：近战换刀，远程先填空位
      if (w.slot === 'm') cp.load.m = w.id;
      else if (!cp.load.b) cp.load.b = w.id;
      else cp.load.a = w.id;
      this.say(`${w.name}，拿好！${w.slot === 'm' ? '已经替你佩上了。' : '已经挂上了，局内按数字键换。'}`);
    } else if (d.fg) {
      const lv = cp.lv[d.fg] || 0;
      if (cp.gold < FORGE_COST[lv]) return;
      cp.gold -= FORGE_COST[lv];
      cp.lv[d.fg] = lv + 1;
      if (A.ctx) for (let i = 0; i < 3; i++) (A.tone(A.T + i * 0.16, 'triangle', 1900 + i * 120, 0.12, 0.3, A.sfx), A.nz(A.T + i * 0.16, 'highpass', 3000, 0.8, 0.2, 0.05, A.sfx));
      this.say('叮、叮、叮——好火候！');
    } else if (d.eq) {
      A.ui();
      const w = this.wsel;
      const o = d.eq === 'a' ? 'b' : 'a';
      if (d.eq !== 'm') {
        if (cp.load[o] === w) cp.load[o] = cp.load[d.eq] === w ? null : cp.load[d.eq];
        if (d.eq === 'b' && !cp.load.a && cp.load.b !== w) cp.load.a = cp.load.b;
      }
      cp.load[d.eq] = w;
      if (!cp.load.a) (cp.load.a = cp.load.b), (cp.load.b = null);
    } else if (d.up) {
      const u = UPS.find((q) => q.id === d.up);
      const n = cp.up[u.id] || 0;
      if (n >= u.max || cp.gold < u.cost[n]) return;
      cp.gold -= u.cost[n];
      cp.up[u.id] = n + 1;
      coin();
    } else if (d.x === 'tut') return this.app.startRoom();
    else if (d.x === 'duel') return this.app.goDuel();
    else if (d.d) {
      A.ui();
      this.st.S.diff = d.d;
    } else return;
    this.st.save();
    this.render();
  }
  say(t) {
    const s = $('h-say');
    s.textContent = '阿笙：' + t;
    s.classList.remove('on');
    void s.offsetWidth;
    s.classList.add('on');
  }

  // ---------- 对话框 ----------
  talk(lines, cb) {
    this.tk = { lines, i: -1, cb, ans: undefined, t: 0, full: '' };
    document.body.classList.add('talking');
    $('tk').classList.add('on');
    this.nextLine();
  }
  get talking() {
    return !!this.tk;
  }
  nextLine() {
    const T = this.tk;
    T.i++;
    T.opt = null;
    if (T.i >= T.lines.length) return this.endTalk();
    const l = T.lines[T.i];
    const img = $('tk-img');
    if (l.q) {
      T.opt = l.o;
      T.sel = -1;
      T.full = l.q;
      $('tk-name').textContent = '抉择';
      $('tk').className = 'on nar ask';
      $('tk-opts').innerHTML = l.o.map(([n, , d], i) => `<button class="tk-o" data-i="${i}"><kbd>${i + 1}</kbd><b>${n}</b><small>${d}</small></button>`).join('');
      img.style.display = 'none';
    } else {
      const [who, text] = l;
      const c = CAST[who];
      T.full = text;
      $('tk-name').textContent = c ? c.name : '';
      $('tk').className = 'on ' + (who === '' ? 'nar' : who === 'me' ? 'me' : 'who');
      $('tk-opts').innerHTML = '';
      const u = c && c.style ? this.snap.face(who) : '';
      img.style.display = u ? '' : 'none';
      if (u) img.src = u;
    }
    $('tk-text').textContent = '';
    T.n = 0;
    T.t = performance.now();
    $('tk-skip').style.display = T.lines.some((q, i) => i > T.i && q.q) || !T.opt ? '' : 'none';
  }
  // 每帧推进打字机
  tick() {
    const T = this.tk;
    if (!T) return;
    const n = Math.min(T.full.length, Math.floor((performance.now() - T.t) / 32));
    if (n !== T.n) {
      T.n = n;
      $('tk-text').textContent = T.full.slice(0, n);
    }
  }
  advance() {
    const T = this.tk;
    if (!T) return;
    if (T.n < T.full.length) {
      T.t = -1e9;
      this.tick();
      return;
    }
    if (T.opt) {
      if (T.sel >= 0) this.pick(T.sel);
      return;
    }
    this.app.audio.ui?.();
    this.nextLine();
  }
  // 滚轮 / A D 选择
  move(d) {
    const T = this.tk;
    if (!T?.opt) return;
    T.sel = (Math.max(T.sel, d > 0 ? -1 : 0) + d + T.opt.length) % T.opt.length;
    document.querySelectorAll('.tk-o').forEach((o, i) => o.classList.toggle('on', i === T.sel));
  }
  pick(i) {
    const T = this.tk;
    if (!T?.opt || !T.opt[i]) return;
    T.ans = T.opt[i][1];
    this.app.audio.ui?.();
    this.nextLine();
  }
  skip() {
    const T = this.tk;
    if (!T) return;
    // 跳到下一个抉择；没有就结束
    const k = T.lines.findIndex((l, i) => i > T.i && l.q);
    if (T.opt) return;
    T.i = k < 0 ? T.lines.length : k - 1;
    this.nextLine();
  }
  endTalk() {
    const T = this.tk;
    this.tk = null;
    document.body.classList.remove('talking');
    $('tk').className = '';
    T.cb?.(T.ans);
  }

  // ---------- 结算 ----------
  result(g, win, r) {
    const l = g.lv;
    $('lr').className = win ? 'win' : 'lose';
    $('lr-sub').textContent = `${l.chapter} · ${l.title}`;
    $('lr-big').textContent = win ? r.grade : l.id === 'inf' ? '尽' : g.failText ? '败' : '死';
    $('lr-line').textContent = r.line;
    const st = g.stats;
    const acc = st.shots ? Math.round((st.shotHits / st.shots) * 100) + '%' : '—';
    const mm = `${Math.floor(st.time / 60)}:${String(Math.floor(st.time % 60)).padStart(2, '0')}`;
    $('lr-stats').innerHTML = [['用时', mm], ['击破', st.kills], ['碎面', st.heads], ['命中率', acc], ['弹反', st.parries], ['最高连韵', st.maxCombo]].map(([a, b]) => `<div><small>${a}</small><b>${b}</b></div>`).join('');
    $('lr-seals').innerHTML = win || l.id === 'inf' ? l.seals.map(([t], i) => `<li class="${r.seals[i] ? 'on' : ''}${r.fresh[i] ? ' new' : ''}">${t}</li>`).join('') : '';
    $('lr-gold').innerHTML = r.rows.map(([a, b]) => `<p><span>${a}</span><b>${b >= 0 ? '+' : ''}${b}</b></p>`).join('') + `<p class="tt"><span>入囊</span><b><i class="cn"></i>${r.total}</b></p>`;
    $('lr-retry').textContent = win ? '再走一遭' : '再战';
    $('lr-next').style.display = win && r.next ? '' : 'none';
    if (r.next) $('lr-next').textContent = '下一程 · ' + levelById(r.next).title;
  }
}

const GOALS = {
  '0': '听剑庐，雨夜。跟着师父上完出师前的最后一课。',
  '1-1': '剑庐被焚，《剑律》三叠落入三位同门之手。先去竹林，找大师兄林听竹。',
  '1-2': '穿过师门旧阵，到林听竹的竹庐去。',
  '1-3': '向大师兄讨回第一叠谱。',
  '2-1': '第二叠在断刀客萧断雪手里。先护住山口那车药。',
  '2-2': '点燃三座烽火，断刀崖的吊桥才会放下。',
  '2-3': '上断刀崖，取第二叠谱。',
  '3-1': '黑羽箭的主人，在月湖中央的水榭。渡过去。',
  '3-2': '摸进水榭，偷出三页残谱。',
  '3-3': '当面问柳无弦：那一箭，为什么。',
  '4-1': '三叠合一，墨潮四起。回听剑庐，看看谁在那里。',
  '4-2': '最后一课。',
};
const STORY = {
  '0': '雨夜，墨傀夜袭听剑庐。师父顾长歌中黑羽箭，临终说谱子被三位同门撕走。你在听雨客栈醒来。',
  '1-1': '墨傀的面具背面抄着《剑律》琴谱——是曲子在驱使它们。',
  '1-2': '师门旧阵认的不是人，是耳朵。',
  '1-3': (c) => `林听竹劝你别把三叠谱放在一起。你${c.choice.lin === 'break' ? '折了他的剑' : '收了剑，他给你一支竹笛'}。`,
  f: '上元灯会，射灯赢钱。阿笙嘴上心疼，付钱倒很痛快。',
  '2-1': '镖车上有师父写给萧断雪的药——送了十年。',
  '2-2': '三座烽火照亮山口，对岸的吊桥放了下来。',
  '2-3': (c) => `萧断雪的寒毒，是替师父试谱试出来的。他问你：可曾亲眼见师父断气？你${c.choice.xiao === 'break' ? '取走了他的断刀' : '收了剑'}。`,
  '3-1': '踏着沉叶与漂舟，渡过月湖。',
  '3-2': '三页残谱到手，灯下的守夜人至死没有回头。',
  '3-3': (c) => `那一箭是柳无弦射的，也是师父让她射的。三叠归一，谱子自己响了。你${c.choice.liu === 'break' ? '断了她的琴' : '没有落手'}。`,
  '4-1': '听剑庐成了墨傀之海。正堂里，有人在弹你入门那天的曲子。',
  '4-2': (c) => `师父要的最后一叠，是你的心跳。你慢了半拍，赢了他。${c.end === 'burn' ? '然后一把火烧了谱子。' : '然后把最后一叠改写到没有哭声。'}`,
};
const MTIP = {
  dao: '杂兵。弹开它的刀，再碎面。',
  gong: '站得远，拉弓两拍。箭能弹回去。',
  dun: '正面有盾。打露出的脸，或用重兵器破盾。',
  lei: '背着火雷。一枪引爆，连带周围。',
  yuan: '飞得快，血薄。算好提前量。',
  ying: '被准星咬住就遁走。甩枪打。',
  jiang: '墨傀之将，刀路齐全。',
};
