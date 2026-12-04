# Tasks — v3.1 (Unified Booth, Inline Idol Overlay & 74-Filter Engine)

- [x] Inspect existing repo and asset inventory; preserve all idol/frame assets and scripts.
- [x] Build top-view baseplate, sharp 90° brick system (`xs`/`sm`/`md`/`lg`), and responsive spacing tokens.
- [x] Remove `/mode` selection from primary flow (`Home → Frames → Booth → Review → Print → Result`) with legacy redirects.
- [x] Redesign `/booth` into responsive 50% / 30% / 20% desktop layout with compact camera card, above-the-fold Start Auto Photo, compact live frame preview, and mobile collapsible idol drawer.
- [x] Integrate optional `Snap With Your Idol` inline panel (`Choose Group`, `Choose Member`, `Choose Pose`, `Search Idol`, `Same/Sequential/Random`, Zoom 25–250%, X/Y % + numeric sync, Flip, Reset, Remove) and frame compatibility guard (`hasPermanentIdol`).
- [x] Upgrade `LiveIdolOverlay` with Pointer Events drag, 4-corner proportional resize, and pinch-to-zoom (handles hidden during countdown/capture).
- [x] Build unified 74-filter registry & deterministic Canvas pixel engine (`src/features/filters/`), `assets/example.png` pipeline + labeled fallback, lazy cached `FilterGallery` with category bricks, search, intensity 0–100%, and apply-all/per-slot review controls.
- [x] Apply filters to combined user + idol composite while keeping frame artwork unfiltered in live preview, review, and HD export.
- [x] Add unit & integration tests (`filters.test.ts`, `flow.test.tsx`, `stickers.test.tsx`, `idols.test.ts`, `session.test.ts`, `compositor.test.ts`) and update docs (`docs/FILTERS.md`, `FLOW.md`, `ARCHITECTURE.md`, `IDOLS.md`, `AGENTS.md`, `TASKS.md`, `PROGRESS.md`).
- [x] Extract `stiker.zip` (1,709 images), deduplicate (99 visual duplicates removed), generate 128px WebP thumbnails + full-res originals, classify into 6 categories & subcategories in `public/stickers/manifest.json` (1,603 unique stickers), and build local `StickerLibraryCard` on `/review` with search, Favorites, Recently Used, lazy loading, click/drag-and-drop, and full editing controls.
- [x] Implement Live Photo & Animated GIF feature: per-slot 1.5s pre/post-shutter rolling buffer on `/booth` (opt-out toggle), shared multi-slot compositor + Web Worker `gifenc` encoder (`360×1080`, 12 FPS, 3s, infinite loop), compact Play/Pause preview in `/review`, parallel non-blocking silent print + GIF job, token-isolated session GIF endpoint, and Gmail CID + `live-photo.gif` attachment delivery with `"Foto Bergerakmu"` section.
- [x] Run lint, typecheck, unit/integration tests, real animated GIF benchmark, and production build.
- [ ] Live Chrome DevTools verification across desktop/laptop/mobile viewports (blocked: `chrome_devtools` MCP server unavailable in this environment; manual browser check at `http://localhost:5173` recommended).
