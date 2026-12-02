#!/usr/bin/env python3
"""Generate the 3D Asset Downloader icon set and 440x280 Chrome Web Store promo tile.

The mark is a clean geometric isometric 3D cube in sky-cyan and indigo inside a
deep-slate rounded tile, drawn at 8x and downsampled so edges stay crisp at 16px.
"""
from PIL import Image, ImageDraw, ImageFont
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / "extension" / "icons"
DOCS = Path(__file__).resolve().parent.parent / "docs"
SIZES = (16, 48, 128)
SS = 8  # supersample factor

BG_TOP = (22, 30, 48)       # deep navy slate
BG_BOTTOM = (10, 13, 20)    # near black
INK = (7, 10, 16)

# Distinctive sky-cyan & indigo 3D cube palette
TOP_FACE = (56, 189, 248, 255)      # #38bdf8 sky cyan
LEFT_FACE = (99, 102, 241, 255)     # #6366f1 indigo
RIGHT_FACE = (30, 64, 175, 255)     # #1e40af deep blue


def gradient(size, top, bottom):
    img = Image.new("RGB", (1, size), top)
    d = ImageDraw.Draw(img)
    for y in range(size):
        t = y / max(1, size - 1)
        d.point((0, y), fill=tuple(round(a + (b - a) * t) for a, b in zip(top, bottom)))
    return img.resize((size, size), Image.NEAREST)


def rounded_mask(size, radius):
    mask = Image.new("L", (size, size), 0)
    ImageDraw.Draw(mask).rounded_rectangle([0, 0, size - 1, size - 1], radius, fill=255)
    return mask


def cube(size):
    """Isometric cube centred in a `size` box, on a transparent layer."""
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    d = ImageDraw.Draw(layer)

    cx = size / 2
    w = size * 0.30
    h = size * 0.17
    body = size * 0.26
    top_y = size * 0.25

    apex = (cx, top_y)
    right = (cx + w, top_y + h)
    bottom = (cx, top_y + 2 * h)
    left = (cx - w, top_y + h)

    d.polygon([apex, right, bottom, left], fill=TOP_FACE)
    d.polygon([left, bottom, (cx, bottom[1] + body), (cx - w, right[1] + body)], fill=LEFT_FACE)
    d.polygon([bottom, right, (cx + w, right[1] + body), (cx, bottom[1] + body)], fill=RIGHT_FACE)

    for a, b in ((bottom, apex), (bottom, left), (bottom, right),
                 (bottom, (cx, bottom[1] + body))):
        d.line([a, b], fill=(*INK, 85), width=max(1, round(size * 0.012)))
    return layer


def build(px):
    big = px * SS
    tile = gradient(big, BG_TOP, BG_BOTTOM).convert("RGBA")
    tile.putalpha(rounded_mask(big, round(big * 0.22)))
    tile.alpha_composite(cube(big))
    return tile.resize((px, px), Image.LANCZOS)


def load_font(size, bold=False):
    candidates = (
        [r"C:\Windows\Fonts\segoeuib.ttf", r"C:\Windows\Fonts\arialbd.ttf"]
        if bold
        else [r"C:\Windows\Fonts\segoeui.ttf", r"C:\Windows\Fonts\arial.ttf"]
    )
    for path in candidates:
        if Path(path).exists():
            return ImageFont.truetype(path, size)
    return ImageFont.load_default()


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    DOCS.mkdir(parents=True, exist_ok=True)

    for px in SIZES:
        path = OUT / f"icon{px}.png"
        build(px).save(path, "PNG", optimize=True)
        print(f"wrote {path} ({path.stat().st_size} bytes)")

    # 440x280 small promo tile for the Chrome Web Store listing.
    promo = Image.new("RGBA", (440 * 2, 280 * 2), (11, 13, 20, 255))
    mark = build(144 * 2)
    promo.alpha_composite(mark, (36 * 2, (280 - 144) // 2 * 2))

    draw = ImageDraw.Draw(promo)
    title_font = load_font(48, bold=True)
    sub_font = load_font(26, bold=False)
    draw.text((205 * 2, 92 * 2), "3D Asset", fill=(232, 236, 244, 255), font=title_font)
    draw.text((205 * 2, 122 * 2), "Downloader", fill=(56, 189, 248, 255), font=title_font)
    draw.text((205 * 2, 162 * 2), "Multi-Platform 3D Archiver", fill=(138, 148, 168, 255), font=sub_font)
    draw.text((205 * 2, 182 * 2), "GLB · FBX · OBJ · USDZ · STL", fill=(138, 148, 168, 255), font=sub_font)

    promo_path = DOCS / "promo-440x280.png"
    promo.convert("RGB").resize((440, 280), Image.LANCZOS).save(promo_path, "PNG", optimize=True)
    print(f"wrote {promo_path}")


if __name__ == "__main__":
    main()
