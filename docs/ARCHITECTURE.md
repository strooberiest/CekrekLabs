# Architecture and Stack

Frontend-only: React + Vite + TypeScript strict; React Router; CSS Grid/Flex + Tailwind CSS; Motion; Zustand; MediaDevices API; Canvas 2D + TypedArray pixel processing; LocalStorage for preferences/favorites only. Optional Three.js/R3F for 3D print stage. Vitest for unit testing. Static hosting with SPA fallback. No backend or login for MVP.

```text
src/
  app/                  routes and providers (no /mode route; redirects legacy /mode & /idols* -> /frames)
  pages/                HomePage, FramesPage, BoothPage (50/30/20 grid), ReviewPage, PrintPage, ResultPage
  components/brick-system/
                        BaseplateBoard, Brick, BrickButton (xs/sm/md/lg), BrickCategoryButton,
                        BrickStud, BrickShadowLayer, FrameCard, FrameDisplay
  components/           Navbar, ComposedFramePreview, FilterGallery, FilterBrickGrid, LegoBrickCard, SoundToggleFloat
  features/frames/      manifest loader, validation, category tree, isFrameCompatibleWithIdolOverlay
  features/filters/     unified 74-filter registry, deterministic pixel/canvas engine,
                        assets/example.png loader + labeled fallback, lazy RAF thumbnailCache
  features/idols/       types, manifest service, Zustand idolStore, pose assignment (25-250%, edge bleed),
                        LiveIdolOverlay (drag + 4 corner resize + pinch), IdolBoothPanel
  features/camera/      stream lifecycle (useCamera), device switching, raw capture
  features/export/      unified 9-step Canvas 2D compositor (photo + idol -> filter -> clip -> unfiltered frame)
  assets/example.png    single reference photo source for all 74 filter thumbnails (watched live in dev)
  assets/raw-idols/     owner-supplied transparent idol PNGs (never modified by scripts)
public/frames/          processed overlays and manifest
public/idols/           imported idol PNGs, thumbnails, and generated manifest.json
scripts/                frame & idol asset scripts + Vite auto-sync plugins
```

## State & Separation
- **Session (`src/state/session.ts`)**: `selectedFrameId`, `photos` (original un-filtered captures), `crops`, `filter`, `filterIntensity`, `filterSeed`, `slotFilters` (per-slot filter overrides), `mirror`, `timerSeconds`, `stickers`, `texts`, `undoStack`/`redoStack`.
- **Idol (`src/features/idols/store/idolStore.ts`)**: `manifest`, `selectedGroupId`, `selectedIdolId`, `poseMode` (`same` | `sequential` | `random` | `custom`), `slotOverlays` (normalized `x`, `y` in `-0.35..1.35`, `scale` in `0.25..2.50`, `flipped`), `selectMemberAndInit`, `clearIdol`.
- **Performance**: `FilterGallery` renders thumbnails lazily from `assets/example.png` via `IntersectionObserver` + `requestAnimationFrame` work queue with module-level caching; live webcam compositing adapts preview resolution by filter tier (`fast`/`medium`/`heavy`), while final export always renders at 100% native frame resolution.
