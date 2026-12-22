// 场景检查：冻结对局逻辑，摄像机绕场拍多个视角 + 特效样张，打印绘制调用数 / 三角形数 / 估算帧率
// 用法: DIST=dist-world SHOTS=/tmp/world node tools/t7-world.cjs <0|1|2|-1|duel:court|title> [high|low] [标签] [宽] [高]
const { chromium } = require('playwright');
const http = require('http'); const fs = require('fs'); const path = require('path');
const root = process.env.DIST || require('path').join(__dirname, '..', 'dist');
const PORT = 20000 + Math.floor(Math.random() * 20000);
const srv = http.createServer((q, s) => { let p = path.join(root, decodeURIComponent(q.url.split('?')[0])); if (p.endsWith('/')) p += 'index.html'; fs.readFile(p, (e, d) => { if (e) { s.writeHead(404); s.end(); return; } s.writeHead(200, { 'Content-Type': p.endsWith('.js') ? 'text/javascript' : 'text/html; charset=utf-8' }); s.end(d); }); }).listen(PORT);
const OUT = (process.env.SHOTS || '/tmp/world') + '/'; fs.mkdirSync(OUT, { recursive: true });
const which = process.argv[2] || '0';
const quality = process.argv[3] || 'high';
const tag = process.argv[4] || ('w' + which.replace(':', '-') + '-' + quality);
const W = +(process.argv[5] || 1280), H = +(process.argv[6] || 720);
const VIEWS = (process.env.VIEWS || 'player,back,side,over,edge,sky,fx').split(',');
(async () => {
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'] });
  const pg = await b.newPage({ viewport: { width: W, height: H } });
  pg.setDefaultTimeout(180000);
  const errs = [];
  pg.on('pageerror', e => errs.push('PAGEERR: ' + e.message + '\n' + (e.stack || '').slice(0, 800)));
  pg.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/GPU stall/.test(m.text())) errs.push(m.type() + ': ' + m.text().slice(0, 300)); });
  await pg.goto(`http://localhost:${PORT}/?hq`, { waitUntil: 'load' });
  await pg.waitForFunction(() => window.__jl && !window.__jl.loading, null, { timeout: 120000 }); // 等加载器跑完
  await pg.waitForTimeout(1500);
  await pg.mouse.click(W / 2, H / 2);
  await pg.waitForTimeout(1200);
  const t0 = Date.now();
  if (which === 'title') {
    await pg.evaluate((q) => { window.__jl.S.quality = q; }, quality);
    await pg.waitForTimeout(2500);
    await pg.screenshot({ path: OUT + tag + '-title.png' });
    await pg.evaluate(() => document.querySelectorAll('.scr').forEach((s) => (s.style.visibility = 'hidden')));
    await pg.waitForTimeout(600);
    await pg.screenshot({ path: OUT + tag + '-title-bare.png' });
    const info = await pg.evaluate(async () => {
      const r = window.__jl.renderer; const f0 = performance.now(); let n = 0;
      await new Promise((res) => { const tick = () => { n++; if (performance.now() - f0 < 2000) requestAnimationFrame(tick); else res(); }; requestAnimationFrame(tick); });
      return { calls: r.info.render.calls, tris: r.info.render.triangles, fps: (n / 2).toFixed(1), tex: r.info.memory.textures, geo: r.info.memory.geometries };
    });
    console.log('TITLE', JSON.stringify(info));
  } else {
    const built = await pg.evaluate(async ([w, q]) => {
      const app = window.__jl;
      app.S.quality = q;
      let st;
      if (w.startsWith('duel:')) {
        return 'duel';
      }
      const i = +w;
      st = i < 0 ? window.__dbg.TUTORIAL : window.__dbg.STAGES[i];
      const t = performance.now();
      await app.startStage(st);
      return (performance.now() - t).toFixed(0);
    }, [which, quality]);
    if (built === 'duel') {
      // 人机对战：经由菜单的 duel 配置开局
      // 人机对战：经由菜单开局（场地按钮 data-a，开始按钮 #d-go）
      await pg.evaluate(() => window.__jl.goDuel());
      await pg.waitForTimeout(600);
      await pg.click(`#d-arenas [data-a="${which.split(':')[1]}"]`);
      await pg.waitForTimeout(300);
      await pg.click('#d-go');
      await pg.waitForTimeout(800);
    }
    console.log('build ms', built);
    await pg.waitForTimeout(1500);
    await pg.evaluate(() => {
      const app = window.__jl; const g = app.game;
      window.__cam = { p: [0, 1.62, 7], t: [0, 1.4, 0] };
      app.hud.show(false);
      document.querySelectorAll('.hud, #hud, #lockhint').forEach((e) => (e.style.display = 'none'));
      g.update = (rdt) => {
        const c = g.camera;
        c.position.set(...window.__cam.p);
        c.up.set(0, 1, 0);
        c.lookAt(...window.__cam.t);
        if (c.fov !== 72) { c.fov = 72; c.updateProjectionMatrix(); }
        c.updateMatrixWorld();
        g.world.update(rdt, g.c.now(), c);
        if (!window.__fxFreeze) g.fx.update(rdt);
        if (window.__fxTick) window.__fxTick(g);
      };
      g.render = (r) => { r.clear(); r.render(g.scene, g.camera); };
    });
    const views = {
      player: { p: [0, 1.62, 7], t: [0, 1.3, -6] },
      back: { p: [0, 1.62, -6], t: [0, 2.2, 14] },
      side: { p: [-9, 1.62, 2], t: [8, 2.0, -3] },
      over: { p: [0, 13, 24], t: [0, 0, 0] },
      edge: { p: [3, 1.62, -13], t: [7, 2.4, -40] },
      sky: { p: [0, 1.62, 6], t: null },
      low: { p: [6, 0.6, 8], t: [-6, 1.0, -8] },
      fx: { p: [0, 1.62, 4.5], t: [0, 1.3, 0], ft: 0.1 },
      fx2: { p: [0, 1.62, 4.5], t: [0, 1.3, 0], ft: 0.42 },
      fx3: { p: [0, 2.6, 4.2], t: [0, 0.2, 0], ft: 1.6 },
    };
    for (const v of VIEWS) {
      const V = views[v];
      await pg.evaluate(([V, v, HACK]) => {
        let t = V.t;
        const g = window.__jl.game;
        if (!t) {
          // 朝月 / 日方向看
          const m = g.scene.children.find((o) => o.material && o.material.uniforms && o.material.uniforms.sun);
          const s = m ? m.material.uniforms.sun.value : { x: 0, y: 0.3, z: -1 };
          t = [V.p[0] + s.x * 10, V.p[1] + s.y * 10, V.p[2] + s.z * 10];
        }
        window.__cam = { p: V.p, t };
        window.__fxTick = null;
        window.__fxFreeze = false;
        if (V.ft) {
          let k = 0;
          window.__fxTick = (g) => {
            k++;
            const V3 = g.camera.position.constructor;
            if (k === 2) {
              window.__fxFreeze = true;
              g.fx.sparks(new V3(-0.9, 1.5, 0), 34, 0xffd36a, 7);
              g.fx.glow(new V3(-0.9, 1.5, 0), 0xfff0b0, 1.4, 0.25);
              g.fx.ink(new V3(0.9, 1.4, 0), false, 1.8);
              g.fx.ink(new V3(0.2, 0.9, 0.5), true, 0.9);
              g.fx.shock(new V3(0, 0.1, 0.5), 0x7fe8ff, 2.5, 0.4);
              g.fx.sparks(new V3(0.0, 2.2, 0), 16, 0x9fe8ff, 5);
              for (let i = 0; i < Math.round(V.ft * 60); i++) g.fx.update(1 / 60);
              if (window.__fxHack) window.__fxHack(g);
            }
          };
        }
        if (HACK) window.__fxHack = new Function('g', HACK);
      }, [V, v, process.env.FXHACK || '']);
      await pg.waitForTimeout(V.ft ? 2500 : 1400);
      await pg.screenshot({ path: OUT + tag + '-' + v + '.png' });
    }
    const info = await pg.evaluate(async () => {
      const r = window.__jl.renderer; const f0 = performance.now(); let n = 0;
      window.__cam = { p: [0, 1.62, 7], t: [0, 1.3, -6] };
      await new Promise((res) => { const tick = () => { n++; if (performance.now() - f0 < 2500) requestAnimationFrame(tick); else res(); }; requestAnimationFrame(tick); });
      let objs = 0; window.__jl.game.scene.traverse(() => objs++);
      return { calls: r.info.render.calls, tris: r.info.render.triangles, fps: (n / 2.5).toFixed(1), tex: r.info.memory.textures, geo: r.info.memory.geometries, objs, prog: r.info.programs.length };
    });
    console.log('STAGE', which, quality, JSON.stringify(info));
  }
  console.log('total s', ((Date.now() - t0) / 1000).toFixed(1));
  console.log(errs.slice(0, 30).join('\n'));
  await b.close(); srv.close();
})();
