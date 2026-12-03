# AGENTS.md — blockphoto (v3)


## Mandatory visual refinement — sharp brick / textured tabletop (v3)
Referensi `assets/references/top-view-layout.png` adalah komposisi dan bentuk utama. Dua foto baseplate adalah referensi tekstur. Pertahankan karakter editan pemilik: warna primer solid, balok persegi tegas, pandangan overhead 90°, dan susunan yang tampak dirakit tangan. Jangan mengganti dengan gaya soft UI, mockup AI generik, atau ilustrasi mainan mengilap berlebihan.

- **Sudut luar setiap brick 90° (CSS border-radius: 0).** Bukan rounded rectangle, pill, atau balok dengan bevel besar. Jika memakai mesh, hanya micro-bevel ≤ 0.015 × pitch untuk menangkap cahaya, tidak boleh tampak membulat dari atas. Stud tetap bundar. Bingkai kuning boleh memiliki potongan diagonal 45° pada ujung luarnya, seperti editan referensi; bukan radius bulat. Tiap keping tetap bersudut tegas.
- Dimensi terlihat dari lapisan fisik: badan brick, lingkar stud yang timbul, bayangan stud pendek ke kanan-bawah, highlight tipis di kiri-atas, dan contact shadow pada tepi brick serta celah antarkeping. Stud di bawah brick atas tertutup penuh. Hindari garis outline hitam tebal, shadow melayang, efek gel, bevel kartun dan gradient plastik berlebihan.
- Tekstur plastik satin/matte dengan sedikit grain halus, pantulan lembut, variasi tonal tipis. Ambil karakter tekstur dari foto referensi; jangan gunakan noise kasar, grunge, goresan acak yang berlebihan, pola kilap berulang, atau permukaan vector flat. Semua warna mempertahankan saturasi khas balok pada editan.
- Gunakan pitch stud yang sama pada baseplate dan brick. Ukuran 1×1, 1×2, 2×2, 2×4 adalah kelipatan grid; semua sambungan dan bayangan mengikuti satu sumber cahaya kiri-atas. Referensi memiliki variasi skala antar elemen; normalisasi grid tanpa mengubah komposisi utama.
- Prefer aset brick top-view transparan bertekstur yang dirender secara konsisten (dapat dibuat dari geometri asli lalu dibake sebagai sprite); jika menggunakan mesh real-time, kamera orthographic overhead terkunci. Jangan membuat satu screenshot referensi menjadi UI statis. Gunakan aset reusable, bukan AI-generated raster acak per tombol.
- Label teks seperti cetakan di permukaan brick, tetap jelas dan tidak menghilangkan semua stud. Hindari glow, outline teks tebal, font bubble berlebihan, dan dekorasi template generik. Fokus aksesibilitas boleh memakai outline terpisah dari siluet fisik brick.
- Quality gate: sebelum homepage, tampilkan satu papan sample berisi brick 1×1, 1×2, 2×2, 2×4, dua tumpukan, satu tombol berlabel dan satu potongan bingkai kuning. Review pada 100% desktop dan mobile, periksa bentuk, tekstur, dimensi, layering dan kesesuaian referensi. Setelah sampel benar, lanjutkan homepage dan minta review pengguna sebelum ekspansi halaman lain.

## Misi dan prioritas
Bangun photobox yang terasa seperti menyusun balok mainan pada baseplate yang dilihat tegak lurus dari atas. Baca README, PROMPT, dan seluruh docs sebelum perubahan. Inspeksi repo existing; jangan reset atau overwrite pekerjaan pengguna. **Instruksi v3 ini menggantikan ketentuan v1 yang mewajibkan full Three.js dan free-camera scenes.** Jika dokumen v1/v2 bertentangan, gunakan v3 dan referensi `assets/references/top-view-layout.png`.

## Non-negotiable
- Home dahulu, lalu pilih frame asli, baru izin kamera/unggah foto. Jangan minta kamera pada home.
- POV overhead 90° terkunci: tidak ada orbit, isometric showcase, perspektif miring, atau hero kamera raksasa yang memutar. Tidak ada dashboard/template generik.
- Baseplate biru bertekstur realistis sebagai default; alternatif kuning. Brick fisik berstud menempel di grid, bisa bertumpuk, dengan shadow pendek dan konsisten. Dekorasi di tepi, konten utama terbaca. Tombol bukan rounded rectangle biasa. Referensi layout terakhir lebih penting daripada ide artistik v1.
- Pilih implementasi paling akurat: layer PNG/SVG berkualitas atau geometri dengan kamera orthographic terkunci. Jangan membuat efek CSS shadow asal-asalan sebagai pengganti brick. Gunakan satu sistem ukuran stud dan grid. Jangan paksa Three.js jika aset berlapis memenuhi referensi.
- Frame asli tidak boleh di-redesign, diganti dengan AI, atau diberi branding otomatis. Simpan raw files; hilangkan hanya placeholder slot dengan masking terverifikasi, pertahankan border/dekorasi/resolusi.
- Jumlah/posisi/rasio foto berdasarkan manifest, bukan hardcode 4. Classic empat slot hanya contoh; newspaper 3 slot berbeda ukuran adalah skenario wajib.
- Foto dan video tetap lokal. Kamera aktif hanya atas tindakan pengguna, berhenti saat keluar/batal. Jangan simpan foto otomatis atau kirim ke server. Tidak ada login/backend MVP.
- Kontrol penting adalah semantic DOM, dapat diakses keyboard dan touch, fokus terlihat. Motion/sound optional; honor reduced motion. Jangan membuat drag/hover sebagai satu-satunya cara memilih.
- Semua tombol harus bekerja. Jangan mengklaim hasil build/test/screenshot yang belum dilakukan. Jangan menimpa file user atau menghapus aset mentah.

## Workflow
1. Inspeksi repo, docs, aset; catat kondisi di PROGRESS.md, isi TASKS.md.
2. Bangun visual foundation dan homepage dulu. Ambil screenshot desktop dan mobile jika tooling ada, bandingkan dengan referensi; hentikan setelah quality gate bila visual menyimpang. Laporkan hasil dan minta review user sebelum ekspansi halaman.
3. Proses frame asli dan validasi manifest, baru implementasikan katalog dan kamera. Frame ambigu masuk laporan review, bukan ditebak.
4. Implementasikan review/editor, export resolusi asli, lalu animasi printing opsional.
5. Jalankan lint, typecheck, unit test, browser test dan build. Catat mock vs kamera nyata, error/limitasi dan command run. Update TASKS/PROGRESS tiap fase.

## Engineering
React/Vite/TypeScript strict, DOM semantik, CSS Grid/layout responsive, Motion bila perlu, state reducer/Zustand. Gunakan Canvas 2D terpisah dari UI untuk export. WebGL hanya opsional. Cleanup timer, stream, object URLs dan resource 3D bila dipakai. Gunakan manifest satu sumber; jangan commit foto pribadi. Periksa kompatibilitas dan lisensi dependency. Jangan pakai logo merek resmi sebagai logo blockphoto; konfirmasi hak aset sebelum publikasi.

## Unified Booth, Optional Idol Overlay & Filter Engine (v3.1)
- Flow utama bersifat tunggal tanpa halaman pemilihan mode (`/mode`): `Home (/) → Choose Frame (/frames) → Camera Booth (/booth) → Review & Editing (/review) → Print (/print) → Result (/result)`. Rute legacy (`/mode`, `/idols*`) mengarahkan ulang ke `/frames`.
- Fitur **Snap With Your Idol** terintegrasi langsung sebagai panel opsional di dalam `/booth` dan `/review`. Frame dengan idol permanen (`hasPermanentIdol: true` / kategori `K-Pop`) tetap tersedia sebagai frame biasa dengan overlay idol opsional dinonaktifkan otomatis.
- Filter engine tunggal (`src/features/filters/`) menangani thumbnail (`assets/example.png`), live camera + idol composite, review, dan HD export secara deterministik menggunakan seed per slot. Filter diterapkan ke komposit pengguna + idol secara bersamaan tanpa mengubah warna artwork frame asli.
