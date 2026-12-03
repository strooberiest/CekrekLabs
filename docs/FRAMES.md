# Original Canva frame pipeline

Input: PNG exports in assets/raw-frames (not screenshots). A frame may already have transparency or contain Canva landscape placeholders (blue sky, clouds, green hills). Preserve original files and artwork. The earlier Pangkalpinang newspaper screenshot illustrates three slots of different sizes; actual PNG dimensions and coordinates are not supplied and must be measured.

## Processing
1. Inventory dimensions, alpha channel and filenames; use stable slug IDs and record original SHA-256.
2. Inspect each source. Identify actual slot boundaries; use pattern detection only to propose regions. Do not confuse decorative landscape artwork with photo openings. Review all regions manually if needed.
3. With Pillow/OpenCV or equivalent, set alpha=0 inside approved slot masks only; preserve pixels outside masks, including border, text, decor and original dimensions. Irregular slots require polygon/alpha masks, anti-aliased edges where appropriate. Never globally erase blue/green/white. Existing transparent frames may not need modification.
4. Write processed PNG, thumbnails and optional masks. Keep source immutable. Make checkerboard preview and test composite for each frame; compare border and exterior against source. Ambiguous frames excluded from published manifest until reviewed.
5. Write repeatable scripts/process_frames.py plus manual region config, report of detected/approved/unresolved frames and output paths. Do not invent actual assets.

## Manifest
`public/frames/manifest.json` is source of truth. Example below is invented test geometry, not measured from real Canva design.
```json
{
  "version": 1,
  "frames": [
    {
      "id": "newspaper-demo",
      "name": "Newspaper (test fixture only)",
      "category": "Newspaper",
      "src": "/frames/processed/newspaper-demo.png",
      "thumbnail": "/frames/thumbnails/newspaper-demo.png",
      "width": 1200,
      "height": 1700,
      "slots": [
        {"id":"s1","order":1,"x":150,"y":300,"width":900,"height":400},
        {"id":"s2","order":2,"x":580,"y":800,"width":470,"height":300},
        {"id":"s3","order":3,"x":150,"y":1250,"width":460,"height":320}
      ]
    }
  ]
}
```
Optional slot shape/maskSrc/rotation only if needed and tested. Coordinates in original PNG pixels, origin top-left. Validate unique frame/slot IDs and orders, positive dimensions, bounds, decoded PNG size, masks and asset availability. Slot count = slots.length; no hardcode. Each order unique. Do not expose unverified frames in production catalogue.

## Compositor
Create canvas at original frame resolution. For each slot, crop using cover scale max(slotW/photoW,slotH/photoH), apply normalized pan/zoom, clamp to cover. Apply configured filter and mirror once; clip to local mask or rect and draw photo; restore state. Draw transparent original overlay above all photos; user-added stickers/text optional on top. Preview uses same geometry and transforms as export. Export PNG via canvas.toBlob; JPG flatten to explicit solid background. Do not capture screenshot of board, brick surround or WebGL scene. Handle CORS/decode/export errors, clean object URLs. Limit excessive input file size/dimensions gracefully. No network upload.

## File layout
assets/raw-frames/ → immutable input; public/frames/processed/ → final overlay; thumbnails/ → catalogue images; masks/ → optional alpha masks; manifest.json → approved entries; scripts/ → tooling; reports/ → QA previews (sample photos only). No real user photos in git.
