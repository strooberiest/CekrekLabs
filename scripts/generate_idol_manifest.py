#!/usr/bin/env python3
"""
CekrekLabs — Dynamic Idol Manifest Generator.
Runs import_all_idols() and writes public/idols/manifest.json containing ONLY
groups and members that have at least one valid transparent PNG pose.
"""
from __future__ import annotations

import datetime
import json
import sys

from import_idols import import_all_idols
from validate_idols import MANIFEST_PATH


def main() -> int:
    result = import_all_idols()
    generated_at = datetime.datetime.now(datetime.timezone.utc).isoformat()
    if MANIFEST_PATH.exists():
        try:
            previous = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            if previous.get("groups") == result["groups"] and previous.get("generatedAt"):
                generated_at = str(previous["generatedAt"])
        except Exception:
            pass
    manifest = {
        "version": 1,
        "generatedAt": generated_at,
        "groups": result["groups"],
    }
    MANIFEST_PATH.parent.mkdir(parents=True, exist_ok=True)
    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

    print(
        f"[idols:sync] Wrote {MANIFEST_PATH} — {len(manifest['groups'])} group(s), "
        f"{result['importedPoses']} valid pose(s)."
    )
    if result["failed"]:
        print(
            f"[idols:sync] Warning: {len(result['failed'])} file(s) require attention:",
            file=sys.stderr,
        )
        for item in result["failed"]:
            print(f"  - {item['file']}: {item['error']}", file=sys.stderr)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
