// 关卡巡览：冻结对局、摆好状态后截图。一个浏览器连看几关。
// 用法: SHOTS=/tmp/x [Q=low|medium|high] node tools/t10-tour.cjs "<关卡>:<标签>[:<JS>][;;…]"
//   JS 里可用 G（当前对局）、step(n)（推进 n 帧并渲染）、face(x, z)（看向某点）
//   例: node tools/t10-tour.cjs "2-1:cart:step(300);;3-1:lake:face(-31,8);step(30)"
const L = require('./lib.cjs');
(async () => {
  const { pg, errs, close } = await L.open(L.camp({ done: L.doneTo('all'), met: { dao: 1, gong: 1, dun: 1, lei: 1, yuan: 1, ying: 1, jiang: 1 } }), { w: 960, h: 540, q: process.env.Q || 'medium' });
  await pg.evaluate(() => { __jl.governRes = () => {}; const now = performance.now.bind(performance); window.__skip = 0; performance.now = () => now() + window.__skip; }); // __skip：step 时把时钟一起拨快
  for (const item of process.argv[2].split(';;')) {
    const [, id, name, js] = item.match(/^([^:]+):([^:]+)(?::(.*))?$/s);
    const t0 = Date.now();
    await pg.evaluate((id) => { __dbg.PR.camp.seen['pre' + id] = 1; for (let i = 0; i < 9; i++) __dbg.PR.camp.seen[id + '#' + i] = 1; const w = __jl.warm; __jl.warm = async () => {}; __jl.state = 'title'; __jl.startLevel(id); }, id);
    await pg.waitForFunction((id) => __jl.state === 'play' && __jl.game && __jl.game.lv.id === id, id, { timeout: 60000 });
    await pg.evaluate((js) => { __jl.state = 'frozen'; const g = __jl.game; window.G = g; window.step = (n) => { for (let i = 0; i < n; i++) { window.__skip += 1000 / 60; g.update(1 / 60); } g.render(__jl.renderer); }; window.face = (x, z, y = 0) => { G.p.yaw = Math.atan2(-(x - G.p.pos.x), -(z - G.p.pos.z)); G.p.pitch = y; }; if (js) eval(js); step(3); }, js || '');
    await pg.screenshot({ path: L.SH + `t10-${id}-${name}.png` });
    console.log(id, name, ((Date.now() - t0) / 1000).toFixed(1) + 's');
  }
  console.log(errs.length ? [...new Set(errs)].slice(0, 4).join('\n') : 'no errs');
  await close();
})().catch((e) => { console.log('FAIL', e.message.slice(0, 300)); process.exit(1); });
