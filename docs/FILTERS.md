# Unified Filter Engine & 74-Filter Registry (`docs/FILTERS.md`)

`blockphoto` uses one shared Canvas 2D + TypedArray pixel-processing filter engine across:

1. **Filter Gallery Thumbnails** (`src/features/filters/thumbnailCache.ts` + `assets/example.png`)
2. **Live Camera Booth Composite** (`src/pages/BoothPage.tsx` — applies simultaneously to webcam + optional idol PNG)
3. **Live Frame Preview** (`src/components/ComposedFramePreview.tsx`)
4. **Review & Editor** (`src/pages/ReviewPage.tsx` — per-slot or apply-all)
5. **Final HD Export** (`src/features/export/compositor.ts` — PNG & JPG at native frame resolution)

---

## 1. Filter Example Image (`assets/example.jpeg`)

- Place a single reference photo at `assets/example.jpeg` (`.jpg`, `.png`, and `.webp` are also supported).
- Loaded through Vite asset pipeline (`import.meta.glob('/assets/example.{jpeg,jpg,png,webp}', ...)` in `src/features/filters/exampleImage.ts`) and watched live in dev via `scripts/vite-example-image-sync.mjs`.
- The original file in `assets/example.png` is never modified or overwritten.
- All 74 filter thumbnails render lazily from this single image via `IntersectionObserver` + `requestAnimationFrame` queueing (`thumbnailCache.ts`).
- When `assets/example.png` is absent, a single clearly labeled deterministic placeholder (`example.png`) is generated in memory so there are zero broken images.

---

## 2. Composite Rendering Order (9 Steps)

1. Capture or render the original webcam / uploaded image.
2. Apply cover-crop and camera mirror settings.
3. Draw the transparent idol PNG (using normalized `x`, `y`, `scale`, and `flipped`, independent of camera mirror) onto the **same** slot composite buffer.
4. Apply the selected filter (`SlotFilterConfig` with `filterId`, `intensity`, and deterministic `seed`) to the combined user + idol composite so lighting, tone, grain, and lens effects match naturally.
5. Clip the filtered composite strictly to the frame slot boundary (including `rotation` and `borderRadius`).
6. Place into the frame canvas.
7. Draw the unmodified original frame PNG artwork on top (unfiltered).
8. Draw optional brick stickers & custom text overlays.
9. Export final PNG or JPG at full native frame resolution.

---

## 3. Complete 74-Filter Collection (`src/features/filters/registry.ts`)

- **Default (1)**: `Normal`
- **A. Monochrome & Classic (11)**: `Black & White`, `Monochrome`, `Grayscale`, `Noir`, `High Contrast B&W`, `Silvertone`, `Sepia`, `Cyanotype`, `Duotone`, `Tritone`, `Halftone`
- **B. Vintage, Retro & Analog (20)**: `Vintage`, `Retro`, `Analog`, `Film`, `Kodak Portra`*, `Kodak Gold`*, `Fujifilm Superia`*, `Ilford HP5`*, `Polaroid`, `Instant`, `Disposable`, `Lomography`, `Cross Process`, `Faded`, `Matte`, `Old Photo`, `90s`, `80s`, `70s`, `VHS / Camcorder`
- **C. Color Temperature & Mood (21)**: `Warm`, `Golden Hour`, `Sunset`, `Amber`, `Cool / Cold`, `Winter`, `Arctic`, `Moody`, `Dark & Moody`, `Dramatic`, `Cinematic`, `Teal & Orange`, `Pastel`, `Soft`, `Airy`, `Bright & Clean`, `Vibrant`, `Vivid`, `Muted`, `Earthy`, `Sage / Aesthetic Green`
- **D. Lighting, Lens & Texture (21)**: `HDR`**, `Vignette`, `Bokeh`***, `Blur`, `Motion Blur`, `Radial Blur`, `Gaussian Blur`, `Grain`, `Noise`, `Dust & Scratches`, `Light Leak`, `Sun Flare`, `Prism`, `Kaleidoscope`, `Fisheye`, `Glitch`, `RGB Split`, `Pixelate`, `Posterize`, `Solarize`, `Invert / Negative`

> \* Film stock names (`Kodak Portra`, `Kodak Gold`, `Fujifilm Superia`, `Ilford HP5`) are inspired color grading presets, not official film stock reproductions.
> \*\* `HDR` performs single-frame local tone-mapping and micro-contrast enhancement, not multi-exposure HDR.
> \*\*\* `Bokeh` performs simulated radial edge lens blur with soft light orbs without AI depth estimation or person segmentation.
