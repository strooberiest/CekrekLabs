#!/usr/bin/env python3
"""Generate UI-only frame thumbnails while preserving every HD/source frame byte."""
from __future__ import annotations

import json
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "src" / "data" / "frames.json"
PUBLIC = ROOT / "public"
OUTPUT = PUBLIC / "frame-thumbnails"


def main() -> int:
    frames = json.loads(MANIFEST.read_text(encoding="utf-8"))
    OUTPUT.mkdir(parents=True, exist_ok=True)
    before = 0
    after = 0
    generated = 0

    for frame in frames:
        src_url = str(frame.get("src") or "")
        if not src_url.startswith("/frames/"):
            continue
        src = PUBLIC / src_url.lstrip("/")
        if not src.is_file():
            raise FileNotFoundError(f"Missing frame source: {src}")
        out = OUTPUT / f"{src.stem}.webp"
        with Image.open(src) as image:
            image.thumbnail((480, 960), Image.Resampling.LANCZOS)
            image.save(out, format="WEBP", quality=88, method=6)
        frame["thumbnail"] = f"/frame-thumbnails/{out.name}"
        before += src.stat().st_size
        after += out.stat().st_size
        generated += 1

    MANIFEST.write_text(json.dumps(frames, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"Generated {generated} thumbnails: {before / 1048576:.2f} MiB masters -> "
        f"{after / 1048576:.2f} MiB UI previews; masters unchanged."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
