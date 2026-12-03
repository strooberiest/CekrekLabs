#!/usr/bin/env python3
"""
Automated local sticker pipeline for blockphoto:
1. Safely extracts stiker.zip into assets/raw-stickers/ (Zip-Slip protected, original zip untouched).
2. Recursively scans all images across subfolders (.webp, .png, .jpg, .jpeg, .gif).
3. Deduplicates exact SHA-256 files and visual near-duplicates (64-bit dHash on 24x24 pixels).
4. Generates 128x128 alpha-preserving WebP thumbnails in public/stickers/thumbs/.
5. Copies original full-resolution images untouched into public/stickers/full/<cat>/.
6. Groups stickers automatically by folder hierarchy or visual features (aspect, saturation,
   lightness, hue) into categories, subcategories, and searchable tags.
7. Writes compact public/stickers/manifest.json.
"""

from __future__ import annotations

import colorsys
import hashlib
import json
import os
import re
import shutil
import struct
import subprocess
import sys
import zipfile
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
ZIP_PATH = ROOT / "stiker.zip"
RAW_DIR = ROOT / "assets" / "raw-stickers"
PUBLIC_STICKERS_DIR = ROOT / "public" / "stickers"
FULL_DIR = PUBLIC_STICKERS_DIR / "full"
THUMBS_DIR = PUBLIC_STICKERS_DIR / "thumbs"
MANIFEST_PATH = PUBLIC_STICKERS_DIR / "manifest.json"

VALID_EXTS = {".webp", ".png", ".jpg", ".jpeg", ".gif"}

CATEGORY_DEFS = {
    "banners": {
        "name": "Banners & Text",
        "tone": "yellow",
        "subs": {
            "wide-ribbons": "Wide Ribbons",
            "clean-labels": "Clean Labels",
            "bold-strips": "Bold Strips",
        },
    },
    "tall": {
        "name": "Tall & Vertical",
        "tone": "orange",
        "subs": {
            "tall-accents": "Tall Accents",
            "vertical-ink": "Vertical Ink",
        },
    },
    "monochrome": {
        "name": "Monochrome & Ink",
        "tone": "dark",
        "subs": {
            "black-ink": "Black Ink & Doodles",
            "soft-gray": "Soft Gray & Sketch",
            "white-cream": "White & Cream",
        },
    },
    "pastel": {
        "name": "Pastel & Cute",
        "tone": "purple",
        "subs": {
            "blush-pink": "Blush & Pink",
            "butter-cream": "Butter & Cream",
            "sky-mint": "Sky & Mint",
        },
    },
    "warm": {
        "name": "Warm & Vivid",
        "tone": "red",
        "subs": {
            "pink-heart": "Pink & Heart Tones",
            "red-coral": "Red & Coral",
            "orange-gold": "Orange & Gold",
        },
    },
    "cool": {
        "name": "Cool & Fresh",
        "tone": "green",
        "subs": {
            "mint-green": "Mint & Green",
            "blue-sky": "Blue & Sky",
            "purple-lavender": "Purple & Lavender",
        },
    },
}


def slugify(text: str) -> str:
    s = re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-")
    return s or "general"


def safe_extract_zip(zip_path: Path, dest_dir: Path) -> int:
    if not zip_path.exists():
        raise FileNotFoundError(f"Sticker archive not found: {zip_path}")

    if dest_dir.exists():
        shutil.rmtree(dest_dir)
    dest_dir.mkdir(parents=True, exist_ok=True)

    resolved_dest = dest_dir.resolve()
    extracted = 0

    with zipfile.ZipFile(zip_path, "r") as zf:
        for info in zf.infolist():
            if info.is_dir():
                continue
            rel = Path(info.filename)
            if any(part == "__MACOSX" or part.startswith("._") for part in rel.parts):
                continue
            if rel.name == ".DS_Store":
                continue
            if rel.suffix.lower() not in VALID_EXTS:
                continue

            target = (resolved_dest / rel).resolve()
            if not str(target).startswith(str(resolved_dest) + os.sep):
                raise RuntimeError(f"Unsafe zip entry skipped: {info.filename}")

            target.parent.mkdir(parents=True, exist_ok=True)
            with zf.open(info, "r") as src, open(target, "wb") as dst:
                shutil.copyfileobj(src, dst)
            extracted += 1

    return extracted


def parse_image_header(data: bytes, ext: str) -> tuple[int, int, bool]:
    # PNG
    if ext == ".png" and len(data) >= 26 and data[:8] == b"\x89PNG\r\n\x1a\n":
        w, h = struct.unpack(">II", data[16:24])
        ctype = data[25]
        return w, h, ctype in (4, 6)

    # WebP
    if ext == ".webp" and len(data) >= 30 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        chunk = data[12:16]
        if chunk == b"VP8X" and len(data) >= 30:
            has_alpha = bool(data[20] & 0x10)
            w = 1 + int.from_bytes(data[24:27], "little")
            h = 1 + int.from_bytes(data[27:30], "little")
            return w, h, has_alpha
        if chunk == b"VP8L" and len(data) >= 25:
            bits = struct.unpack("<I", data[21:25])[0]
            w = (bits & 0x3FFF) + 1
            h = ((bits >> 14) & 0x3FFF) + 1
            has_alpha = bool((bits >> 28) & 1)
            return w, h, has_alpha
        if chunk == b"VP8 " and len(data) >= 30:
            w = struct.unpack("<H", data[26:28])[0] & 0x3FFF
            h = struct.unpack("<H", data[28:30])[0] & 0x3FFF
            return w, h, False

    # Fallback ffprobe
    proc = subprocess.run(
        [
            "ffprobe",
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height,pix_fmt",
            "-of",
            "json",
            "-i",
            "pipe:0",
        ],
        input=data,
        capture_output=True,
    )
    if proc.returncode == 0:
        try:
            info = json.loads(proc.stdout.decode("utf-8"))
            st = info["streams"][0]
            pix = st.get("pix_fmt", "")
            return int(st["width"]), int(st["height"]), ("a" in pix)
        except Exception:
            pass

    return 0, 0, False


def compute_dhash_and_features(rgba_bytes: bytes, size: int = 24) -> tuple[int, dict[str, float]]:
    expected = size * size * 4
    if len(rgba_bytes) < expected:
        return 0, {"avg_sat": 0.0, "avg_lum": 0.5, "hue_deg": 0.0, "opaque_ratio": 0.0}

    # 9x8 downsampled luminance grid for 64-bit dHash
    step_x = size // 9
    step_y = size // 8
    grid = []
    for gy in range(8):
        row = []
        py = min(size - 1, gy * step_y + 1)
        for gx in range(9):
            px = min(size - 1, gx * step_x + 1)
            idx = (py * size + px) * 4
            r, g, b, a = rgba_bytes[idx], rgba_bytes[idx + 1], rgba_bytes[idx + 2], rgba_bytes[idx + 3]
            # Composite over mid-gray for transparent edges so dHash captures silhouette
            alpha = a / 255.0
            lum = (0.299 * r + 0.587 * g + 0.114 * b) * alpha + 128.0 * (1.0 - alpha)
            row.append(lum)
        grid.append(row)

    dhash = 0
    bit = 0
    for gy in range(8):
        for gx in range(8):
            if grid[gy][gx] > grid[gy][gx + 1]:
                dhash |= 1 << bit
            bit += 1

    # Visual color statistics over opaque pixels (weighted by alpha * sat for hue)
    sat_sum = 0.0
    lum_sum = 0.0
    weight_sum = 0.0
    sin_h = 0.0
    cos_h = 0.0
    chroma_weight = 0.0
    opaque_pixels = 0

    import math

    for i in range(0, expected, 4):
        a = rgba_bytes[i + 3]
        if a < 24:
            continue
        opaque_pixels += 1
        r = rgba_bytes[i] / 255.0
        g = rgba_bytes[i + 1] / 255.0
        b = rgba_bytes[i + 2] / 255.0
        h, l, s = colorsys.rgb_to_hls(r, g, b)
        w = a / 255.0
        sat_sum += s * w
        lum_sum += l * w
        weight_sum += w
        if s > 0.12:
            ang = h * 2.0 * math.pi
            cw = s * w
            sin_h += math.sin(ang) * cw
            cos_h += math.cos(ang) * cw
            chroma_weight += cw

    avg_sat = sat_sum / weight_sum if weight_sum > 0 else 0.0
    avg_lum = lum_sum / weight_sum if weight_sum > 0 else 0.5
    if chroma_weight > 0:
        hue_deg = (math.degrees(math.atan2(sin_h, cos_h)) + 360.0) % 360.0
    else:
        hue_deg = 0.0

    return dhash, {
        "avg_sat": avg_sat,
        "avg_lum": avg_lum,
        "hue_deg": hue_deg,
        "opaque_ratio": opaque_pixels / float(size * size),
    }


def classify_visual(
    w: int,
    h: int,
    feats: dict[str, float],
    rel_dir: str,
) -> tuple[str, str, list[str]]:
    # If source archive has meaningful named subfolders (other than generic "images" / ".")
    parts = [p for p in Path(rel_dir).parts if p not in (".", "images", "stickers", "sticker")]
    aspect = w / max(1, h)
    avg_sat = feats["avg_sat"]
    avg_lum = feats["avg_lum"]
    hue = feats["hue_deg"]

    if aspect >= 1.65:
        cat = "banners"
        if aspect >= 2.6:
            sub = "wide-ribbons"
        elif avg_sat < 0.22:
            sub = "clean-labels"
        else:
            sub = "bold-strips"
    elif aspect <= 0.65:
        cat = "tall"
        sub = "vertical-ink" if avg_sat < 0.22 else "tall-accents"
    elif avg_sat < 0.17:
        cat = "monochrome"
        if avg_lum < 0.36:
            sub = "black-ink"
        elif avg_lum > 0.72:
            sub = "white-cream"
        else:
            sub = "soft-gray"
    elif avg_lum >= 0.62 and avg_sat < 0.54:
        cat = "pastel"
        if hue >= 285 or hue < 32:
            sub = "blush-pink"
        elif hue < 85:
            sub = "butter-cream"
        else:
            sub = "sky-mint"
    elif hue < 75 or hue >= 300:
        cat = "warm"
        if hue >= 300 or hue < 14:
            sub = "pink-heart"
        elif hue < 34:
            sub = "red-coral"
        else:
            sub = "orange-gold"
    else:
        cat = "cool"
        if hue < 168:
            sub = "mint-green"
        elif hue < 245:
            sub = "blue-sky"
        else:
            sub = "purple-lavender"

    tags = [
        CATEGORY_DEFS[cat]["name"].lower(),
        CATEGORY_DEFS[cat]["subs"][sub].lower(),
        cat,
        sub.replace("-", " "),
    ]
    if parts:
        tags.extend(slugify(p) for p in parts)
    if aspect >= 1.65:
        tags.append("banner wide text")
    elif aspect <= 0.65:
        tags.append("tall vertical")
    else:
        tags.append("square stamp cute")

    return cat, sub, sorted(set(tags))


def process_single_file(args: tuple[int, Path, Path]) -> dict[str, Any] | None:
    idx, src_path, raw_root = args
    data = src_path.read_bytes()
    if not data:
        return None

    sha = hashlib.sha256(data).hexdigest()
    ext = src_path.suffix.lower()
    w, h, has_alpha = parse_image_header(data, ext)

    rel_path = src_path.relative_to(raw_root)
    sticker_id = f"stk-{idx:04d}-{slugify(src_path.stem)}"
    thumb_rel = f"/stickers/thumbs/{sticker_id}.webp"
    thumb_abs = THUMBS_DIR / f"{sticker_id}.webp"
    thumb_abs.parent.mkdir(parents=True, exist_ok=True)

    # Single-pass ffmpeg: decode RGBA 24x24 to stdout AND encode 128x128 WebP thumbnail to disk
    proc = subprocess.run(
        [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(src_path),
            "-filter_complex",
            "[0:v]split=2[a][b];"
            "[a]scale=128:128:force_original_aspect_ratio=decrease[th];"
            "[b]scale=24:24,format=rgba[px]",
            "-map",
            "[th]",
            "-frames:v",
            "1",
            "-c:v",
            "libwebp",
            "-quality",
            "76",
            str(thumb_abs),
            "-map",
            "[px]",
            "-frames:v",
            "1",
            "-f",
            "rawvideo",
            "-pix_fmt",
            "rgba",
            "pipe:1",
        ],
        capture_output=True,
    )

    if proc.returncode != 0 or not thumb_abs.exists():
        return None

    dhash, feats = compute_dhash_and_features(proc.stdout, 24)
    if w <= 0 or h <= 0:
        w, h = 360, 360

    cat, sub, tags = classify_visual(w, h, feats, str(rel_path.parent))
    if has_alpha:
        tags.append("transparent")

    return {
        "id": sticker_id,
        "sha": sha,
        "dhash": dhash,
        "src_path": src_path,
        "ext": ext,
        "thumb": thumb_rel,
        "w": w,
        "h": h,
        "has_alpha": has_alpha,
        "cat": cat,
        "sub": sub,
        "tags": tags,
        "orig_name": src_path.stem,
    }


def hamming_distance(a: int, b: int) -> int:
    return (a ^ b).bit_count()


def main() -> int:
    print(f"[stickers:import] Extracting {ZIP_PATH.name} -> {RAW_DIR}...")
    extracted = safe_extract_zip(ZIP_PATH, RAW_DIR)
    print(f"[stickers:import] Extracted {extracted} image files.")

    all_files = sorted(
        p
        for p in RAW_DIR.rglob("*")
        if p.is_file() and p.suffix.lower() in VALID_EXTS and not p.name.startswith("._")
    )
    print(f"[stickers:import] Scanning {len(all_files)} files with ffmpeg (parallel workers)...")

    if FULL_DIR.exists():
        shutil.rmtree(FULL_DIR)
    if THUMBS_DIR.exists():
        shutil.rmtree(THUMBS_DIR)
    FULL_DIR.mkdir(parents=True, exist_ok=True)
    THUMBS_DIR.mkdir(parents=True, exist_ok=True)

    tasks = [(i + 1, p, RAW_DIR) for i, p in enumerate(all_files)]
    processed: list[dict[str, Any]] = []
    failed = 0

    with ThreadPoolExecutor(max_workers=min(8, os.cpu_count() or 4)) as pool:
        futures = [pool.submit(process_single_file, t) for t in tasks]
        for idx, fut in enumerate(as_completed(futures), 1):
            res = fut.result()
            if res is None:
                failed += 1
            else:
                processed.append(res)
            if idx % 300 == 0 or idx == len(tasks):
                print(f"[stickers:import] Processed {idx}/{len(tasks)} (failed={failed})...", flush=True)

    # Deterministic sort by original id order before deduplication
    processed.sort(key=lambda r: r["id"])

    seen_sha: set[str] = set()
    # Bucket dHash by upper 16 bits or linear scan? 1709 items linear scan is tiny (~1.4M ops, <0.2s)
    seen_dhashes: list[int] = []
    exact_dups = 0
    near_dups = 0
    unique_items: list[dict[str, Any]] = []

    for item in processed:
        if item["sha"] in seen_sha:
            exact_dups += 1
            thumb_file = PUBLIC_STICKERS_DIR.parent / item["thumb"].lstrip("/")
            if thumb_file.exists():
                thumb_file.unlink()
            continue

        dh = item["dhash"]
        is_near_dup = False
        if dh != 0:
            for prev_dh in seen_dhashes:
                if hamming_distance(dh, prev_dh) <= 2:
                    is_near_dup = True
                    break
        if is_near_dup:
            near_dups += 1
            thumb_file = PUBLIC_STICKERS_DIR.parent / item["thumb"].lstrip("/")
            if thumb_file.exists():
                thumb_file.unlink()
            continue

        seen_sha.add(item["sha"])
        if dh != 0:
            seen_dhashes.append(dh)

        # Copy untouched original full-res image into public/stickers/full/<cat>/<id><ext>
        cat = item["cat"]
        full_rel = f"/stickers/full/{cat}/{item['id']}{item['ext']}"
        full_abs = FULL_DIR / cat / f"{item['id']}{item['ext']}"
        full_abs.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(item["src_path"], full_abs)

        unique_items.append(
            {
                "id": item["id"],
                "src": full_rel,
                "thumb": item["thumb"],
                "w": item["w"],
                "h": item["h"],
                "cat": cat,
                "sub": item["sub"],
                "tags": item["tags"],
            }
        )

    # Build category & subcategory tree dynamically with real counts
    cat_counts = Counter(it["cat"] for it in unique_items)
    sub_counts: dict[str, Counter[str]] = defaultdict(Counter)
    for it in unique_items:
        sub_counts[it["cat"]][it["sub"]] += 1

    categories_meta = []
    for cat_id, meta in CATEGORY_DEFS.items():
        if cat_counts[cat_id] == 0:
            continue
        subs_meta = [
            {
                "id": sub_id,
                "name": sub_name,
                "count": sub_counts[cat_id][sub_id],
            }
            for sub_id, sub_name in meta["subs"].items()
            if sub_counts[cat_id][sub_id] > 0
        ]
        categories_meta.append(
            {
                "id": cat_id,
                "name": meta["name"],
                "tone": meta["tone"],
                "count": cat_counts[cat_id],
                "subcategories": subs_meta,
            }
        )

    manifest = {
        "version": 1,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "stats": {
            "totalScanned": len(all_files),
            "uniqueCount": len(unique_items),
            "exactDuplicatesRemoved": exact_dups,
            "visualDuplicatesRemoved": near_dups,
            "failed": failed,
        },
        "categories": categories_meta,
        "stickers": unique_items,
    }

    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, separators=(",", ":")), encoding="utf-8")
    size_kb = MANIFEST_PATH.stat().st_size / 1024.0
    print(
        f"[stickers:import] Done! Unique: {len(unique_items)}, Exact dups removed: {exact_dups}, "
        f"Visual dups removed: {near_dups}, Failed: {failed}. Manifest: {size_kb:.1f} KB"
    )
    print(f"[stickers:import] Categories: {[(c['id'], c['count']) for c in categories_meta]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
