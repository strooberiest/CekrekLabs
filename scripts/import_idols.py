#!/usr/bin/env python3
"""
CekrekLabs — Automatic Idol Asset Importer & Background Remover.
Scans:
  - assets/raw-idols/<GROUP>/<MEMBER>/*.{png,jpg,jpeg,webp}
  - assets/raw-idols/<SOLO_IDOL>/*.{png,jpg,jpeg,webp}

For already-transparent PNGs (>3% alpha), copies directly to public/idols/.
For JPEGs, WebPs, or opaque PNGs, automatically runs Apple Vision person
segmentation (scripts/remove_bg.swift) locally to remove the background and
trim transparent edges into a crisp transparent RGBA PNG in public/idols/.

Original files in assets/raw-idols/ are NEVER modified or deleted.
"""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

from validate_idols import (
    PUBLIC_IDOLS_DIR,
    RAW_IDOLS_DIR,
    ROOT,
    inspect_png,
    prettify_name,
    slugify,
)

SUPPORTED_EXTS = {".png", ".jpg", ".jpeg", ".webp"}
REMOVE_BG_SCRIPT = ROOT / "scripts" / "remove_bg.py"

try:
    from PIL import Image  # type: ignore

    HAS_PILLOW = True
except Exception:
    HAS_PILLOW = False


def load_optional_meta(folder: Path) -> dict[str, Any]:
    meta_file = folder / "meta.json"
    if not meta_file.exists():
        return {}
    try:
        return json.loads(meta_file.read_text(encoding="utf-8"))
    except Exception:
        return {}


def versioned_asset_url(public_url: str, file_path: Path) -> str:
    """Content hashes bypass stale CDN/browser entries without touching HD pixels."""
    digest = hashlib.sha256(file_path.read_bytes()).hexdigest()[:12]
    return f"{public_url}?v={digest}"


def create_thumbnail(src_png: Path, thumb_base: Path) -> str:
    """Creates a lightweight WebP thumbnail via Pillow if available, else copies PNG."""
    thumb_base.parent.mkdir(parents=True, exist_ok=True)
    if HAS_PILLOW:
        out_webp = thumb_base.with_suffix(".webp")
        try:
            with Image.open(src_png) as img:
                img.thumbnail((420, 420))
                img.save(out_webp, format="WEBP", quality=86)
            public_url = f"/idols/{out_webp.relative_to(PUBLIC_IDOLS_DIR).as_posix()}"
            return versioned_asset_url(public_url, out_webp)
        except Exception:
            pass

    out_png = thumb_base.with_suffix(".png")
    shutil.copy2(src_png, out_png)
    public_url = f"/idols/{out_png.relative_to(PUBLIC_IDOLS_DIR).as_posix()}"
    return versioned_asset_url(public_url, out_png)


def remove_background_to_png(src_file: Path, dest_png: Path) -> tuple[bool, str]:
    """Runs local Python/NumPy studio background remover to create a transparent PNG."""
    if not REMOVE_BG_SCRIPT.exists():
        return False, f"Background remover script missing: {REMOVE_BG_SCRIPT}"

    dest_png.parent.mkdir(parents=True, exist_ok=True)
    proc = subprocess.run(
        [sys.executable, str(REMOVE_BG_SCRIPT), str(src_file), str(dest_png)],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        err = (proc.stderr or proc.stdout or "Unknown background removal error").strip()
        return False, f"Background removal failed: {err}"
    return True, proc.stdout.strip()


def list_image_files(folder: Path, pose_order: list[str]) -> list[Path]:
    files = sorted(
        p
        for p in folder.iterdir()
        if p.is_file() and not p.name.startswith(".") and p.suffix.lower() in SUPPORTED_EXTS
    )
    if pose_order:
        order_idx = {name.lower(): idx for idx, name in enumerate(pose_order)}
        files.sort(key=lambda p: (order_idx.get(p.stem.lower(), 9999), p.name.lower()))
    return files


def process_member_folder(
    group_id: str,
    group_name: str,
    group_category: str,
    member_dir: Path,
    thumbs_dir: Path,
    failed: list[dict[str, str]],
) -> tuple[dict[str, Any] | None, int]:
    member_meta = load_optional_meta(member_dir)
    member_id = slugify(str(member_meta.get("id") or member_dir.name))
    member_name = str(
        member_meta.get("name") or member_meta.get("displayName") or prettify_name(member_dir.name)
    )
    pose_names_map: dict[str, str] = member_meta.get("poseNames") or {}
    pose_order: list[str] = member_meta.get("poseOrder") or []

    image_files = list_image_files(member_dir, pose_order)
    if not image_files:
        return None, 0

    poses_out: list[dict[str, Any]] = []
    first_valid_src: Path | None = None
    imported_count = 0
    target_member_dir = PUBLIC_IDOLS_DIR / group_id / member_id

    for idx, src_img in enumerate(image_files, start=1):
        pose_id = slugify(src_img.stem)
        dest_file = target_member_dir / f"{pose_id}.png"
        target_member_dir.mkdir(parents=True, exist_ok=True)

        info: dict[str, Any] | None = None
        if src_img.suffix.lower() == ".png":
            raw_info = inspect_png(src_img)
            if raw_info.get("valid"):
                # Already transparent PNG — preserve original cutout directly!
                shutil.copy2(src_img, dest_file)
                info = raw_info

        if info is None:
            # Needs background removal (JPEG/WebP or opaque PNG). Use cached output if up-to-date.
            use_cache = (
                dest_file.exists()
                and dest_file.stat().st_mtime >= src_img.stat().st_mtime
            )
            if use_cache:
                cached_info = inspect_png(dest_file)
                if cached_info.get("valid"):
                    info = cached_info

            if info is None:
                ok, msg = remove_background_to_png(src_img, dest_file)
                if not ok:
                    failed.append(
                        {
                            "file": str(src_img.relative_to(ROOT)),
                            "error": msg,
                            "needsBackgroundRemoval": "yes",
                        }
                    )
                    continue
                info = inspect_png(dest_file)
                if not info.get("valid"):
                    failed.append(
                        {
                            "file": str(src_img.relative_to(ROOT)),
                            "error": str(info.get("error", "Processed PNG failed validation")),
                            "needsBackgroundRemoval": "yes",
                        }
                    )
                    continue

        imported_count += 1
        if first_valid_src is None:
            first_valid_src = dest_file

        pose_label = pose_names_map.get(src_img.stem) or pose_names_map.get(pose_id) or f"Pose {idx}"
        pose_thumbnail = create_thumbnail(
            dest_file,
            thumbs_dir / "poses" / f"{group_id}-{member_id}-{pose_id}",
        )
        poses_out.append(
            {
                "id": pose_id,
                "name": pose_label,
                "src": versioned_asset_url(
                    f"/idols/{group_id}/{member_id}/{pose_id}.png",
                    dest_file,
                ),
                "thumbnail": pose_thumbnail,
                "width": info["width"],
                "height": info["height"],
                "alphaBoundingBox": info["alphaBoundingBox"],
            }
        )

    if not poses_out or first_valid_src is None:
        return None, 0

    thumb_url = create_thumbnail(first_valid_src, thumbs_dir / f"{group_id}-{member_id}")
    tags = member_meta.get("tags") or [group_id, member_id, group_category.lower(), "idol"]
    member_obj = {
        "id": member_id,
        "groupId": group_id,
        "groupName": group_name,
        "name": member_name,
        "thumbnail": thumb_url,
        "defaultPosition": {
            "x": float(member_meta.get("defaultX", 0.74)),
            "y": float(member_meta.get("defaultY", 0.56)),
            "scale": float(member_meta.get("defaultScale", 0.78)),
            "flipped": bool(member_meta.get("defaultFlipped", False)),
        },
        "tags": tags,
        "poses": poses_out,
    }
    return member_obj, imported_count


def import_all_idols() -> dict[str, Any]:
    PUBLIC_IDOLS_DIR.mkdir(parents=True, exist_ok=True)
    thumbs_dir = PUBLIC_IDOLS_DIR / "thumbnails"
    thumbs_dir.mkdir(parents=True, exist_ok=True)

    groups_out: list[dict[str, Any]] = []
    failed: list[dict[str, str]] = []
    imported_poses = 0

    if not RAW_IDOLS_DIR.exists():
        return {"groups": [], "importedPoses": 0, "failed": []}

    for group_dir in sorted(p for p in RAW_IDOLS_DIR.iterdir() if p.is_dir() and not p.name.startswith(".")):
        group_meta = load_optional_meta(group_dir)
        group_id = slugify(str(group_meta.get("id") or group_dir.name))
        group_name = str(group_meta.get("name") or group_meta.get("displayName") or prettify_name(group_dir.name))
        group_category = str(group_meta.get("category") or "K-Pop")

        members_out: list[dict[str, Any]] = []

        # 1) Check direct image files inside group_dir (Solo Idol / Actress folder like `kim ji won/1.png`)
        direct_images = list_image_files(group_dir, [])
        if direct_images:
            solo_category = str(group_meta.get("category") or "Solo")
            member_obj, count = process_member_folder(
                group_id=group_id,
                group_name=group_name,
                group_category=solo_category,
                member_dir=group_dir,
                thumbs_dir=thumbs_dir,
                failed=failed,
            )
            if member_obj:
                members_out.append(member_obj)
                imported_poses += count
                group_category = solo_category

        # 2) Check member subfolders (`assets/raw-idols/<group>/<member>/*`)
        for member_dir in sorted(p for p in group_dir.iterdir() if p.is_dir() and not p.name.startswith(".")):
            member_obj, count = process_member_folder(
                group_id=group_id,
                group_name=group_name,
                group_category=group_category,
                member_dir=member_dir,
                thumbs_dir=thumbs_dir,
                failed=failed,
            )
            if member_obj:
                members_out.append(member_obj)
                imported_poses += count

        if members_out:
            groups_out.append(
                {
                    "id": group_id,
                    "name": group_name,
                    "category": group_category,
                    "thumbnail": members_out[0]["thumbnail"],
                    "memberCount": len(members_out),
                    "members": members_out,
                }
            )

    return {"groups": groups_out, "importedPoses": imported_poses, "failed": failed}


def main() -> int:
    result = import_all_idols()
    print(
        f"[idols:import] Imported {result['importedPoses']} pose(s) across {len(result['groups'])} group(s)."
    )
    if result["failed"]:
        print("[idols:import] Skipped invalid assets:", file=sys.stderr)
        for item in result["failed"]:
            print(f"  - {item['file']}: {item['error']}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
