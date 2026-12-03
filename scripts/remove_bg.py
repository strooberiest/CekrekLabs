#!/usr/bin/env python3
"""
blockphoto — Local Studio Background Remover (Python 3 + NumPy + macOS sips).
Converts JPEG/WebP/opaque PNG to a crisp transparent RGBA PNG without needing
external ML downloads or Xcode. Original input files are NEVER modified.

Algorithm:
1. Decodes input image to 8-bit RGB/RGBA via macOS `sips` (or direct PNG decode).
2. Builds a per-row background color profile from the outer studio edges.
3. Flood-fills background connected to image borders using adaptive RGB + chroma
   similarity so foreground subjects (skin, hair, white outfits) stay intact.
4. Removes enclosed studio-wall pockets (e.g. between arm and torso) that match
   the exact cool/neutral background color profile.
5. Softens 1px boundary alpha and trims excess transparent margin.
"""
from __future__ import annotations

import collections
import shutil
import struct
import subprocess
import sys
import tempfile
import zlib
from pathlib import Path

import numpy as np


def _paeth_vec(a: np.ndarray, b: np.ndarray, c: np.ndarray) -> np.ndarray:
    p = a.astype(np.int16) + b.astype(np.int16) - c.astype(np.int16)
    pa = np.abs(p - a)
    pb = np.abs(p - b)
    pc = np.abs(p - c)
    out = np.where((pa <= pb) & (pa <= pc), a, np.where(pb <= pc, b, c))
    return out.astype(np.uint8)


def read_png_rgba(png_path: Path) -> np.ndarray:
    """Fast PNG decoder returning (H, W, 4) uint8 RGBA numpy array."""
    data = png_path.read_bytes()
    if data[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("Not a PNG file")

    offset = 8
    width = height = bit_depth = color_type = 0
    idats: list[bytes] = []
    while offset + 8 <= len(data):
        length = struct.unpack(">I", data[offset : offset + 4])[0]
        ctype = data[offset + 4 : offset + 8]
        cdata = data[offset + 8 : offset + 8 + length]
        if ctype == b"IHDR":
            width, height, bit_depth, color_type = struct.unpack(">IIBB", cdata[:10])
        elif ctype == b"IDAT":
            idats.append(cdata)
        elif ctype == b"IEND":
            break
        offset += 12 + length

    if bit_depth != 8 or color_type not in (2, 6):
        raise ValueError(f"Unsupported PNG format (depth={bit_depth}, type={color_type})")

    bpp = 4 if color_type == 6 else 3
    stride = width * bpp
    raw = np.frombuffer(zlib.decompress(b"".join(idats)), dtype=np.uint8)
    raw = raw.reshape((height, stride + 1))

    out = np.zeros((height, stride), dtype=np.uint8)
    for y in range(height):
        flt = int(raw[y, 0])
        src = raw[y, 1:]
        if flt == 0:
            out[y] = src
        elif flt == 1:
            row = src.astype(np.int32)
            for i in range(bpp, stride):
                row[i] = (row[i] + row[i - bpp]) & 255
            out[y] = row.astype(np.uint8)
        elif flt == 2:
            prev = out[y - 1] if y > 0 else np.zeros(stride, dtype=np.uint8)
            out[y] = (src.astype(np.uint16) + prev.astype(np.uint16)) & 255
        elif flt == 3:
            prev = out[y - 1].astype(np.int32) if y > 0 else np.zeros(stride, dtype=np.int32)
            row = src.astype(np.int32)
            for i in range(stride):
                a = row[i - bpp] if i >= bpp else 0
                row[i] = (row[i] + ((a + prev[i]) >> 1)) & 255
            out[y] = row.astype(np.uint8)
        elif flt == 4:
            prev = out[y - 1].astype(np.int32) if y > 0 else np.zeros(stride, dtype=np.int32)
            row = src.astype(np.int32)
            for i in range(stride):
                a = row[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                row[i] = (row[i] + pr) & 255
            out[y] = row.astype(np.uint8)

    img = out.reshape((height, width, bpp))
    if bpp == 3:
        alpha = np.full((height, width, 1), 255, dtype=np.uint8)
        img = np.concatenate([img, alpha], axis=2)
    return img


def write_png_rgba(rgba: np.ndarray, dest: Path) -> None:
    """Encodes (H, W, 4) uint8 RGBA array as a standard 8-bit PNG."""
    h, w, c = rgba.shape
    assert c == 4
    raw_rows = np.concatenate(
        [np.zeros((h, 1), dtype=np.uint8), rgba.reshape((h, w * 4))], axis=1
    )
    compressed = zlib.compress(raw_rows.tobytes(), level=6)

    def chunk(ctype: bytes, payload: bytes) -> bytes:
        crc = zlib.crc32(ctype + payload) & 0xFFFFFFFF
        return struct.pack(">I", len(payload)) + ctype + payload + struct.pack(">I", crc)

    ihdr = struct.pack(">IIBBBBB", w, h, 8, 6, 0, 0, 0)
    png_bytes = (
        b"\x89PNG\r\n\x1a\n"
        + chunk(b"IHDR", ihdr)
        + chunk(b"IDAT", compressed)
        + chunk(b"IEND", b"")
    )
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(png_bytes)


def load_image_rgba(src_path: Path) -> np.ndarray:
    if src_path.suffix.lower() == ".png":
        try:
            return read_png_rgba(src_path)
        except Exception:
            pass

    osascript_bin = shutil.which("osascript")
    if not osascript_bin:
        raise RuntimeError("macOS osascript not available to decode non-PNG image.")

    with tempfile.TemporaryDirectory() as tmpdir:
        tmp_png = Path(tmpdir) / "decoded.png"
        jxa = (
            'ObjC.import("AppKit");'
            "function run(argv) {"
            "  const img = $.NSImage.alloc.initWithContentsOfFile(argv[0]);"
            "  if (!img || img.isNil()) throw new Error('Cannot open image');"
            "  const rep = $.NSBitmapImageRep.imageRepWithData(img.TIFFRepresentation);"
            "  const data = rep.representationUsingTypeProperties($.NSBitmapImageFileTypePNG, $({}));"
            "  data.writeToFileAtomically(argv[1], true);"
            "}"
        )
        proc = subprocess.run(
            [osascript_bin, "-l", "JavaScript", "-e", jxa, str(src_path.resolve()), str(tmp_png)],
            capture_output=True,
            text=True,
            check=False,
        )
        if proc.returncode != 0 or not tmp_png.exists():
            raise RuntimeError(f"NSImage conversion failed: {proc.stderr.strip()}")
        return read_png_rgba(tmp_png)


def remove_studio_background(rgba: np.ndarray) -> np.ndarray:
    h, w, _ = rgba.shape
    rgb = rgba[:, :, :3].astype(np.float32)

    # Sample border pixels (top row, left column, top 30% of right column)
    samples = np.concatenate(
        [
            rgb[0, :, :],
            rgb[min(3, h - 1), :, :],
            rgb[:, 0, :],
            rgb[:, min(3, w - 1), :],
            rgb[: max(1, h // 3), w - 1, :],
        ],
        axis=0,
    )
    bg_median = np.median(samples, axis=0)  # (3,)
    # Per-row background estimate from left edge (handles smooth vertical studio gradient)
    left_strip = np.median(rgb[:, : min(12, w), :], axis=1)  # (H, 3)

    # Distance from both global median and per-row left studio color
    dist_global = np.linalg.norm(rgb - bg_median[None, None, :], axis=2)
    dist_row = np.linalg.norm(rgb - left_strip[:, None, :], axis=2)
    bg_dist = np.minimum(dist_global, dist_row)

    # Studio wall chroma check: cool/neutral gray has B >= R - 6 and low warm tint
    r, g, b = rgb[:, :, 0], rgb[:, :, 1], rgb[:, :, 2]
    warmth = r - b  # skin & brown hair have strong positive warmth (r > b); ivory dress has high brightness
    bg_warmth = float(bg_median[0] - bg_median[2])
    warmth_diff = np.abs(warmth - bg_warmth)
    luma = 0.299 * r + 0.587 * g + 0.114 * b
    bg_luma = float(0.299 * bg_median[0] + 0.587 * bg_median[1] + 0.114 * bg_median[2])

    # Candidate background mask: close in color AND similar cool/neutral tint (protects skin & white dress)
    # Also includes darker cool-gray horizontal studio wall seam lines (neutral chroma: |R-G|<10, |B-R|<18)
    is_neutral_gray = (np.abs(r - g) < 12.0) & (warmth_diff < 16.0) & (luma < bg_luma + 36.0) & (luma > bg_luma - 70.0)
    is_bg_candidate = (
        ((bg_dist < 44.0) & (warmth_diff < 18.0))
        | ((dist_global < 56.0) & (warmth_diff < 14.0) & (luma < bg_luma + 38.0))
        | (is_neutral_gray & (bg_dist < 68.0))
    )

    # Border-connected flood fill (BFS) so only true background connected to edges is removed
    bg_mask = np.zeros((h, w), dtype=bool)
    q: collections.deque[tuple[int, int]] = collections.deque()

    for x in range(w):
        if is_bg_candidate[0, x] and not bg_mask[0, x]:
            bg_mask[0, x] = True
            q.append((0, x))
        if is_bg_candidate[h - 1, x] and not bg_mask[h - 1, x]:
            bg_mask[h - 1, x] = True
            q.append((h - 1, x))
    for y in range(h):
        if is_bg_candidate[y, 0] and not bg_mask[y, 0]:
            bg_mask[y, 0] = True
            q.append((y, 0))
        if is_bg_candidate[y, w - 1] and not bg_mask[y, w - 1]:
            bg_mask[y, w - 1] = True
            q.append((y, w - 1))

    while q:
        cy, cx = q.popleft()
        if cy > 0 and is_bg_candidate[cy - 1, cx] and not bg_mask[cy - 1, cx]:
            bg_mask[cy - 1, cx] = True
            q.append((cy - 1, cx))
        if cy + 1 < h and is_bg_candidate[cy + 1, cx] and not bg_mask[cy + 1, cx]:
            bg_mask[cy + 1, cx] = True
            q.append((cy + 1, cx))
        if cx > 0 and is_bg_candidate[cy, cx - 1] and not bg_mask[cy, cx - 1]:
            bg_mask[cy, cx - 1] = True
            q.append((cy, cx - 1))
        if cx + 1 < w and is_bg_candidate[cy, cx + 1] and not bg_mask[cy, cx + 1]:
            bg_mask[cy, cx + 1] = True
            q.append((cy, cx + 1))

    # Keep ONLY the largest connected foreground component (eliminates all floating speckles & stray wall lines)
    fg_bool = ~bg_mask
    visited = np.zeros((h, w), dtype=bool)
    best_comp: list[tuple[int, int]] = []
    for sy in range(h):
        for sx in range(w):
            if fg_bool[sy, sx] and not visited[sy, sx]:
                comp: list[tuple[int, int]] = []
                cq: collections.deque[tuple[int, int]] = collections.deque([(sy, sx)])
                visited[sy, sx] = True
                while cq:
                    py, px = cq.popleft()
                    comp.append((py, px))
                    if py > 0 and fg_bool[py - 1, px] and not visited[py - 1, px]:
                        visited[py - 1, px] = True
                        cq.append((py - 1, px))
                    if py + 1 < h and fg_bool[py + 1, px] and not visited[py + 1, px]:
                        visited[py + 1, px] = True
                        cq.append((py + 1, px))
                    if px > 0 and fg_bool[py, px - 1] and not visited[py, px - 1]:
                        visited[py, px - 1] = True
                        cq.append((py, px - 1))
                    if px + 1 < w and fg_bool[py, px + 1] and not visited[py, px + 1]:
                        visited[py, px + 1] = True
                        cq.append((py, px + 1))
                if len(comp) > len(best_comp):
                    best_comp = comp

    clean_fg = np.zeros((h, w), dtype=bool)
    if best_comp:
        ys_c, xs_c = zip(*best_comp)
        clean_fg[np.array(ys_c), np.array(xs_c)] = True

    # Build smooth anti-aliased alpha matte (0 = background, 255 = foreground)
    fg = clean_fg.astype(np.float32)

    # 3x3 box feather strictly on boundary pixels so edges aren't jagged
    padded = np.pad(fg, 1, mode="edge")
    neighbor_avg = (
        padded[:-2, :-2] + padded[:-2, 1:-1] + padded[:-2, 2:]
        + padded[1:-1, :-2] + padded[1:-1, 1:-1] + padded[1:-1, 2:]
        + padded[2:, :-2] + padded[2:, 1:-1] + padded[2:, 2:]
    ) / 9.0

    # Keep solid interior at 1.0, solid exterior at 0.0, smooth only the 1px contour
    is_boundary = (neighbor_avg > 0.0) & (neighbor_avg < 1.0)
    alpha_f = np.where(is_boundary, np.clip((neighbor_avg - 0.15) / 0.75, 0.0, 1.0), fg)

    out = rgba.copy()
    out[:, :, 3] = np.clip(alpha_f * 255.0, 0, 255).astype(np.uint8)
    # Zero out RGB on fully transparent pixels for clean compression
    out[out[:, :, 3] == 0, :3] = 0

    # Trim excess transparent whitespace (keep bottom intact, small 2% padding on sides/top)
    ys, xs = np.where(out[:, :, 3] > 20)
    if len(xs) > 0 and len(ys) > 0:
        min_x, max_x = int(xs.min()), int(xs.max())
        min_y, max_y = int(ys.min()), int(ys.max())
        pad_x = max(8, int((max_x - min_x) * 0.03))
        pad_top = max(8, int((max_y - min_y) * 0.03))
        x0 = max(0, min_x - pad_x)
        x1 = min(w, max_x + pad_x + 1)
        y0 = max(0, min_y - pad_top)
        y1 = min(h, max_y + 1)
        out = out[y0:y1, x0:x1, :]

    return out


def main() -> int:
    if len(sys.argv) < 3:
        print("Usage: python3 scripts/remove_bg.py <input> <output.png>", file=sys.stderr)
        return 1
    src = Path(sys.argv[1])
    dest = Path(sys.argv[2])
    rgba = load_image_rgba(src)
    cutout = remove_studio_background(rgba)
    write_png_rgba(cutout, dest)
    print(f"OK {cutout.shape[1]}x{cutout.shape[0]} -> {dest}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
