# assets/raw-idols — Folder Sumber PNG Idol (Asli)

Masukkan file **PNG transparan** (tanpa background) idol kamu langsung ke folder member berikut:

## aespa
- `assets/raw-idols/aespa/karina/`
- `assets/raw-idols/aespa/giselle/`
- `assets/raw-idols/aespa/winter/`
- `assets/raw-idols/aespa/ningning/`

## ENHYPEN
- `assets/raw-idols/enhypen/jungwon/`
- `assets/raw-idols/enhypen/heeseung/`
- `assets/raw-idols/enhypen/jay/`
- `assets/raw-idols/enhypen/jake/`
- `assets/raw-idols/enhypen/sunghoon/`
- `assets/raw-idols/enhypen/sunoo/`
- `assets/raw-idols/enhypen/ni-ki/`

## CORTIS
- `assets/raw-idols/cortis/martin/`
- `assets/raw-idols/cortis/james/`
- `assets/raw-idols/cortis/juhoon/`
- `assets/raw-idols/cortis/seonghyeon/`
- `assets/raw-idols/cortis/keonho/`

## Deteksi Otomatis
- Saat `npm run dev` berjalan, Vite otomatis memantau folder `assets/raw-idols/`. Begitu kamu menaruh PNG transparan ke folder member, sistem otomatis memvalidasi transparansi, menyalin ke `public/idols/`, memperbarui `public/idols/manifest.json`, dan me-reload halaman.
- Kamu juga bisa menjalankan sinkronisasi manual kapan saja dengan:
  ```bash
  npm run idols:sync
  ```
- File asli di `assets/raw-idols/` tidak pernah diubah atau dihapus oleh sistem.
