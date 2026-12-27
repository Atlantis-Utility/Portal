"""Builds the app icon and splash screens from assets/atlantis-logo-orange.png.

The icon is the arc of the Atlantis logo in white on the portal's orange
(#df3700); the splash is the orange arc on the portal's page colour.
Run: python scripts/make-icons.py  (needs Pillow)
"""
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
BRAND = (0xDF, 0x37, 0x00)
CANVAS = (0xFA, 0xF8, 0xF5)

logo = Image.open(ROOT / "assets/atlantis-logo-orange.png").convert("RGBA")
# Keep only the arc: everything above the wordmark, and the left column
# beside it.
w, h = logo.size
arc = Image.new("RGBA", logo.size, (0, 0, 0, 0))
px, out = logo.load(), arc.load()
for y in range(h):
    for x in range(w):
        if y < int(h * 0.43) or x < int(w * 0.29):
            out[x, y] = px[x, y]
arc = arc.crop(arc.getbbox())
# The source logo is semi-transparent inside; make the arc solid, keeping
# soft edges.
alpha = arc.getchannel("A").point(lambda a: 255 if a > 140 else round(a * 255 / 140))


def mark(colour, size):
    """The arc in one colour, fitted into a size x size square."""
    solid = Image.new("RGBA", arc.size, colour + (255,))
    solid.putalpha(alpha)
    scale = size / max(arc.size)
    solid = solid.resize((max(1, round(arc.width * scale)), max(1, round(arc.height * scale))), Image.LANCZOS)
    square = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    square.paste(solid, ((size - solid.width) // 2, (size - solid.height) // 2), solid)
    return square


def icon(size, mark_share=0.56, background=BRAND, round_=False):
    img = Image.new("RGBA", (size, size), background + (255,))
    m = mark((255, 255, 255), round(size * mark_share))
    img.paste(m, ((size - m.width) // 2, (size - m.height) // 2), m)
    if round_:
        disc = Image.new("L", (size * 4, size * 4), 0)
        from PIL import ImageDraw
        ImageDraw.Draw(disc).ellipse((0, 0, size * 4 - 1, size * 4 - 1), fill=255)
        img.putalpha(disc.resize((size, size), Image.LANCZOS))
    return img


def splash(width, height):
    img = Image.new("RGB", (width, height), CANVAS)
    m = mark(BRAND, round(min(width, height) * 0.22))
    img.paste(m, ((width - m.width) // 2, (height - m.height) // 2), m)
    return img


# ── Android ──
res = ROOT / "android/app/src/main/res"
for folder, legacy in {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}.items():
    d = res / f"mipmap-{folder}"
    icon(legacy, 0.56).save(d / "ic_launcher.png")
    icon(legacy, 0.5, round_=True).save(d / "ic_launcher_round.png")
    fg = round(legacy * 2.25)  # adaptive layer: 108dp, the mark inside the 66dp safe zone
    layer = Image.new("RGBA", (fg, fg), (0, 0, 0, 0))
    m = mark((255, 255, 255), round(fg * 0.40))
    layer.paste(m, ((fg - m.width) // 2, (fg - m.height) // 2), m)
    layer.save(d / "ic_launcher_foreground.png")
(res / "values/ic_launcher_background.xml").write_text(
    '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#DF3700</color>\n</resources>\n',
    encoding="utf-8",
)
for p in res.glob("drawable*/splash.png"):
    with Image.open(p) as old:
        size = old.size
    splash(*size).save(p)

# ── iOS ──
icon(1024, 0.56).convert("RGB").save(ROOT / "ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png")
for p in (ROOT / "ios/App/App/Assets.xcassets/Splash.imageset").glob("*.png"):
    splash(2732, 2732).save(p)

icon(512, 0.56).save(ROOT / "assets/icon-preview.png")
print("icons and splash screens written")
