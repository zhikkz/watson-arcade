#!/usr/bin/env python3
"""把书法字体 Ma Shan Zheng 与正文字体 Noto Serif SC 裁成只含游戏用字的 woff2，写入 fonts/。

游戏不再从 Google Fonts 加载字体（国内常常连不上，且外链样式表会拖住首屏）。
新增或修改中文文案后重新生成一次并提交 fonts/ 里的结果：

    npm run build && python3 tools/subset-fonts.py

用字取自构建产物 dist/game.js（已去掉注释，\\uXXXX 转义会被还原）与 index.html（去掉注释）。
需要 `pip install fonttools brotli`；源字体首次运行时从 github.com/google/fonts 下载到 .font-cache/（不提交）。
两款字体均为 SIL Open Font License 1.1，许可证随字体放在 fonts/ 里。
"""
from pathlib import Path
import re
import urllib.request

from fontTools import subset
from fontTools.ttLib import TTFont

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT / '.font-cache'
OUT = ROOT / 'fonts'
BASE = 'https://raw.githubusercontent.com/google/fonts/main/ofl/'
FONTS = [
    # (源文件, 下载路径, 输出文件, 许可证下载路径, 许可证输出文件)
    ('MaShanZheng-Regular.ttf', 'mashanzheng/MaShanZheng-Regular.ttf', 'mashanzheng.woff2', 'mashanzheng/OFL.txt', 'OFL-MaShanZheng.txt'),
    ('NotoSerifSC-VF.ttf', 'notoserifsc/NotoSerifSC%5Bwght%5D.ttf', 'notoserifsc.woff2', 'notoserifsc/OFL.txt', 'OFL-NotoSerifSC.txt'),
]


def fetch(remote, local):
    if not local.exists():
        local.parent.mkdir(parents=True, exist_ok=True)
        print(f'下载 {remote}')
        with urllib.request.urlopen(BASE + remote) as response:
            local.write_bytes(response.read())
    return local


def used_text():
    js = (ROOT / 'dist/game.js').read_text(encoding='utf-8')
    js = re.sub(r'\\u\{([0-9a-fA-F]+)\}', lambda m: chr(int(m[1], 16)), js)
    js = re.sub(r'\\u([dD][89abAB][0-9a-fA-F]{2})\\u([dD][c-fC-F][0-9a-fA-F]{2})',
                lambda m: chr(0x10000 + ((int(m[1], 16) - 0xD800) << 10) + int(m[2], 16) - 0xDC00), js)
    js = re.sub(r'\\u([0-9a-fA-F]{4})', lambda m: chr(int(m[1], 16)), js)
    html = (ROOT / 'index.html').read_text(encoding='utf-8')
    html = re.sub(r'<!--.*?-->', '', html, flags=re.S)
    html = re.sub(r'/\*.*?\*/', '', html, flags=re.S)
    chars = {c for c in js + html if ord(c) > 0x7e}
    chars |= {chr(c) for c in range(0x20, 0x7f)}
    chars |= set('，。、；：？！…—·「」『』《》（）【】〔〕“”‘’　')
    chars.discard('\ufeff')
    return ''.join(sorted(chars))


def main():
    if not (ROOT / 'dist/game.js').exists():
        raise SystemExit('先运行 npm run build 生成 dist/game.js')
    text = used_text()
    print(f'用字 {len(text)} 个')
    OUT.mkdir(exist_ok=True)
    for source, remote, output, license_remote, license_output in FONTS:
        font_path = fetch(remote, CACHE / source)
        license_path = fetch(license_remote, CACHE / license_output)
        options = subset.Options()
        options.flavor = 'woff2'
        options.layout_features = ['*']
        options.hinting = False
        options.desubroutinize = True
        options.name_IDs = ['*']
        options.name_languages = ['*']
        options.notdef_outline = True
        font = TTFont(font_path, recalcTimestamp=False)  # 保留源字体时间戳，重复生成结果不变
        subsetter = subset.Subsetter(options)
        subsetter.populate(text=text)
        subsetter.subset(font)
        target = OUT / output
        subset.save_font(font, target, options)
        (OUT / license_output).write_bytes(license_path.read_bytes())
        print(f'{target.relative_to(ROOT)}  {target.stat().st_size / 1024:.0f} KB')


if __name__ == '__main__':
    main()
