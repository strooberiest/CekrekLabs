# Wireframes — desktop and mobile

These are structure sketches, not exact visual assets. See top-view-layout.png for actual shape/composition. All views use overhead blue board, short physical shadows and brick controls.

## Home desktop (primary reference)
```text
┌──────────────────────────────────────────────────────────┐
│    [HOME ▦]  [FRAMES ▦]  [HOW TO ▦]  [START ▦]   ▦▦▦▦  │
│                                                  ▦▦▦▦   │
│     ╔════════════╗                                      │
│ ▦   ║            ║          blockphoto                  │
│ ▦▦  ║   actual   ║          BUILD YOUR MEMORIES         │
│ ▦▦  ║   frame    ║          Short description           │
│ ▦▦  ║  preview   ║          [START PHOTOBOX ▦]          │
│ ▦▦  ║            ║          [EXPLORE FRAMES ▦]          │
│ ▦▦  ╚════════════╝                                      │
│ ▦▦▦▦▦                       How it works ↓              │
└──────────────────────────────────────────────────────────┘
```
Yellow brick surround is separate from actual frame. Use reference asymmetry: left display, right text; keep nav labels and content unobstructed. Proposed desktop layout nav top ~10%, content two columns (~42/58), responsive rather than fixed absolute pixels. Corners anchored to edges. Below fold optional featured frames + 3-step how-to. If no real frame, label preview placeholder.

## Frames desktop
```text
[BACK ▦]               CHOOSE YOUR FRAME
[ALL] [CUTE] [OTHER]      [Search]   [slot count]
┌───────┐ ┌───────┐ ┌───────┐     ┌────────────┐
│ PNG A │ │ PNG B │ │ PNG C │     │ actual PNG │
│ 2 slot│ │ 4 slot│ │ 3 slot│     │  preview   │
└───────┘ └───────┘ └───────┘     └────────────┘
┌───────┐ ┌───────┐ ┌───────┐     Name · N photos
│ PNG D │ │ PNG E │ │ PNG F │     [USE FRAME ▦]
└───────┘ └───────┘ └───────┘
```
Catalog grows, artwork aspect ratio intact. Selection accessible by click/tap/keyboard; filters update list without clearing selected frame unexpectedly.

## Camera desktop
```text
[BACK]          CAMERA STATION          [SOUND]
Selected: name                 [1][2][3][4] (dynamic)
╔═══════════════════════╗       ╔════════════╗
║      LIVE WEBCAM      ║       ║ actual     ║
║      countdown        ║       ║ frame      ║
║                       ║       ║ preview    ║
╚═══════════════════════╝       ╚════════════╝
[TIMER 3/5/10] [FILTER] [MIRROR] [SWITCH]
[UPLOAD]                [START SESSION ▦]
```
Buttons brick, camera area clean. Progress N follows frame. During capture primary becomes Pause/Resume or Cancel with clear state. Do not decorate over face or countdown.

## Review desktop
```text
[BACK]           REVIEW YOUR PHOTOS
╔════════════════════╗   [slot 1 thumb] [RETAKE]
║ composed original  ║   [slot 2 thumb] [RETAKE]
║ frame + photographs║   [slot ...]     [RETAKE]
║                    ║   [ZOOM] [RESET] [FILTER]
╚════════════════════╝   [CONTINUE ▦]
```
Preview and export use same compositor. Drag crop on active slot; keyboard accessible alternatives.

## Result desktop
```text
[HOME]                 YOUR MEMORIES
╔═════════════════╗    [DOWNLOAD PNG ▦]
║ finished photo  ║    [DOWNLOAD JPG ▦]
║ original frame  ║    [SHARE ▦] (supported)
╚═════════════════╝    [NEW SESSION ▦]
```
Optional top-view paper slide animation between review/result with Skip.

## Mobile layouts
```text
HOME              FRAMES            CAMERA            REVIEW / RESULT
[logo] [menu]     [back] Frames     [back] name       [back] title
[headline]       [filters]         [progress N]      [large preview]
[Start brick]    [A] [B]           [live video]      [slot controls]
[frame preview]  [C] [D]           [timer/filter]    [retake / edit]
[Explore]        [chosen preview]  [start/pause]     [download/continue]
[how-to]         [Use Frame]       [frame preview]   [new session]
```
Keep touch targets ≥44px, no horizontal scrolling, artwork not distorted, decorative edge stacks smaller than desktop. Result preview remains visible before actions. Mobile browser camera permission and download/share may differ; provide explicit fallback.

V3 shapes: all brick bodies have 90-degree corners, no rounded cards. Yellow surround may use clipped diagonal outer corners as in reference. Texture, raised studs, and stacking supply physical depth.
