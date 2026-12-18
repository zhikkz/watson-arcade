import * as THREE from 'three';
import { AudioEngine, Conductor, makeSong } from './audio.js';
import { STAGES, TUTORIAL, TITLE_SONG, DIFFS, DEATH_LINES } from './data.js';
import { HUD } from './hud.js';
import { Game } from './game.js';
import { DuelGame, makeDuelStage, renderDuelSetup, showDuelResult } from './duel.js';
import { buildWorld, disposeScene, makeEnvMap } from './world.js';
import { buildHumanoid, POSES, applyPose, Ribbon } from './models.js';
import { clamp } from './util.js';
import { Post } from './post.js';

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
  '敌人的每一招都落在拍子上——听音辨招，合拍出剑。',
  '金色「格」按右键弹反，红色「闪」按 Shift，青色「跃」按空格。',
  '合拍出剑省体力；乱拍出剑只会被格开。',
  '对手架势满了会露出破绽：贴近左键，或用剑气远程绝杀。',
  '每场三壶酒，按 F 饮下回血；饮酒时挨打会洒。',
  '内力满时按 Q，施展绝技「万剑归宗」。',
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
  }

  // ---------- 流程 ----------
  async enter() {
    if (this.loading || this.state !== 'splash') return;
    this.state = 'title';
    this.show('title');
    try {
      await this.audio.init();
    } catch (e) {}
    this.audio.setVol(S.music, S.sfx);
    if (this.state === 'title') this.playTitleMusic();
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
    const sub = stage.duel ? '人机对战' : stage.tutorial ? '新手教学' : stage.chapter ? `${stage.chapter} · ${stage.boss.title} ${stage.boss.name}` : '';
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
      this.game = stage.duel ? new DuelGame(this, stage) : new Game(this, stage, S.diff);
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
  async toTitle() {
    if (this.loading) return;
    this.cond.stop();
    if (this.game) {
      this.game.dispose();
      this.game = null;
    }
    this.hud.show(false);
    if (!this.title) {
      this.loading = true;
      this.state = 'loading';
      this.unlock();
      loadUI(0, '归山', '剑律', '琴剑江湖', LOAD_TIPS[Math.floor(Math.random() * LOAD_TIPS.length)]);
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
    this.show('title');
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
  onDeath(g) {
    this.cond.stop();
    $('dline').textContent = DEATH_LINES[Math.floor(Math.random() * DEATH_LINES.length)];
    const tips = [
      '金色「格」在抵达中心的一瞬按右键，比一直按住更强。',
      '红色「危」只能闪避，青色「危」只能跃起。',
      '合拍出剑才能破开防御，乱拍只会被格开。',
      '架势条满即露破绽：贴近左键或用剑气命中即可绝杀，一击削去四分之一气血。',
      '内力满时按 Q，十二把飞剑随节拍齐出。',
      '觉得节拍对不上？去设置里做一次「自动校准」。',
    ];
    $('dtip').textContent = '要诀：' + tips[Math.floor(Math.random() * tips.length)];
    this.state = 'over';
    this.show('death');
    this.unlock();
  }
  onWin(g) {
    this.cond.stop();
    const st = g.stats;
    const acc = st.beatTotal ? st.onBeat / st.beatTotal : 1;
    let gr;
    if (st.hits <= 1 && acc >= 0.8) gr = ['绝世', 4];
    else if (st.hits <= 4 && acc >= 0.65) gr = ['宗师', 3];
    else if (st.hits <= 8) gr = ['大侠', 2];
    else gr = ['少侠', 1];
    const key = g.stage.id;
    const prev = PR.best[key];
    const dk = ['easy', 'normal', 'hard'].indexOf(g.diffKey);
    const score = gr[1] + dk * 10;
    if (!prev || prev.score < score) PR.best[key] = { score, grade: gr[0], diff: DIFFS[g.diffKey].name };
    save();
    const mm = Math.floor(st.time / 60);
    const ss = Math.floor(st.time % 60);
    $('rtitle').textContent = `${g.stage.chapter} · ${g.stage.title}`;
    $('rline').textContent = g.stage.win;
    $('rgrade').textContent = gr[0];
    $('rstats').innerHTML = [
      ['用时', `${mm}:${String(ss).padStart(2, '0')}`],
      ['合拍率', `${Math.round(acc * 100)}%`],
      ['完美弹反', st.perfect],
      ['最高连韵', st.maxCombo],
      ['绝杀', st.deathblows],
      ['受创', st.hits],
    ]
      .map(([a, b]) => `<div><small>${a}</small><b>${b}</b></div>`)
      .join('');
    const idx = STAGES.indexOf(g.stage);
    const nx = $('rnext');
    nx.style.display = idx >= 0 && idx < STAGES.length - 1 ? '' : 'none';
    $('rfinal').style.display = idx === STAGES.length - 1 ? '' : 'none';
    this.state = 'over';
    this.show('result');
    this.unlock();
  }
  markTutorial() {
    PR.tut = true;
    document.body.classList.remove('newbie');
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
  lock() {
    if (this.fallback) return;
    const el = $('app');
    try {
      const p = el.requestPointerLock({ unadjustedMovement: true });
      if (p && p.catch)
        p.catch(() => {
          try {
            const p2 = el.requestPointerLock();
            if (p2 && p2.catch) p2.catch(() => this.lockFailed());
          } catch (e) {
            this.lockFailed();
          }
        });
    } catch (e) {
      try {
        el.requestPointerLock();
      } catch (e2) {
        this.lockFailed();
      }
    }
  }
  lockFailed() {
    if (this.locked) return;
    this.lockFails = (this.lockFails || 0) + 1;
    if (this.lockFails >= 2) this.fallback = true;
  }
  unlock() {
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
      }
      if (was && !this.locked && this.state === 'play') this.pause();
    });
    document.addEventListener('pointerlockerror', () => this.lockFailed());
    addEventListener('mousemove', (e) => {
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      this.mouse.in = true;
      if (this.state !== 'play' || !this.game) return;
      if (!this.locked && !this.fallback) return;
      if (this.game.lockOn) return;
      const P = this.game.p;
      if (P.dead) return;
      const k = 0.0022 * S.sens;
      P.yaw -= e.movementX * k;
      P.pitch = clamp(P.pitch - e.movementY * k * (S.invert ? -1 : 1), -1.35, 1.35);
    });
    document.addEventListener('mouseleave', () => (this.mouse.in = false));
    addEventListener('mousedown', (e) => {
      if (this.state !== 'play' || !this.game) return;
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
    });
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
      if (this.state === 'play' && this.game) {
        if (['Space', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(c)) e.preventDefault();
        // 新手教学学完：Enter 直接去「闯荡江湖」
        if ((c === 'Enter' || c === 'NumpadEnter') && this.game.tutDone && !e.repeat) {
          this.toTitle().then(() => {
            this.renderStages();
            this.show('stages');
          });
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
      // 第一次直接去闯关 / 对战时，先问一句要不要学基本功（只问一次）
      if ((id === 'stages' || id === 'duel') && !PR.tut && !PR.tutAsked) {
        PR.tutAsked = true;
        save();
        this.pendingGo = id;
        return this.show('first');
      }
      if (id === 'stages') this.renderStages();
      if (id === 'duel') this.renderDuel();
      if (id === 'tut') return this.startStage(TUTORIAL);
      if (id === 'title') return this.state === 'over' || this.state === 'pause' ? this.toTitle() : this.show('title');
      this.show(id);
    };
    document.querySelectorAll('[data-go]').forEach((b) => b.addEventListener('click', () => go(b.dataset.go)));
    $('s-splash').addEventListener('click', () => this.enter());
    $('f-tut').addEventListener('click', () => (this.audio.ui(), this.startStage(TUTORIAL)));
    $('f-skip').addEventListener('click', () => go(this.pendingGo || 'stages'));
    $('p-resume').addEventListener('click', () => this.resume());
    $('p-retry').addEventListener('click', () => this.startStage(this.cur));
    $('p-set').addEventListener('click', () => this.show('settings'));
    $('p-quit').addEventListener('click', () => this.toTitle());
    $('d-retry').addEventListener('click', () => this.startStage(this.cur));
    $('d-quit').addEventListener('click', () => this.toTitle());
    $('r-retry').addEventListener('click', () => this.startStage(this.cur));
    $('rnext').addEventListener('click', () => this.startStage(STAGES[STAGES.indexOf(this.cur) + 1]));
    $('r-quit').addEventListener('click', () => this.toTitle());
    $('setBack').addEventListener('click', () => {
      this.audio.ui();
      this.stopCalib();
      this.show(this.state === 'pause' ? 'pause' : 'title');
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
  renderStages() {
    $('diff').innerHTML = Object.entries(DIFFS)
      .map(([k, d]) => `<button class="${S.diff === k ? 'on' : ''}" data-d="${k}"><b>${d.name}</b><small>${d.desc}</small></button>`)
      .join('');
    $('diff')
      .querySelectorAll('button')
      .forEach((b) =>
        b.addEventListener('click', () => {
          S.diff = b.dataset.d;
          save();
          this.audio.ui();
          this.renderStages();
        }),
      );
    const all = [...STAGES.map((s, i) => [s, i]), [TUTORIAL, -1]];
    $('cards').innerHTML = all
      .map(([s, i]) => {
        const best = PR.best[s.id];
        const seal = i < 0 ? (PR.tut ? '<i class="seal">圆满</i>' : '') : best ? `<i class="seal">${best.grade}</i>` : '';
        const bpm = s.song.bpm2 && s.song.bpm2 !== s.song.bpm ? `♩ ${s.song.bpm} → ${s.song.bpm2}` : `♩ ${s.song.bpm}`;
        return `<button class="card c-${s.env}" data-i="${i}">
          <small>${s.chapter}</small><b>${s.title}</b>
          <span>${s.boss.title} · ${s.boss.name}</span>
          <em>${bpm}${best && i >= 0 ? ' · ' + best.diff : ''}</em>${seal}</button>`;
      })
      .join('');
    $('cards')
      .querySelectorAll('.card')
      .forEach((c) =>
        c.addEventListener('click', () => {
          this.audio.ui();
          const i = +c.dataset.i;
          this.startStage(i < 0 ? TUTORIAL : STAGES[i]);
        }),
      );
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
    if (this.state === 'play' && this.game) {
      if (this.fallback && !this.locked && this.mouse.in && !this.game.lockOn) {
        const ex = this.mouse.x / innerWidth;
        if (ex < 0.06) this.game.p.yaw += dt * 2.2 * (1 - ex / 0.06);
        if (ex > 0.94) this.game.p.yaw -= dt * 2.2 * ((ex - 0.94) / 0.06);
      }
      const k = this.keys;
      if (!this.game.lockOn) {
        if (k.ArrowLeft) this.game.p.yaw += dt * 2.4;
        if (k.ArrowRight) this.game.p.yaw -= dt * 2.4;
        if (k.ArrowUp) this.game.p.pitch = Math.min(1.3, this.game.p.pitch + dt * 1.6);
        if (k.ArrowDown) this.game.p.pitch = Math.max(-1.3, this.game.p.pitch - dt * 1.6);
      }
      $('lockhint').classList.toggle('on', !this.locked && !this.fallback);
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

async function boot(data) {
  loadSaved(data || {});
  window.claude?.hot?.snapshot?.(() => ({ S, PR }));
  const coarse = matchMedia('(pointer: coarse)').matches && !matchMedia('(pointer: fine)').matches;
  if (coarse) $('mobile').classList.add('on');
  // 在游戏大厅里独立打开时才显示「← 游戏大厅」；嵌在别的页面（iframe）里时隐藏
  if (window.top !== window.self) document.body.classList.add('framed');
  if (!PR.tut) document.body.classList.add('newbie');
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
  window.__dbg = { POSES, STAGES, TUTORIAL };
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
