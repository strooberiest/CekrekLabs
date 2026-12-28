import React, { useCallback, useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Trash2, Upload } from 'lucide-react';
import {
  adminApi,
  type AdminIdol,
  type AdminSticker,
  type AdminUser,
} from '../../features/admin/adminApi';
import {
  planBulkIdolUploads,
  planSingleIdolUpload,
} from '../../features/admin/adminIdolUploadPlan';

function readDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Gagal membaca file.'));
    reader.readAsDataURL(file);
  });
}

export const AdminStickersPage: React.FC = () => {
  const { user } = useOutletContext<{ user: AdminUser }>();
  const isSuperAdmin = user.role === 'SUPER_ADMIN';
  const [stickers, setStickers] = useState<AdminSticker[]>([]);
  const [category, setCategory] = useState('Umum');
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);

  const load = useCallback(async () => {
    const res = await adminApi.listStickers();
    setStickers(res.stickers);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleUpload = async (files: FileList | null) => {
    if (!files || !files.length || !isSuperAdmin) return;
    setUploading(true);
    setError(null);
    try {
      for (const file of Array.from(files)) {
        const dataUrl = await readDataUrl(file);
        await adminApi.createSticker({
          name: file.name.replace(/\.(png|webp)$/i, ''),
          category: category.trim() || 'Umum',
          filename: file.name,
          imageDataUrl: dataUrl,
          defaultScale: 0.22,
        });
      }
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal upload stiker.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-black text-[#0B2540]">Manajemen Stiker</h1>
        <p className="text-xs text-slate-500">
          Upload stiker PNG atau WebP transparan — langsung tersedia di editor pelanggan setelah dipublikasikan
        </p>
      </div>

      {error && <div className="bg-red-50 px-4 py-2 text-xs font-bold text-red-700">{error}</div>}

      {isSuperAdmin && (
        <div className="flex flex-wrap items-end gap-3 border border-slate-200 bg-white p-4 shadow-sm">
          <div>
            <label className="block text-xs font-bold text-slate-600">Kategori Stiker</label>
            <input
              type="text"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="mt-1 border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 bg-[#F4C521] px-4 py-2 text-xs font-black text-[#0B2540]">
            <Upload className="h-3.5 w-3.5" />
            <span>{uploading ? 'Mengunggah...' : 'Upload Stiker (PNG/WebP)'}</span>
            <input
              type="file"
              accept="image/png,image/webp"
              multiple
              className="hidden"
              onChange={(e) => void handleUpload(e.target.files)}
            />
          </label>
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {stickers.map((s) => (
          <div key={s.id} className="border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex h-28 items-center justify-center bg-slate-100 p-2">
              <img src={s.publicUrl} alt={s.name} className="max-h-full max-w-full object-contain" />
            </div>
            <div className="mt-2 truncate text-xs font-bold text-[#0B2540]">{s.name}</div>
            <div className="text-[11px] text-slate-500">
              {s.category} · Skala {Math.round(s.defaultScale * 100)}%
            </div>
            {s.origin === 'managed' && <div className="mt-1 text-[10px] font-bold text-slate-500">Katalog bawaan · terkelola</div>}
            {isSuperAdmin && (
              <div className="mt-2 flex gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    await adminApi.updateSticker(s.id, { isActive: !s.isActive });
                    await load();
                  }}
                  className="flex-1 bg-slate-100 py-1 text-[11px] font-bold hover:bg-slate-200"
                >
                  {s.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!window.confirm(`Hapus stiker "${s.name}"?`)) return;
                    await adminApi.deleteSticker(s.id);
                    await load();
                  }}
                  className="bg-red-50 px-2 py-1 text-red-700 hover:bg-red-100"
                  aria-label="Hapus stiker"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};

export const AdminIdolsPage: React.FC = () => {
  const { user } = useOutletContext<{ user: AdminUser }>();
  const isSuperAdmin = user.role === 'SUPER_ADMIN';
  const [idols, setIdols] = useState<AdminIdol[]>([]);
  const [groupName, setGroupName] = useState('K-Pop');
  const [idolName, setIdolName] = useState('');
  const [poseNumber, setPoseNumber] = useState(1);
  const [defaultScale, setDefaultScale] = useState(0.72);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await adminApi.listIdols();
    setIdols(res.idols);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleUpload = async (files: File[], mode: 'single' | 'bulk') => {
    if (!files.length || !isSuperAdmin) return;
    setUploading(true);
    setError(null);
    setUploadProgress(null);
    try {
      const plan = mode === 'bulk'
        ? planBulkIdolUploads(files, idolName)
        : [planSingleIdolUpload(files[0], idolName, poseNumber)];
      for (const [index, item] of plan.entries()) {
        setUploadProgress(`Mengunggah ${index + 1}/${plan.length}: ${item.name}`);
        const dataUrl = await readDataUrl(item.file);
        await adminApi.createIdol({
          name: item.name,
          groupName: groupName.trim() || 'K-Pop',
          filename: item.file.name,
          imageDataUrl: dataUrl,
          defaultScale,
          defaultX: 0.5,
          defaultY: 0.55,
        });
      }
      setUploadProgress(`${plan.length} pose berhasil diunggah.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal upload foto idol PNG.');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-black text-[#0B2540]">Manajemen Idol Overlay</h1>
        <p className="text-xs text-slate-500">
          Upload satu pose atau banyak pose PNG transparan sekaligus — semua pose dengan nama member yang sama menjadi satu paket
        </p>
      </div>

      {error && <div className="bg-red-50 px-4 py-2 text-xs font-bold text-red-700">{error}</div>}

      {isSuperAdmin && (
        <div className="flex flex-wrap items-end gap-3 border border-slate-200 bg-white p-4 shadow-sm">
          <div>
            <label className="block text-xs font-bold text-slate-600">Nama Member</label>
            <input
              type="text"
              value={idolName}
              onChange={(e) => setIdolName(e.target.value)}
              placeholder="Contoh: Karina"
              className="mt-1 border border-slate-300 px-3 py-1.5 text-xs"
            />
            <div className="mt-1 max-w-56 text-[10px] leading-tight text-slate-500">
              Untuk upload banyak member sekaligus, kosongkan lalu beri nama file seperti “Karina Pose 1.png”.
            </div>
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600">Grup / Tema</label>
            <input
              type="text"
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              className="mt-1 border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600">Nomor Pose (upload satu)</label>
            <input
              type="number"
              min="1"
              step="1"
              value={poseNumber}
              onChange={(e) => setPoseNumber(Math.max(1, Math.floor(Number(e.target.value)) || 1))}
              className="mt-1 w-24 border border-slate-300 px-2 py-1.5 font-mono text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600">Skala Default</label>
            <input
              type="number"
              step="0.05"
              min="0.2"
              max="1.4"
              value={defaultScale}
              onChange={(e) => setDefaultScale(Number(e.target.value) || 0.72)}
              className="mt-1 w-24 border border-slate-300 px-2 py-1.5 font-mono text-xs"
            />
          </div>
          <label className={`inline-flex items-center gap-1.5 bg-[#F4C521] px-4 py-2 text-xs font-black text-[#0B2540] ${uploading ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
            <Upload className="h-3.5 w-3.5" />
            <span>Upload 1 Pose</span>
            <input
              type="file"
              accept="image/png"
              disabled={uploading}
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                e.currentTarget.value = '';
                void handleUpload(files, 'single');
              }}
            />
          </label>
          <label className={`inline-flex items-center gap-1.5 bg-[#0B2540] px-4 py-2 text-xs font-black text-white ${uploading ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}>
            <Upload className="h-3.5 w-3.5" />
            <span>Upload Banyak Pose</span>
            <input
              type="file"
              accept="image/png"
              multiple
              disabled={uploading}
              className="hidden"
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                e.currentTarget.value = '';
                void handleUpload(files, 'bulk');
              }}
            />
          </label>
        </div>
      )}

      {uploadProgress && (
        <div className="border border-blue-100 bg-blue-50 px-4 py-2 text-xs font-bold text-blue-800">
          {uploadProgress}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {idols.map((idl) => (
          <div key={idl.id} className="border border-slate-200 bg-white p-3 shadow-sm">
            <div className="flex h-36 items-center justify-center bg-slate-100 p-2">
              <img src={idl.publicUrl} alt={idl.name} className="max-h-full max-w-full object-contain" />
            </div>
            <div className="mt-2 truncate text-xs font-bold text-[#0B2540]">{idl.name}</div>
            <div className="text-[11px] text-slate-500">
              {idl.groupName} · Skala {Math.round(idl.defaultScale * 100)}%
            </div>
            {idl.origin === 'managed' && <div className="mt-1 text-[10px] font-bold text-slate-500">Katalog bawaan · terkelola</div>}
            {isSuperAdmin && (
              <div className="mt-2 flex gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    await adminApi.updateIdol(idl.id, { isActive: !idl.isActive });
                    await load();
                  }}
                  className="flex-1 bg-slate-100 py-1 text-[11px] font-bold hover:bg-slate-200"
                >
                  {idl.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    if (!window.confirm(`Hapus idol "${idl.name}"?`)) return;
                    await adminApi.deleteIdol(idl.id);
                    await load();
                  }}
                  className="bg-red-50 px-2 py-1 text-red-700 hover:bg-red-100"
                  aria-label="Hapus idol"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
