# User Flow

## Unified Flow (No Separate Mode Selection)
Home (`/`) → Choose Frame (`/frames`) → Camera Booth (`/booth`) → Review & Edit (`/review`) → Send Photo (`/send-photo`) → Thank You (`/thank-you`) → Home (`/`).

> Ini alur yang benar-benar jalan di kode (`src/app/App.tsx`).
> **Print bukan halaman terpisah**: tombol `CETAK FOTO` di `/review`
> mencetak diam-diam ke Epson L3110 di background, lalu langsung lanjut ke
> `/send-photo`. Rute legacy `/print` redirect ke `/send-photo` dan
> `/result` redirect ke `/thank-you`; file `PrintPage.tsx` /
> `ResultPage.tsx` sudah tidak dipakai di alur utama.
> Legacy routes (`/mode`, `/idols`, `/idols/:groupId`, `/idols/poses`) redirect to `/frames`.
> Frames that already include permanent baked-in idol artwork (e.g., K-Pop category frames flagged with `hasPermanentIdol: true`) remain selectable as regular frames, and the optional idol overlay panel automatically disables itself with an informational notice.

## Flow Stepper (5 langkah, di tiap halaman alur)
Komponen `src/components/FlowStepper.tsx`, dipasang sekali di `AppShell`
(`src/app/App.tsx`) di bawah Navbar — jadi tampil juga di `/booth`,
`/review`, `/send-photo`, dan `/thank-you` yang navbar globalnya
disembunyikan. Tidak tampil di `/sample-board` (bukan bagian alur).

| # | Langkah | Rute | Keterangan |
|---|---|---|---|
| 1 | Pilih Bingkai | `/frames` | Pilih frame & `GUNAKAN BINGKAI INI` |
| 2 | Foto Booth | `/booth` | Kamera / unggah foto, Idol & filter opsional |
| 3 | Edit Foto | `/review` | Edit, lalu `CETAK FOTO` (print background) |
| 4 | Kirim Foto | `/send-photo` | Masukkan email, kirim HD + Live Photo MP4 |
| 5 | Selesai | `/thank-you` | Status cetak jujur, auto-kembali ke Home |

Beranda (`/`) adalah langkah 0: belum ada langkah aktif, langkah 1 adalah
langkah berikutnya.

Aturan stepper (sengaja konservatif):
- Selesai = balok hijau + centang, bisa diketik untuk kembali ke langkah itu.
- Saat ini = balok kuning + nomor, `aria-current="step"`.
- Langkah berikutnya bisa diketik untuk maju satu langkah.
- Langkah yang masih jauh di depan dinonaktifkan — stepper tidak pernah
  melompati alur; guard tiap halaman (mis. `/review` tanpa foto akan
  kembali ke `/booth`) tetap yang memutuskan.
- Mobile: hanya nomor + label pendek (Bingkai / Foto / Edit / Kirim /
  Selesai) + teks `Langkah X dari 5: <label>` di atasnya.
- Label lengkap ada di `src/i18n/id.ts` → `id.flowStepper`.

| Step | Entry | Main action | Back / exceptional behavior |
|---|---|---|---|
| Home | `/` | Start Photobox or Explore Frames | How to Use opens section; no camera permission requested |
| Browse | `/frames` | Choose frame & Use This Frame | Category/Subcategory/Slot/Search filters; empty catalog shows explicit message |
| Camera Booth | `/booth` | Enable Camera or Upload Photos, optionally pick Idol & Filter, Start Auto Photo | 50/30/20 desktop grid; Start button visible above fold; denied/unavailable → retry or upload; back stops stream |
| Review | `/review` | Accept photos, retake slot, pan/zoom crop, adjust per-slot idol pose/transform, apply unified filters (all or per-slot) | Retake opens camera for targeted slot only; cancel keeps existing photo |
| Send Photo | `/send-photo` | Enter email & Send, or Skip | Print status polls in background; email only sends after SMTP confirms acceptance |
| Thank You | `/thank-you` | See honest print status, auto-return Home in 8s | Auto-return only when email is sent/skipped AND print is not still working / in error |

## State Guard
Session `selectedFrameId` must resolve to a valid manifest entry before `/booth`. Captures are keyed by slot index; export requires all slots filled. Invalid deep link or reload without session safely routes back to `/frames`. Photos and video stay 100% local in memory.

## Unified 9-Step Capture & Filter Pipeline
1. Capture raw camera frame (or load uploaded photo) without destructive filter baking.
2. Apply cover-crop and camera mirror transform.
3. Render optional transparent idol PNG using normalized `x`, `y`, `scale` (25–250%), and `flipped` (independent of camera mirror) onto the same slot buffer.
4. Apply the unified filter engine (`filterId`, `intensity`, deterministic `seed`) to the combined user + idol composite.
5. Clip strictly to the slot rectangle (with rotation/borderRadius) and draw original unfiltered frame artwork on top.
6. Export HD PNG / JPG at native frame resolution.
