import { build } from 'esbuild';
import { cpSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'fs';
// 用法: node build.mjs            -> dist/
//       OUT=dist-xxx node build.mjs -> dist-xxx/ （并行开发时各自用独立输出目录，互不覆盖）
//       NOMIN=1 不压缩，便于调试
const out = process.env.OUT || 'dist';
mkdirSync(out, { recursive: true });
await build({ entryPoints: ['src/main.js'], bundle: true, minify: !process.env.NOMIN, format: 'iife', target: 'es2020', outfile: `${out}/game.js`, legalComments: 'none' });
// 把 game.js 的字节数写进加载器，下载进度按解压后的字节计算（服务器启用 gzip 时 Content-Length 不准）
const size = statSync(`${out}/game.js`).size;
writeFileSync(`${out}/index.html`, readFileSync('index.html', 'utf8').replace('/*GAME_SIZE*/0', String(size)));
// 本地化的字体子集（由 tools/subset-fonts.py 生成并提交）
if (existsSync('fonts')) cpSync('fonts', `${out}/fonts`, { recursive: true });
console.log('ok ->', out);
