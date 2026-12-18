# 剑律

水墨武侠 3D 对战：第一人称视角（FPS 瞄准）× 类魂 Boss 战（气血 / 体力 / 架势 / 绝杀 / 酒葫芦）× 音游节拍判定。
敌人的每一招都落在古琴、琵琶与堂鼓的拍子上，玩家要合拍出剑、弹反、闪避、跃起，并用剑气瞄准射击。

- **闯荡江湖**：竹林听雨、雪夜断刀、月下琴魔三回，三种难度。
- **人机对战**：选对手（林听竹 / 萧断雪 / 柳无弦 / 随机）、境界（初窥门径 / 登堂入室 / 出神入化）与场地，三局两胜。
- **练功房**：新手教学。

需要键盘与鼠标，手机上只显示提示。线上地址：`https://watsonwowosen.com/jianlv/`。

## 技术

Three.js r170 + WebAudio，美术与音乐全部程序生成，没有图片或音频素材。esbuild 打包成单个 `game.js`。

| 文件 | 内容 |
| --- | --- |
| `src/main.js` | App、菜单、设置、标题场景、输入与主循环 |
| `src/game.js` | 战斗、Boss AI、玩家、镜头、第一人称持剑 |
| `src/duel.js` | 人机对战：AI 剑客、三局两胜、设置与结算页 |
| `src/models.js` | 程序化角色、姿势、第一人称手臂 |
| `src/world.js` | 四个场景（竹林 / 雪夜 / 月下 / 庭院） |
| `src/post.js` | 后期：水墨描边、宣纸质感、分场景调色、柔光、受击反馈 |
| `src/fx.js`、`src/hud.js` | 粒子与剑痕；界面与节拍轨道 |
| `src/audio.js` | 程序化配乐与节拍时钟 |
| `src/data.js` | 难度、招式、关卡、教学、人机对战数据 |
| `index.html` | 全部界面 DOM 与 CSS |
| `fonts/` | 字体子集（见下） |

存档保存在 `localStorage` 的 `jianlv.v1` 键。

## 构建

```sh
npm ci
npm run build          # → dist/index.html、dist/game.js、dist/fonts/
```

大厅构建（`scripts/build.py`）会自动执行这两步，并发布 `dist/` 中的 `index.html`、`game.js` 和 `fonts/`。

## 字体

书法字体 Ma Shan Zheng 与正文字体 Noto Serif SC 以子集形式放在 `fonts/`，只含游戏用到的字，不依赖 Google Fonts。
**新增或修改中文文案后**需要重新生成并提交：

```sh
pip install fonttools brotli
npm run build && python3 tools/subset-fonts.py
```

两款字体均为 SIL Open Font License 1.1，许可证在 `fonts/OFL-*.txt`。

## 测试工具

`tools/` 下是无头 Chromium 测试脚本（截图 + 自动对战机器人），用法见 [tools/README.md](tools/README.md)。例如：

```sh
SHOTS=/tmp/jl node tools/t1.cjs                     # 启动页 → 标题 → 选关 → 第一关
SHOTS=/tmp/jl node tools/t5-duel.cjs xiao 2 0.15 t  # 人机对战：萧断雪 · 登堂入室
```
