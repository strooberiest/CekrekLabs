# Design system — overhead brick board

## Komposisi visual
Referensi utama `../assets/references/top-view-layout.png`: biru, empat balok navigasi di atas, bingkai kuning di kiri, sudut kanan atas/kiri bawah penuh susunan balok; area kanan relatif kosong untuk headline/CTA. Ini bukan layout hero fotografi produk isometrik. Gunakan pandangan tepat tegak lurus terhadap meja. Semua elemen pada satu grid; dekorasi tampak seperti brick benar-benar saling menimpa dan tidak mengambang acak.

## Tokens awal (usulan, sesuaikan setelah screenshot)
| Token | Nilai | Penggunaan |
|---|---|---|
| base-blue | #087AB5 | papan biru |
| base-yellow | #F3C521 | varian papan |
| brick-red | #E52420 | CTA utama |
| brick-yellow | #FFCC13 | frame/aksi sekunder |
| brick-blue | #0872BE | navigasi |
| brick-green | #219B20 | confirm |
| brick-orange | #F4771D | dekorasi |
| ink | #17222C | teks gelap |
| paper | #FFF9EB | teks terang/panel terbaca |
| pitch | 32px desktop; 24px mobile | jarak pusat stud |
| stud diameter | 0.62 × pitch | proporsi visual awal |
| gap | 0–0.08 × pitch | sambungan antarbrick |
| corner | 0px | sudut 90°; micro-bevel mesh ≤ 0.015 × pitch |

Jaga rasio/pitch seragam. Jika memakai texture foto, buat crop/tile seamless sesuai pitch dan jangan ubah aspect ratio. Jika baseplate foto tidak tile dengan baik, buat tile original atau orthographic render. Uji warna teks; gunakan label gelap pada kuning/oranye dan terang pada biru/merah gelap bila kontras memenuhi WCAG AA (4.5:1 teks normal). Font display Fredoka atau Lilita One opsional; body system sans yang mudah dibaca. Judul pendek dan tebal; bukan font logo merek.

## Komponen
| Komponen | Geometri dan fungsi |
|---|---|
| Baseplate | bidang penuh dengan stud seragam, background biru default |
| Brick | 1x1, 1x2, 2x2, 2x4; ukuran dalam satuan pitch, material plastik, posisi grid |
| BrickButton | satu brick dengan studs terlihat, label di atas, semantic button; CTA 2x4 atau lebih panjang |
| BrickNav | deretan 4 brick individual, bukan navbar kapsul generik |
| BrickFrame | rangka dari brick panjang/pendek di sekeliling preview; tidak menjadi bagian file export |
| BrickCornerStack | dekorasi bertingkat di luar area konten; pointer-events:none; boleh dipotong viewport |
| FrameTile | artwork asli dengan rasio utuh di atas board, selected memakai outline/label |
| StudioPanel | rangka brick sekeliling kamera, area video bersih tanpa studs |
| BrickProgress | satu brick/stud per foto, status kosong/aktif/selesai + nomor/teks |

## Layering / physical rules
Baseplate z0 → brick dasar z1 → brick dekorasi tumpuk z2 → konten/label z3 → focus/modal layer di atasnya. Setiap brick harus memiliki jejak kontak; shadow pendek ke kanan-bawah mengikuti cahaya dari kiri-atas. Tidak ada long shadow, tilt, floating cards, gradient neon. Stud di bawah brick tertutup oleh badan brick; jangan terlihat menembus. Gunakan highlight di atas stud dan bayangan pada sisi bawah. Brick yang bertumpuk sejajarkan dengan kelipatan grid kecuali animasi singkat. Referensi menunjukkan warna primer solid, bukan pastel.

## Interaksi
Idle menempel; hover lift 2–4px visual (shadow/contact sedikit berubah), press turun dan snap 100–150ms, release 180–250ms. Selected border/label/check yang terbaca (bukan warna saja). Focus outline jelas; disabled nonaktif dan label informatif. Touch target minimal 44×44 CSS px. Drag dekorasi hanya jika tidak mengganggu tombol; optional, bukan MVP. Reduced motion mematikan pergerakan dekoratif dan transisi panjang. Suara opt-in, tidak autoplay.

## Responsive
Desktop board dengan dua kolom; mobile susun vertikal, kurangi decorative stacks, jangan mengecilkan seluruh desktop secara paksa. Grid menu menjadi 2×2 atau satu baris scroll yang accessible. Safe area, scroll natural, no horizontal overflow. Preview frame mempertahankan aspect ratio. Kamera/CTA selalu terbaca; tidak ditutup brick.

## Mandatory visual refinement — sharp brick / textured tabletop (v3)
Referensi `assets/references/top-view-layout.png` adalah komposisi dan bentuk utama. Dua foto baseplate adalah referensi tekstur. Pertahankan karakter editan pemilik: warna primer solid, balok persegi tegas, pandangan overhead 90°, dan susunan yang tampak dirakit tangan. Jangan mengganti dengan gaya soft UI, mockup AI generik, atau ilustrasi mainan mengilap berlebihan.

- **Sudut luar setiap brick 90° (CSS border-radius: 0).** Bukan rounded rectangle, pill, atau balok dengan bevel besar. Jika memakai mesh, hanya micro-bevel ≤ 0.015 × pitch untuk menangkap cahaya, tidak boleh tampak membulat dari atas. Stud tetap bundar. Bingkai kuning boleh memiliki potongan diagonal 45° pada ujung luarnya, seperti editan referensi; bukan radius bulat. Tiap keping tetap bersudut tegas.
- Dimensi terlihat dari lapisan fisik: badan brick, lingkar stud yang timbul, bayangan stud pendek ke kanan-bawah, highlight tipis di kiri-atas, dan contact shadow pada tepi brick serta celah antarkeping. Stud di bawah brick atas tertutup penuh. Hindari garis outline hitam tebal, shadow melayang, efek gel, bevel kartun dan gradient plastik berlebihan.
- Tekstur plastik satin/matte dengan sedikit grain halus, pantulan lembut, variasi tonal tipis. Ambil karakter tekstur dari foto referensi; jangan gunakan noise kasar, grunge, goresan acak yang berlebihan, pola kilap berulang, atau permukaan vector flat. Semua warna mempertahankan saturasi khas balok pada editan.
- Gunakan pitch stud yang sama pada baseplate dan brick. Ukuran 1×1, 1×2, 2×2, 2×4 adalah kelipatan grid; semua sambungan dan bayangan mengikuti satu sumber cahaya kiri-atas. Referensi memiliki variasi skala antar elemen; normalisasi grid tanpa mengubah komposisi utama.
- Prefer aset brick top-view transparan bertekstur yang dirender secara konsisten (dapat dibuat dari geometri asli lalu dibake sebagai sprite); jika menggunakan mesh real-time, kamera orthographic overhead terkunci. Jangan membuat satu screenshot referensi menjadi UI statis. Gunakan aset reusable, bukan AI-generated raster acak per tombol.
- Label teks seperti cetakan di permukaan brick, tetap jelas dan tidak menghilangkan semua stud. Hindari glow, outline teks tebal, font bubble berlebihan, dan dekorasi template generik. Fokus aksesibilitas boleh memakai outline terpisah dari siluet fisik brick.
- Quality gate: sebelum homepage, tampilkan satu papan sample berisi brick 1×1, 1×2, 2×2, 2×4, dua tumpukan, satu tombol berlabel dan satu potongan bingkai kuning. Review pada 100% desktop dan mobile, periksa bentuk, tekstur, dimensi, layering dan kesesuaian referensi. Setelah sampel benar, lanjutkan homepage dan minta review pengguna sebelum ekspansi halaman lain.

## Starting material tokens (tuning, not fixed measured values)
| Parameter | Target awal |
|---|---|
| Stud height (mesh) | 0.12–0.18 × pitch |
| Body height (mesh) | 0.35–0.55 × pitch |
| Contact shadow | pendek, 1–3px offset pada pitch 32, blur rendah |
| Material roughness (PBR) | 0.35–0.55, nonmetallic |
| Surface grain | sangat halus, opacity sekitar 2–4%, tidak mengotori warna |
| Edge | 90° silhouette, micro-highlight tipis |
