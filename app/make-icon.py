# -*- coding: utf-8 -*-
# 从全身像 char.png 裁出"头像"并生成多尺寸 icon.ico
# 用法: python make-icon.py [x0 y0 x1 y1]   默认 4 6 141 142
# 说明: 输出透明底方形 PNG + 深色金边底 ICO（16px 小图标下深色人物不会糊成一团）
from PIL import Image, ImageDraw
import sys, io, os
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')

SRC = r"E:\MC崩溃诊断App\app\assets\char.png"
OUT_ICO = r"E:\MC崩溃诊断App\app\build\icon.ico"
OUT_PNG = r"E:\MC崩溃诊断App\app\build\icon-preview.png"
OUT_HEAD = r"E:\MC崩溃诊断App\app\assets\char-head.png"

args = [int(v) for v in sys.argv[1:5]] if len(sys.argv) >= 5 else [4, 6, 141, 142]
x0, y0, x1, y1 = args
print("crop box =", (x0, y0, x1, y1))

src = Image.open(SRC).convert("RGBA")
head = src.crop((x0, y0, x1, y1))

# 补成正方形（以宽为准，人物默认贴顶）
w, h = head.size
side = max(w, h)
sq = Image.new("RGBA", (side, side), (0, 0, 0, 0))
sq.paste(head, ((side - w) // 2, 0), head)
sq.save(OUT_HEAD)
print("头像方形:", sq.size, "->", OUT_HEAD)

# 256 基准图（像素画保持硬边，用 NEAREST）
base = sq.resize((256, 256), Image.NEAREST)

# 带底版本：暖深色底 + 金色细边，小尺寸也认得出
BG = (23, 18, 12, 255)
GOLD = (201, 162, 39, 255)
bg = Image.new("RGBA", (256, 256), BG)
bg.alpha_composite(base)
d = ImageDraw.Draw(bg)
d.rectangle([0, 0, 255, 255], outline=GOLD, width=6)
bg.save(OUT_PNG)
print("预览:", OUT_PNG)

sizes = [(16, 16), (20, 20), (24, 24), (32, 32), (40, 40), (48, 48),
         (64, 64), (96, 96), (128, 128), (256, 256)]
# ICO：必须以 256 那张为基准图保存——Pillow 是按 im 的尺寸写的，
# 拿 16x16 当基准，整份 ico 就只剩 16x16（electron-builder 会直接报错）
bg.save(OUT_ICO, format="ICO", sizes=sizes)

# 回头自检：确认各尺寸真的都在
from PIL import IcoImagePlugin
chk = Image.open(OUT_ICO)
got = sorted(set(tuple(s) for s in chk.info.get("sizes", [])), key=lambda s: s[0])
print("ico 实际含尺寸:", got)
if (256, 256) not in got:
    print("⚠ 缺 256x256，electron-builder 会拒绝")
print("图标:", OUT_ICO, "尺寸:", sizes)
print("ok")
