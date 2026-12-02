#!/usr/bin/env python3
"""Render the roadmap plate (docs/assets/plates/roadmap.jpg) from milestones.json.

    python3 scripts/roadmap/render.py --font /path/to/Cinzel.ttf

Needs ImageMagick 7 (`magick`) and the Cinzel typeface (SIL Open Font License, from Google
Fonts). Edit milestones.json when a milestone changes status, then render again. Statuses:
done, next, planned.
"""
import argparse
import json
import math
import subprocess
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SKY = ROOT / "docs/assets/plates/roadmap-sky.jpg"
OUT = ROOT / "docs/assets/plates/roadmap.jpg"

PAPER, SEPIA, VERMILION, GOLD = "#EFE3C8", "#3A2A1C", "#B4432E", "#C49A2C"
W, H = 1536, 1024
CX, CY, R = 768, 1630, 1150  # the zodiac band is an arc of this circle
SPAN = 26.7  # degrees either side of the top that the stations occupy
STATION_R = 40
STATUSES = ("done", "next", "planned")


def point(deg: float, r: float = R) -> tuple[float, float]:
    t = math.radians(deg)
    return CX + r * math.sin(t), CY - r * math.cos(t)


def q(s: str) -> str:
    return "'" + s.replace("\\", "\\\\").replace("'", "\\'") + "'"


def arc(r: float, a0: float, a1: float) -> str:
    (x0, y0), (x1, y1) = point(a0, r), point(a1, r)
    return f"path 'M {x0:.1f},{y0:.1f} A {r},{r} 0 0,1 {x1:.1f},{y1:.1f}'"


def cartouche(x: float, y: float, w: float, h: float) -> list[str]:
    return [
        f"fill {PAPER} fill-opacity 0.94 stroke {SEPIA} stroke-width 1.2",
        f"roundrectangle {x - w / 2:.1f},{y:.1f} {x + w / 2:.1f},{y + h:.1f} 6,6",
        "fill-opacity 1",
    ]


def station(x: float, y: float, status: str) -> list[str]:
    r = STATION_R
    if status == "done":
        return [
            f"fill {GOLD} stroke {SEPIA} stroke-width 2.2",
            f"circle {x:.1f},{y:.1f} {x + r:.1f},{y:.1f}",
            f"fill none stroke {PAPER} stroke-width 1.2",
            f"circle {x:.1f},{y:.1f} {x + r - 6:.1f},{y:.1f}",
        ]
    if status == "next":
        return [
            f"fill none stroke {VERMILION} stroke-width 1.5 stroke-opacity 0.8",
            f"circle {x:.1f},{y:.1f} {x + r + 10:.1f},{y:.1f}",
            "stroke-opacity 1",
            f"fill {PAPER} stroke {VERMILION} stroke-width 5",
            f"circle {x:.1f},{y:.1f} {x + r:.1f},{y:.1f}",
        ]
    return [
        f"fill {PAPER} fill-opacity 0.97 stroke {SEPIA} stroke-width 2 stroke-dasharray 7 5",
        f"circle {x:.1f},{y:.1f} {x + r:.1f},{y:.1f}",
        "fill-opacity 1 stroke-dasharray none",
    ]


def label_width(la: str, en: str) -> float:
    return max(len(la) * 13.5, len(en) * 8.6) + 30


def build(data: dict, font: str) -> str:
    ms = data["milestones"]
    if len(ms) < 2:
        raise SystemExit("milestones.json needs at least two milestones")
    for m in ms:
        if m.get("status") not in STATUSES:
            raise SystemExit(f"{m.get('id')}: status must be one of {', '.join(STATUSES)}, got {m.get('status')!r}")
    d = [f"font {q(font)}", "text-anchor middle"]

    # the zodiac band
    a0, a1 = -SPAN - 6, SPAN + 6
    d += [f"fill none stroke #D2A653 stroke-width 26 stroke-opacity 0.92", arc(R, a0, a1), "stroke-opacity 1"]
    d += [f"stroke {SEPIA} stroke-width 1.4", arc(R - 13, a0, a1), arc(R + 13, a0, a1)]
    deg = a0
    while deg <= a1:
        (x0, y0), (x1, y1) = point(deg, R - 13), point(deg, R + (13 if round(deg * 2) % 5 == 0 else 3))
        d.append(f"line {x0:.1f},{y0:.1f} {x1:.1f},{y1:.1f}")
        deg += 1.0
    d += [f"stroke {SEPIA} stroke-width 1.6"]
    (mx0, my0), (mx1, my1) = point(0, R - 60), point(0, R + 40)
    d.append(f"line {mx0:.1f},{my0:.1f} {mx1:.1f},{my1:.1f}")

    # stations
    n = len(ms)
    for i, m in enumerate(ms):
        x, y = point(-SPAN + 2 * SPAN * i / (n - 1))
        d += station(x, y, m["status"])
        ink = SEPIA if m["status"] != "next" else VERMILION
        size = 22 if len(m["id"]) <= 2 else 19
        d += [f"stroke none fill {ink} font-size {size}", f"text {x:.1f},{y + size * 0.36:.1f} {q(m['id'])}"]
        w = label_width(m["la"], m["en"])
        top = y + STATION_R + 14 if i % 2 == 0 else y - STATION_R - 14 - 52
        d += cartouche(x, top, w, 52)
        d += [f"stroke none fill {SEPIA} font-size 17", f"text {x:.1f},{top + 23:.1f} {q(m['la'])}"]
        d += [f"fill {SEPIA} font-size 13", f"text {x:.1f},{top + 42:.1f} {q(m['en'])}"]

    # beyond the last station: a dotted trail toward the sun
    lx, ly = point(SPAN)
    later = data.get("later")
    if later:
        d += [f"fill none stroke {GOLD} stroke-width 3 stroke-dasharray 2 9 stroke-linecap round",
              f"path 'M {lx + 30:.1f},{ly - 30:.1f} Q {lx + 110:.1f},{ly - 150:.1f} 1372,306'",
              "stroke-dasharray none stroke-linecap butt"]
        w = label_width(later["la"], later["en"])
        d += cartouche(1372 - 40, 250, w, 52)
        d += [f"stroke none fill {SEPIA} font-size 17", f"text {1332:.1f},{273:.1f} {q(later['la'])}"]
        d += [f"fill {SEPIA} font-size 13", f"text {1332:.1f},{292:.1f} {q(later['en'])}"]

    # title cartouche
    d += cartouche(W / 2, 34, 560, 104)
    d += [f"fill none stroke {SEPIA} stroke-width 1.2",
          f"roundrectangle {W / 2 - 272},{42} {W / 2 + 272},{130} 4,4"]
    d += [f"stroke none fill {SEPIA} font-size 42", f"text {W / 2},{93} {q(data['title'])}"]
    d += [f"fill {GOLD}", f"rectangle {W / 2 - 90},{103} {W / 2 + 90},{105}"]
    d += [f"fill {SEPIA} font-size 15", f"text {W / 2},{124} {q(data['subtitle'])}"]

    # legend
    ly0 = 950
    d += cartouche(W / 2, ly0, 660, 50)
    items = [("done", "PERFECTA · done"), ("next", "PROXIMA · next"), ("planned", "FVTVRA · planned")]
    for k, (status, text) in enumerate(items):
        x = W / 2 - 220 + k * 220
        r = 11
        if status == "done":
            d += [f"fill {GOLD} stroke {SEPIA} stroke-width 1.5"]
        elif status == "next":
            d += [f"fill {PAPER} stroke {VERMILION} stroke-width 3"]
        else:
            d += [f"fill {PAPER} stroke {SEPIA} stroke-width 1.5 stroke-dasharray 3 3"]
        d += [f"circle {x - 70},{ly0 + 25} {x - 70 + r},{ly0 + 25}", "stroke-dasharray none"]
        d += [f"stroke none fill {SEPIA} font-size 15 text-anchor start",
              f"text {x - 50},{ly0 + 31} {q(text)}", "text-anchor middle"]
    return "\n".join(d) + "\n"


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--font", required=True, help="path to Cinzel.ttf")
    ap.add_argument("--out", default=str(OUT))
    args = ap.parse_args()
    data = json.loads((HERE / "milestones.json").read_text())
    mvg_text = f"viewbox 0 0 {W} {H}\n" + build(data, args.font)  # validates before any temp file exists
    with tempfile.NamedTemporaryFile("w", suffix=".mvg", delete=False) as f:
        f.write(mvg_text)
        mvg = f.name
    try:
        subprocess.run(["magick", str(SKY), "-resize", f"{W}x{H}!", "-draw", f"@{mvg}",
                        "-quality", "86", args.out], check=True)
    finally:
        Path(mvg).unlink(missing_ok=True)
    print(f"wrote {args.out}")


if __name__ == "__main__":
    main()
