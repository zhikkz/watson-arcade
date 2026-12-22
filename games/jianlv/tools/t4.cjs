// 决战收尾：打到只剩残血 → 抉择 → 结局 / 结算；以及客栈里的论剑、练功房、设置返回
// 用法: SHOTS=/tmp/x node tools/t4.cjs <1-3|2-3|3-3|4-2> [选项 1|2]      或  node tools/t4.cjs menus
const L = require('./lib.cjs');
const [id = '1-3', pick = '1'] = process.argv.slice(2);
const menus = async () => {
  const X = await L.open(L.camp({ done: L.doneTo('2-2') }));
  const { pg } = X;
  const at = async (name, screen) => L.check(name, (await pg.evaluate(() => __jl.screen || '')) === screen, await pg.evaluate(() => __jl.state + '/' + __jl.screen));
  const wait = (s) => pg.waitForFunction((s) => (__jl.screen || '') === s && !__jl.loading, s, { timeout: 40000 });
  await pg.mouse.click(640, 400);
  await wait('title');
  await pg.click('#t-go');
  await wait('hub');
  await pg.evaluate(() => __jl.show('help'));
  await pg.click('#helpBack');
  await at('要诀返回客栈', 'hub');
  await pg.evaluate(() => document.querySelectorAll('#h-tabs button')[2].click());
  await pg.click('[data-x=duel]');
  await pg.waitForTimeout(300);
  await at('论剑台', 'duel');
  await pg.click('#d-go');
  await pg.waitForFunction(() => __jl.state === 'play', null, { timeout: 40000 });
  await pg.evaluate(() => __jl.pause());
  await pg.click('#p-set');
  await pg.click('#setBack');
  await at('设置返回暂停', 'pause');
  await pg.click('#p-quit');
  await wait('hub');
  await pg.click('[data-x=tut]');
  await pg.waitForFunction(() => __jl.state === 'play', null, { timeout: 40000 });
  await pg.evaluate(() => __jl.game.tutEnter(9));
  await pg.keyboard.press('Enter');
  await wait('hub');
  await at('练功房学完回客栈', 'hub');
  await L.finish(X);
};
const boss = async () => {
  const X = await L.open(L.camp({ gold: 100, done: L.doneTo(id), choice: id === '4-2' ? { lin: 'spare', xiao: 'spare', liu: 'spare' } : {}, seen: { ['pre' + id]: 1, [id + '#1']: 1 } }), { w: 640, h: 360 });
  const { pg } = X;
  await pg.mouse.click(320, 200);
  await pg.waitForTimeout(400);
  await pg.evaluate((id) => __jl.startLevel(id), id);
  await pg.waitForFunction(() => __jl.state === 'play', null, { timeout: 60000 });
  const t0 = Date.now();
  let asked = 0;
  let end = false;
  while (Date.now() - t0 < 90000 && !end) {
    const s = await pg.evaluate(() => {
      const g = __jl.game;
      const tk = document.querySelector('#tk');
      const on = tk.classList.contains('on');
      if (!on && g && __jl.state === 'play' && g.boss.alive && !g.bossHide && !g.felled && g.b > 6) {
        for (const w of g.boss.wards || []) if (w.alive) w.onHit();
        g.boss.damage(g.boss.maxHp * 0.2, 5);
        g.p.hp = g.p.maxHp;
      }
      return { on, ask: on && /抉择/.test(tk.innerText), end: __jl.screen === 'lres' };
    });
    end = s.end;
    if (s.ask) {
      if (!asked++) await pg.screenshot({ path: `${L.SH}t4-${id}-choice.png` });
      await pg.keyboard.press('Digit' + pick);
    } else if (s.on) await pg.keyboard.press('Space');
    await pg.waitForTimeout(130);
  }
  await pg.waitForTimeout(600);
  await pg.screenshot({ path: `${L.SH}t4-${id}-result.png` });
  const c = await pg.evaluate(() => __dbg.PR.camp);
  const key = { '1-3': 'lin', '2-3': 'xiao', '3-3': 'liu' }[id];
  L.check('打到结算', end);
  L.check('出现抉择', asked > 0);
  L.check('抉择写入存档', key ? c.choice[key] === ['spare', 'break'][pick - 1] : c.end === ['burn', 'keep'][pick - 1], JSON.stringify([c.choice, c.end]));
  L.check('通关并入账', !!c.done[id] && c.gold > 100, JSON.stringify(c.gold));
  await L.finish(X);
};
(id === 'menus' ? menus() : boss()).catch((e) => {
  console.log('FAIL', e.message);
  process.exit(1);
});
