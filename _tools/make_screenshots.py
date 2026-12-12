"""Draw the two storefront screenshots (dark and light) for the plugin.

The screenshots mirror the real panel: same sections, same strings, same
relative sizes as `client.js` renders them. Pillow only draws; nothing here
runs at install time.
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "assets"

FONT_CANDIDATES = [
    r"C:\Windows\Fonts\msyh.ttc",
    r"C:\Windows\Fonts\msyhbd.ttc",
    r"C:\Windows\Fonts\simhei.ttf",
]


def font(size, bold=False):
    for candidate in FONT_CANDIDATES:
        path = Path(candidate)
        if not path.exists():
            continue
        try:
            return ImageFont.truetype(str(path), size=size, index=1 if bold and path.suffix == ".ttc" else 0)
        except OSError:
            continue
    return ImageFont.load_default()


THEMES = {
    "dark": {
        "bg": "#14171c",
        "panel": "#1e232b",
        "border": "#343c48",
        "text": "#e6eaf0",
        "muted": "#9aa4b2",
        "layer": "#262d38",
        "warn": "#f0a020",
        "ok": "#4ade80",
        "pill": "#232a34",
    },
    "light": {
        "bg": "#f3f4f6",
        "panel": "#ffffff",
        "border": "#e2e5ea",
        "text": "#1f2328",
        "muted": "#6b7280",
        "layer": "#eef1f5",
        "warn": "#b45309",
        "ok": "#16a34a",
        "pill": "#ffffff",
    },
}

W, H = 1200, 820
PANEL_BOTTOM = 700


def draw_theme(name, colors):
    image = Image.new("RGB", (W, H), colors["bg"])

    # Soft card shadow: a few offset copies with rising alpha, since Pillow has
    # no blur. Composited once, under the card.
    shadow = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    shadow_draw = ImageDraw.Draw(shadow)
    left, top, right, bottom = 140, 56, 1060, PANEL_BOTTOM
    for offset, alpha in ((18, 18), (12, 26), (6, 34)):
        shadow_draw.rounded_rectangle(
            [left + 4, top + offset, right + 4, bottom + offset],
            radius=16,
            fill=(0, 0, 0, alpha),
        )
    image = Image.alpha_composite(image.convert("RGBA"), shadow).convert("RGB")

    draw = ImageDraw.Draw(image)

    f_title = font(20, bold=True)
    f_body = font(15)
    f_bold = font(15, bold=True)
    f_small = font(12)
    f_tiny = font(11)
    f_amount = font(30, bold=True)
    f_pill = font(14)

    # Panel card.
    draw.rounded_rectangle([left, top, right, bottom], radius=14, fill=colors["panel"], outline=colors["border"], width=1)

    x = left + 26
    y = top + 20

    draw.text((x, y), "DeepSeek API 计费状态", font=f_title, fill=colors["text"])
    clock = "北京时间 21:36:45 · UTC+8"
    draw.text((right - 26 - draw.textlength(clock, font=f_small), y + 6), clock, font=f_small, fill=colors["muted"])
    y += 38

    draw.line([(x, y), (right - 26, y)], fill=colors["border"], width=1)
    y += 18

    # Badge row.
    badge = "空闲时段"
    bw = draw.textlength(badge, font=f_small) + 34
    draw.rounded_rectangle([x, y, x + bw, y + 22], radius=11, fill=colors["layer"], outline=colors["border"], width=1)
    draw.ellipse([x + 10, y + 8, x + 18, y + 16], fill=colors["ok"])
    draw.text((x + 22, y + 3), badge, font=f_small, fill=colors["text"])
    draw.text((x + bw + 14, y + 3), "距高峰 1天11小时", font=f_small, fill=colors["muted"])
    draw.text((x + bw + 150, y + 3), "高峰：周一至周五 9:00–12:00、14:00–18:00", font=f_small, fill=colors["muted"])
    y += 42

    # Session block.
    draw.text((x, y), "当前会话", font=f_tiny, fill=colors["muted"])
    y += 20
    session = "DeepSeek 账号 · deepseek-flash"
    draw.text((x, y), session, font=f_bold, fill=colors["text"])
    billed = "计入 DeepSeek 余额"
    draw.text((x + draw.textlength(session, font=f_bold) + 18, y), billed, font=f_small, fill=colors["warn"])
    y += 22
    draw.text((x, y), "这个会话的每次调用都会扣 DeepSeek 余额；切到第三方模型可停止计费。", font=f_tiny, fill=colors["muted"])
    y += 30

    draw.line([(x, y), (right - 26, y)], fill=colors["border"], width=1)
    y += 18

    # Price table.
    draw.text((x, y), "每百万 TOKENS · 当前 空闲时段", font=f_tiny, fill=colors["muted"])
    y += 24

    def price_row(label, values, highlighted, name_text, note_text):
        nonlocal y
        if name_text is not None:
            draw.text((x, y), name_text, font=f_bold, fill=colors["text"])
            draw.text((x + 150, y + 2), note_text, font=f_small, fill=colors["muted"])
            y += 24
        row_h = 24
        if highlighted:
            draw.rounded_rectangle([x - 6, y - 3, right - 20, y + row_h - 3], radius=6, fill=colors["layer"])
        label_color = colors["text"] if highlighted else colors["muted"]
        value_color = colors["text"] if highlighted else colors["muted"]
        draw.text((x, y), label, font=f_body if highlighted else f_small, fill=label_color)
        draw.text((x + 92, y), values, font=f_small, fill=value_color)
        y += row_h

    price_row("空闲时段", "缓存命中 ¥0.02   未命中 ¥1   输出 ¥4", True, "deepseek-flash", "V4.1 Flash")
    price_row("高峰时段", "缓存命中 ¥0.04   未命中 ¥2   输出 ¥8", False, None, None)
    y += 8
    price_row("空闲时段", "缓存命中 ¥0.15   未命中 ¥4.5   输出 ¥13.5", True, "deepseek-v4-pro", "V4 Pro")
    price_row("高峰时段", "缓存命中 ¥0.3   未命中 ¥9   输出 ¥27", False, None, None)
    y += 18

    draw.line([(x, y), (right - 26, y)], fill=colors["border"], width=1)
    y += 18

    # Balance block.
    draw.text((x, y), "账号余额", font=f_tiny, fill=colors["muted"])
    y += 20
    draw.text((x, y), "¥54.41", font=f_amount, fill=colors["text"])
    amount_w = draw.textlength("¥54.41", font=f_amount)
    draw.text((x + amount_w + 20, y + 12), "赠送 ¥0.00", font=f_small, fill=colors["muted"])
    draw.text((x + amount_w + 110, y + 12), "充值 ¥54.41", font=f_small, fill=colors["muted"])
    y += 44

    draw.text((x, y), "更新于 21:40", font=f_tiny, fill=colors["muted"])
    y += 22
    draw.rounded_rectangle([x, y, x + 58, y + 26], radius=6, fill=colors["layer"], outline=colors["border"], width=1)
    draw.text((x + 15, y + 4), "刷新", font=f_small, fill=colors["text"])
    y += 40

    draw.line([(x, y), (right - 26, y)], fill=colors["border"], width=1)
    y += 16

    # Key / source block.
    draw.text((x, y), "账号余额 · DSH 登录账号", font=f_bold, fill=colors["text"])
    y += 20
    draw.text((x, y), "余额来自 DSH 已登录的 DeepSeek 账号，不需要 API Key。", font=f_tiny, fill=colors["muted"])
    y += 24
    draw.text((x, y), "价格与时段依据 DeepSeek 官方文档，价格单位：元 / 百万 tokens。", font=f_tiny, fill=colors["muted"])

    # Collapsed pill under the panel.
    pill_text = "空闲时段   距高峰 1天11小时   Flash 输入 ¥1 · 输出 ¥4   账号余额 ¥54.41"
    pw = draw.textlength(pill_text, font=f_pill) + 96
    px = (W - pw) / 2
    py = 742
    draw.rounded_rectangle([px, py, px + pw, py + 44], radius=22, fill=colors["pill"], outline=colors["border"], width=1)
    draw.ellipse([px + 22, py + 18, px + 30, py + 26], fill=colors["ok"])
    draw.text((px + 40, py + 12), pill_text, font=f_pill, fill=colors["muted"])

    path = OUT / ("screenshot-%s.png" % name)
    image.save(path, format="PNG")
    print("wrote", path, image.size)


def draw_composer(name, colors):
    """The dock in place: chat above, composer, and the collapsed pill below it."""
    image = Image.new("RGB", (W, 700), colors["bg"])
    draw = ImageDraw.Draw(image)

    f_body = font(16)
    f_small = font(13)
    f_tiny = font(11)
    f_pill = font(14)

    # A short exchange so the strip is shown where it actually lives.
    draw.text((170, 120), "余额在输入框下面那一行，点开能看明细。", font=f_body, fill=colors["muted"])

    user_text = "顺便看看这个月花了多少"
    uw = draw.textlength(user_text, font=f_body)
    ux2 = 1030
    ux1 = ux2 - uw - 36
    draw.rounded_rectangle([ux1, 180, ux2, 226], radius=14, fill=colors["layer"])
    draw.text((ux1 + 18, 194), user_text, font=f_body, fill=colors["text"])

    draw.text((170, 268), "好，就在下面。点开还能看到当前会话是不是在扣这份余额。", font=f_body, fill=colors["muted"])

    # Composer box.
    box = [160, 420, 1040, 560]
    draw.rounded_rectangle(box, radius=16, fill=colors["panel"], outline=colors["border"], width=1)
    draw.text((184, 448), "给这个项目加一个余额面板…", font=f_body, fill=colors["muted"])
    draw.rounded_rectangle([984, 500, 1020, 536], radius=8, fill=colors["layer"], outline=colors["border"], width=1)
    draw.text((996, 509), "↑", font=f_small, fill=colors["text"])

    # Collapsed pill, docked directly under the composer, left aligned.
    pill_text = "空闲时段   距高峰 1天11小时   Flash 输入 ¥1 · 输出 ¥4   账号余额 ¥54.41"
    pw = draw.textlength(pill_text, font=f_pill) + 92
    px, py = 170, 578
    draw.rounded_rectangle([px, py, px + pw, py + 44], radius=22, fill=colors["pill"], outline=colors["border"], width=1)
    draw.ellipse([px + 20, py + 18, px + 28, py + 26], fill=colors["ok"])
    draw.text((px + 38, py + 12), pill_text, font=f_pill, fill=colors["muted"])

    path = OUT / ("screenshot-composer-%s.png" % name)
    image.save(path, format="PNG")
    print("wrote", path, image.size)


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for name, colors in THEMES.items():
        draw_theme(name, colors)
        draw_composer(name, colors)


if __name__ == "__main__":
    main()
