/**
 * Centralized Bahasa Indonesia localization dictionary for CekrekLabs (id-ID).
 * Style: natural, modern, santai, ramah, playful — sesuai identitas photobox CekrekLabs.
 */
export const DEFAULT_LOCALE = 'id-ID' as const;

export function formatNumberId(value: number): string {
  return new Intl.NumberFormat(DEFAULT_LOCALE).format(value);
}

export function formatRupiah(amount: number): string {
  return new Intl.NumberFormat(DEFAULT_LOCALE, {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function formatDateId(
  date: Date | number = new Date(),
  options: Intl.DateTimeFormatOptions = {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  },
): string {
  const d = typeof date === 'number' ? new Date(date) : date;
  return new Intl.DateTimeFormat(DEFAULT_LOCALE, options).format(d);
}

const FRAME_CATEGORY_LABELS: Record<string, string> = {
  'K-Pop': 'K-Pop',
  Idol: 'Idol',
  Character: 'Karakter',
  Graduation: 'Wisuda',
  Polkadots: 'Polkadot',
  Basic: 'Polos',
  All: 'Semua',
};

const STICKER_CATEGORY_LABELS: Record<string, string> = {
  'banners-text': 'Banner & Teks',
  'tall-vertical': 'Vertikal',
  'monochrome-ink': 'Monokrom',
  'pastel-cute': 'Pastel & Lucu',
  'warm-vivid': 'Hangat & Cerah',
  'cool-fresh': 'Sejuk & Segar',
  'Banners & Text': 'Banner & Teks',
  'Tall & Vertical': 'Vertikal',
  'Monochrome & Ink': 'Monokrom',
  'Pastel & Cute': 'Pastel & Lucu',
  'Warm & Vivid': 'Hangat & Cerah',
  'Cool & Fresh': 'Sejuk & Segar',
};

const FILTER_CATEGORY_LABELS: Record<string, string> = {
  all: 'Semua',
  monochrome: 'Monokrom',
  vintage: 'Vintage & Analog',
  color: 'Warna & Nuansa',
  lens: 'Lensa & Efek',
};

export function getCategoryLabel(category: string): string {
  return FRAME_CATEGORY_LABELS[category] ?? category;
}

export function getStickerCategoryLabel(idOrName: string, fallback?: string): string {
  return STICKER_CATEGORY_LABELS[idOrName] ?? STICKER_CATEGORY_LABELS[fallback ?? ''] ?? fallback ?? idOrName;
}

export function getFilterCategoryLabel(id: string, fallback?: string): string {
  return FILTER_CATEGORY_LABELS[id] ?? fallback ?? id;
}

export const id = {
  meta: {
    brand: 'CEKREKLABS',
    name: 'CekrekLabs',
    tagline: 'Abadikan Momenmu!',
    title: 'CekrekLabs — Abadikan Momenmu!',
    description:
      'CekrekLabs — Abadikan Momenmu! Photobox bertema balok LEGO. Pilih bingkai favoritmu, berpose bareng teman atau Idol, hias dengan stiker dan filter, lalu cetak & kirim foto HD serta video Live Photo MP4 langsung ke emailmu.',
    copyright: (year: number = new Date().getFullYear()) =>
      `© ${year} Chalisa Riani Putri — CekrekLabs. All rights reserved.`,
  },

  common: {
    back: 'Kembali',
    backUpper: 'KEMBALI',
    cancel: 'Batal',
    close: 'Tutup',
    reset: 'Reset',
    loading: 'Sebentar, ya...',
    delete: 'Hapus',
    undo: 'Urungkan',
    redo: 'Ulangi',
    save: 'Simpan',
    skip: 'Lewati',
    all: 'Semua',
    photos: (n: number) => `${n} Foto`,
    shots: (n: number) => `${n} Jepretan`,
    slots: (n: number) => `${n} Slot`,
    errorBoundaryTitle: 'Ups, ada balok yang terlepas!',
    reloadApp: 'Muat Ulang CekrekLabs',
    webglContextLost:
      'Tampilan 3D sempat terganggu. Beralih ke mode ringan — semua fitur Photobox tetap berjalan normal.',
    webglUnavailable:
      'WebGL 3D tidak tersedia di perangkat ini. Beralih ke mode ringan — kamera, filter, dan ekspor HD tetap berfungsi penuh.',
    soundOn: 'Suara Aktif',
    soundOff: 'Suara Mati',
    muteSoundAria: 'Matikan efek suara balok',
    enableSoundAria: 'Aktifkan efek suara balok',
  },

  navbar: {
    ariaPrimary: 'Navigasi utama',
    brand: 'CEKREKLABS',
    frames: 'BINGKAI',
    howItWorks: 'CARA PAKAI',
    howItWorksFull: 'CARA PENGGUNAAN',
    categories: 'KATEGORI',
    openCategoriesAria: 'Buka menu kategori bingkai',
    closeCategoriesAria: 'Tutup menu kategori bingkai',
    menu: 'Menu',
    toggleMenuAria: 'Buka atau tutup menu navigasi dan kategori',
    megaMenuAria: 'Menu kategori bingkai',
    mainCategories: 'Kategori Utama',
    framesCount: (n: number) => `${n} Bingkai`,
    allCount: (n: number) => `Semua (${n})`,
    subcategoriesTitle: (cat: string) => `Subkategori ${cat}`,
    subcategoriesHint: 'Pilih subkategori untuk lihat bingkai yang cocok',
    allInCategoryCount: (cat: string, n: number) => `Semua ${cat} (${n})`,
    allInCategory: (cat: string) => `Semua ${cat}`,
    homeUpper: 'BERANDA',
    allFramesUpper: 'SEMUA BINGKAI',
    categoriesAndSub: 'Kategori & Subkategori',
  },

  flowStepper: {
    aria: 'Alur photobox: 5 langkah',
    stepOf: (current: number, total: number) =>
      current === 0
        ? `Belum mulai · ${total} langkah`
        : `Langkah ${current} dari ${total}`,
    currentStep: (label: string) => `Langkah saat ini: ${label}`,
    completedStep: (label: string) => `Selesai: ${label} · ketuk untuk kembali`,
    nextStep: (label: string) => `Berikutnya: ${label}`,
    upcomingStep: (label: string) => `Belum sampai: ${label}`,
    steps: [
      { label: 'Pilih Bingkai', short: 'Bingkai' },
      { label: 'Foto Booth', short: 'Foto' },
      { label: 'Edit Foto', short: 'Edit' },
      { label: 'Kirim Foto', short: 'Kirim' },
      { label: 'Selesai', short: 'Selesai' },
    ],
  },

  home: {
    badge: 'Photobox Online · 100% Gratis & Lokal',
    heroTitle: 'Abadikan Momenmu!',
    heroDesc:
      'Pilih bingkai Photobox asli, foto otomatis pakai Filter & Idol favoritmu, hias dengan stiker lucu, lalu cetak & simpan hasil foto HD langsung dari sini.',
    startCta: 'MULAI FOTO',
    exploreFramesCta: 'LIHAT BINGKAI',
    privacyNote: 'Aman & privat di browser kamu — tanpa login, tanpa simpan foto otomatis.',
    previewFrameAria: (name: string) => `Lihat pratinjau ${name} di katalog bingkai`,
    prevFrameAria: 'Bingkai pilihan sebelumnya',
    nextFrameAria: 'Bingkai pilihan berikutnya',
    featuredStepBadge: 'Langkah 1 · Koleksi Bingkai Asli',
    featuredTitle: 'Pilihan Bingkai',
    featuredDesc: (total: number) =>
      `Klik bingkai mana saja untuk pratinjau, atau jelajahi semua ${total} template bingkai Photobox.`,
    viewAllFramesCta: (total: number) => `LIHAT SEMUA (${total})`,
    howStepEyebrow: 'Alur Simpel 3 Langkah',
    howTitle: 'Cara Penggunaan',
    pickFrameCta: 'PILIH BINGKAI',
    stepLabel: (num: string) => `Langkah ${num}`,
    steps: [
      {
        num: '01',
        title: 'Pilih Bingkai Favoritmu',
        desc: (total: number) =>
          `Pilih dari ${total} koleksi bingkai Photobox sebelum menyalakan kamera.`,
      },
      {
        num: '02',
        title: 'Pose & Jepret Otomatis',
        desc: 'Tekan tombol foto sekali — timer otomatis menjepret semua pose, bisa tambah Idol juga!',
      },
      {
        num: '03',
        title: 'Hias, Cetak & Kirim',
        desc: 'Tambahkan Filter, atur pencahayaan, tempel stiker, lalu cetak dan kirim foto HD ke emailmu.',
      },
    ],
  },

  frames: {
    breadcrumbAria: 'Navigasi kategori bingkai',
    allFrames: 'Semua Bingkai',
    titleAll: 'Pilih Bingkai',
    titleCategory: (label: string) => `Bingkai ${label}`,
    countSummary: (shown: number, total: number) => `Menampilkan ${shown} dari ${total} bingkai`,
    filtersAria: 'Filter jumlah foto dan pencarian bingkai',
    allSlots: 'Semua Slot',
    favorites: (n: number) => `Favorit (${n})`,
    searchPlaceholder: 'Cari bingkai atau tema...',
    searchAria: 'Cari bingkai',
    emptyMessage: 'Belum ada bingkai yang cocok dengan pencarianmu.',
    showAllCta: 'TAMPILKAN SEMUA',
    selectedDetailsAria: 'Detail bingkai terpilih',
    selectedAlt: (name: string) => `Bingkai terpilih: ${name}`,
    autoShotsMeta: (cat: string, count: number) => `${cat} · ${count} jepretan otomatis`,
    builtInIdolBadge: 'Sudah termasuk Idol bawaan',
    selectPromptTitle: 'Pilih Bingkai Dulu',
    selectPromptDescPrefix: 'Klik bingkai di sebelah kiri atau tekan ',
    selectPromptDescSuffix: ' di bawah.',
    randomFrameCta: 'ACAK BINGKAI',
    useThisFrameCta: 'GUNAKAN BINGKAI INI',
    useFrameShortCta: 'PAKAI BINGKAI',
    pickedBadge: 'Dipilih',
    addFavAria: (name: string) => `Simpan ${name} ke favorit`,
    removeFavAria: (name: string) => `Hapus ${name} dari favorit`,
  },

  camera: {
    requireHttps: 'Kamera butuh koneksi HTTPS atau localhost. Kamu tetap bisa unggah foto dari perangkat.',
    unsupported: 'Browser ini belum mendukung kamera. Silakan unggah foto dari perangkat.',
    disconnected: 'Koneksi kamera terputus. Nyalakan ulang kamera atau unggah foto.',
    permissionDenied: 'Izinkan akses kamera untuk mulai berfoto.',
    notFound: 'Kamera tidak terdeteksi di perangkat ini. Gunakan Unggah Foto sebagai alternatif.',
    busy: 'Kamera sedang dipakai aplikasi lain. Tutup aplikasi tersebut lalu coba lagi, atau unggah foto.',
    genericError: 'Kamera belum bisa diakses. Kamu tetap bisa unggah foto dari perangkat.',
    metadataFailed: 'Gagal memuat tampilan kamera. Coba nyalakan ulang.',
  },

  booth: {
    uploadInputAria: 'Unggah foto dari perangkat',
    liveBoothAria: 'Area kamera Photobox',
    liveVideoAria: 'Tampilan kamera langsung',
    backToEditorAria: 'Kembali ke editor foto',
    backToFramesAria: 'Kembali ke pilih bingkai',
    overlayControlsAria: 'Pengaturan kamera',
    timerAria: (sec: number) => `Timer ${sec} detik`,
    timerMenuAria: 'Pilih durasi timer',
    timerUnit: (sec: number) => `${sec} dtk`,
    timerSpeed: (sec: number) => (sec === 3 ? 'Cepat' : sec === 5 ? 'Normal' : 'Santai'),
    mirror: 'Mirror',
    mirrorOn: 'ON',
    mirrorOff: 'OFF',
    mirrorOnAria: 'Mirror aktif',
    mirrorOffAria: 'Mirror nonaktif',
    mirrorOnTitle: 'Mirror sedang aktif (klik untuk mematikan)',
    mirrorOffTitle: 'Mirror sedang mati (klik untuk mengaktifkan)',
    livePhoto: 'Live Photo',
    livePhotoOn: 'ON',
    livePhotoOff: 'OFF',
    livePhotoOnAria: 'Live Photo aktif — klik untuk menonaktifkan',
    livePhotoOffAria: 'Live Photo nonaktif — klik untuk mengaktifkan',
    livePhotoOnTitle: 'Live Photo aktif: merekam 3 detik gerakan asli (1,5 dtk sebelum & sesudah jepretan)',
    livePhotoOffTitle: 'Live Photo nonaktif: hanya mengambil foto diam HD',
    livePhotoInfoOn: 'Gerakan selama sesi direkam untuk Live Photo.',
    livePhotoInfoOff: 'Rekaman Live Photo dimatikan.',
    livePhotoDisable: 'Nonaktifkan',
    livePhotoEnable: 'Aktifkan',
    livePhotoRecording: 'Merekam Live Photo...',
    snapWithIdol: 'Foto Bareng Idol',
    startingCamera: 'Sebentar, ya... Menyalakan kamera.',
    allowCameraPrompt: 'Izinkan akses kamera untuk mulai berfoto.',
    connectingCamera: 'Sebentar, ya...',
    enableCameraCta: 'Nyalakan Kamera',
    uploadPhotos: 'Unggah Foto',
    uploadShort: 'Unggah',
    uploadTitle: 'Unggah foto dari perangkat sebagai ganti kamera',
    dismissErrorAria: 'Tutup pesan error',
    paused: 'Dijeda',
    resume: 'Lanjut',
    pause: 'Jeda',
    stop: 'Berhenti',
    resumeAria: 'Lanjutkan sesi foto',
    pauseAria: 'Jeda sesi foto',
    cancelAria: 'Batalkan sesi foto',
    resetConfirm: 'Ulangi sesi foto ini dan hapus foto yang sudah diambil?',
    photoProgress: (current: number, total: number) => `FOTO ${current} DARI ${total}`,
    retakeProgress: (slot: number, total: number) => `ULANG ${slot} DARI ${total}`,
    shutterRetakeAria: (slot: number) => `Ambil ulang foto ke-${slot}`,
    shutterStartAria: (total: number) => `Mulai sesi foto otomatis (${total} foto)`,
    shutterDisabledTitle: 'Nyalakan kamera terlebih dahulu',
    shutterRetakeTitle: (slot: number) => `Ambil ulang Foto #${slot}`,
    shutterStartTitle: (total: number) => `Mulai sesi foto otomatis (${total} jepretan)`,
    switchCameraAria: 'Ganti kamera',
    livePreviewAria: 'Pratinjau Foto',
    invalidImageFile: (name: string) => `"${name}" bukan file gambar yang valid.`,
    fileTooLarge: (name: string) => `Ukuran "${name}" melebihi batas 15 MB.`,
    decodeFailed: (name: string) => `Gagal membuka gambar "${name}".`,
    readFailed: (name: string) => `Gagal membaca file "${name}".`,
    uploadFailed: 'Gagal memuat foto yang diunggah.',
    nextSlotBadge: (slot: number) => `BERIKUTNYA #${slot}`,
    nextSlotAria: (slot: number) => `Slot jepretan berikutnya ${slot}`,
    selectSlotAria: (slot: number) => `Pilih slot foto ${slot}`,
    selectIdolSlotAria: (slot: number, total: number) => `Atur Idol untuk Foto ${slot} dari ${total}`,
    editingIdolSlot: (slot: number, total: number) => `Mengatur Idol — Foto ${slot} dari ${total}`,
    editingSlotNoIdol: (slot: number, total: number) => `Foto ${slot} dari ${total} · Tanpa Idol`,
    editingSlotDisabledIdol: (slot: number, total: number) => `Foto ${slot} dari ${total} · Idol Nonaktif`,
    clickSlotHint: 'Klik slot di pratinjau untuk atur Idol tiap foto',
    slotFrameGuideLabel: (slot: number) => `Area Foto #${slot}`,
    dropZoneAria: 'Pratinjau foto dan area lepas stiker',
    dropStickerHere: 'Lepaskan stiker di sini',
    previewFailed: 'Pratinjau foto gagal dimuat.',
  },

  idol: {
    panelTitle: 'Foto Bareng Idol',
    panelAria: 'Panel Foto Bareng Idol',
    builtInBadge: 'Idol Bawaan',
    noIdolBadge: 'Tanpa Idol',
    builtInTitle: 'Bingkai dengan Idol Bawaan',
    builtInDesc: (frameName?: string) =>
      `${frameName ? `"${frameName}"` : 'Bingkai ini'} sudah memiliki gambar Idol permanen, jadi overlay Idol tambahan otomatis dinonaktifkan agar hasilnya tetap rapi.`,
    emptyTitle: 'Belum Ada Koleksi PNG Idol',
    emptyDesc: 'Kamu tetap bisa berfoto seperti biasa! Untuk menambah Idol, masukkan file PNG transparan ke folder ',
    searchPlaceholder: 'Cari Idol atau grup...',
    searchAria: 'Cari Idol',
    chooseGroup: 'Pilih Grup',
    selectGroupOption: '-- Pilih Grup --',
    chooseMember: 'Pilih Member',
    pickGroupFirstOption: '-- Pilih Grup Dulu --',
    selectMemberOption: '-- Pilih Member --',
    posesCount: (n: number) => `${n} pose`,
    choosePose: (name: string) => `Pilih Pose (${name})`,
    slotBadge: (slot: number) => `Slot #${slot}`,
    poseModeLabel: 'Mode Pose:',
    poseModeSame: 'Pose Sama',
    poseModeSequential: 'Berurutan',
    poseModeRandom: 'Acak',
    zoom: 'Zoom',
    posX: 'Posisi X',
    posY: 'Posisi Y',
    rotation: 'Rotasi',
    opacity: 'Transparansi',
    zoomAria: 'Persentase Zoom Idol',
    zoomInputAria: 'Input angka Zoom Idol',
    posXAria: 'Posisi horizontal Idol',
    posXInputAria: 'Input angka posisi X Idol',
    posYAria: 'Posisi vertikal Idol',
    posYInputAria: 'Input angka posisi Y Idol',
    rotationAria: 'Sudut rotasi Idol',
    rotationInputAria: 'Input sudut rotasi Idol',
    opacityAria: 'Transparansi Idol',
    opacityInputAria: 'Input persentase transparansi Idol',
    left: 'Kiri',
    right: 'Kanan',
    flip: 'Balik',
    reset: 'Reset',
    removeIdol: 'Hapus Semua',
    removeFromSlot: 'Hapus dari Foto Ini',
    hideSlot: 'Sembunyikan',
    restoreSlot: 'Tampilkan Lagi',
    applyToAll: 'Terapkan ke Semua Foto',
    appliedToAll: (slot: number) => `Pengaturan Foto #${slot} diterapkan ke semua foto!`,
    enabledInSlot: (slot: number) => `Aktif di Foto #${slot}`,
    disabledInSlot: (slot: number) => `Nonaktif di Foto #${slot}`,
    toggleEnabledAria: (slot: number) => `Aktifkan atau nonaktifkan Idol di Foto #${slot}`,
    editingSlotHeader: (slot: number, total: number) => `Foto #${slot} dari ${total}`,
    slotOnlyHint: (slot: number) => `Perubahan ini hanya berlaku untuk Foto #${slot}.`,
    hiddenInSlot: (slot: number) => `Idol tidak dipakai di Foto #${slot}.`,
    noIdolHint: 'Belum ada Idol dipilih · Foto sendiri atau pilih grup & member di atas.',
    closePanelAria: 'Tutup panel Idol',
    closePanelTitle: 'Tutup panel (pilihan Idol tetap tersimpan)',
    togglePanelAria: 'Buka atau tutup panel Idol',
    overlayBoxAria: 'Kotak atur posisi, ukuran, dan rotasi Idol',
    resizeHandleAria: (corner: string) => `Ubah ukuran Idol (${corner})`,
    rotateHandleAria: 'Putar Idol',
    rotateHandleTitle: 'Seret untuk memutar Idol',
    emptyStateTitle: 'Koleksi PNG Idol Belum Tersedia',
    emptyStateDesc:
      'Masukkan aset PNG Idol berlatar transparan ke folder yang sudah disiapkan, lalu jalankan perintah sinkronisasi:',
    emptyStateCta: 'PAKAI PHOTOBOX BIASA',
  },

  editor: {
    title: 'Kreasikan Fotomu!',
    backToBoothAria: 'Kembali ke kamera Photobox',
    compare: 'Bandingkan',
    original: 'Asli',
    compareAria: 'Bandingkan sebelum dan sesudah edit',
    beforeBadge: 'Sebelum (Asli)',
    previewAria: 'Pratinjau Foto',
    toolsAria: 'Alat edit foto',
    tabsAria: 'Tab editor foto',
    tabAdjust: 'Sesuaikan',
    tabFilters: 'Filter',
    tabFrames: 'Bingkai',
    tabStickers: 'Stiker',
    tabPanelAria: (tabLabel: string) => `Panel ${tabLabel}`,
    zoomControlsAria: 'Kontrol Zoom pratinjau',
    zoomOutAria: 'Perkecil pratinjau',
    zoomOutTitle: 'Perkecil (-25%)',
    zoomInAria: 'Perbesar pratinjau',
    zoomInTitle: 'Perbesar (+25%)',
    zoomSliderAria: 'Slider Zoom pratinjau',
    fitToScreen: 'Pas Layar',
    fitToScreenTitle: 'Kembalikan Zoom ke ukuran layar (100%)',
    livePlayLabel: 'Live',
    livePauseLabel: 'Jeda',
    livePlayAria: 'Putar pratinjau Live Photo',
    livePauseAria: 'Jeda pratinjau Live Photo',
    livePlayTitle: 'Lihat gerakan asli Live Photo di dalam bingkai',
    livePauseTitle: 'Kembali ke pratinjau foto diam',
    livePlayingBadge: 'LIVE',
    editSlotLabel: 'Atur Foto:',
    cropAndOrder: 'Posisi & Urutan',
    idolTab: 'Idol',
    closeSlotControlsAria: 'Tutup pengaturan slot',
    slotFramingTitle: (slot: number) => `Posisi & Urutan Foto #${slot}`,
    moveUp: 'Naik',
    moveDown: 'Turun',
    retakeSlot: (slot: number) => `Foto Ulang #${slot}`,
    zoom: 'Zoom',
    panX: 'Geser X',
    panY: 'Geser Y',
    idolSlotTitle: (slot: number) => `Overlay Idol · Slot #${slot}`,
    groupOption: '-- Grup --',
    memberOption: '-- Member --',
    chooseGroupReviewAria: 'Pilih grup Idol di editor',
    chooseMemberReviewAria: 'Pilih member Idol di editor',
    printPhotoCta: 'CETAK FOTO',
    preparingPrintCta: 'SEBENTAR, YA...',
    preparePrintError: 'Gagal menyiapkan foto untuk dicetak. Silakan coba lagi.',
    encodePngError: 'Gagal memproses file PNG HD.',
    printServiceUnavailable: 'Printer sedang tidak terhubung. Silakan hubungi petugas.',
    // Adjust Tab
    adjust: {
      applyAll: 'Semua Foto',
      selectedPhoto: (slot: number) => `Foto #${slot}`,
      showingOriginal: 'Tampilan Asli',
      beforeAfter: 'Sebelum / Sesudah',
      resetAria: 'Reset penyesuaian',
      undoAria: 'Urungkan penyesuaian',
      redoAria: 'Ulangi penyesuaian',
      basicTitle: 'Penyesuaian Dasar',
      detailTitle: 'Detail & Tekstur',
      doubleClickResetTitle: 'Klik ganda untuk kembalikan ke 0',
      brightness: 'Kecerahan',
      exposure: 'Eksposur',
      contrast: 'Kontras',
      saturation: 'Saturasi',
      highlights: 'Sorotan',
      shadows: 'Bayangan',
      temperature: 'Suhu Warna',
      sharpness: 'Ketajaman',
      noiseReduction: 'Haluskan Noise',
      noiseHint: 'Tetap jaga ketajaman tepi',
      filmGrain: 'Grain Film',
    },
    // Filters Tab
    filters: {
      allPhotos: 'Semua Foto',
      selectedPhoto: (slot: number) => `Foto #${slot}`,
      searchPlaceholder: 'Cari 74 Filter...',
      searchAria: 'Cari Filter',
      clearSearchAria: 'Hapus pencarian Filter',
      intensity: 'Intensitas',
      intensityAria: 'Intensitas Filter',
      noMatch: (q: string) => `Tidak ada Filter yang cocok dengan "${q}".`,
      showAll: 'Tampilkan Semua',
      gridAria: 'Daftar Filter',
      previewAlt: (name: string) => `Pratinjau Filter ${name}`,
    },
    // Frames Tab
    framesTab: {
      allFramesCount: (n: number) => `Semua Bingkai (${n})`,
      compatibleCount: (slots: number, n: number) => `Cocok ${slots} Foto (${n})`,
      keepsEditsNote: 'Foto, Filter, penyesuaian & stiker tetap tersimpan',
      onlyCompatible: (slots: number) => `Hanya Bingkai ${slots} Foto`,
      showOtherSlots: 'Lihat Jumlah Foto Lain',
      allCount: (n: number) => `Semua (${n})`,
      mismatchAria: 'Konfirmasi jumlah foto berbeda',
      mismatchTitle: (name: string, slots: number) =>
        `Jumlah Foto Berbeda: ${name} (${slots} foto)`,
      mismatchMoreDesc: (cur: number, target: number) =>
        `Saat ini kamu punya ${cur} foto, sedangkan bingkai ini butuh ${target} foto. Foto tidak akan diduplikat otomatis — kamu bisa ambil ${target - cur} foto tambahan di kamera.`,
      mismatchFewerDesc: (cur: number, target: number) =>
        `Saat ini kamu punya ${cur} foto, sedangkan bingkai ini hanya muat ${target} foto. Jika lanjut, ${target} foto pertamamu akan dipakai (tetap bisa di-Urungkan kapan saja).`,
      switchAndShoot: (extra: number) => `Ganti & Foto +${extra}`,
      keepFirstPhotos: (count: number) => `Pakai ${count} Foto Pertama`,
    },
    // Stickers Tab
    stickers: {
      title: 'Koleksi Stiker',
      countBadge: (formattedCount: string) => `${formattedCount} Stiker`,
      uploadPng: 'Unggah PNG',
      loadingBtn: 'Sebentar, ya...',
      uploadInputAria: 'Unggah stiker PNG atau WebP milikmu',
      searchPlaceholder: 'Cari stiker (lucu, pastel, monokrom, banner...)',
      searchAria: 'Cari stiker',
      clearSearchAria: 'Hapus pencarian stiker',
      allStickers: (n: number) => `Semua Stiker (${n})`,
      favorites: (n: number) => `Favorit (${n})`,
      recent: (n: number) => `Terakhir Dipakai (${n})`,
      legoBricks: 'Balok LEGO',
      allInCategory: (name: string) => `Semua ${name}`,
      gridAria: 'Daftar pratinjau stiker',
      loadingLibrary: 'Sebentar, ya... Memuat koleksi stiker.',
      emptyFavorites: 'Belum ada stiker favorit. Klik ikon hati di stiker untuk menyimpannya di sini.',
      emptyRecent: 'Belum ada stiker yang dipakai. Klik atau seret stiker ke fotomu!',
      emptySearch: 'Tidak ada stiker yang cocok dengan pencarianmu.',
      showAll: 'Tampilkan Semua Stiker',
      addStickerAria: (sub: string) => `Tambah stiker ${sub}`,
      addStickerTitle: 'Klik untuk menambah atau seret ke pratinjau foto',
      favAddAria: 'Simpan stiker ke favorit',
      favRemoveAria: 'Hapus stiker dari favorit',
      loadMore: (left: number) => `Muat Lebih Banyak (sisa ${left})`,
      activeLayers: (n: number) => `Stiker Terpasang (${n})`,
      dragHint: 'Geser, ubah ukuran dari sudut, atau putar langsung di pratinjau',
      zoom: 'Zoom',
      opacity: 'Transparansi',
      positionX: 'Posisi X',
      positionY: 'Posisi Y',
      rotate: 'Putar',
      zoomAria: 'Persentase Zoom stiker',
      zoomSliderAria: 'Slider Zoom stiker',
      opacityAria: 'Persentase transparansi stiker',
      opacitySliderAria: 'Slider transparansi stiker',
      posXAria: 'Persentase posisi X stiker',
      posXSliderAria: 'Slider posisi X stiker',
      posYAria: 'Persentase posisi Y stiker',
      posYSliderAria: 'Slider posisi Y stiker',
      rotateAria: 'Derajat putaran stiker',
      rotateSliderAria: 'Slider putaran stiker',
      flip: 'Balik',
      duplicate: 'Duplikat',
      forward: 'Maju',
      backward: 'Mundur',
      front: 'Paling Depan',
      back: 'Paling Belakang',
      delete: 'Hapus',
      addedCustom: (n: number) => `${n} stiker kustom berhasil ditambahkan!`,
      failedCustom: 'Gagal memuat gambar stiker.',
      addedCatalog: 'Stiker ditambahkan! Geser, ubah ukuran, atau putar langsung di pratinjau.',
      dropEmpty: 'Tidak ada gambar terdeteksi. Coba klik stiker atau unggah file PNG/WebP.',
      placedCount: (n: number) => `${n} stiker berhasil dipasang di fotomu!`,
      dropFailed: 'Gagal memasang stiker yang dilepaskan.',
      pastedStatus: (name: string) => `Stiker "${name}" berhasil ditempel ke fotomu!`,
      pasteFailed: 'Gagal menempelkan stiker.',
      editStickerAria: (name: string) => `Edit stiker ${name}`,
      rotateHandleAria: 'Putar stiker',
      rotateHandleTitle: 'Seret untuk memutar stiker',
      deleteHandleAria: (name: string) => `Hapus stiker ${name}`,
      deleteHandleTitle: 'Hapus stiker (Delete / Backspace)',
      resizeHandleAria: (corner: string) => `Ubah ukuran stiker (${corner})`,
      resizeHandleTitle: 'Seret untuk mengubah ukuran stiker',
      builtin: {
        'brick-red': 'Balok Merah',
        'brick-yellow': 'Balok Kuning',
        'brick-blue': 'Balok Biru',
        'brick-green': 'Balok Hijau',
        star: 'Bintang',
        heart: 'Hati',
        sparkle: 'Kilau',
      },
      loader: {
        decodeFailed: (name: string) => `Gagal membuka gambar stiker "${name}".`,
        unsupportedFile: (name: string) => `"${name}" bukan file gambar yang didukung.`,
        tooLarge: (name: string) => `Ukuran "${name}" melebihi batas stiker 10 MB.`,
        invalidImage: (name: string) => `"${name}" bukan file gambar yang valid.`,
        readFailed: (name: string) => `Gagal membaca "${name}".`,
        manifestFailed: 'Gagal memuat koleksi stiker. Silakan coba lagi.',
      },
    },
  },

  printStatus: {
    prefix: 'Cetak',
    completedLabel: 'Selesai',
    completedDetail: 'Foto selesai dicetak di Epson L3110',
    printingLabel: 'Mencetak',
    printingDetail: 'Sedang mencetak foto 4R...',
    queuedLabel: 'Antre',
    queuedDetail: 'Menunggu antrean printer...',
    preparingLabel: 'Menyiapkan',
    preparingDetail: 'Sebentar, ya... Menyiapkan cetak foto.',
    errorLabel: 'Kendala',
    errorDetail: 'Printer sedang tidak terhubung. Silakan hubungi petugas.',
    unknownLabel: 'Diproses',
    unknownDetail: 'Silakan cek baki printer (status cetak belum terkonfirmasi)',
    readyLabel: 'Siap',
    readyDetail: 'Siap mencetak',
    operatorRetry: 'Ulangi (Petugas)',
    staffPinLabel: 'PIN Petugas:',
    staffPinAria: 'PIN Petugas',
    retrying: 'Mengulang...',
    confirmRetry: 'Cetak Ulang',
    retryFailed: 'Cetak ulang gagal. Periksa PIN petugas dan status printer.',
  },

  sendPhoto: {
    badge: 'Gratis Foto HD, Foto Asli & Video MP4',
    title: 'Bawa Pulang Kenanganmu!',
    subtitle:
      'Masukkan emailmu untuk mendapatkan foto final HD dengan bingkai, video Live Photo HD MP4 (bingkai & raw), serta semua foto asli — dikirim selagi fotomu dicetak.',
    previewAlt: (frameName: string) => `Hasil akhir foto strip ${frameName}`,
    emailLabel: 'Alamat Email',
    emailPlaceholder: 'nama@gmail.com',
    emailAria: 'Alamat email',
    invalidEmail: 'Masukkan alamat email yang valid (contoh: nama@gmail.com).',
    sendingStatus: (email: string) => `Sebentar, ya... Mengirim fotomu ke ${email}`,
    sendingWithVideoStatus: (email: string) =>
      `Sebentar, ya... Menyiapkan Video Live Photo HD (MP4) & mengirim ke ${email}`,
    liveVideoPreparing: 'Menyiapkan Video Live Photo HD MP4 (bingkai & raw) di latar belakang...',
    liveVideoReady: 'Video Live Photo HD MP4 (bingkai & raw) siap dikirim bersama fotomu!',
    liveVideoFailed: 'Video Live Photo belum dapat dibuat — foto HD & foto asli tetap dikirim.',
    sentStatus: (email: string) => `Fotomu berhasil dikirim ke ${email}! Cek kotak masuk emailmu, ya.`,
    spamNotice: 'Belum menemukan fotomu? Coba cek folder Spam.',
    failedStatus: (reason?: string | null) =>
      reason ? `Fotomu belum berhasil dikirim. ${reason}` : 'Fotomu belum berhasil dikirim. Silakan coba lagi.',
    unconfirmedSmtp: 'Silakan coba lagi beberapa saat.',
    sendCta: 'KIRIM FOTOKU',
    sendingCta: 'MENGIRIM...',
    sentCta: 'TERKIRIM!',
    retryCta: 'COBA KIRIM LAGI',
    privacyNote: 'Emailmu hanya digunakan sekali untuk mengirim foto sesi ini.',
    skip: 'Lewati',
  },

  thankYou: {
    title: 'Terima Kasih!',
    printDone: 'Jangan lupa ambil hasil cetak fotomu, ya!',
    printActivePrinting:
      'Fotomu sedang dicetak di Epson L3110. Tunggu sebentar di dekat baki printer, ya.',
    printActiveQueued:
      'Fotomu sudah masuk antrean printer. Tunggu sebentar selagi proses cetak berjalan.',
    printError:
      'Printer sedang tidak terhubung. Silakan hubungi petugas untuk bantuan cetak fotomu.',
    printUnknown:
      'Perintah cetak sudah dikirim ke printer. Silakan cek baki printer untuk mengambil fotomu.',
    emailSentTitle: (email: string) =>
      `Fotomu berhasil dikirim ke ${email}! Cek kotak masuk emailmu, ya.`,
    spamNotice: 'Belum menemukan fotomu? Coba cek folder Spam.',
    autoReturn: (sec: number) => `Kembali ke beranda dalam ${sec} detik...`,
    backHomeCta: 'KEMBALI KE BERANDA',
  },

  // Legacy routes kept clean in Indonesian in case accessed directly
  legacy: {
    printStep: 'Langkah 4 dari 4 · Printer 3D',
    printReadyTitle: 'Foto Stripmu Sudah Siap!',
    printingTitle: 'Sedang Mencetak Kenanganmu...',
    printReadyDesc: 'Baru keluar dari printer dalam resolusi HD asli.',
    printingProgress: (w: number, h: number, pct: number) =>
      `Menyusun foto ${w}×${h}px (${pct}%)`,
    skipAnimation: 'LEWATI ANIMASI',
    viewDownload: 'LIHAT & UNDUH HASIL',
    resultBadge: 'Siap Disimpan',
    resultTitle: 'Kenanganmu Sudah Jadi!',
    resultDesc: 'Unduh dalam resolusi asli bingkai. Fotomu tetap aman di perangkat ini.',
    downloadPngHd: 'UNDUH PNG HD',
    downloadJpg: 'UNDUH JPG',
    exporting: 'SEBENTAR, YA...',
    sharePhoto: 'BAGIKAN FOTO',
    printPhoto: 'Cetak Foto',
    backToEditor: 'Kembali ke Editor',
    newSession: 'Mulai Sesi Baru',
    backToHome: 'Kembali ke Beranda',
    leaveWithoutDownload: 'Kamu belum mengunduh fotomu. Yakin mau keluar dan mengakhiri sesi ini?',
    savedPng: (w: number, h: number) => `PNG HD tersimpan (${w}×${h}px).`,
    savedJpg: (w: number, h: number) => `JPG HD tersimpan (${w}×${h}px).`,
    downloadFailed: 'Gagal mengunduh. Silakan klik kanan pada foto lalu pilih Simpan Gambar.',
    jpgFailed: 'Gagal membuat file JPG. Coba gunakan Unduh PNG HD.',
    sharedSuccess: 'Berhasil dibagikan!',
    shareFallback: 'Browser tidak mendukung fitur bagikan langsung — file PNG HD sudah diunduh.',
    shareCancelled: 'Berbagi dibatalkan. Gunakan tombol Unduh PNG HD.',
    localExportCaption: 'PNG Transparan · Resolusi HD Asli · 100% Lokal',
    idolLocalCaption: 'Komposit Idol virtual · Diproses lokal di browser kamu.',
  },
} as const;

/**
 * Translates raw backend API errors into friendly Bahasa Indonesia customer messages.
 */
export function translateCustomerError(raw?: string | null, context: 'print' | 'email' = 'email'): string {
  const msg = String(raw || '').trim();
  if (!msg) {
    return context === 'print'
      ? id.printStatus.errorDetail
      : 'Fotomu belum berhasil dikirim. Silakan coba lagi.';
  }
  if (/printer.*not connected|offline|stopped|spooler|unavailable/i.test(msg)) {
    return 'Printer sedang tidak terhubung. Silakan hubungi petugas.';
  }
  if (/invalid operator pin|operator retry rejected/i.test(msg)) {
    return 'PIN petugas tidak sesuai.';
  }
  if (/cannot retry print job/i.test(msg)) {
    return 'Cetak ulang hanya bisa dilakukan jika proses cetak mengalami kendala.';
  }
  if (/valid email/i.test(msg)) {
    return id.sendPhoto.invalidEmail;
  }
  if (/too many emails|rate limit|just sent/i.test(msg)) {
    return 'Pengiriman terlalu cepat. Tunggu sebentar lalu coba lagi, ya.';
  }
  if (/unauthorized|session not found|expired|no longer available/i.test(msg)) {
    return 'Sesi foto sudah berakhir. Silakan mulai sesi baru.';
  }
  if (
    /smtp|authentication|connect|timeout|failed to send|rejected|did not confirm|email service returned|failed to fetch|networkerror/i.test(
      msg,
    )
  ) {
    return context === 'print'
      ? id.printStatus.errorDetail
      : 'Fotomu belum berhasil dikirim. Silakan coba lagi.';
  }
  if (/print service returned/i.test(msg)) {
    return id.printStatus.errorDetail;
  }
  return msg;
}
