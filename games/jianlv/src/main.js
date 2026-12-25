import * as THREE from 'three';
import { AudioEngine, Conductor, makeSong } from './audio.js';
import { STAGES, TUTORIAL, TITLE_SONG, DEATH_LINES } from './data.js';
import { HUD } from './hud.js';
import { Game } from './game.js';
import { DuelGame, makeDuelStage, renderDuelSetup, showDuelResult } from './duel.js';
import { buildWorld, disposeScene, makeEnvMap } from './world.js';
import { buildHumanoid, POSES, applyPose, Ribbon } from './models.js';
import { clamp } from './util.js';
import { Post } from './post.js';
import { LevelGame } from './level.js';
import { levelById, newCamp, fixCamp, nextId, unlocked } from './campaign.js';
import { Hub } from './hub.js';
import { WEAPONS } from './arsenal.js';

const $ = (id) => document.getElementById(id);
const KEY = 'jianlv.v1';
const S = { music: 0.75, sfx: 0.9, sens: 1, fov: 78, offset: 0, quality: 'high', diff: 'normal', lockon: false, invert: false };
let PR = { best: {}, tut: false };

function loadSaved(data) {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const d = JSON.parse(raw);
      Object.assign(S, d.S || {});
      PR = Object.assign(PR, d.PR || {});
    }
  } catch (e) {}
  if (data && data.S) Object.assign(S, data.S);
  if (data && data.PR) PR = Object.assign(PR, data.PR);
  if (PR.camp) PR.camp = fixCamp(PR.camp);
}
function save() {
  try {
    localStorage.setItem(KEY, JSON.stringify({ S, PR }));
  } catch (e) {}
}

const W1 = new THREE.Vector3();
// 让出主线程一帧，好让加载进度条先画出来（后台标签页里 rAF 不触发，用定时器兜底）
const nextFrame = () =>
  new Promise((res) => {
    let done = false;
    const go = () => {
      if (done) return;
      done = true;
      setTimeout(res, 0);
    };
    requestAnimationFrame(go);
    setTimeout(go, 120);
  });
const loadUI = (...a) => window.__jlLoad?.(...a);
const loadDone = () => window.__jlLoadDone?.();
const LOAD_TIPS = [
  '墨傀的命门是脸上的面具——碎面一击，抵得上三下打身子。',
  '准星外的金弧合上那一瞬出手，就是合拍：伤害更高，内力涨得更快。',
  '飞箭到身前按右键：弹得准，箭会沿着准星飞回去。',
  '头目身上亮起的金色穴位只有几拍，点中它最能打崩架势。',
  '护体罡气亮着时别打本人，先射落绕身的音珠。',
  '连弩按住会越射越散，点射才准；火铳慢，但一发入魂。',
  '倒下也能带回一半的钱。回客栈找阿笙淬炼、修行再来。',
  '盾傀正面打不穿：射脸、弹刀，或用重兵器劈开。',
  '人堆里要是有个背火雷的，先打它。',
];
const W2 = new THREE.Vector3();

class TitleScene {
  constructor(app) {
    this.app = app;
    this.scene = new THREE.Scene();
    this.scene.environment = app.envMap;
    this.cam = new THREE.PerspectiveCamera(48, innerWidth / innerHeight, 0.1, 900);
    this.world = buildWorld(this.scene, 'bamboo', S.quality);
    this.model = buildHumanoid(STAGES[0].boss.style);
    this.scene.add(this.model.root);
    applyPose(this.model, POSES.idle, 1);
    this.ribbons = this.model.ribbonAnchors.map((a) => ({ a, r: new Ribbon(this.scene, { n: a.n, len: a.len, w: a.w, color: a.color }) }));
    this.t = 0;
  }
  update(dt) {
    this.t += dt;
    const a = 0.35 + Math.sin(this.t * 0.05) * 0.45;
    const R = 4.3;
    this.cam.position.set(Math.sin(a) * R, 1.4, Math.cos(a) * R);
    const fw = W1.set(-Math.sin(a), 0, -Math.cos(a));
    const right = W2.crossVectors(fw, new THREE.Vector3(0, 1, 0)).normalize();
    const wide = innerWidth / innerHeight > 1.1;
    this.cam.lookAt(-right.x * (wide ? 1.3 : 0), 1.16, -right.z * (wide ? 1.3 : 0));
    this.model.root.rotation.y = a + 0.25;
    this.model.J.chest.rotation.x = Math.sin(this.t * 1.4) * 0.03;
    this.model.J.head.rotation.x = 0.12 + Math.sin(this.t * 0.7) * 0.03;
    this.model.update?.(dt, 0);
    this.model.root.updateMatrixWorld(true);
    for (const rb of this.ribbons) {
      rb.a.obj.getWorldPosition(W1);
      rb.r.update(W1, dt, this.cam.position, new THREE.Vector3(1.4 + Math.sin(this.t) * 0.8, 0, 0.6));
    }
    const c = this.app.cond;
    const beat = c.running ? c.now() : this.t * 1.3;
    this.world.update(dt, beat, this.cam);
  }
  render(r) {
    if (this.app.post) return this.app.post.render(this.scene, this.cam);
    r.clear();
    r.render(this.scene, this.cam);
  }
  resize() {
    this.cam.aspect = innerWidth / innerHeight;
    this.cam.updateProjectionMatrix();
  }
  dispose() {
    disposeScene(this.scene);
  }
}

class App {
  constructor() {
    this.S = S;
    const canvas = $('gl');
    // 抗锯齿由后期的多重采样离屏负责，画布本身不再开 MSAA（省一次全屏解析）
    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
    // 没有显卡加速（软件渲染）时：首次进入默认低画质，并以较低分辨率起步
    let gpu = '';
    try {
      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
    } catch (e) {}
    // ?hq：测试截图用，关闭软件渲染降级与动态分辨率
    this.hq = /[?&]hq\b/.test(location.search);
    this.softGL = !this.hq && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(gpu);
    let fresh = true;
    try {
      fresh = !localStorage.getItem(KEY);
    } catch (e) {}
    if (this.softGL && fresh) S.quality = 'low';
    // 动态分辨率：帧时间持续过长时逐级降低渲染分辨率，宽裕时再升回去
    this.scale = this.softGL ? 0.5 : 1;
    this.minScale = this.softGL ? 0.3 : 0.5;
    this.ft = 16.7;
    this.ftT = 0;
    this.renderer.setPixelRatio(this.pixelRatio());
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.autoClear = false;
    this.envMap = makeEnvMap(this.renderer);
    try {
      this.post = new Post(this.renderer, S);
    } catch (e) {
      console.warn('post disabled', e);
      this.post = null;
    }
    this.audio = new AudioEngine();
    this.cond = new Conductor(this.audio);
    this.hud = new HUD();
    this.keys = {};
    this.parryHeld = false;
    this.locked = false;
    this.lockedOnce = false;
    this.fallback = false;
    this.mouse = { x: innerWidth / 2, y: innerHeight / 2, in: false };
    this.state = 'splash';
    this.game = null;
    this.title = null; // 由 boot() 分步创建，以便显示加载进度
    this.loading = true;
    this.screen = 'splash';
    this.prevScreen = 'title';
    this.bindUI();
    this.bindInput();
    this.applySettingsUI();
    this.hub = new Hub(this, { S, get PR() { return PR; }, save });
    this.last = performance.now();
    addEventListener('resize', () => this.resize());
    requestAnimationFrame((t) => this.loop(t));
  }

  resize() {
    this.renderer.setSize(innerWidth, innerHeight);
    this.title?.resize();
    this.game?.resize();
  }

  // 预编译着色器：用与正式渲染相同的离屏目标调用 compileAsync（支持并行编译的显卡不阻塞主线程），
  // 再整帧画一次，把后期、阴影等剩余的着色器也编好，进入画面时就不会卡顿
  async warm(scene, cam, vmScene = null, vmCam = null) {
    const r = this.renderer;
    if (!r.compileAsync) return;
    try {
      r.setRenderTarget(this.post?.prepare() || null);
      // 不支持并行编译时 compileAsync 只会报警告，直接同步编译（此时加载画面正挡着，卡一下无妨）
      if (!r.extensions.has('KHR_parallel_shader_compile')) {
        r.compile(scene, cam);
        if (vmScene) r.compile(vmScene, vmCam);
        r.setRenderTarget(null);
        return;
      }
      const jobs = [r.compileAsync(scene, cam)];
      if (vmScene) jobs.push(r.compileAsync(vmScene, vmCam));
      r.setRenderTarget(null);
      await Promise.race([Promise.all(jobs), new Promise((res) => setTimeout(res, 8000))]);
    } catch (e) {
      r.setRenderTarget(null);
    }
  }
  async buildTitle(p0 = 0.72, p1 = 0.9) {
    loadUI(p0, '铺陈竹林');
    await nextFrame();
    this.title = new TitleScene(this);
    this.title.resize();
    loadUI(p0 + (p1 - p0) * 0.5, '研墨调色');
    await nextFrame();
    await this.warm(this.title.scene, this.title.cam);
    this.title.update(0);
    this.title.render(this.renderer);
    loadUI(p1, '研墨调色');
  }

  pixelRatio() {
    return Math.min(devicePixelRatio || 1, S.quality === 'high' ? 1.5 : 1) * this.scale;
  }

  // 每帧记录真实帧间隔；持续低于约 30fps 时降分辨率，高于约 50fps 时回升（两档之间不动，避免来回跳）
  governRes(ms) {
    if (this.loading) {
      this.ft = 16.7;
      this.ftT = 0;
      return;
    }
    if (this.hq || !(ms > 0 && ms < 1000) || document.hidden) return;
    // 单帧卡顿（加载、编译着色器）截到 200ms 计入，避免一次卡顿就降分辨率
    this.ft += (Math.min(ms, 200) - this.ft) * 0.08;
    this.ftT += ms;
    if (this.ftT < 1500) return;
    let next = this.scale;
    if (this.ft > 34) next = Math.max(this.minScale, this.scale * 0.8);
    else if (this.ft < 20) next = Math.min(1, this.scale * 1.12);
    if (Math.abs(next - this.scale) > 0.01) {
      this.scale = next;
      this.renderer.setPixelRatio(this.pixelRatio());
      this.ftT = 0;
      this.ft = 25;
    } else this.ftT = 1000;
  }

  show(id) {
    document.querySelectorAll('.scr').forEach((s) => s.classList.toggle('on', s.id === 's-' + id));
    if (id && id !== this.screen) this.prevScreen = this.screen;
    this.screen = id;
    document.body.classList.toggle('inmenu', !!id);
    document.body.dataset.scr = id || '';
  }

  // ---------- 流程 ----------
  async enter() {
    if (this.loading || this.state !== 'splash') return;
    this.state = 'title';
    this.titleMenu();
    this.show('title');
    try {
      await this.audio.init();
    } catch (e) {}
    this.audio.setVol(S.music, S.sfx);
    if (this.state === 'title') this.playTitleMusic();
  }
  // ---------- 主线 ----------
  titleMenu() {
    const c = PR.camp;
    $('t-go').firstChild.textContent = c ? '继续江湖' : '新的江湖';
    const n = c && nextId(c);
    $('t-go2').textContent = c ? (n ? `${levelById(n).chapter} · ${levelById(n).title}　｜　${c.gold} 金` : `曲终 · 余韵未尽　｜　${c.gold} 金`) : '听剑庐，雨夜，最后一课';
    $('t-new').style.display = c ? '' : 'none';
    $('t-new').firstChild.textContent = '从头再来';
    this.askNew = false;
  }
  saveCamp() {
    save();
  }
  newGame() {
    PR.camp = newCamp();
    save();
    return this.startLevel('0');
  }
  goOn() {
    if (!PR.camp) return this.newGame();
    if (!PR.camp.done['0']) return this.startLevel('0');
    return this.toHub();
  }
  // 出发：先放启程前的对话（只放一次），再进关
  startLevel(id) {
    const cp = PR.camp;
    const l = levelById(id);
    if (!l || !unlocked(cp, id) || this.loading) return;
    const go = () => this.startStage({ ...l, level: true });
    if (l.pre && !cp.seen['pre' + id]) {
      cp.seen['pre' + id] = 1;
      return new Promise((r) => this.hub.talk(l.pre, () => r(go())));
    }
    return go();
  }
  openTalk(lines, cb) {
    this.hub.talk(lines, cb);
  }
  async toHub(tab) {
    if (this.loading) return;
    if (this.state !== 'title' || !this.title) await this.toTitle('hub');
    this.state = 'title';
    this.hub.open(tab || 'map');
    this.show('hub');
  }
  startRoom() {
    return this.startStage(TUTORIAL);
  }
  goDuel() {
    this.audio.ui();
    this.renderDuel();
    this.show('duel');
  }
  // 关卡结束：入账、记印、开下一程
  onLevelEnd(g, win) {
    this.cond.stop();
    const l = g.lv;
    const cp = PR.camp;
    const st = g.stats;
    if (!st.time) st.time = (performance.now() - st.t0) / 1000;
    const replay = !!cp.done[l.id];
    const endless = l.id === 'inf';
    const rows = [];
    let total = 0;
    const add = (n, v) => {
      v = Math.round(v);
      if (!v) return;
      rows.push([n, v]);
      total += v;
    };
    const old = (cp.done[l.id] || {}).seals || [];
    const got = win || endless ? l.seals.map(([, f]) => !!f(st)) : [false, false, false];
    const fresh = got.map((v, i) => v && !old[i]);
    if (win || endless) add('局内所得', g.gold);
    else add('局内所得（折半）', g.gold / 2);
    if (win && l.reward) add(replay ? '赏金（重玩）' : '赏金', l.reward * (replay ? 0.35 : 1));
    if (win || endless) add('新得印记', fresh.filter(Boolean).length * 40);
    let grade = '';
    let next = null;
    if (win) {
      const n = got.filter(Boolean).length;
      grade = ['过关', '少侠', '大侠', '绝世'][n];
      cp.done[l.id] = { seals: got.map((v, i) => v || !!old[i]), n: ((cp.done[l.id] || {}).n || 0) + 1, best: Math.min(st.time, (cp.done[l.id] || {}).best || 1e9) };
      for (const k in g.picked || {}) cp.choice[k] ||= g.picked[k];
      if (l.id === '4-2') cp.end = g.save.end || cp.end;
      if (!replay && !l.side) next = nextId(cp);
    } else if (endless) {
      cp.endless = Math.max(cp.endless || 0, st.waves || 0);
      if (got.some(Boolean)) cp.done.inf = { seals: got.map((v, i) => v || !!old[i]), n: 1 };
    }
    cp.gold += total;
    save();
    const line = win ? WIN_LINES[l.id] || '过关。' : g.failText ? `${g.failText}。换件兵器，或去修行两重，再来。` : endless ? `撑过 ${st.waves || 0} 波。` : DEATH_LINES[Math.floor(Math.random() * DEATH_LINES.length)];
    this.hub.result(g, win, { grade, seals: got, fresh, rows, total, line, next });
    this.state = 'over';
    this.show('lres');
    this.unlock();
  }
  playTitleMusic() {
    if (!this.audio.ctx) return;
    this.audio.setVol(S.music, S.sfx);
    this.cond.offset = 0;
    this.cond.start(makeSong(TITLE_SONG), 0.3);
  }
  // 进入一场战斗：遮罩显示进度 → 搭场景 → 预编译着色器 → 开打。返回 Promise（测试脚本可 await）
  async startStage(stage) {
    if (this.loading) return;
    this.loading = true;
    this.audio.init();
    this.audio.ctx?.resume();
    this.lock(); // 还在点击手势内，先请求锁定鼠标
    const sub = stage.duel ? '人机对战' : stage.tutorial ? '木人桩 · 九式' : `${stage.chapter} · ${stage.kind}`;
    loadUI(0, '铺陈场景', stage.title, sub, LOAD_TIPS[Math.floor(Math.random() * LOAD_TIPS.length)]);
    loadUI(0.08, '铺陈场景');
    this.state = 'loading';
    await nextFrame();
    try {
      if (this.game) {
        this.game.dispose();
        this.game = null;
      }
      if (this.title) {
        this.title.dispose();
        this.title = null;
      }
      this.cur = stage;
      this.keys = {};
      this.parryHeld = false;
      this.game = stage.duel ? new DuelGame(this, stage) : stage.level ? new LevelGame(this, stage, S.diff, PR.camp) : new Game(this, stage, S.diff);
      if (stage.level) this.game.replay = !!PR.camp.done[stage.id];
      this.game.resize();
      loadUI(0.55, '研墨调色');
      await nextFrame();
      await this.warm(this.game.scene, this.game.camera, this.game.vmScene, this.game.vmCam);
      this.game.render(this.renderer);
      loadUI(1, '入场');
      await nextFrame();
    } finally {
      this.loading = false;
    }
    this.show(null);
    this.keys = {};
    this.game.start();
    this.state = 'play';
    loadDone();
    if (!this.locked) this.lock();
  }
  async toTitle(to = 'title') {
    if (this.loading) return;
    this.cond.stop();
    if (this.hub.talking) this.hub.tk = null, ($('tk').className = '');
    if (this.game) {
      this.game.dispose();
      this.game = null;
    }
    this.hud.show(false);
    if (!this.title) {
      this.loading = true;
      this.state = 'loading';
      this.unlock();
      loadUI(0, to === 'hub' ? '回客栈' : '归山', to === 'hub' ? '听雨客栈' : '剑律', '琴剑江湖', LOAD_TIPS[Math.floor(Math.random() * LOAD_TIPS.length)]);
      try {
        await this.buildTitle(0.1, 1);
      } finally {
        this.loading = false;
      }
      loadDone();
    }
    this.title.resize();
    if (this.audio.ctx && this.audio.ctx.state === 'suspended') this.audio.ctx.resume();
    this.playTitleMusic();
    this.state = 'title';
    this.titleMenu();
    this.show(to);
    this.unlock();
  }
  pause() {
    if (this.state !== 'play' || !this.game || this.game.over) return;
    this.state = 'pause';
    this.audio.ctx?.suspend();
    this.show('pause');
    this.unlock();
  }
  resume() {
    if (this.state !== 'pause') return;
    this.show(null);
    this.state = 'play';
    this.keys = {};
    this.parryHeld = false;
    this.audio.justResumed = true;
    this.audio.ctx?.resume().then(() => setTimeout(() => (this.audio.justResumed = false), 250));
    this.lock();
  }
  markTutorial() {
    PR.tut = true;
    save();
  }
  // ---------- 人机对战 ----------
  // __jl.startDuel({ rival: 'lin'|'xiao'|'liu'|'random', level: 1..3, arena: 'bamboo'|'snow'|'moon'|'court' })
  startDuel(cfg) {
    if (cfg) {
      S.duel = Object.assign({}, S.duel || {}, cfg);
      save();
    }
    return this.startStage(makeDuelStage(S.duel));
  }
  renderDuel() {
    renderDuelSetup(this, { S, PR, save });
  }
  onDuelEnd(g) {
    this.cond.stop();
    showDuelResult(this, g, { S, PR, save });
    this.state = 'over';
    this.show('dres');
    this.unlock();
  }

  // ---------- 指针锁定 ----------
  // 玩家按 Esc 唤出鼠标后，Chrome 约 1.25 秒内会拒绝再次锁定，所以失败了要隔一会儿重试，不能当成浏览器不支持。
  // lockReq 是当前这次锁定意图；unlock() 或新的 lock() 会让旧的重试作废。
  lock() {
    if (this.fallback) return;
    this.lockReq = { until: performance.now() + 3000 };
    this.askLock(this.lockReq);
  }
  askLock(req) {
    const ask = (opt, fail) => {
      this.lockErr = null;
      try {
        const p = $('app').requestPointerLock(opt);
        if (p && p.catch) p.catch(fail);
        else this.lockErr = fail; // 旧浏览器不返回 Promise，失败时只有 pointerlockerror 事件
      } catch (e) {
        fail(e);
      }
    };
    const failed = () => this.lockFailed(req);
    // 有的平台不支持 unadjustedMovement，去掉参数再要一次；被拒绝（冷却中、没有手势）则不必多问，问得太密 Chrome 会限流
    ask({ unadjustedMovement: true }, (e) => (/^(Security|NotAllowed)Error$/.test(e?.name) ? failed() : ask(undefined, failed)));
  }
  lockFailed(req) {
    if (this.locked || req !== this.lockReq) return;
    // 没有点击手势（例如按 Esc 继续）时本来就锁不上：留着「点击画面」的提示等玩家点
    if (navigator.userActivation && !navigator.userActivation.isActive) return;
    if (this.lockedOnce) {
      if (performance.now() < req.until) setTimeout(() => !this.locked && req === this.lockReq && this.askLock(req), 300);
      return;
    }
    // 从没锁成功过，又连着两次失败，才认定环境不支持，改用不锁定的备用操控
    this.lockFails = (this.lockFails || 0) + 1;
    if (this.lockFails >= 2) this.fallback = true;
  }
  unlock() {
    this.lockReq = null;
    if (document.pointerLockElement) document.exitPointerLock();
  }

  // ---------- 输入 ----------
  bindInput() {
    document.addEventListener('pointerlockchange', () => {
      const was = this.locked;
      this.locked = !!document.pointerLockElement;
      if (this.locked) {
        this.lockedOnce = true;
        this.lockFails = 0;
        if (!this.lockReq) this.unlock(); // 请求途中又暂停了，迟到的锁定不要
      }
      if (was && !this.locked && this.state === 'play') this.pause();
    });
    document.addEventListener('pointerlockerror', () => this.lockErr?.());
    addEventListener('mousemove', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      this.mouse.in = true;
      if (this.state !== 'play' || !this.game) return;
      if (!this.locked && !this.fallback) return;
      if (this.game.lockOn) return;
      const P = this.game.p;
      if (P.dead) return;
      if (this.game.talking) return;
      // 开镜（弓蓄力）时按视野比例降灵敏度，手感一致
      const k = 0.0022 * S.sens * (this.game.zoom ? 1 - this.game.zoom / S.fov : 1);
      P.yaw -= e.movementX * k;
      P.pitch = clamp(P.pitch - e.movementY * k * (S.invert ? -1 : 1), -1.35, 1.35);
    });
    document.addEventListener('mouseleave', () => (this.mouse.in = false));
    addEventListener('mousedown', (e) => {
      if (this.state !== 'play' || !this.game) return;
      if (this.hub.talking) {
        // 鼠标锁定时点哪都算推进；没锁定时由对话框自己的点击处理
        if (this.locked && e.button === 0) this.hub.advance();
        return;
      }
      if (!this.locked && !this.fallback) {
        this.lock();
        return;
      }
      if (e.button === 0) this.game.onAttack(e.timeStamp);
      else if (e.button === 2) {
        this.parryHeld = true;
        this.game.onParry(e.timeStamp);
      }
      e.preventDefault();
    });
    addEventListener('mouseup', (e) => {
      if (e.button === 2) this.parryHeld = false;
      if (e.button === 0) this.game?.onAttackUp(e.timeStamp);
    });
    addEventListener(
      'wheel',
      (e) => {
        if (this.state !== 'play' || !this.game || Math.abs(e.deltaY) < 1) return;
        const now = performance.now();
        if (now - (this.whT || 0) < 90) return; // 触控板惯性
        this.whT = now;
        if (this.hub.talking) this.hub.move(e.deltaY > 0 ? 1 : -1);
        else this.game.onWheel(e.deltaY > 0 ? 1 : -1);
      },
      { passive: true },
    );
    addEventListener('contextmenu', (e) => e.preventDefault());
    addEventListener('keydown', (e) => {
      const c = e.code;
      if (this.calib) {
        if (c === 'Space' || c === 'KeyJ') {
          e.preventDefault();
          if (!e.repeat) this.calibTap(e.timeStamp);
        }
        return;
      }
      if (this.state === 'splash' && !e.repeat) {
        this.enter();
        return;
      }
      if (this.hub.talking && (this.state === 'play' || this.state === 'title')) {
        e.preventDefault();
        if (e.repeat) return;
        const H = this.hub;
        if (/^(Digit|Numpad)[12]$/.test(c)) H.pick(+c.slice(-1) - 1);
        else if (c === 'Escape') H.skip();
        else if (['Space', 'Enter', 'NumpadEnter', 'KeyE', 'KeyF', 'KeyJ'].includes(c)) H.advance();
        else if (['KeyA', 'ArrowLeft', 'KeyW', 'ArrowUp'].includes(c)) H.move(-1);
        else if (['KeyD', 'ArrowRight', 'KeyS', 'ArrowDown'].includes(c)) H.move(1);
        return;
      }
      if (this.state === 'play' && this.game) {
        if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(c)) e.preventDefault();
        // 练功房学完：Enter 回客栈
        if ((c === 'Enter' || c === 'NumpadEnter') && this.game.tutDone && !e.repeat) {
          this.toHub('train');
          return;
        }
        if (!e.repeat) {
          const g = this.game;
          switch (c) {
            case 'ShiftLeft':
            case 'ShiftRight':
            case 'KeyL':
              g.onDodge(e.timeStamp);
              break;
            case 'Space':
              g.onJump(e.timeStamp);
              break;
            case 'KeyE':
              g.onQi(e.timeStamp);
              break;
            case 'KeyQ':
              g.onUlt(e.timeStamp);
              break;
            case 'KeyF':
              g.onHeal();
              break;
            case 'KeyJ':
              g.onAttack(e.timeStamp);
              break;
            case 'KeyR':
              g.onReload();
              break;
            case 'Digit1':
            case 'Digit2':
            case 'Digit3':
              g.onSlot(+c.slice(-1) - 1);
              break;
            case 'KeyK':
              this.parryHeld = true;
              g.onParry(e.timeStamp);
              break;
            case 'Tab':
              g.toggleLock();
              break;
            case 'Escape':
            case 'KeyP':
              this.pause();
              break;
          }
        }
        this.keys[c] = true;
      } else if (this.state === 'pause' && (c === 'Escape' || c === 'KeyP') && !e.repeat) {
        this.resume();
      }
    });
    addEventListener('keyup', (e) => {
      this.keys[e.code] = false;
      if (e.code === 'KeyK') this.parryHeld = false;
      if (e.code === 'KeyJ') this.game?.onAttackUp(e.timeStamp);
    });
    addEventListener('blur', () => {
      this.keys = {};
      this.parryHeld = false;
      if (this.state === 'play' && !this.fallback) this.pause();
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.pause();
    });
  }

  // ---------- 界面 ----------
  bindUI() {
    const go = (id) => {
      this.audio.ui();
      if (id === 'duel') this.renderDuel();
      if (id === 'hub') return this.toHub();
      if (id === 'title') return this.toTitle();
      this.show(id);
    };
    document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
    $('s-splash').addEventListener('click', () => this.enter());
    $('t-go').addEventListener('click', () => (this.audio.ui(), this.goOn()));
    $('t-new').addEventListener('click', () => {
      this.audio.ui();
      if (!this.askNew) {
        this.askNew = true;
        $('t-new').firstChild.textContent = '当真清空？';
        return;
      }
      this.newGame();
    });
    $('helpBack').addEventListener('click', () => (this.audio.ui(), this.back()));
    $('p-resume').addEventListener('click', () => this.resume());
    $('p-retry').addEventListener('click', () => (this.cur.level ? this.startLevel(this.cur.id) : this.startStage(this.cur)));
    $('p-set').addEventListener('click', () => this.show('settings'));
    $('p-quit').addEventListener('click', () => (PR.camp && PR.camp.done['0'] ? this.toHub(this.cur?.level ? 'map' : 'train') : this.toTitle()));
    $('lr-retry').addEventListener('click', () => this.startLevel(this.cur.id));
    $('lr-hub').addEventListener('click', () => (PR.camp.done['0'] ? this.toHub('map') : this.toTitle()));
    $('lr-next').addEventListener('click', () => this.startLevel(nextId(PR.camp)));
    $('setBack').addEventListener('click', () => {
      this.audio.ui();
      this.stopCalib();
      this.back();
    });
    const rng = (id, key, fmt, after) => {
      const el = $(id);
      const out = $(id + 'v');
      el.addEventListener('input', () => {
        S[key] = parseFloat(el.value);
        if (out) out.textContent = fmt(S[key]);
        after && after();
        save();
      });
    };
    const vol = () => this.audio.setVol(S.music, S.sfx);
    rng('o-music', 'music', (v) => Math.round(v * 100), vol);
    rng('o-sfx', 'sfx', (v) => Math.round(v * 100), vol);
    rng('o-sens', 'sens', (v) => v.toFixed(2));
    rng('o-fov', 'fov', (v) => v + '°');
    rng('o-offset', 'offset', (v) => (v > 0 ? '+' : '') + v + ' ms', () => {
      if (this.game) this.cond.offset = S.offset / 1000;
    });
    $('o-quality').addEventListener('change', (e) => {
      S.quality = e.target.value;
      this.renderer.setPixelRatio(this.pixelRatio());
      this.resize();
      save();
    });
    $('o-lockon').addEventListener('change', (e) => {
      S.lockon = e.target.checked;
      if (this.game) this.game.lockOn = S.lockon;
      save();
    });
    $('o-invert').addEventListener('change', (e) => {
      S.invert = e.target.checked;
      save();
    });
    $('calib').addEventListener('click', () => (this.calib ? this.stopCalib() : this.startCalib()));
    $('caltap').addEventListener('pointerdown', (e) => {
      if (this.calib) this.calibTap(e.timeStamp);
    });
  }
  // 设置 / 要诀 的返回：从哪来回哪去
  back() {
    if (this.state === 'pause') return this.show('pause');
    if (this.prevScreen === 'hub') {
      this.hub.render();
      return this.show('hub');
    }
    this.show('title');
  }
  applySettingsUI() {
    const set = (id, v, txt) => {
      $(id).value = v;
      if ($(id + 'v')) $(id + 'v').textContent = txt;
    };
    set('o-music', S.music, Math.round(S.music * 100));
    set('o-sfx', S.sfx, Math.round(S.sfx * 100));
    set('o-sens', S.sens, S.sens.toFixed(2));
    set('o-fov', S.fov, S.fov + '°');
    set('o-offset', S.offset, (S.offset > 0 ? '+' : '') + S.offset + ' ms');
    $('o-quality').value = S.quality;
    $('o-lockon').checked = !!S.lockon;
    $('o-invert').checked = !!S.invert;
  }
  // ---------- 节拍校准 ----------
  startCalib() {
    if (!this.audio.ctx) return;
    if (this.game) {
      $('calmsg').textContent = '请回到主界面后再校准';
      return;
    }
    this.audio.ctx.resume();
    this.calib = { taps: [] };
    const c = this.cond;
    c.offset = 0;
    c.start(
      {
        def: { bpm: 100 },
        play: (cd, step, t) => {
          if (step % 4 === 0) {
            cd.e.block(t, 0.5, step % 16 === 0 ? 1.3 : 1, cd.e.sfx);
            cd.e.drum(t, 0.6, 1, cd.e.sfx);
          }
        },
      },
      0.3,
    );
    $('calib').textContent = '停止';
    $('calmsg').textContent = '跟着节拍按 空格 或点击下方方块（至少 8 次）';
    $('caltap').classList.add('on');
  }
  calibTap(ms) {
    const c = this.cond;
    const b = c.at(ms);
    const off = (b - Math.round(b)) * c.bd;
    this.calib.taps.push(off);
    const t = $('caltap');
    t.classList.remove('hit');
    void t.offsetWidth;
    t.classList.add('hit');
    const arr = this.calib.taps.slice(2);
    if (arr.length >= 8) {
      const sorted = arr.slice(-10).sort((a, b) => a - b);
      const med = sorted[Math.floor(sorted.length / 2)];
      S.offset = Math.round(clamp(med * 1000, -200, 200) / 5) * 5;
      save();
      this.applySettingsUI();
      $('calmsg').textContent = `校准完成：${S.offset > 0 ? '+' : ''}${S.offset} ms`;
      this.stopCalib(true);
    } else $('calmsg').textContent = `已记录 ${this.calib.taps.length} 次…`;
  }
  stopCalib(keepMsg) {
    if (!this.calib) return;
    this.calib = null;
    $('calib').textContent = '自动校准';
    $('caltap').classList.remove('on');
    if (!keepMsg) $('calmsg').textContent = '';
    this.cond.stop();
    if (this.state === 'title') this.playTitleMusic();
  }

  // ---------- 主循环 ----------
  loop(t) {
    requestAnimationFrame((tt) => this.loop(tt));
    this.governRes(t - this.last);
    const dt = Math.min(0.05, (t - this.last) / 1000);
    this.last = t;
    const r = this.renderer;
    this.hub.tick();
    if (this.state === 'play' && this.game) {
      if (this.fallback && !this.locked && this.mouse.in && !this.game.lockOn) {
        const ex = this.mouse.x / innerWidth;
        if (ex < 0.06) this.game.p.yaw += dt * 2.2 * (1 - ex / 0.06);
        if (ex > 0.94) this.game.p.yaw -= dt * 2.2 * ((ex - 0.94) / 0.06);
      }
      const k = this.keys;
      if (!this.game.lockOn && !this.game.talking) {
        if (k.ArrowLeft) this.game.p.yaw += dt * 2.4;
        if (k.ArrowRight) this.game.p.yaw -= dt * 2.4;
        if (k.ArrowUp) this.game.p.pitch = Math.min(1.3, this.game.p.pitch + dt * 1.6);
        if (k.ArrowDown) this.game.p.pitch = Math.max(-1.3, this.game.p.pitch - dt * 1.6);
      }
      $('lockhint').classList.toggle('on', !this.locked && !this.fallback && !this.hub.talking);
      this.game.update(dt);
      this.game.render(r);
    } else if (this.game && (this.state === 'pause' || this.state === 'over')) {
      this.game.render(r);
    } else if (this.title) {
      this.title.update(dt);
      this.title.render(r);
    }
  }
}

const WIN_LINES = {
  '0': '雨停了，师父没有等到天亮。',
  '1-1': '竹叶落尽，纸面具碎了一地。',
  '1-2': '曲成，阵开。',
  '1-3': '第一叠谱，入手。',
  f: '满城灯火，都作赏钱。',
  '2-1': '镖在，人也在。',
  '2-2': '三堆火，照亮了断刀崖。',
  '2-3': '第二叠谱，入手。',
  '3-1': '衣角沾了水，月亮没有碎。',
  '3-2': '灯还亮着，谱子已经不在了。',
  '3-3': '第三叠谱，入手。它自己响了起来。',
  '4-1': '庭院里再没有别人了。',
  '4-2': '曲终。',
};

async function boot(data) {
  loadSaved(data || {});
  window.claude?.hot?.snapshot?.(() => ({ S, PR }));
  const coarse = matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
  if (coarse) $('mobile').classList.add('on');
  // 在游戏大厅里独立打开时才显示「← 游戏大厅」；嵌在别的页面（iframe）里时隐藏
  if (window.top !== window.self) document.body.classList.add('framed');
  loadUI(0.62, '起炉筑基');
  await nextFrame();
  let app;
  try {
    app = new App();
  } catch (e) {
    loadDone();
    $('nogl').classList.add('on');
    console.error(e);
    return;
  }
  window.__jl = app;
  window.__dbg = { POSES, STAGES, TUTORIAL, WEAPONS, levelById, fixCamp, newCamp, get PR() { return PR; } };
  window.__dbg.makeDuelStage = makeDuelStage;
  try {
    await app.buildTitle(0.7, 0.92);
  } catch (e) {
    console.error(e);
  }
  loadUI(0.94, '题字');
  const f = document.fonts;
  const ready = f && f.load ? Promise.race([Promise.all([f.load('64px "Ma Shan Zheng"', '危破格闪跃剑律斩'), f.ready]), new Promise((r) => setTimeout(r, 2500))]) : Promise.resolve();
  await ready.catch(() => {});
  loadUI(1, '就绪');
  await nextFrame();
  app.loading = false;
  loadDone();
  $('s-splash').classList.add('ready');
}

const hot = window.claude?.hot;
if (hot?.ready) hot.ready(boot);
else boot(hot?.data ?? {});
