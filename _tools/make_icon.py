# Renders the storefront icon (raster only: the awesome list rejects SVG).
from PIL import Image, ImageDraw

SCALE = 4
SIZE = 512 * SCALE


def lerp(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def rounded_mask(size, radius):
    mask = Image.new("L", (size, size), 0)
    draw = ImageDraw.Draw(mask)
    draw.rounded_rectangle((0, 0, size - 1, size - 1), radius=radius, fill=255)
    return mask


def build(size):
    top = (77, 107, 254)
    bottom = (46, 69, 196)
    gradient = Image.new("RGB", (size, size))
    draw = ImageDraw.Draw(gradient)
    for y in range(size):
        draw.line((0, y, size, y), fill=lerp(top, bottom, y / (size - 1)))

    mask = rounded_mask(size, round(size * 0.25))
    canvas = Image.new("RGB", (size, size), (255, 255, 255))
    canvas.paste(gradient, (0, 0), mask)

    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    pen = ImageDraw.Draw(layer)

    cx, cy = size * 0.44, size * 0.44
    r = size * 0.29
    ring = max(2, round(size * 0.030))
    pen.ellipse((cx - r, cy - r, cx + r, cy + r), outline=(255, 255, 255, 225), width=ring)

    hand = max(2, round(size * 0.034))
    pen.line((cx, cy, cx, cy - r * 0.60), fill=(255, 255, 255, 255), width=hand)
    pen.line((cx, cy, cx + r * 0.52, cy + r * 0.30), fill=(255, 255, 255, 255), width=hand)
    dot = max(2, round(size * 0.022))
    pen.ellipse((cx - dot, cy - dot, cx + dot, cy + dot), fill=(255, 255, 255, 255))

    # Coin badge with a drawn yuan sign.
    bx, by = size * 0.74, size * 0.75
    br = size * 0.185
    pen.ellipse((bx - br, by - br, bx + br, by + br), fill=(255, 255, 255, 255))

    ink = (46, 69, 196, 255)
    w = max(2, round(size * 0.028))
    top_y = by - br * 0.52
    joint_y = by - br * 0.02
    stem_bottom = by + br * 0.55
    half = br * 0.40
    pen.line((bx - half, top_y, bx, joint_y), fill=ink, width=w)
    pen.line((bx + half, top_y, bx, joint_y), fill=ink, width=w)
    pen.line((bx, joint_y, bx, stem_bottom), fill=ink, width=w)
    bar_w = br * 0.46
    pen.line((bx - bar_w, by + br * 0.16, bx + bar_w, by + br * 0.16), fill=ink, width=w)
    pen.line((bx - bar_w, by + br * 0.40, bx + bar_w, by + br * 0.40), fill=ink, width=w)

    canvas = Image.alpha_composite(canvas.convert("RGBA"), layer)
    return canvas.convert("RGB")


image = build(SIZE)
for target, name in ((512, "icon-512.png"), (180, "icon-180.png")):
    image.resize((target, target), Image.LANCZOS).save(name, "PNG", optimize=True)
    print("wrote", name, target)
