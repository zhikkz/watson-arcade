# 测试工具（无头 Chromium + SwiftShader，帧率很低属正常，约 5–20fps）

先构建到自己的输出目录：  `OUT=dist-<你的名字> node build.mjs`
再运行脚本（DIST 指向输出目录，SHOTS 指向截图目录）：

主线（`t1`、`t4` 有断言，失败时退出码非零）：

- `node tools/t1.cjs` — 主流程：新存档 → 标题 → 序章 → 暂停 → 结算 → 客栈 → 买 / 淬 / 修行 → 下一关 → 战死 → 再战
- `node tools/t4.cjs <1-3|2-3|3-3|4-2> [1|2]` — 决战收尾：残血 → 抉择 → 结局 → 结算入账；`node tools/t4.cjs menus` 检查要诀、论剑、练功房、设置的返回路径
- `node tools/t3.cjs <关卡,…> [局数] [水平0..1] [近身,左手,右手] [旗标]` — 自动试玩：时间快进、不渲染，每关一两秒；看剧本能否跑完、难度与收入。旗标见脚本开头
- `node tools/t10-tour.cjs "<关卡>:<标签>[:<JS>];;…"` — 关卡巡览：冻结并摆好状态后截图

战斗、场景与界面：

- `node tools/t2.cjs <场景序号0-2>` — 把头目摆成 18 种姿势，逐张截图 pose-*.png，另存 vm.png（第一人称剑）
- `node tools/t5-duel.cjs <对手> <境界> <漏招率> <标签>` — 论剑：机器人对机器人打满三局
- `DIST=dist-x SHOTS=/tmp/x node tools/t7-world.cjs <0|1|2|-1|duel:<场地>|title> [high|low] [标签] [宽] [高]` — 冻结对局，摄像机绕场拍场景（player/back/side/over/edge/sky/fx，可用 VIEWS= 指定），打印绘制调用数 / 三角形数 / 帧率

调试钩子：页面里 `window.__jl` 是 App 实例，`window.__jl.game` 是当前对局，`window.__dbg = { POSES, STAGES, TUTORIAL, WEAPONS, levelById, newCamp, PR, … }`。
`__jl.startLevel('2-1')` 可直接进关（须已解锁），`__jl.startStage(__dbg.STAGES[i])` 开一场旧式单挑。截图用 Read 工具查看。
- `DIST=dist-x SHOTS=/tmp/x node tools/t8-ui.cjs [宽] [高] [menus,hud,over,duel]` — 界面巡检：标题 / 客栈四页 / 论剑设置 / 要诀 / 设置，冻结帧摆出局内 HUD（音符、判定、连韵、头目条），暂停，论剑 HUD 与胜负结算；打印各菜单页是否溢出

`t2`、`t5`–`t9` 以 `?hq` 打开页面：关闭「软件渲染时自动降画质 / 动态分辨率」，保证截图是全分辨率。
