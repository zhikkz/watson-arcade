# 测试工具（无头 Chromium + SwiftShader，帧率很低属正常，约 5–20fps）

先构建到自己的输出目录：  `OUT=dist-<你的名字> node build.mjs`
再运行脚本（DIST 指向输出目录，SHOTS 指向截图目录）：

- `DIST=dist-x SHOTS=/tmp/x node tools/t1.cjs` — 启动页 → 标题 → 选关 → 进入第一关，截图 01..05
- `DIST=dist-x SHOTS=/tmp/x node tools/t2.cjs <关卡序号0-2>` — 进关后把 Boss 摆成 18 种姿势，逐张截图 pose-*.png，另存 vm.png（第一人称剑）
- `DIST=dist-x SHOTS=/tmp/x node tools/t3.cjs <关卡序号|-1教学> <秒数> <漏招率> <标签> [宽] [高]` — 自动对战机器人打一关，定期截图 <标签>-f*.png，打印战况与报错
- `DIST=dist-x SHOTS=/tmp/x node tools/t4.cjs` — 死亡 / 重来 / 暂停 / 胜利结算 / 返回标题 流程截图
- `DIST=dist-x SHOTS=/tmp/x node tools/t7-world.cjs <0|1|2|-1|duel:<场地>|title> [high|low] [标签] [宽] [高]` — 冻结对局，摄像机绕场拍场景（player/back/side/over/edge/sky/fx，可用 VIEWS= 指定），打印绘制调用数 / 三角形数 / 帧率

调试钩子：页面里 `window.__jl` 是 App 实例，`window.__jl.game` 是当前对局，`window.__dbg = { POSES, STAGES, TUTORIAL }`。
`__jl.startStage(__dbg.STAGES[i])` 可直接开局。截图用 Read 工具查看。
- `DIST=dist-x SHOTS=/tmp/x node tools/t8-ui.cjs [宽] [高] [menus,hud,over,duel]` — 界面巡检：标题（含悬停）/ 选关 / 人机对战设置 / 要诀 / 设置，冻结帧摆出局内 HUD（音符、判定、连韵、Boss 条），暂停 / 死亡 / 结算，人机对战 HUD 与胜负结算；打印各菜单页是否溢出

所有脚本都以 `?hq` 打开页面：关闭「软件渲染时自动降画质 / 动态分辨率」，保证截图是全分辨率。
