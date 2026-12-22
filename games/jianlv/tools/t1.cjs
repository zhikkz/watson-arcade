// 主流程：全新存档 → 标题 → 序章 → 暂停 → 结算 → 客栈 → 买 / 佩 / 淬 / 修行 → 下一关 → 战死 → 再战
// 用法: SHOTS=/tmp/x node tools/t1.cjs
const L = require('./lib.cjs');
(async () => {
  const X = await L.open(null);
  const { pg } = X;
  const st = () => pg.evaluate(() => ({ state: __jl.state, screen: __jl.screen || '', lv: __jl.game?.lv?.id }));
  const is = async (name, o) => {
    const s = await st();
    L.check(name, Object.entries(o).every(([k, v]) => s[k] === v), JSON.stringify(s));
  };
  const shot = (n) => pg.screenshot({ path: `${L.SH}t1-${n}.png` });
  const skipTalk = async () => {
    for (let i = 0; i < 80 && (await pg.evaluate(() => !!document.querySelector('#tk.on') && !__jl.loading)); i++) {
      await pg.keyboard.press('Space');
      await pg.waitForTimeout(120);
    }
  };
  const playing = (id) => pg.waitForFunction((id) => __jl.state === 'play' && __jl.game?.lv?.id === id && !__jl.loading, id, { timeout: 60000 });
  await pg.mouse.click(640, 400);
  await pg.waitForFunction(() => __jl.screen === 'title', null, { timeout: 20000 });
  await shot('title');
  await pg.click('#t-go'); // 没有存档时，第一项就是「新的江湖」
  await playing('0');
  await pg.waitForTimeout(1200);
  await skipTalk();
  await is('新的江湖进入序章', { state: 'play', lv: '0' });
  await shot('prologue');
  // 对白中 Esc 是略过，故多按几次
  for (let i = 0; i < 12 && (await pg.evaluate(() => __jl.screen !== 'pause')); i++) {
    await pg.keyboard.press('Escape');
    await pg.waitForTimeout(500);
  }
  await is('Esc 暂停', { state: 'pause' });
  await pg.evaluate(() => {
    __jl.game.gold = 900;
    __jl.game.stats.t0 = performance.now() - 90000;
    __jl.onLevelEnd(__jl.game, true);
  });
  await pg.waitForTimeout(1000);
  await is('过关结算', { screen: 'lres' });
  await shot('result');
  await pg.click('#lr-hub');
  await pg.waitForFunction(() => __jl.screen === 'hub' && !__jl.loading, null, { timeout: 40000 });
  await pg.waitForTimeout(800);
  await skipTalk();
  await shot('hub');
  const tab = (i) => pg.evaluate((i) => document.querySelectorAll('#h-tabs button')[i].click(), i);
  const camp = () => pg.evaluate(() => JSON.parse(localStorage['jianlv.v1']).PR.camp);
  await tab(1);
  await pg.click('[data-w=nu]');
  await pg.click('[data-buy=nu]');
  let c = await camp();
  L.check('买下连弩并扣钱', c.owned.includes('nu') && c.gold === 580, JSON.stringify(c));
  await pg.click('[data-fg=nu]');
  await pg.waitForTimeout(500);
  await shot('shop');
  await tab(2);
  await pg.click('[data-up=hp]');
  c = await camp();
  L.check('淬炼与修行写入存档', c.lv.nu === 1 && c.up.hp === 1 && c.gold === 330, JSON.stringify(c));
  await tab(0);
  await pg.click('.nb-g .dgo');
  await pg.waitForTimeout(500);
  await skipTalk();
  await playing('1-1');
  await is('启程进入 1-1', { state: 'play', lv: '1-1' });
  await pg.evaluate(() => {
    __jl.game.p.hp = 1;
    __jl.game.hurt(50);
  });
  await pg.waitForFunction(() => __jl.screen === 'lres', null, { timeout: 30000 });
  await shot('death');
  await pg.click('#lr-retry');
  await playing('1-1');
  await is('战死后再战', { state: 'play', lv: '1-1' });
  await L.finish(X);
})().catch((e) => {
  console.log('FAIL', e.message);
  process.exit(1);
});
