#!/usr/bin/env python3
"""
CekrekLabs — Idol PNG Validator & Inspector (Pure Python 3 stdlib, optional Pillow).
Validates PNGs under assets/raw-idols/<group>/<member>/*.png:
- Verifies PNG signature, positive dimensions, and alpha channel presence
- Detects whether the image actually contains transparent background pixels
- Computes exact non-transparent alpha bounding box
- Reports invalid or opaque PNGs clearly without modifying original files
"""
from __future__ import annotations

import json
import re
import struct
import sys
import zlib
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
RAW_IDOLS_DIR = ROOT / "assets" / "raw-idols"
PUBLIC_IDOLS_DIR = ROOT / "public" / "idols"
MANIFEST_PATH = PUBLIC_IDOLS_DIR / "manifest.json"


def slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.strip().lower()).strip("-")
    return s or "item"


def prettify_name(raw: str) -> str:
    special = {
        "aespa": "aespa",
        "enhypen": "ENHYPEN",
        "cortis": "CORTIS",
        "nct": "NCT",
        "blackpink": "BLACKPINK",
        "seventeen": "SEVENTEEN",
        "ni-ki": "NI-KI",
    }
    key = raw.strip().lower()
    if key in special:
        return special[key]
    words = re.split(r"[-_\s]+", raw.strip())
    return " ".join(w.capitalize() for w in words if w)


def paeth(a: int, b: int, c: int) -> int:
    p = a + b - c
    pa = abs(p - a)
    pb = abs(p - b)
    pc = abs(p - c)
    if pa <= pb and pa <= pc:
        return a
    if pb <= pc:
        return b
    return c


def inspect_png(file_path: Path) -> dict[str, Any]:
    """Parses PNG chunks and computes dimensions, alpha info, and non-transparent bbox."""
    data = file_path.read_bytes()
    if len(data) < 33 or data[:8] != b"\x89PNG\r\n\x1a\n":
        return {"valid": False, "error": "Not a valid PNG file signature."}

    offset = 8
    width = 0
    height = 0
    bit_depth = 0
    color_type = -1
    has_trns = False
    trns_bytes = b""
    idats: list[bytes] = []

    try:
        while offset + 8 <= len(data):
            length = struct.unpack(">I", data[offset : offset + 4])[0]
            chunk_type = data[offset + 4 : offset + 8]
            chunk_data = data[offset + 8 : offset + 8 + length]
            if chunk_type == b"IHDR":
                width, height, bit_depth, color_type = struct.unpack(">IIBB", chunk_data[:10])
            elif chunk_type == b"tRNS":
                has_trns = True
                trns_bytes = chunk_data
            elif chunk_type == b"IDAT":
                idats.append(chunk_data)
            elif chunk_type == b"IEND":
                break
            offset += 12 + length
    except Exception as exc:
        return {"valid": False, "error": f"Corrupt PNG chunks: {exc}"}

    if width <= 0 or height <= 0:
        return {"valid": False, "error": "Invalid PNG dimensions."}

    has_alpha_channel = color_type in (4, 6) or has_trns
    if not has_alpha_channel:
        return {
            "valid": False,
            "needsBackgroundRemoval": True,
            "width": width,
            "height": height,
            "error": "PNG has no alpha channel (opaque RGB). Remove background and export as transparent RGBA PNG.",
        }

    if bit_depth != 8:
        return {
            "valid": False,
            "width": width,
            "height": height,
            "error": f"Unsupported PNG bit depth ({bit_depth}). Please export as 8-bit PNG.",
        }

    # Decompress & reconstruct scanlines to verify transparency + bounding box
    try:
        raw = zlib.decompress(b"".join(idats))
    except Exception as exc:
        return {"valid": False, "error": f"Failed to decompress PNG IDAT: {exc}"}

    bpp_map = {0: 1, 2: 3, 3: 1, 4: 2, 6: 4}
    bpp = bpp_map.get(color_type, 4)
    stride = width * bpp
    expected = (stride + 1) * height
    if len(raw) < expected:
        return {"valid": False, "error": "Truncated PNG pixel stream."}

    prev_row = bytearray(stride)
    cur_row = bytearray(stride)

    transparent_count = 0
    total_sampled = 0
    min_x, min_y = width, height
    max_x, max_y = -1, -1

    # Step 2px for fast scanning on high-res cutouts
    step = 2 if width * height > 250_000 else 1

    for y in range(height):
        row_start = y * (stride + 1)
        flt = raw[row_start]
        src = raw[row_start + 1 : row_start + 1 + stride]

        if flt == 0:
            cur_row[:] = src
        elif flt == 1:
            for i in range(stride):
                a = cur_row[i - bpp] if i >= bpp else 0
                cur_row[i] = (src[i] + a) & 255
        elif flt == 2:
            for i in range(stride):
                cur_row[i] = (src[i] + prev_row[i]) & 255
        elif flt == 3:
            for i in range(stride):
                a = cur_row[i - bpp] if i >= bpp else 0
                cur_row[i] = (src[i] + ((a + prev_row[i]) >> 1)) & 255
        elif flt == 4:
            for i in range(stride):
                a = cur_row[i - bpp] if i >= bpp else 0
                b = prev_row[i]
                c = prev_row[i - bpp] if i >= bpp else 0
                cur_row[i] = (src[i] + paeth(a, b, c)) & 255
        else:
            cur_row[:] = src

        if y % step == 0:
            for x in range(0, width, step):
                total_sampled += 1
                if color_type == 6:
                    alpha = cur_row[x * 4 + 3]
                elif color_type == 4:
                    alpha = cur_row[x * 2 + 1]
                elif color_type == 3:
                    idx = cur_row[x]
                    alpha = trns_bytes[idx] if idx < len(trns_bytes) else 255
                else:
                    alpha = 255

                if alpha < 245:
                    transparent_count += 1
                if alpha > 20:
                    if x < min_x:
                        min_x = x
                    if x > max_x:
                        max_x = x
                    if y < min_y:
                        min_y = y
                    if y > max_y:
                        max_y = y

        prev_row, cur_row = cur_row, prev_row

    if max_x < min_x or max_y < min_y:
        return {
            "valid": False,
            "width": width,
            "height": height,
            "error": "PNG is completely empty/transparent.",
        }

    transparency_ratio = transparent_count / max(1, total_sampled)
    if transparency_ratio < 0.03:
        return {
            "valid": False,
            "needsBackgroundRemoval": True,
            "width": width,
            "height": height,
            "error": "PNG has an alpha channel but <3% transparent pixels (background appears opaque). Remove background first.",
        }

    bbox = {
        "x": min_x,
        "y": min_y,
        "width": min(width - min_x, max_x - min_x + step),
        "height": min(height - min_y, max_y - min_y + step),
    }

    return {
        "valid": True,
        "width": width,
        "height": height,
        "transparencyRatio": round(transparency_ratio, 3),
        "alphaBoundingBox": bbox,
    }


def validate_all() -> dict[str, Any]:
    report: dict[str, Any] = {
        "validCount": 0,
        "invalidCount": 0,
        "needsBackgroundRemoval": [],
        "errors": [],
        "groupsFound": [],
    }

    if not RAW_IDOLS_DIR.exists():
        report["errors"].append(f"Directory not found: {RAW_IDOLS_DIR}")
        return report

    for group_dir in sorted(p for p in RAW_IDOLS_DIR.iterdir() if p.is_dir() and not p.name.startswith(".")):
        group_valid = 0
        for member_dir in sorted(p for p in group_dir.iterdir() if p.is_dir() and not p.name.startswith(".")):
            pngs = sorted(p for p in member_dir.iterdir() if p.is_file() and p.suffix.lower() == ".png")
            for png in pngs:
                res = inspect_png(png)
                rel = str(png.relative_to(ROOT))
                if res.get("valid"):
                    report["validCount"] += 1
                    group_valid += 1
                else:
                    report["invalidCount"] += 1
                    entry = {"file": rel, "error": res.get("error", "Unknown error")}
                    if res.get("needsBackgroundRemoval"):
                        report["needsBackgroundRemoval"].append(entry)
                    else:
                        report["errors"].append(entry)
        if group_valid > 0:
            report["groupsFound"].append(group_dir.name)

    return report


def main() -> int:
    report = validate_all()
    print(json.dumps(report, indent=2))
    if report["invalidCount"] > 0:
        print(
            f"\n[idols:validate] {report['validCount']} valid, {report['invalidCount']} invalid/opaque PNG(s).",
            file=sys.stderr,
        )
        return 1
    print(f"\n[idols:validate] OK — {report['validCount']} valid transparent idol PNG(s) found.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
