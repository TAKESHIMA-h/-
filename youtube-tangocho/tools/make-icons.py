"""拡張機能のアイコン（赤い角丸の四角に白い「単」）を作る。

    python3 youtube-tangocho/tools/make-icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

OUT = Path(__file__).resolve().parent.parent / "extension" / "icons"
FONT = "/usr/share/fonts/opentype/ipafont-gothic/ipag.ttf"
RED = (217, 48, 37, 255)
SCALE = 8  # 大きく描いてから縮めて、ふちをなめらかにする


def make(size: int) -> Image.Image:
    big = size * SCALE
    img = Image.new("RGBA", (big, big), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    margin = big // 16
    draw.rounded_rectangle((margin, margin, big - margin, big - margin), radius=big // 5, fill=RED)
    font = ImageFont.truetype(FONT, int(big * 0.62))
    left, top, right, bottom = draw.textbbox((0, 0), "単", font=font)
    x = (big - (right - left)) / 2 - left
    y = (big - (bottom - top)) / 2 - top
    draw.text((x, y), "単", font=font, fill=(255, 255, 255, 255))
    return img.resize((size, size), Image.LANCZOS)


OUT.mkdir(parents=True, exist_ok=True)
for size in (16, 32, 48, 128):
    make(size).save(OUT / f"icon{size}.png")
    print("wrote", OUT / f"icon{size}.png")
