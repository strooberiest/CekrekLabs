# Testing and acceptance criteria

## Visual gate (phase 1)
- Compare screenshot at 1440×900 and ~390×844 with supplied top-view-layout.png (adapt responsive, don't stretch).
- Direct overhead, no perspective or isometric hero. Blue studded board with consistent pitch; edge decorations physically layered; yellow brick frame separate from actual artwork.
- Four top nav bricks on desktop; labels readable, individual brick silhouettes and contact shadow; idle/hover/pressed/selected/focus states visibly distinct.
- No content overlapped, no horizontal overflow, no generic rounded cards/gradient glass panels. Verify keyboard navigation, touch target and reduced motion.
- If screenshot tooling missing, state not verified; do not claim visual approval. Obtain owner review before continuing.

## Frame tests
- 2, 3, 4-slot fixtures; mixed aspect ratios, irregular mask if supported, out-of-bounds rejected, missing/decode failure handled. Validate manifest order and uniqueness.
- Compare source vs output outside approved masks and image dimensions. Check checkerboard and sample composite for remnants or missing decor. Ambiguous slots flagged.
- Newspaper-style 3 slots with different sizes. Classic 4 slot fixture. Do not assume fixture sizes match actual files.

## Camera and editor tests
- Home doesn't request camera. Direct /camera without selected frame redirects safely.
- Allow/deny/unavailable/disconnect, upload alternative, switching camera, repeated start, pause/resume/cancel, exit cleanup including late permission.
- Fake media stream with known pattern for repeatable automated tests; real camera smoke test separately (report if unavailable).
- N captures go into correct ordered slots, no extra capture; retake replaces only selected slot; crop/pan stays covered; mirror/filter matches preview/export.
- Canvas PNG dimensions equal source frame; pixel checks show slot contents beneath original overlay; JPG background opaque; export errors graceful; share unsupported falls back.
- No photo network requests or automatic persistence; no personal photo in logs or git.

## Commands
Use repository scripts for lint/typecheck/unit tests/build and idol pipeline validation (`npm run idols:validate`, `npm run idols:sync`). Record exact commands, exit codes, counts and screenshots in PROGRESS.md. No unverified PASS statements. Test production build on localhost/HTTPS. Report browser limitations and untested devices.

## Snap With Your Idol tests
- `src/tests/idols.test.ts`: validates empty idol manifest handling (no fake idols), dynamic group/member lookup, pose assignment modes (`same`, `sequential`, `random`, `custom` including pose reuse when poses < slotCount), normalized coordinate clamping, frame compatibility filtering (excluding K-Pop/Idol frames in idol mode), and `useIdolStore` overlay actions (`updateSlotOverlay`, `swapSlotOverlays`, `removeSlotOverlay`, `restoreSlotOverlay`).
- Python CLI validator (`scripts/validate_idols.py`): verifies PNG header, alpha channel, and >3% transparent pixel threshold on synthetic RGBA vs opaque RGB PNG fixtures.

## V3 physical brick gate
- Inspect sample board before homepage: corners square, studs round and raised, micro-bevel invisible as rounded silhouette, real-looking short directional shadows and mild surface grain.
- Test stacked two bricks: lower studs occluded, contact shadow at overlap, consistent light/pitch. Compare against actual top-view-layout.png and baseplate photos.
- Reject soft rounded cards, fake stud dots, flat fills without texture, oversized glossy highlights, excessive text outlines, and inconsistent shadows.
- Review original resolution screenshots and mobile size, including pressed state; record deviations and owner feedback.
