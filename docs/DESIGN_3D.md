# Rendering strategy — fixed overhead (supersedes v1 full-3D)

Goal: literal overhead brick-board composition, physical stacking, studs, plastic depth. Camera viewpoint is perpendicular to board (90°). Do not orbit or tilt.

## Recommended baseline
DOM semantic controls aligned to grid; reusable SVG or transparent rendered PNG sprites with consistent light/shadow; CSS positioning/layers and Motion for snap. Baseplate from reference-inspired tile with no distortion. This is a deliberate engineering option, not a requirement to use flat vector look. Inspect screenshot against supplied reference.

## Optional real geometry
If sprite quality is insufficient, build bricks and baseplate as actual meshes with Three.js/R3F; OrthographicCamera directly above board looking down, up vector aligned to UI grid. Lock camera rotation; no OrbitControls. Use near-sharp rectangular bodies with micro-bevels only (≤ 0.015 × pitch), cylindrical studs, contact shadows and ambient/soft key light. Keep lighting direction same as sprite elements. InstancedMesh for repeated studs; shared geometries/materials, one renderer, adaptive DPR, cleanup. Accessible DOM overlay remains in sync. Do not make WebGL a prerequisite for camera or export.

## Assets
Do not use screenshot top-view-layout.png as an entire clickable background. It is composition reference. Recreate separate assets and controls. Source refs retained. Before public release verify rights; avoid reproducing official LEGO wordmark on new assets unless permitted.

## Visual gate
Compare desktop/mobile screenshot: top-down only, grid-aligned brick silhouettes, physically plausible studs and stacking, no huge perspective camera or printer, no generic dashboard, no overlapped text. Check both idle and pressed state. Choose technique based on output quality and performance, not technology novelty. Document deviations in PROGRESS.md.

## Mandatory visual refinement — sharp brick / textured tabletop (v3)
Referensi `assets/references/top-view-layout.png` adalah komposisi dan bentuk utama. Dua foto baseplate adalah referensi tekstur. Pertahankan karakter editan pemilik: warna primer solid, balok persegi tegas, pandangan overhead 90°, dan susunan yang tampak dirakit tangan. Jangan mengganti dengan gaya soft UI, mockup AI generik, atau ilustrasi mainan mengilap berlebihan.

- **Sudut luar setiap brick 90° (CSS border-radius: 0).** Bukan rounded rectangle, pill, atau balok dengan bevel besar. Jika memakai mesh, hanya micro-bevel ≤ 0.015 × pitch untuk menangkap cahaya, tidak boleh tampak membulat dari atas. Stud tetap bundar. Bingkai kuning boleh memiliki potongan diagonal 45° pada ujung luarnya, seperti editan referensi; bukan radius bulat. Tiap keping tetap bersudut tegas.
- Dimensi terlihat dari lapisan fisik: badan brick, lingkar stud yang timbul, bayangan stud pendek ke kanan-bawah, highlight tipis di kiri-atas, dan contact shadow pada tepi brick serta celah antarkeping. Stud di bawah brick atas tertutup penuh. Hindari garis outline hitam tebal, shadow melayang, efek gel, bevel kartun dan gradient plastik berlebihan.
- Tekstur plastik satin/matte dengan sedikit grain halus, pantulan lembut, variasi tonal tipis. Ambil karakter tekstur dari foto referensi; jangan gunakan noise kasar, grunge, goresan acak yang berlebihan, pola kilap berulang, atau permukaan vector flat. Semua warna mempertahankan saturasi khas balok pada editan.
- Gunakan pitch stud yang sama pada baseplate dan brick. Ukuran 1×1, 1×2, 2×2, 2×4 adalah kelipatan grid; semua sambungan dan bayangan mengikuti satu sumber cahaya kiri-atas. Referensi memiliki variasi skala antar elemen; normalisasi grid tanpa mengubah komposisi utama.
- Prefer aset brick top-view transparan bertekstur yang dirender secara konsisten (dapat dibuat dari geometri asli lalu dibake sebagai sprite); jika menggunakan mesh real-time, kamera orthographic overhead terkunci. Jangan membuat satu screenshot referensi menjadi UI statis. Gunakan aset reusable, bukan AI-generated raster acak per tombol.
- Label teks seperti cetakan di permukaan brick, tetap jelas dan tidak menghilangkan semua stud. Hindari glow, outline teks tebal, font bubble berlebihan, dan dekorasi template generik. Fokus aksesibilitas boleh memakai outline terpisah dari siluet fisik brick.
- Quality gate: sebelum homepage, tampilkan satu papan sample berisi brick 1×1, 1×2, 2×2, 2×4, dua tumpukan, satu tombol berlabel dan satu potongan bingkai kuning. Review pada 100% desktop dan mobile, periksa bentuk, tekstur, dimensi, layering dan kesesuaian referensi. Setelah sampel benar, lanjutkan homepage dan minta review pengguna sebelum ekspansi halaman lain.
