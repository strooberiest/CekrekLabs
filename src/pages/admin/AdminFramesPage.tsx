import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  Check,
  Edit3,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  adminApi,
  type AdminCustomFrame,
  type AdminFrameSlot,
  type AdminUser,
} from '../../features/admin/adminApi';

const DEFAULT_FRAME_CATEGORIES = [
  'Aesthetic',
  'Basic',
  'Campus',
  'Character',
  'Graduation',
  'Polkadots',
  'Lainnya',
] as const;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file.'));
    reader.readAsDataURL(file);
  });
}

export const AdminFramesPage: React.FC = () => {
  const { user } = useOutletContext<{ user: AdminUser }>();
  const isSuperAdmin = user.role === 'SUPER_ADMIN';

  const [frames, setFrames] = useState<AdminCustomFrame[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [uploading, setUploading] = useState(false);
  const [uploadCategory, setUploadCategory] = useState<string>('Lainnya');
  const [savingCategoryId, setSavingCategoryId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  // Visual Frame Slot Editor state
  const [editingFrame, setEditingFrame] = useState<AdminCustomFrame | null>(null);
  const [selectedSlotId, setSelectedSlotId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const canvasBoxRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    slotId: string;
    mode: 'move' | 'resize';
    startX: number;
    startY: number;
    orig: AdminFrameSlot;
  } | null>(null);

  const loadFrames = useCallback(async () => {
    try {
      const res = await adminApi.listFrames();
      setFrames(res.frames);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat bingkai.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFrames();
  }, [loadFrames]);

  const handleFilesUpload = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !isSuperAdmin) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(fileList)) {
        const dataUrl = await readFileAsDataUrl(file);
        const cleanName = file.name.replace(/\.png$/i, '');
        await adminApi.createFrame({
          name: cleanName,
          category: uploadCategory,
          filename: file.name,
          imageDataUrl: dataUrl,
          printSizePreset: '4x6',
          dpi: 300,
        });
      }
      await loadFrames();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal upload bingkai PNG.');
    } finally {
      setUploading(false);
    }
  };

  const handleCategoryChange = async (frame: AdminCustomFrame, category: string) => {
    if (!isSuperAdmin || !category || category === frame.category) return;
    setSavingCategoryId(frame.id);
    setError(null);
    try {
      await adminApi.updateFrame(frame.id, { category });
      await loadFrames();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengubah kategori bingkai.');
    } finally {
      setSavingCategoryId(null);
    }
  };

  const handleSaveEditor = async () => {
    if (!editingFrame) return;
    setSaving(true);
    setError(null);
    try {
      await adminApi.updateFrame(editingFrame.id, {
        name: editingFrame.name,
        category: editingFrame.category,
        printSizePreset: editingFrame.printSizePreset,
        dpi: editingFrame.dpi,
        slots: editingFrame.slots,
        sortOrder: editingFrame.sortOrder,
        isActive: editingFrame.isActive,
        isFeatured: editingFrame.isFeatured,
      });
      await loadFrames();
      setEditingFrame(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal menyimpan slot bingkai.');
    } finally {
      setSaving(false);
    }
  };

  const updateSelectedSlot = (patch: Partial<AdminFrameSlot>) => {
    if (!editingFrame || !selectedSlotId) return;
    setEditingFrame({
      ...editingFrame,
      slots: editingFrame.slots.map((s) => (s.id === selectedSlotId ? { ...s, ...patch } : s)),
    });
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragStateRef.current;
    const box = canvasBoxRef.current;
    if (!drag || !box || !editingFrame) return;
    const rect = box.getBoundingClientRect();
    const dx = (e.clientX - drag.startX) / rect.width;
    const dy = (e.clientY - drag.startY) / rect.height;

    setEditingFrame({
      ...editingFrame,
      slots: editingFrame.slots.map((s) => {
        if (s.id !== drag.slotId) return s;
        if (drag.mode === 'move') {
          return {
            ...s,
            x: Math.max(0, Math.min(1 - s.width, Number((drag.orig.x + dx).toFixed(4)))),
            y: Math.max(0, Math.min(1 - s.height, Number((drag.orig.y + dy).toFixed(4)))),
          };
        }
        return {
          ...s,
          width: Math.max(0.05, Math.min(1 - s.x, Number((drag.orig.width + dx).toFixed(4)))),
          height: Math.max(0.05, Math.min(1 - s.y, Number((drag.orig.height + dy).toFixed(4)))),
        };
      }),
    });
  };

  const editableCategories = Array.from(
    new Set([...DEFAULT_FRAME_CATEGORIES, ...frames.map((frame) => frame.category).filter(Boolean)]),
  ).sort((a, b) => a.localeCompare(b, 'id'));
  const categories = ['ALL', ...editableCategories];
  const filtered = frames.filter((f) => {
    if (categoryFilter !== 'ALL' && f.category !== categoryFilter) return false;
    if (search.trim() && !f.name.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const selectedSlot = editingFrame?.slots.find((s) => s.id === selectedSlotId) || null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-black text-[#0B2540]">
            Manajemen Bingkai & Visual Slot Editor
          </h1>
          <p className="text-xs text-slate-500">
            Upload bingkai PNG transparan (300 DPI), atur posisi slot secara visual, dan publikasikan otomatis ke photobox
          </p>
        </div>
      </div>

      {error && (
        <div className="border border-red-300 bg-red-50 px-4 py-2.5 text-xs font-bold text-red-700">
          {error}
        </div>
      )}

      {/* Drag & Drop Multi-Upload Zone */}
      {isSuperAdmin && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            void handleFilesUpload(e.dataTransfer.files);
          }}
          className={`flex flex-col items-center justify-center border-2 border-dashed p-6 text-center transition ${
            dragActive
              ? 'border-[#F4C521] bg-amber-50'
              : 'border-slate-300 bg-white hover:border-[#0B2540]'
          }`}
        >
          <Upload className="h-7 w-7 text-[#0B2540]" />
          <p className="mt-2 text-sm font-bold text-[#0B2540]">
            {uploading
              ? 'Mengunggah & memvalidasi PNG transparan...'
              : 'Tarik & lepas file PNG transparan di sini (bisa banyak sekaligus)'}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            Format PNG asli 300 DPI · Transparansi dipertahankan penuh
          </p>
          <div className="mt-3 flex flex-wrap items-end justify-center gap-2">
            <label className="text-left text-[11px] font-bold text-slate-600">
              Kategori frame yang di-upload
              <select
                value={uploadCategory}
                onChange={(e) => setUploadCategory(e.target.value)}
                className="mt-1 block border border-slate-300 bg-white px-3 py-2 text-xs text-[#0B2540]"
              >
                {editableCategories.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </label>
            <label className="cursor-pointer bg-[#F4C521] px-4 py-2 text-xs font-black text-[#0B2540] hover:bg-[#FFD233]">
              Pilih File PNG
              <input
                type="file"
                accept="image/png"
                multiple
                className="hidden"
                onChange={(e) => void handleFilesUpload(e.target.files)}
              />
            </label>
          </div>
        </div>
      )}

      {/* Search & Category Filter */}
      <div className="flex flex-wrap items-center gap-2.5 border border-slate-200 bg-white p-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama bingkai..."
            className="w-full border border-slate-300 py-1.5 pl-8 pr-3 text-xs"
          />
        </div>
        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          className="border border-slate-300 px-3 py-1.5 text-xs font-semibold"
        >
          {categories.map((cat) => (
            <option key={cat} value={cat}>
              {cat === 'ALL' ? 'Semua Kategori' : cat}
            </option>
          ))}
        </select>
      </div>

      {/* Frames Grid */}
      {loading ? (
        <p className="text-xs text-slate-500">Memuat bingkai kustom...</p>
      ) : filtered.length === 0 ? (
        <div className="border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
          Belum ada bingkai kustom yang diunggah. Bingkai bawaan CekrekLabs tetap aktif di photobox.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {filtered.map((f) => (
            <div key={f.id} className="flex flex-col border border-slate-200 bg-white shadow-sm">
              <div className="relative flex h-52 items-center justify-center bg-slate-100 p-3">
                <img
                  src={f.publicUrl}
                  alt={f.name}
                  className="max-h-full max-w-full object-contain"
                />
                {f.isFeatured && (
                  <span className="absolute left-2 top-2 inline-flex items-center gap-1 bg-[#F4C521] px-2 py-0.5 text-[10px] font-black text-[#0B2540]">
                    <Star className="h-3 w-3" /> Unggulan
                  </span>
                )}
                <span
                  className={`absolute right-2 top-2 px-2 py-0.5 text-[10px] font-bold ${
                    f.isActive ? 'bg-emerald-600 text-white' : 'bg-slate-400 text-white'
                  }`}
                >
                  {f.isActive ? 'Aktif' : 'Nonaktif'}
                </span>
              </div>
              <div className="flex flex-1 flex-col p-3">
                <div className="font-bold text-sm text-[#0B2540]">{f.name}</div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {f.category} · {f.slots.length} slot · {f.printSizePreset} ({f.dpi} DPI)
                </div>
                {isSuperAdmin && (
                  <label className="mt-2 text-[10px] font-bold uppercase tracking-wide text-slate-500">
                    Masuk kategori
                    <select
                      value={f.category}
                      disabled={savingCategoryId === f.id}
                      onChange={(e) => void handleCategoryChange(f, e.target.value)}
                      className="mt-1 w-full border border-slate-300 bg-white px-2 py-1.5 text-xs font-semibold normal-case tracking-normal text-[#0B2540] disabled:opacity-60"
                    >
                      {editableCategories.map((category) => (
                        <option key={category} value={category}>
                          {category}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                <span className="mt-1 inline-block text-[10px] font-bold text-slate-500">
                  {f.origin === 'managed' ? 'Katalog bawaan · terkelola' : 'Asset terkelola'}
                </span>
                {isSuperAdmin && (
                  <div className="mt-3 flex gap-1.5 pt-2 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingFrame(structuredClone(f));
                        setSelectedSlotId(f.slots[0]?.id || null);
                      }}
                      className="flex flex-1 items-center justify-center gap-1 bg-[#0B2540] py-1.5 text-[11px] font-bold text-white hover:bg-[#143961]"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>Edit Slot</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        if (!window.confirm(`Hapus bingkai "${f.name}"?`)) return;
                        await adminApi.deleteFrame(f.id);
                        await loadFrames();
                      }}
                      className="bg-red-50 px-2.5 py-1.5 text-red-700 hover:bg-red-100"
                      aria-label="Hapus bingkai"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Visual Frame Slot Editor Modal */}
      {editingFrame && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onPointerUp={() => {
            dragStateRef.current = null;
          }}
        >
          <div className="flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 bg-[#0B2540] px-5 py-3 text-white">
              <div className="font-display text-sm font-black">
                Visual Frame Slot Editor — {editingFrame.name}
              </div>
              <button
                type="button"
                onClick={() => setEditingFrame(null)}
                className="p-1 hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="grid flex-1 grid-cols-1 gap-4 overflow-y-auto p-5 lg:grid-cols-12">
              {/* Interactive Visual Canvas */}
              <div className="flex flex-col items-center justify-center bg-slate-100 p-4 lg:col-span-7">
                <div
                  ref={canvasBoxRef}
                  onPointerMove={handlePointerMove}
                  className="relative select-none bg-white shadow-lg"
                  style={{
                    width: '320px',
                    aspectRatio: `${editingFrame.width || 1200} / ${editingFrame.height || 1800}`,
                  }}
                >
                  {/* Photo slots (rendered under or over PNG frame) */}
                  {editingFrame.slots.map((slot) => {
                    const isSelected = slot.id === selectedSlotId;
                    return (
                      <div
                        key={slot.id}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          setSelectedSlotId(slot.id);
                          dragStateRef.current = {
                            slotId: slot.id,
                            mode: 'move',
                            startX: e.clientX,
                            startY: e.clientY,
                            orig: { ...slot },
                          };
                        }}
                        style={{
                          left: `${slot.x * 100}%`,
                          top: `${slot.y * 100}%`,
                          width: `${slot.width * 100}%`,
                          height: `${slot.height * 100}%`,
                          transform: `rotate(${slot.rotation || 0}deg)`,
                          zIndex: slot.layer === 'over' ? 30 : 10,
                          borderRadius:
                            slot.maskShape === 'circle'
                              ? '9999px'
                              : slot.maskShape === 'rounded'
                                ? '12px'
                                : '0px',
                        }}
                        className={`absolute cursor-move overflow-hidden border-2 ${
                          isSelected ? 'border-[#F4C521] ring-2 ring-[#0B2540]' : 'border-sky-500/80'
                        }`}
                      >
                        <img
                          src="/assets/example.png"
                          alt={`Preview slot ${slot.order}`}
                          className={`h-full w-full pointer-events-none ${
                            slot.cropMode === 'contain' ? 'object-contain' : 'object-cover'
                          }`}
                        />
                        <span className="absolute left-1 top-1 bg-[#0B2540]/85 px-1.5 py-0.5 text-[10px] font-black text-[#F4C521]">
                          #{slot.order}
                        </span>
                        {/* Resize Handle */}
                        <div
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            setSelectedSlotId(slot.id);
                            dragStateRef.current = {
                              slotId: slot.id,
                              mode: 'resize',
                              startX: e.clientX,
                              startY: e.clientY,
                              orig: { ...slot },
                            };
                          }}
                          className="absolute bottom-0 right-0 h-3.5 w-3.5 cursor-nwse-resize bg-[#F4C521]"
                        />
                      </div>
                    );
                  })}

                  {/* Frame PNG Overlay */}
                  <img
                    src={editingFrame.publicUrl}
                    alt={editingFrame.name}
                    className="pointer-events-none relative z-20 h-full w-full object-fill"
                  />
                </div>
                <p className="mt-2 text-[11px] text-slate-500">
                  Geser kotak slot untuk memindahkan · Tarik sudut kuning kanan-bawah untuk mengubah ukuran
                </p>
              </div>

              {/* Metadata & Slot Inspector */}
              <div className="space-y-4 lg:col-span-5">
                <div className="grid grid-cols-2 gap-2.5 text-xs">
                  <div className="col-span-2">
                    <label className="font-bold text-slate-600">Nama Bingkai</label>
                    <input
                      type="text"
                      value={editingFrame.name}
                      onChange={(e) => setEditingFrame({ ...editingFrame, name: e.target.value })}
                      className="mt-1 w-full border border-slate-300 px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600">Kategori</label>
                    <input
                      type="text"
                      list="frame-category-options"
                      value={editingFrame.category}
                      onChange={(e) =>
                        setEditingFrame({ ...editingFrame, category: e.target.value })
                      }
                      className="mt-1 w-full border border-slate-300 px-2.5 py-1.5"
                    />
                    <datalist id="frame-category-options">
                      {editableCategories.map((category) => (
                        <option key={category} value={category} />
                      ))}
                    </datalist>
                  </div>
                  <div>
                    <label className="font-bold text-slate-600">Preset Ukuran</label>
                    <select
                      value={editingFrame.printSizePreset}
                      onChange={(e) =>
                        setEditingFrame({
                          ...editingFrame,
                          printSizePreset: e.target.value as '2x6' | '4x6' | 'custom',
                        })
                      }
                      className="mt-1 w-full border border-slate-300 px-2 py-1.5"
                    >
                      <option value="2x6">2×6 inch (Strip)</option>
                      <option value="4x6">4×6 inch (4R)</option>
                      <option value="custom">Custom</option>
                    </select>
                  </div>
                  <div>
                    <label className="font-bold text-slate-600">DPI Cetak</label>
                    <input
                      type="number"
                      value={editingFrame.dpi}
                      onChange={(e) =>
                        setEditingFrame({ ...editingFrame, dpi: Number(e.target.value) || 300 })
                      }
                      className="mt-1 w-full border border-slate-300 px-2.5 py-1.5"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-600">Urutan Tampil</label>
                    <input
                      type="number"
                      value={editingFrame.sortOrder}
                      onChange={(e) =>
                        setEditingFrame({ ...editingFrame, sortOrder: Number(e.target.value) || 0 })
                      }
                      className="mt-1 w-full border border-slate-300 px-2.5 py-1.5"
                    />
                  </div>
                  <label className="flex items-center gap-2 font-bold text-slate-700">
                    <input
                      type="checkbox"
                      checked={editingFrame.isActive}
                      onChange={(e) =>
                        setEditingFrame({ ...editingFrame, isActive: e.target.checked })
                      }
                    />
                    Aktif di Photobox
                  </label>
                  <label className="flex items-center gap-2 font-bold text-slate-700">
                    <input
                      type="checkbox"
                      checked={editingFrame.isFeatured}
                      onChange={(e) =>
                        setEditingFrame({ ...editingFrame, isFeatured: e.target.checked })
                      }
                    />
                    Frame Unggulan
                  </label>
                </div>

                {/* Slot List + Add */}
                <div className="border-t border-slate-200 pt-3">
                  <div className="mb-2 flex items-center justify-between">
                    <span className="text-xs font-extrabold uppercase text-[#0B2540]">
                      Daftar Slot Foto ({editingFrame.slots.length})
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const nextOrder = editingFrame.slots.length + 1;
                        const newSlot: AdminFrameSlot = {
                          id: `slot-${Date.now()}`,
                          order: nextOrder,
                          x: 0.1,
                          y: 0.1,
                          width: 0.8,
                          height: 0.25,
                          rotation: 0,
                          cropMode: 'cover',
                          maskShape: 'rect',
                          layer: 'under',
                        };
                        setEditingFrame({
                          ...editingFrame,
                          slots: [...editingFrame.slots, newSlot],
                        });
                        setSelectedSlotId(newSlot.id);
                      }}
                      className="inline-flex items-center gap-1 bg-[#F4C521] px-2.5 py-1 text-[11px] font-black text-[#0B2540]"
                    >
                      <Plus className="h-3 w-3" /> Tambah Slot
                    </button>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {editingFrame.slots.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setSelectedSlotId(s.id)}
                        className={`px-2.5 py-1 text-xs font-bold ${
                          s.id === selectedSlotId
                            ? 'bg-[#0B2540] text-[#F4C521]'
                            : 'bg-slate-100 text-slate-700'
                        }`}
                      >
                        Slot #{s.order}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Selected Slot Fine Controls */}
                {selectedSlot && (
                  <div className="space-y-2.5 border border-slate-200 bg-slate-50 p-3 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-black text-[#0B2540]">Properti Slot #{selectedSlot.order}</span>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingFrame({
                            ...editingFrame,
                            slots: editingFrame.slots.filter((s) => s.id !== selectedSlot.id),
                          });
                          setSelectedSlotId(null);
                        }}
                        className="text-[11px] font-bold text-red-600 hover:underline"
                      >
                        Hapus Slot
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      <label>
                        X (0–1)
                        <input
                          type="number"
                          step="0.01"
                          value={selectedSlot.x}
                          onChange={(e) => updateSelectedSlot({ x: Number(e.target.value) })}
                          className="mt-0.5 w-full border bg-white px-2 py-1 font-mono"
                        />
                      </label>
                      <label>
                        Y (0–1)
                        <input
                          type="number"
                          step="0.01"
                          value={selectedSlot.y}
                          onChange={(e) => updateSelectedSlot({ y: Number(e.target.value) })}
                          className="mt-0.5 w-full border bg-white px-2 py-1 font-mono"
                        />
                      </label>
                      <label>
                        Lebar (0–1)
                        <input
                          type="number"
                          step="0.01"
                          value={selectedSlot.width}
                          onChange={(e) => updateSelectedSlot({ width: Number(e.target.value) })}
                          className="mt-0.5 w-full border bg-white px-2 py-1 font-mono"
                        />
                      </label>
                      <label>
                        Tinggi (0–1)
                        <input
                          type="number"
                          step="0.01"
                          value={selectedSlot.height}
                          onChange={(e) => updateSelectedSlot({ height: Number(e.target.value) })}
                          className="mt-0.5 w-full border bg-white px-2 py-1 font-mono"
                        />
                      </label>
                      <label>
                        Rotasi (°)
                        <input
                          type="number"
                          value={selectedSlot.rotation}
                          onChange={(e) => updateSelectedSlot({ rotation: Number(e.target.value) })}
                          className="mt-0.5 w-full border bg-white px-2 py-1 font-mono"
                        />
                      </label>
                      <label>
                        Urutan Jepretan
                        <input
                          type="number"
                          min={1}
                          value={selectedSlot.order}
                          onChange={(e) => updateSelectedSlot({ order: Number(e.target.value) || 1 })}
                          className="mt-0.5 w-full border bg-white px-2 py-1 font-mono"
                        />
                      </label>
                      <label>
                        Crop
                        <select
                          value={selectedSlot.cropMode}
                          onChange={(e) =>
                            updateSelectedSlot({ cropMode: e.target.value as 'cover' | 'contain' })
                          }
                          className="mt-0.5 w-full border bg-white px-2 py-1"
                        >
                          <option value="cover">Cover (Penuh)</option>
                          <option value="contain">Contain</option>
                        </select>
                      </label>
                      <label>
                        Mask Bentuk
                        <select
                          value={selectedSlot.maskShape}
                          onChange={(e) =>
                            updateSelectedSlot({
                              maskShape: e.target.value as 'rect' | 'rounded' | 'circle',
                            })
                          }
                          className="mt-0.5 w-full border bg-white px-2 py-1"
                        >
                          <option value="rect">Persegi</option>
                          <option value="rounded">Rounded</option>
                          <option value="circle">Lingkaran</option>
                        </select>
                      </label>
                    </div>
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setEditingFrame(null)}
                    className="bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveEditor()}
                    className="inline-flex items-center gap-1.5 border-b-4 border-[#B88E00] bg-[#F4C521] px-5 py-2 text-xs font-black text-[#0B2540]"
                  >
                    <Check className="h-4 w-4" />
                    <span>{saving ? 'Menyimpan...' : 'Simpan & Publikasikan'}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
