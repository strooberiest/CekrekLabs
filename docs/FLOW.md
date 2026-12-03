# User Flow

## Unified Flow (No Separate Mode Selection)
Home (`/`) → Choose Frame (`/frames`) → Camera Booth (`/booth`) with optional inline Idol Panel & Live Filter Gallery → Review & Edit (`/review`) → (optional Print `/print`) → Result / Download (`/result`).

> Legacy routes (`/mode`, `/idols`, `/idols/:groupId`, `/idols/poses`) redirect to `/frames`.
> Frames that already include permanent baked-in idol artwork (e.g., K-Pop category frames flagged with `hasPermanentIdol: true`) remain selectable as regular frames, and the optional idol overlay panel automatically disables itself with an informational notice.

| Step | Entry | Main action | Back / exceptional behavior |
|---|---|---|---|
| Home | `/` | Start Photobox or Explore Frames | How to Use opens section; no camera permission requested |
| Browse | `/frames` | Choose frame & Use This Frame | Category/Subcategory/Slot/Search filters; empty catalog shows explicit message |
| Camera Booth | `/booth` | Enable Camera or Upload Photos, optionally pick Idol & Filter, Start Auto Photo | 50/30/20 desktop grid; Start button visible above fold; denied/unavailable → retry or upload; back stops stream |
| Review | `/review` | Accept photos, retake slot, pan/zoom crop, adjust per-slot idol pose/transform, apply unified filters (all or per-slot) | Retake opens camera for targeted slot only; cancel keeps existing photo |
| Print | `/print` optional | 3D brick printer animation | Skip immediately, no export dependency |
| Result | `/result` | PNG/JPG HD download or share | New session goes to Frames; Home clears session after confirmation if unsaved |

## State Guard
Session `selectedFrameId` must resolve to a valid manifest entry before `/booth`. Captures are keyed by slot index; export requires all slots filled. Invalid deep link or reload without session safely routes back to `/frames`. Photos and video stay 100% local in memory.

## Unified 9-Step Capture & Filter Pipeline
1. Capture raw camera frame (or load uploaded photo) without destructive filter baking.
2. Apply cover-crop and camera mirror transform.
3. Render optional transparent idol PNG using normalized `x`, `y`, `scale` (25–250%), and `flipped` (independent of camera mirror) onto the same slot buffer.
4. Apply the unified filter engine (`filterId`, `intensity`, deterministic `seed`) to the combined user + idol composite.
5. Clip strictly to the slot rectangle (with rotation/borderRadius) and draw original unfiltered frame artwork on top.
6. Export HD PNG / JPG at native frame resolution.
