# Master prompt — blockphoto v3


## Mandatory visual refinement — sharp brick / textured tabletop (v3)
Referensi `assets/references/top-view-layout.png` adalah komposisi dan bentuk utama. Dua foto baseplate adalah referensi tekstur. Pertahankan karakter editan pemilik: warna primer solid, balok persegi tegas, pandangan overhead 90°, dan susunan yang tampak dirakit tangan. Jangan mengganti dengan gaya soft UI, mockup AI generik, atau ilustrasi mainan mengilap berlebihan.

- **Sudut luar setiap brick 90° (CSS border-radius: 0).** Bukan rounded rectangle, pill, atau balok dengan bevel besar. Jika memakai mesh, hanya micro-bevel ≤ 0.015 × pitch untuk menangkap cahaya, tidak boleh tampak membulat dari atas. Stud tetap bundar. Bingkai kuning boleh memiliki potongan diagonal 45° pada ujung luarnya, seperti editan referensi; bukan radius bulat. Tiap keping tetap bersudut tegas.
- Dimensi terlihat dari lapisan fisik: badan brick, lingkar stud yang timbul, bayangan stud pendek ke kanan-bawah, highlight tipis di kiri-atas, dan contact shadow pada tepi brick serta celah antarkeping. Stud di bawah brick atas tertutup penuh. Hindari garis outline hitam tebal, shadow melayang, efek gel, bevel kartun dan gradient plastik berlebihan.
- Tekstur plastik satin/matte dengan sedikit grain halus, pantulan lembut, variasi tonal tipis. Ambil karakter tekstur dari foto referensi; jangan gunakan noise kasar, grunge, goresan acak yang berlebihan, pola kilap berulang, atau permukaan vector flat. Semua warna mempertahankan saturasi khas balok pada editan.
- Gunakan pitch stud yang sama pada baseplate dan brick. Ukuran 1×1, 1×2, 2×2, 2×4 adalah kelipatan grid; semua sambungan dan bayangan mengikuti satu sumber cahaya kiri-atas. Referensi memiliki variasi skala antar elemen; normalisasi grid tanpa mengubah komposisi utama.
- Prefer aset brick top-view transparan bertekstur yang dirender secara konsisten (dapat dibuat dari geometri asli lalu dibake sebagai sprite); jika menggunakan mesh real-time, kamera orthographic overhead terkunci. Jangan membuat satu screenshot referensi menjadi UI statis. Gunakan aset reusable, bukan AI-generated raster acak per tombol.
- Label teks seperti cetakan di permukaan brick, tetap jelas dan tidak menghilangkan semua stud. Hindari glow, outline teks tebal, font bubble berlebihan, dan dekorasi template generik. Fokus aksesibilitas boleh memakai outline terpisah dari siluet fisik brick.
- Quality gate: sebelum homepage, tampilkan satu papan sample berisi brick 1×1, 1×2, 2×2, 2×4, dua tumpukan, satu tombol berlabel dan satu potongan bingkai kuning. Review pada 100% desktop dan mobile, periksa bentuk, tekstur, dimensi, layering dan kesesuaian referensi. Setelah sampel benar, lanjutkan homepage dan minta review pengguna sebelum ekspansi halaman lain.

Bertindak sebagai senior creative frontend engineer, UI/UX designer, dan visual interaction developer. Implementasikan photobox yang interaktif dan terasa seperti bermain balok fisik di atas meja. Baca AGENTS.md, README.md, docs/*, dan inspeksi semua assets/references sebelum coding. Dokumen ini menggantikan prompt full-3D v1.

## 1. Referensi dan visual
Gunakan top-view-layout.png sebagai acuan utama: baseplate biru memenuhi layar, barisan brick 2x4 berwarna di bagian atas, susunan brick warna-warni di sudut kanan atas dan kiri bawah, bingkai brick kuning besar di kiri, area biru yang lapang di kanan. Gambar adalah contoh tata letak, bukan satu bitmap UI. Buat setiap elemen dapat berinteraksi. Yellow-baseplate dan blue-baseplate adalah referensi tekstur; jangan meregangkan gambar sampai stud oval.

POV overhead 90° terkunci pada semua halaman. Jangan memakai kamera orbit, isometric, perspektif miring, mesin 3D yang berputar, glassmorphism, dashboard generik atau visual flat dengan sekadar kotak berbayang. Brick harus berstud, memiliki bentuk dan batas fisik, shadow kontak pendek, highlight plastik konsisten, dan berlapis sesuai grid. Pilih layered asset atau actual geometry orthographic bila diperlukan; jangan mengubah sudut pandang. Jangan melukis label menutupi dekorasi atau membuat tekstur sulit dibaca. Logo nama blockphoto, bukan logo merek resmi.

## 2. Design foundation
Implementasikan tokens dari docs/DESIGN_SYSTEM.md. Buat Baseplate, Brick, BrickButton, BrickNav, BrickFrame, BrickCornerStack, BrickProgress, FrameTile, StudioPanel. Selaraskan pitch stud dan ukuran brick; lapisan dekoratif pointer-events:none. Brick button adalah satu brick (2x4 default navigasi), ada studs di permukaan, label terbaca di atasnya. Hover lift ringan, press snap dan release, focus ring keyboard, selected dan disabled state jelas. Touch tidak membutuhkan hover. Suara optional. Animasi pindah halaman melalui brick slide/snap yang singkat tanpa scroll lock. Respect prefers-reduced-motion.

## 3. Halaman dan flow
### Home
Default blue baseplate. Header empat brick navigasi: Home, Frames, How to Use, Start. Bingkai kuning besar di kiri menampilkan preview frame asli atau placeholder jelas bila belum tersedia. Di kanan: blockphoto, headline Build Your Memories, deskripsi singkat, CTA Start Photobox dan Explore Frames. Decorative corner stacks seperti referensi, tidak menutup menu/konten. How to Use bisa section/dialog ringan. Jangan minta akses kamera di home.

### Frames
Katalog frame asli PNG, responsif, filter kategori dan jumlah slot bila bermanfaat. Tiap frame thumbnail dapat dipilih dan memiliki nama/jumlah slot. Preview besar dengan ratio asli, pilih Use This Frame. Random/favorites optional setelah MVP. User wajib memilih sebelum ke kamera. Jangan mengubah frame agar semua seragam; display border terpisah dari artwork.

### Camera setup & session
Tampilkan frame terpilih, webcam besar di kiri, preview komposisi di kanan pada desktop; mobile webcam dahulu, preview ringkas dan kontrol dekat jangkauan jempol. Tampilkan permission request atas klik Enable Camera dan alternatif Upload Photos. Timer 3/5/10 detik, auto capture, manual optional, mirror eksplisit, filter, pause/cancel. Jumlah slot berasal dari manifest; count down setiap foto. Capture sesuai urutan slot; isi preview langsung. Jaga area webcam bebas dekorasi. Classic 4-slot dan newspaper 3-slot dengan ukuran berbeda adalah test case, bukan batas koleksi. Gunakan secure context localhost/HTTPS. Handle denied/unavailable/disconnect. Stop media tracks saat meninggalkan sesi atau membatalkan; cancel timer agar tidak double capture.

### Review / editor
Preview hasil menggunakan compositor yang sama dengan export. Retake satu slot, crop/pan/zoom, reorder jika diperlukan, filter. Jika user mengganti frame, pertahankan foto hanya setelah konfirmasi dan mapping slot kompatibel; selain itu kembali ke selection atau sesi baru. Optional stiker/teks hanya atas pilihan user. Jangan ubah desain sumber. Sediakan Back dan Continue.

### Print / result
Opsional animasi photostrip keluar dari mekanisme brick top-view (paper slide, tidak miring). Skip tersedia; fungsi export tidak bergantung pada animasi. Hasil foto sebenarnya, resolusi asli frame, bukan screenshot halaman. Download PNG, JPG dengan latar opaque, share jika Web Share API mendukung file, fallback download. New Session menuju pilih frame; Home kembali ke awal. Jangan menyimpan foto otomatis.

## 4. Raw frame processing
Baca docs/FRAMES.md. Inspeksi aset Canva pada assets/raw-frames. Preserve sumber. Untuk placeholder langit, awan, gunung: deteksi region berdasarkan pola/koordinat lokal, bukan penghapusan warna global. Gunakan Pillow/OpenCV jika tersedia. Mask polygon/alpha untuk slot kompleks, jaga border/ornamen, verifikasi checkerboard dan sample photos. Jangan menebak jika area ambigu. Hasil di public/frames/processed, thumbnail, masks dan manifest. Manifest pixel-space, jumlah slot dari slots.length, order eksplisit, shape/mask opsional. Buat scripts/process_frames.py dan laporan QA. Tidak ada frame aktual? gunakan test fixture berlabel, jangan publish seolah koleksi asli.

## 5. Stack dan arsitektur
React + Vite + TypeScript; CSS Grid/Flex/Tailwind opsional untuk layout; Motion untuk interaksi; Zustand atau reducer untuk state; React Router; MediaDevices API; Canvas 2D compositing; LocalStorage hanya preferensi; IndexedDB optional untuk history opt-in; Vitest + Playwright. Three.js/R3F optional hanya bila fixed orthographic geometry benar-benar diperlukan. Jangan buat banyak WebGL renderer. Gunakan reusable assets, lazy-load, cleanup, optimasi gambar, responsive. State session dan compositor dipisah dari presentasi. Jangan ada backend/login pada MVP.

## 6. Delivery gates
Phase 0: inspect repo, aset dan dependencies. Buat/update TASKS.md dan PROGRESS.md.
Phase 1: baseplate, brick system, homepage. Implementasikan dan screenshot desktop/mobile. Bandingkan dengan referensi, perbaiki, lalu minta review pemilik sebelum ekspansi. Jangan klaim sudah disetujui.
Phase 2: frame processing, manifest validation, catalog.
Phase 3: capture flow, dynamic slots, error handling, lifecycle.
Phase 4: review/editor, export, result; printing optional.
Phase 5: responsive, keyboard, reduced motion, performance, tests/build.

Quality gate: tampilan overhead tetap; brick menempel dan bertumpuk, bukan tombol rounded generik; corner stacks tidak menutup konten; baseplate jelas; label terbaca; screenshot sesuai komposisi referensi; user bisa memilih frame dahulu; foto masuk tepat ke slot; original files unchanged; export resolusi benar. Jika screenshot tool atau camera real tidak tersedia, laporkan apa yang tidak dapat diverifikasi.

Mulai sekarang dengan inspeksi dan implementasi homepage. Jangan berhenti hanya pada rencana. Jangan memperluas scope sebelum review visual. Jangan menimpa source code existing tanpa kebutuhan. Baca docs/TESTING.md untuk acceptance criteria lengkap.
