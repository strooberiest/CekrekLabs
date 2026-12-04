# CekrekLabs — Abadikan Momenmu!

Aplikasi photobox interaktif bertema balok LEGO pandang atas 90° (*overhead brick tabletop*) dengan perekaman **Live Photo HD MP4**, fitur **Snap With Your Idol**, **74 filter & editor foto non-destruktif**, **cetak otomatis Epson L3110**, dan pengiriman digital melalui **Google SMTP**.

## Identitas Resmi
- **Nama Brand**: CekrekLabs (`CEKREKLABS`)
- **Tagline**: Abadikan Momenmu!
- **Pemegang Hak Cipta**: Chalisa Riani Putri
- **Email Resmi**: `cekreklabs@gmail.com`

## Fitur Utama
- **Alur Photobox Terpadu**: `Beranda (/) → Pilih Bingkai (/frames) → Kamera (/booth) → Photo Editor (/review) → Kirim Foto (/send-photo) → Terima Kasih (/thank-you)`.
- **Kamera & Live Photo HD MP4**:
  - Timer 5 detik dengan countdown LEGO kuning `5 → 4 → 3 → 2 → 1` di tengah kamera.
  - Perekaman kontinu seluruh sesi via `MediaRecorder` (`1280×720` / `1920×1080` @ hingga `30 FPS`, tanpa audio) lalu dikonversi secara asinkron dengan FFmpeg lokal menjadi:
    - `cekreklabs-live-raw.mp4` (rekaman utuh satu sesi, H.264 `yuv420p`, `+faststart`)
    - `cekreklabs-live-framed.mp4` (hasil bergerak dengan bingkai, idol, filter, adjustment, dan stiker)
- **Snap With Your Idol**: Pengaturan pose, ukuran, posisi, rotasi, dan opasitas idol secara independen per slot.
- **Photo Editor (4 Tab)**: Adjust, 74 Filter deterministik, Ganti Bingkai, dan 1.600+ Stiker lokal + tombol Play/Pause pratinjau Live Photo.
- **Cetak Otomatis & Pengiriman Email HD**:
  - Cetak diam-diam ke **Epson L3110** (kertas 4R dua strip) dengan pelacakan status spooler & retry PIN petugas.
  - Pengiriman email via Google SMTP (`CekrekLabs <cekreklabs@gmail.com>`) melampirkan `cekreklabs-framed.png`, `cekreklabs-raw-01.jpg`..`NN`, `cekreklabs-live-framed.mp4`, dan `cekreklabs-live-raw.mp4`.

## Menjalankan Secara Lokal
```bash
npm install
cp .env.example .env   # Isi SMTP_PASS Google App Password & BOOTH_OPERATOR_PIN
npm run dev            # Menjalankan frontend Vite + layanan lokal cetak & email
```

## Perintah Penting
- `npm run dev` — Jalankan aplikasi photobox & backend lokal
- `npm run build` — Typecheck & build produksi
- `npm run typecheck` — Verifikasi TypeScript strict
- `npm run lint` — Pemeriksaan ESLint
- `npm test` — Jalankan seluruh unit & integration test (Vitest)
- `npm run email:test` — Uji pengiriman Google SMTP
- `npm run idols:sync` — Sinkronisasi manifest aset Idol
- `npm run stickers:import` — Impor & indeks pustaka stiker lokal

## Dokumentasi Proyek
- `docs/DESIGN_SYSTEM.md` & `docs/DESIGN_3D.md` — Sistem visual balok pandang atas 90°
- `docs/FLOW.md` & `docs/WIREFRAMES.md` — Alur pengguna & struktur layar
- `docs/FRAMES.md`, `docs/FILTERS.md`, & `docs/IDOLS.md` — Panduan bingkai, 74 filter, dan aset Idol
- `docs/ARCHITECTURE.md` & `docs/TESTING.md` — Arsitektur & verifikasi
- `PROGRESS.md` — Catatan perkembangan dan hasil verifikasi

## Copyright & Lisensi
© 2026 Chalisa Riani Putri — CekrekLabs. All rights reserved.

Hak cipta di atas berlaku untuk seluruh karya original, desain, kode sumber, komposisi visual, dan identitas CekrekLabs milik Chalisa Riani Putri. Seluruh library open-source (React, Vite, Three.js, Zustand, Nodemailer, Lucide, Tailwind CSS, FFmpeg, dll.), font (Plus Jakarta Sans, Fredoka), serta aset pihak ketiga tetap tunduk pada lisensi dan hak cipta masing-masing pemiliknya.
