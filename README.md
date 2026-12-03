# blockphoto — Top-view brick board (v3)

Blueprint implementasi photobox interaktif dengan visual seperti bermain balok di atas meja. **Referensi utama: `assets/references/top-view-layout.png`.** Kamera pandang atas tetap, brick bertumpuk di atas baseplate biru, frame asli pemilik proyek tetap utuh.

## Mulai dengan Antigravity
1. Buka folder `blockphoto` di Antigravity. Jika sudah ada repo, salin dokumen v3 ini ke repo tersebut (jangan hapus source code atau frame asli).
2. Masukkan ekspor PNG Canva ke `assets/raw-frames/`. Jika sudah transparan, simpan aslinya juga di sana. Jangan gunakan screenshot sebagai file produksi.
3. Copy isi `ANTIGRAVITY_BRIEF.md` ke agent. Minta agent membaca `AGENTS.md`, `PROMPT.md`, dan `docs/`.
4. Review homepage di browser sebelum agent mengerjakan kamera dan halaman lainnya.

## Sumber kebenaran
- AGENTS.md: aturan agent; agent.md salinan identik untuk kompatibilitas.
- PROMPT.md: spesifikasi dan instruksi implementasi lengkap.
- docs/DESIGN_SYSTEM.md: aturan visual dan komponen.
- docs/DESIGN_3D.md: strategi rendering top-down (menggantikan arah full-3D bebas pada v1).
- docs/FLOW.md dan WIREFRAMES.md: flow, layout desktop/mobile.
- docs/FRAMES.md: proses slot Canva dan manifest.
- docs/IDOLS.md: panduan menambah aset PNG idol & perintah `npm run idols:sync` untuk fitur **Snap With Your Idol**.
- docs/ARCHITECTURE.md: stack, state, dan rendering.
- docs/ROADMAP.md dan TESTING.md: tahapan dan acceptance criteria.
- TASKS.md dan PROGRESS.md: template tracking awal.

Tidak ada source aplikasi yang sudah berjalan di paket ini. Koleksi frame Canva asli belum diberikan; tidak ada frame palsu yang disertakan sebagai aset final. Tiga gambar referensi desain disertakan. Jangan menggunakan top-view-layout.png sebagai satu gambar background yang menggantikan UI interaktif.

## Keputusan v3
Visual top-down mengikuti gambar terakhir, bukan scene kamera isometrik / orbit. Teknik boleh menggunakan layered PNG/SVG atau geometri nyata dengan orthographic camera terkunci; yang dinilai adalah bentuk fisik brick dan kesesuaian visual, bukan jumlah mesh. Default background biru, kuning sebagai alternatif. Tidak ada akun atau backend pada MVP. Foto diproses lokal. Nama proyek tetap `blockphoto`.

## Refinement v3
Sharp-corner brick silhouette (0px radius), round raised studs, textured satin plastic, clear contact shadows and physical stacking, fixed overhead view. Reference owner edit takes priority over generic AI aesthetics. Sample board is the first visual gate.
