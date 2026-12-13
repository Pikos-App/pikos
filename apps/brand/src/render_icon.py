#!/usr/bin/env python3
"""
Write the Mac app's Icon Composer icons, and the phone's dark and tinted icons,
from src/pikos-master.svg.

An Icon Composer icon keeps the ground and each page as separate layers, so
macOS 26 can draw its dark, clear and tinted styles from them, where a flat
.icns shows the same picture in every style. The bundler compiles each one
into the app with actool; older macOS keeps using the .icns.

The phone's icon sets hold a picture per style instead, so iOS 18 shows the
same ones iOS 26 does. Their light AppIcon.png isn't written here.

Standard library and macOS's sips only, unlike render.py, so it runs without
cairosvg.
"""

import json
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
from collections.abc import Callable
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MASTER = ROOT / "src" / "pikos-master.svg"
ICONS = ROOT.parent / "desktop" / "src-tauri" / "icons"
IOS_ASSETS = ROOT.parent / "ios" / "Pikos" / "Sources" / "Assets.xcassets"
SVG_NS = "http://www.w3.org/2000/svg"
GROUND = "#161613"
LAYER_NAMES = ("back", "middle", "front")

TERRACOTTA = "#c06a58"
DEV_BLUE = "#587cc0"
STAGING_AMBER = "#f0bc49"

# iOS colours a tinted icon by its brightness, so white pages take the tint at
# full strength. It has to be opaque and grey, so its ground is GROUND's grey.
TINTED_PAGES = "#ffffff"
TINTED_GROUND = "#161616"


def band(near: float, far: float, colour: str) -> str:
    """A diagonal band across the bottom-right corner, between x+y=near and x+y=far."""
    points = [(200, near - 200), (200, far - 200), (far - 200, 200), (near - 200, 200)]
    coords = " ".join(f"{x:g},{y:g}" for x, y in points)

    return f'<polygon points="{coords}" fill="{colour}"/>'


# actool rejects SVG text, so the banners' letters are strokes: (advance, path)
# in a 15-unit cap height.
GLYPHS = {
    "A": (12.5, "M0.6,15 L6.25,0.8 L11.9,15 M2.6,10.4 H9.9"),
    "B": (10, "M1.8,7.5 H6.2 A2.85,2.85 0 0 0 6.2,1.8 H1.8 V13.2 H6.7 A2.85,2.85 0 0 0 6.7,7.5"),
    "D": (11, "M1.8,1.8 V13.2 H5 A5.7,5.7 0 0 0 5,1.8 Z"),
    "E": (9, "M9,1.8 H1.8 V13.2 H9 M1.8,7.5 H8"),
    "T": (10, "M0,1.8 H10 M5,1.8 V15"),
    "V": (11, "M1,0 L5.5,14 L10,0"),
}
LETTER_GAP = 2.5


def banner(colour: str, label: str) -> str:
    """A band with the build's name along it, as the test builds' .icns have."""
    width = sum(GLYPHS[c][0] for c in label) + LETTER_GAP * (len(label) - 1)
    paths, x = [], 0.0
    for c in label:
        advance, path = GLYPHS[c]
        paths.append(f'<path transform="translate({x:g} 0)" d="{path}"/>')
        x += advance + LETTER_GAP

    letters = (
        f'<g transform="translate(158 158) rotate(-45) translate({-width / 2:g} -7.5)"'
        f' fill="none" stroke="{GROUND}" stroke-width="3.6">{"".join(paths)}</g>'
    )

    return band(290, 342, colour) + letters


def stripes(colour: str) -> str:
    return "".join(band(near, near + 13, colour) for near in (302, 328, 354))


# The test builds keep the release's ground and pages, recoloured, with a mark
# in the corner, so each is told apart from the release in every icon style:
# (Mac icon folder, phone icon set, colour, corner mark).
BUILDS: list[tuple[Path, str, str, Callable[[str], str] | None]] = [
    (ICONS, "AppIcon", TERRACOTTA, None),
    (ICONS / "beta", "AppIconBeta", TERRACOTTA, lambda colour: banner(colour, "BETA")),
    (ICONS / "dev", "AppIconDev", DEV_BLUE, lambda colour: banner(colour, "DEV")),
    (ICONS / "staging", "AppIconStaging", STAGING_AMBER, stripes),
]


def master_pages() -> list[ET.Element]:
    rects = ET.parse(MASTER).getroot().findall(f"{{{SVG_NS}}}rect")
    container, *pages = rects
    assert container.get("fill") == GROUND, "the master's first rect should be its ground"
    assert len(pages) == len(LAYER_NAMES), "the master should hold three pages"

    return pages


def layer_svg(body: str) -> str:
    """One layer on Icon Composer's 1024-point canvas, drawn in the master's 200-unit space."""
    return f'<svg xmlns="{SVG_NS}" viewBox="0 0 200 200" width="1024" height="1024">{body}</svg>\n'


def page_rect(page: ET.Element, colour: str) -> str:
    attrs = dict(page.attrib)
    paint = "stroke" if attrs.get("fill") == "none" else "fill"
    attrs[paint] = colour
    rect = " ".join(f'{k}="{v}"' for k, v in attrs.items())

    return f"<rect {rect}/>"


def srgb(hex_colour: str) -> str:
    channels = [int(hex_colour[i : i + 2], 16) / 255 for i in (1, 3, 5)]

    return "srgb:" + ",".join(f"{c:.5f}" for c in channels) + ",1.00000"


def write_icon(folder: Path, colour: str, corner: str | None, pages: list[ET.Element]) -> None:
    icon = folder / "Pikos.icon"
    if icon.exists():
        shutil.rmtree(icon)
    (icon / "Assets").mkdir(parents=True)

    layers = {name: layer_svg(page_rect(page, colour)) for name, page in zip(LAYER_NAMES, pages)}
    if corner:
        layers["corner"] = layer_svg(corner)

    for name, svg in layers.items():
        (icon / "Assets" / f"{name}.svg").write_text(svg)

    # Icon Composer lists a group's layers top first.
    manifest = {
        "fill": {"solid": srgb(GROUND)},
        "groups": [
            {
                "layers": [
                    {"image-name": f"{name}.svg", "name": name}
                    for name in reversed(layers)
                ]
            }
        ],
        "supported-platforms": {"squares": ["macOS"]},
    }
    (icon / "icon.json").write_text(json.dumps(manifest, indent=2) + "\n")
    print(f"  wrote {icon.relative_to(ROOT.parent.parent)}")


def write_png(svg: str, out: Path) -> None:
    with tempfile.TemporaryDirectory() as work:
        source = Path(work) / "icon.svg"
        source.write_text(svg)
        subprocess.run(
            ["sips", "-s", "format", "png", source, "--out", out],
            check=True,
            stdout=subprocess.DEVNULL,
        )
    print(f"  wrote {out.relative_to(ROOT.parent.parent)}")


def write_phone_icons(
    icon_set: Path, colour: str, mark: Callable[[str], str] | None, pages: list[ET.Element]
) -> None:
    def picture(paint: str) -> str:
        corner = mark(paint) if mark else ""
        return "".join(page_rect(page, paint) for page in pages) + corner

    # The dark icon has no ground of its own: iOS draws its dark one behind it.
    write_png(layer_svg(picture(colour)), icon_set / "AppIconDark.png")

    ground = f'<rect width="200" height="200" fill="{TINTED_GROUND}"/>'
    write_png(layer_svg(ground + picture(TINTED_PAGES)), icon_set / "AppIconTinted.png")


pages = master_pages()
for folder, icon_set, colour, mark in BUILDS:
    write_icon(folder, colour, mark(colour) if mark else None, pages)
    write_phone_icons(IOS_ASSETS / f"{icon_set}.appiconset", colour, mark, pages)
