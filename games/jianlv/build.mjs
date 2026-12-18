import { build } from 'esbuild';
import { copyFileSync, cpSync, existsSync, mkdirSync } from 'fs';
// 用法: node build.mjs            -> dist/
//       OUT=dist-xxx node build.mjs -> dist-xxx/ （并行开发时各自用独立输出目录，互不覆盖）
//       NOMIN=1 不压缩，便于调试
const out = process.env.OUT || 'dist';
mkdirSync(out, { recursive: true });
await build({ entryPoints: ['src/main.js'], bundle: true, minify: !process.env.NOMIN, format: 'iife', target: 'es2020', outfile: `${out}/game.js`, legalComments: 'none' });
copyFileSync('index.html', `${out}/index.html`);
// 本地化的字体子集（由 tools/subset-fonts.py 生成并提交）
if (existsSync('fonts')) cpSync('fonts', `${out}/fonts`, { recursive: true });
console.log('ok ->', out);
