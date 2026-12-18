// 人物 / 第一人称特写截图（chars 代理用）
// DIST=dist-x SHOTS=/tmp/x node tools/t6-chars.cjs close <关卡0-2|-1> [姿势...]
// DIST=dist-x SHOTS=/tmp/x node tools/t6-chars.cjs vm <关卡0-2|-1>
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const root = process.env.DIST || require('path').join(__dirname, '..', 'dist');
const PORT = 20000 + Math.floor(Math.random() * 20000);
const srv = http.createServer((q, s) => { let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, d) => { if (e) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); s.end(d); }); }).listen(PORT);
const OUT = (process.env.SHOTS || '/tmp/jl-shots') + '/'; fs.mkdirSync(OUT, { recursive: true });
const mode = process.argv[2] || 'close';
const stageIdx = +(process.argv[3] || 0);
const extra = process.argv.slice(4);
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const pg = await b.newPage({ viewport: { width: 900, height: 600 } });
  const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR: ' + e.message));
  pg.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)); });
  await pg.goto(`http://localhost:${PORT}/?hq`, { waitUntil: 'load' });
  await pg.waitForFunction(() => window.__jl && !window.__jl.loading, null, { timeout: 120000 }); // 等加载器跑完
  await pg.waitForTimeout(1500);
  await pg.mouse.click(450, 300);
  await pg.waitForTimeout(800);
  await pg.evaluate((i) => window.__jl.startStage(i < 0 ? window.__dbg.TUTORIAL : window.__dbg.STAGES[i]), stageIdx);
  await pg.waitForTimeout(1500);
  if (mode === 'close') {
    const poses = extra.length ? extra : ['idle', 'guard', 'windR', 'slashR', 'chop', 'thrust', 'sweep', 'cast', 'stagger'];
    await pg.evaluate(() => {
      const g = window.__jl.game;
      g.hud.show(false);
      g.render = function (r) { r.clear(); r.render(this.scene, this.camera); };
      g._cam = { d: 3.2, a: 0.5, h: 1.2, ty: 1.0, fov: 38 };
      g.updateCamera = function () {
        const c = this._cam, B = this.boss, cam = this.camera;
        const sc = B.model.scale || 1;
        cam.position.set(B.pos.x + Math.sin(c.a) * c.d * sc, c.h * sc, B.pos.z + Math.cos(c.a) * c.d * sc);
        cam.fov = c.fov; cam.updateProjectionMatrix();
        cam.lookAt(B.pos.x, c.ty * sc, B.pos.z);
        cam.updateMatrixWorld();
      };
    });
    const shots = [];
    for (const p of poses) shots.push([p, { d: 3.4, a: 0.55, h: 1.25, ty: 0.95, fov: 40 }, p]);
    shots.push(['idle', { d: 1.25, a: 0.25, h: 1.62, ty: 1.5, fov: 34 }, 'face']);
    shots.push(['idle', { d: 1.25, a: 2.9, h: 1.62, ty: 1.45, fov: 36 }, 'back']);
    shots.push(['guard', { d: 1.9, a: -0.6, h: 1.3, ty: 1.15, fov: 36 }, 'mid']);
    for (const [p, cam, tag] of shots) {
      await pg.evaluate(([p, cam]) => { const g = window.__jl.game; g.boss.dbgPose = p; g.boss.yaw = 0; g.boss.pos.set(0, 0, -3); g.p.pos.set(0, 0, 6); g._cam = cam; }, [p, cam]);
      await pg.waitForTimeout(700);
      await pg.screenshot({ path: OUT + 'c-' + tag + '.png', clip: { x: 225, y: 0, width: 450, height: 600 } });
    }
  } else if (mode === 'vmtry') {
    // 试摆第一人称：extra[0] 为 JSON [[pos,rot,lhEuler?,lhPos?,lhRot?], ...]
    const C = JSON.parse(extra[0]);
    await pg.evaluate(() => {
      const g = window.__jl.game;
      g.hud.show(false);
      const orig = g.updateVM;
      g.updateVM = function (dt, b) {
        this.p.hp = this.p.maxHp;
        this.boss.dbgPose = 'idle';
        this.boss.pos.set(0, 0, -2);
        this.p.guard = false;
        this.vmAnim = null;
        const c = this._try;
        this.p.healT = c && c[3] ? 0.5 : 0;
        orig.call(this, dt, b);
        if (!c) return;
        const vm = this.vm;
        vm.rig.position.set(...c[0]);
        vm.rig.rotation.set(...c[1]);
        vm.armR.g.position.set(0.6, -0.9, 0.12);
        vm.armR.g.lookAt(vm.rig.position);
        vm.armR.g.scale.set(1, 1, vm.armR.g.position.distanceTo(vm.rig.position));
        if (c[2]) vm.lh.children[0].rotation.set(...c[2]);
        if (c[3]) {
          vm.lh.position.set(...c[3]);
          vm.lh.rotation.set(...c[4]);
          vm.armL.g.position.set(-0.6, -0.95, 0.1);
          vm.armL.g.lookAt(vm.lh.position);
          vm.armL.g.scale.set(1, 1, vm.armL.g.position.distanceTo(vm.lh.position));
        }
        vm.root.updateMatrixWorld(true);
      };
    });
    for (let i = 0; i < C.length; i++) {
      await pg.evaluate((c) => { const g = window.__jl.game; g._try = c; g.p.yaw = 0; g.p.pitch = -0.04; g.p.pos.set(0, 0, 2.5); }, C[i]);
      await pg.waitForTimeout(500);
      await pg.screenshot({ path: OUT + 'try-' + i + '.png' });
    }
  } else {
    // 第一人称：冻结在动画的某一时刻
    await pg.evaluate(() => {
      const g = window.__jl.game;
      g.hud.show(false);
      g.boss.pos.set(0, 0, -2);
      const orig = g.updateVM;
      g.updateVM = function (dt, b) {
        const f = this._fz;
        if (f) {
          this.vmAnim = f.name ? { name: f.name, t: Math.max(0, f.t - dt) } : null;
          this.p.guard = !!f.guard;
          this.p.healT = f.heal || 0;
        }
        this.p.hp = this.p.maxHp;
        this.boss.dbgPose = 'idle';
        this.boss.pos.set(0, 0, -2);
        return orig.call(this, dt, b);
      };
    });
    const list = [
      ['idle', {}], ['guard', { guard: 1 }],
      ['slashA-0', { name: 'slashA', t: 0.02 }], ['slashA-1', { name: 'slashA', t: 0.09 }], ['slashA-2', { name: 'slashA', t: 0.2 }],
      ['slashB-0', { name: 'slashB', t: 0.02 }], ['slashB-1', { name: 'slashB', t: 0.09 }], ['slashB-2', { name: 'slashB', t: 0.2 }],
      ['parryHit', { name: 'parryHit', t: 0.04 }], ['parryFlick', { name: 'parryFlick', t: 0.01 }],
      ['thrust-0', { name: 'thrust', t: 0.01 }], ['thrust-1', { name: 'thrust', t: 0.12 }],
      ['heal-1', { name: 'heal', t: 0.2, heal: 0.9 }], ['heal-2', { name: 'heal', t: 0.5, heal: 0.5 }],
      ['death', { name: 'death', t: 0.3 }], ['ult', { name: 'ult', t: 0.4 }],
    ];
    const only = process.env.FR ? process.env.FR.split(',') : null;
    for (const [tag, f] of list) {
      if (only && !only.includes(tag)) continue;
      await pg.evaluate((f) => { const g = window.__jl.game; g._fz = f; g.p.yaw = 0; g.p.pitch = -0.04; g.p.pos.set(0, 0, 2.5); }, f);
      await pg.waitForTimeout(600);
      await pg.screenshot({ path: OUT + 'vm-' + tag + '.png' });
    }
  }
  console.log(errs.join('\n'));
  await b.close(); srv.close();
})();
