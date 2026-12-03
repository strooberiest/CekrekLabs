# Implementation roadmap

| Phase | Work | Exit gate |
|---|---|---|
| 0 | inspect existing project, assets, dependencies, confirm v3 precedence | written inventory and plan |
| 1 | tokens, board, physical brick controls, reference-faithful home, responsive | browser screenshots desktop/mobile if available; compare reference and request owner review before expansion |
| 2 | raw frame processing, mask QA, manifest, catalogue/preview | approved real frames or clearly marked test fixtures, invalid entries rejected |
| 3 | session state, camera/ upload, timer, dynamic slots, individual retake | mock E2E + real camera test where available |
| 4 | crop/pan/zoom, compositing and download, result; optional printing | PNG matches original dimensions and slot positions |
| 5 | keyboard, touch, responsive, motion, errors, performance, lint/typecheck/test/build | report results, limitations, instructions |

MVP: home, catalogue, camera or upload, countdown, review/retake, accurate export. Extras only after these work: filters, favorites, random frame, sound, optional paper slide printer, stickers/text, history opt-in. Do not expand into backend or admin without user request. Keep progress docs updated. If homepage visual checkpoint fails, improve it instead of adding pages.

Before phase 1 homepage, implement the sharp-corner material sample board specified in DESIGN_SYSTEM.md and pass its visual gate.
