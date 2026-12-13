"""Generate the app icon set from a single vector-ish Pillow drawing.

Run from the repository root:

    python scripts/generate-icons.py

The design is a dark editing-bay tile with amber viewfinder corners around a
frame, matching the app's design tokens (see DESIGN.md).
"""

from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / "src-tauri" / "icons"
SIZE = 1024

VOID = (11, 13, 16, 255)
LINE = (39, 44, 52, 255)
AMBER = (243, 163, 58, 255)
AMBER_HI = (255, 196, 107, 255)


def rounded(draw: ImageDraw.ImageDraw, box, radius, fill=None, outline=None, width=1):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def build() -> Image.Image:
    image = Image.new("RGBA", (SIZE, SIZE), (0, 0, 0, 0))
    draw = ImageDraw.Draw(image)

    # Tile
    rounded(draw, (32, 32, SIZE - 32, SIZE - 32), 220, fill=VOID, outline=LINE, width=10)

    # Viewfinder corners
    inset, length, weight = 208, 176, 34
    far = SIZE - inset
    corners = [
        ((inset, inset), (inset + length, inset), (inset, inset + length)),
        ((far, inset), (far - length, inset), (far, inset + length)),
        ((inset, far), (inset + length, far), (inset, far - length)),
        ((far, far), (far - length, far), (far, far - length)),
    ]
    for horizontal, vertical_start, horizontal_end in corners:
        draw.line([horizontal, horizontal_end], fill=AMBER, width=weight)
        draw.line([horizontal, vertical_start], fill=AMBER, width=weight)

    # Frame: 16:9 photo outline with a lens ring
    frame = (302, 372, SIZE - 302, SIZE - 372)
    rounded(draw, frame, 44, outline=AMBER, width=26)

    cx, cy, radius = SIZE // 2, SIZE // 2, 118
    draw.ellipse(
        (cx - radius, cy - radius, cx + radius, cy + radius),
        outline=AMBER_HI,
        width=30,
    )
    draw.ellipse(
        (cx - 26, cy - 26, cx + 26, cy + 26),
        fill=AMBER_HI,
    )

    # Shutter line (bottom)
    draw.line([(360, 760), (SIZE - 360, 760)], fill=LINE, width=14)
    draw.line([(360, 760), (SIZE - 480, 760)], fill=AMBER, width=14)

    return image


def main() -> None:
    ICONS.mkdir(parents=True, exist_ok=True)
    master = build()

    for size in (32, 128, 256, 512):
        master.resize((size, size), Image.LANCZOS).save(ICONS / f"{size}x{size}.png")

    # Tauri's Windows icon convention uses the @2x suffix for 256 px.
    master.resize((256, 256), Image.LANCZOS).save(ICONS / "128x128@2x.png")
    master.resize((512, 512), Image.LANCZOS).save(ICONS / "icon.png")

    ico = master.resize((256, 256), Image.LANCZOS)
    ico.save(
        ICONS / "icon.ico",
        sizes=[(16, 16), (24, 24), (32, 32), (48, 48), (64, 64), (128, 128), (256, 256)],
    )

    print(f"wrote icons to {ICONS}")


if __name__ == "__main__":
    main()
