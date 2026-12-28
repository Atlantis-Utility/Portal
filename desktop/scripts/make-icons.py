"""Desktop icons from the website's orange gradient icon (altantis/src/app/icon.png).

build/icon.png  512px, the app and Mac icon (electron-builder makes the .icns)
build/icon.ico  Windows, 16-256px
build/tray.png  Windows tray, 32px
build/trayTemplate.png (+@2x)  Mac menu bar: a black shape, macOS tints it
"""
import sys
from pathlib import Path
from PIL import Image

here = Path(__file__).resolve().parent.parent
src = Path(sys.argv[1]) if len(sys.argv) > 1 else here.parent.parent / "altantis" / "src" / "app" / "icon.png"
out = here / "build"
out.mkdir(exist_ok=True)

from PIL import ImageDraw

icon = Image.open(src).convert("RGBA").resize((512, 512), Image.LANCZOS)
# Windows and the tray: the orange arc on its own, as on the website.
icon.save(out / "icon.ico", sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)])
icon.resize((32, 32), Image.LANCZOS).save(out / "tray.png")

# Mac (and the window icon): the arc on a white rounded tile, the shape macOS icons share.
S = 1024
tile = Image.new("RGBA", (S, S), (0, 0, 0, 0))
mask = Image.new("L", (S, S), 0)
ImageDraw.Draw(mask).rounded_rectangle((100, 100, S - 100, S - 100), radius=185, fill=255)
tile.paste(Image.new("RGBA", (S, S), (255, 255, 255, 255)), (0, 0), mask)
arc = Image.open(src).convert("RGBA").resize((800, 800), Image.LANCZOS)
tile.alpha_composite(arc, ((S - 800) // 2, (S - 800) // 2))
tile.save(out / "icon.png")

# Menu-bar template: the arc's shape in black; macOS tints it for light and dark.
def template(size):
    a = icon.resize((size, size), Image.LANCZOS).getchannel("A")
    t = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    t.putalpha(a)
    return t

template(18).save(out / "trayTemplate.png")
template(36).save(out / "trayTemplate@2x.png")
print("icons written to", out)
