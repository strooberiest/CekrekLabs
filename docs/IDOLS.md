# Snap With Your Idol — Panduan Aset & Penggunaan (`docs/IDOLS.md`)

Fitur **Snap With Your Idol** memungkinkan pengguna berfoto secara lokal melalui webcam bersama overlay PNG transparan idol favorit mereka di dalam frame photobox CekrekLabs.

---

## 1. Tempat Menaruh Aset PNG Idol

Masukkan file PNG idol yang sudah memiliki **background transparan (alpha channel)** ke dalam folder:

```text
assets/raw-idols/<nama-grup>/<nama-member>/<nama-pose>.png
```

Folder awal yang sudah disiapkan otomatis:

- **aespa**: `karina`, `giselle`, `winter`, `ningning` (`assets/raw-idols/aespa/<member>/`)
- **ENHYPEN**: `jungwon`, `heeseung`, `jay`, `jake`, `sunghoon`, `sunoo`, `ni-ki` (`assets/raw-idols/enhypen/<member>/`)
- **CORTIS**: `martin`, `james`, `juhoon`, `seonghyeon`, `keonho` (`assets/raw-idols/cortis/<member>/`)

> **Deteksi Otomatis**: Saat `npm run dev` berjalan, plugin Vite (`vite.config.ts`) otomatis memantau `assets/raw-idols/`. Begitu kamu memasukkan PNG transparan ke folder member, sistem otomatis memvalidasi, meng-import ke `public/idols/`, memperbarui `public/idols/manifest.json`, dan me-reload halaman. Kamu juga tetap bisa menjalankan `npm run idols:sync` secara manual kapan saja.

Contoh penamaan file pose:

```text
assets/raw-idols/aespa/winter/pose-1.png
assets/raw-idols/aespa/winter/pose-2.png
assets/raw-idols/enhypen/jay/peace-sign.png
```

> **Catatan**: File asli di `assets/raw-idols/` tidak akan pernah diubah, di-overwrite, atau dihapus oleh script.

---

## 2. Cara Menambah Grup atau Member Baru

Tidak perlu mengedit kode atau JSON secara manual!

1. Buat folder grup baru di `assets/raw-idols/<nama-grup>/` (misal: `assets/raw-idols/seventeen/`).
2. Buat folder member di dalamnya (misal: `assets/raw-idols/seventeen/mingyu/`).
3. Masukkan 1 atau lebih file `.png` transparan ke folder member tersebut.
4. Jalankan perintah sinkronisasi di terminal:

```bash
npm run idols:sync
```

Website akan otomatis menampilkan grup dan member baru berdasarkan `public/idols/manifest.json`.

---

## 3. Perintah CLI Idol

| Perintah | Fungsi |
|---|---|
| `npm run idols:validate` | Memvalidasi semua file di `assets/raw-idols/` (format PNG, alpha channel, proporsi transparansi > 3%, dimensi gambar). |
| `npm run idols:import` | Menyalin PNG valid ke `public/idols/<grup>/<member>/` dan membuat thumbnail (`.webp` jika Pillow tersedia, fallback ke `.png`). |
| `npm run idols:sync` | Menjalankan validasi + import + generate `public/idols/manifest.json` sekaligus. |

---

## 4. Jika PNG Belum Transparan

Script `idols:validate` akan otomatis menolak file PNG yang:
- Tidak memiliki alpha channel (RGB solid tanpa transparansi), atau
- Persentase piksel transparannya terlalu kecil (≤ 3%, artinya background masih solid).

Untuk memperbaikinya, hapus background foto terlebih dahulu (menggunakan Canva Background Remover, Photoshop, Figma, atau tool remove-bg lainnya), lalu simpan ulang sebagai **PNG transparan** di folder `assets/raw-idols/<grup>/<member>/` dan jalankan ulang `npm run idols:sync`.

---

## 5. Cara Kerja Integrasi di Camera Booth & Review

Fitur **Snap With Your Idol** kini terintegrasi langsung sebagai panel opsional di sebelah kanan kamera pada halaman `/booth` (tanpa halaman pemilihan mode terpisah):

- Default state adalah **No Idol Selected** — pengguna bisa langsung berfoto sendiri atau memilih Grup → Member → Pose langsung di `/booth`.
- PNG idol di atas kamera mendukung **drag horizontal/vertikal**, **resize 4 sudut** (proporsional), **pinch-to-zoom** di mobile, **Zoom 25–250%**, **Position X/Y (%)**, **Move Left/Right**, **Flip**, **Reset**, dan **Remove**.
- Frame yang sudah memiliki idol permanen (`hasPermanentIdol: true` / kategori `K-Pop`) otomatis menonaktifkan overlay idol opsional agar tidak bertumpuk.
- Saat foto diambil atau di-export, Canvas 2D compositor menjalankan pipeline terpadu:
  1. **Layer 1 + Layer 2**: Foto pengguna (crop & mirror) + PNG transparan idol (posisi X/Y, zoom, flip independen dari mirror) digabung ke satu buffer slot.
  2. **Unified Filter**: Filter yang dipilih diterapkan ke gabungan pengguna + idol secara bersamaan sehingga warna keduanya menyatu.
  3. **Layer 3**: Artwork frame asli CekrekLabs dirender di atas tanpa terkena filter warna (resolusi asli tetap utuh).

Seluruh proses berjalan 100% lokal di perangkat pengguna. Foto pengguna tidak pernah dikirim ke server mana pun.
