import React, { useCallback, useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Search, Sliders, Star, Upload } from 'lucide-react';
import {
  adminApi,
  type AdminFilterOverride,
  type AdminUser,
} from '../../features/admin/adminApi';
import { DEFAULT_FEATURED_FILTER_IDS, FILTER_REGISTRY } from '../../features/filters/registry';

export const AdminFiltersPage: React.FC = () => {
  const { user } = useOutletContext<{ user: AdminUser }>();
  const isSuperAdmin = user.role === 'SUPER_ADMIN';

  const [overrides, setOverrides] = useState<Map<string, AdminFilterOverride>>(new Map());
  const [search, setSearch] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);
  const [lutName, setLutName] = useState('');
  const [lutCategory, setLutCategory] = useState('Custom LUT');
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await adminApi.listFilters();
    setOverrides(new Map(res.overrides.map((o) => [o.filterId, o])));
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const mergedFilters = FILTER_REGISTRY.map((f, idx) => {
    const ov = overrides.get(f.id);
    const defaultFeatIdx = DEFAULT_FEATURED_FILTER_IDS.indexOf(f.id);
    return {
      filterId: f.id,
      name: ov?.name || f.name,
      category: ov?.category || f.category,
      defaultIntensity: ov?.defaultIntensity ?? f.defaultIntensity ?? 1,
      sortOrder: ov?.sortOrder ?? idx,
      isActive: ov ? ov.isActive : true,
      isFeatured: ov ? Boolean(ov.isFeatured) : defaultFeatIdx >= 0,
      featuredOrder: ov ? Number(ov.featuredOrder || 0) : defaultFeatIdx >= 0 ? defaultFeatIdx + 1 : 0,
      lutUrl: ov?.lutUrl || null,
      isCustom: false,
    };
  });

  const handleToggleFeatured = async (item: (typeof mergedFilters)[number]) => {
    if (!isSuperAdmin) return;
    setSavingId(item.filterId);
    try {
      const nextFeatured = !item.isFeatured;
      await adminApi.upsertFilter({
        filterId: item.filterId,
        name: item.name,
        category: item.category,
        defaultIntensity: item.defaultIntensity,
        sortOrder: item.sortOrder,
        isActive: item.isActive,
        isFeatured: nextFeatured,
        featuredOrder: nextFeatured ? item.featuredOrder || 1 : 0,
      });
      await load();
    } finally {
      setSavingId(null);
    }
  };

  const handleFeaturedOrderChange = async (item: (typeof mergedFilters)[number], order: number) => {
    if (!isSuperAdmin) return;
    setSavingId(item.filterId);
    try {
      await adminApi.upsertFilter({
        filterId: item.filterId,
        name: item.name,
        category: item.category,
        defaultIntensity: item.defaultIntensity,
        sortOrder: item.sortOrder,
        isActive: item.isActive,
        isFeatured: true,
        featuredOrder: Math.max(1, order),
      });
      await load();
    } finally {
      setSavingId(null);
    }
  };

  const filtered = mergedFilters.filter(
    (f) =>
      !search.trim() ||
      f.name.toLowerCase().includes(search.toLowerCase()) ||
      f.category.toLowerCase().includes(search.toLowerCase()),
  );

  const handleToggle = async (item: (typeof mergedFilters)[number]) => {
    if (!isSuperAdmin) return;
    setSavingId(item.filterId);
    try {
      await adminApi.upsertFilter({
        filterId: item.filterId,
        name: item.name,
        category: item.category,
        defaultIntensity: item.defaultIntensity,
        sortOrder: item.sortOrder,
        isActive: !item.isActive,
        isFeatured: item.isFeatured,
        featuredOrder: item.featuredOrder,
      });
      await load();
    } finally {
      setSavingId(null);
    }
  };

  const handleLutUpload = async (file: File | null) => {
    if (!file || !isSuperAdmin) return;
    const text = await file.text();
    try {
      await adminApi.upsertFilter({
        name: lutName.trim() || file.name.replace(/\.cube$/i, ''),
        category: lutCategory.trim() || 'Custom LUT',
        lutFilename: file.name,
        lutContent: text,
        isCustom: true,
        isActive: true,
      });
      setNotice(`Filter LUT "${file.name}" berhasil diunggah.`);
      setLutName('');
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'Gagal upload LUT .cube.');
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="font-display text-2xl font-black text-[#0B2540]">
          Manajemen Filter ({FILTER_REGISTRY.length} Filter Bawaan)
        </h1>
        <p className="text-xs text-slate-500">
          Paket Basic tidak mendapatkan filter · Paket Premium mendapatkan seluruh filter aktif secara konsisten
        </p>
      </div>

      {notice && (
        <div className="border border-blue-200 bg-blue-50 px-4 py-2 text-xs font-bold text-blue-900">
          {notice}
        </div>
      )}

      {isSuperAdmin && (
        <div className="flex flex-wrap items-end gap-3 border border-slate-200 bg-white p-4 shadow-sm">
          <div>
            <label className="block text-xs font-bold text-slate-600">Nama Filter LUT Baru</label>
            <input
              type="text"
              value={lutName}
              onChange={(e) => setLutName(e.target.value)}
              placeholder="Contoh: Warm Film LUT"
              className="mt-1 border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>
          <div>
            <label className="block text-xs font-bold text-slate-600">Kategori</label>
            <input
              type="text"
              value={lutCategory}
              onChange={(e) => setLutCategory(e.target.value)}
              className="mt-1 border border-slate-300 px-3 py-1.5 text-xs"
            />
          </div>
          <label className="inline-flex cursor-pointer items-center gap-1.5 bg-[#F4C521] px-4 py-2 text-xs font-black text-[#0B2540]">
            <Upload className="h-3.5 w-3.5" />
            <span>Upload LUT (.cube)</span>
            <input
              type="file"
              accept=".cube"
              className="hidden"
              onChange={(e) => void handleLutUpload(e.target.files?.[0] || null)}
            />
          </label>
        </div>
      )}

      <div className="relative max-w-sm">
        <Search className="pointer-events-none absolute left-2.5 top-2.5 h-4 w-4 text-slate-400" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari dari 74 filter..."
          className="w-full border border-slate-300 bg-white py-1.5 pl-8 pr-3 text-xs"
        />
      </div>

      <div className="overflow-x-auto border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2">#</th>
              <th className="px-3 py-2">Nama Filter</th>
              <th className="px-3 py-2">Kategori</th>
              <th className="px-3 py-2">Intensitas Default</th>
              <th className="px-3 py-2">Filter Unggulan</th>
              <th className="px-3 py-2">Status</th>
              {isSuperAdmin && <th className="px-3 py-2">Aksi</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {filtered.map((item, idx) => (
              <tr key={item.filterId} className="hover:bg-slate-50">
                <td className="px-3 py-2 font-mono text-slate-400">{idx + 1}</td>
                <td className="px-3 py-2 font-bold text-[#0B2540]">
                  <span className="inline-flex items-center gap-1.5">
                    <Sliders className="h-3.5 w-3.5 text-slate-400" />
                    {item.name}
                  </span>
                </td>
                <td className="px-3 py-2 text-slate-600">{item.category}</td>
                <td className="px-3 py-2 font-mono">{Math.round(item.defaultIntensity * 100)}%</td>
                <td className="px-3 py-2">
                  <div className="flex items-center gap-1.5">
                    {isSuperAdmin ? (
                      <>
                        <button
                          type="button"
                          disabled={savingId === item.filterId}
                          onClick={() => void handleToggleFeatured(item)}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-black uppercase ${
                            item.isFeatured
                              ? 'bg-[#F4C521] text-[#0B2540]'
                              : 'bg-slate-100 text-slate-500 hover:bg-slate-200'
                          }`}
                        >
                          <Star className="h-3 w-3" />
                          {item.isFeatured ? 'Unggulan' : 'Biasa'}
                        </button>
                        {item.isFeatured && (
                          <input
                            type="number"
                            min={1}
                            max={20}
                            aria-label={`Urutan unggulan ${item.name}`}
                            defaultValue={item.featuredOrder || 1}
                            onBlur={(e) =>
                              void handleFeaturedOrderChange(item, Number(e.target.value) || 1)
                            }
                            className="w-12 border border-slate-300 px-1 py-0.5 font-mono text-[11px]"
                          />
                        )}
                      </>
                    ) : item.isFeatured ? (
                      <span className="bg-[#F4C521] px-2 py-0.5 text-[10px] font-black text-[#0B2540]">
                        POPULER #{item.featuredOrder}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </div>
                </td>
                <td className="px-3 py-2">
                  <span
                    className={`px-2 py-0.5 text-[10px] font-bold uppercase ${
                      item.isActive
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {item.isActive ? 'Aktif' : 'Nonaktif'}
                  </span>
                </td>
                {isSuperAdmin && (
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      disabled={savingId === item.filterId}
                      onClick={() => void handleToggle(item)}
                      className="bg-[#0B2540] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#143961]"
                    >
                      {item.isActive ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
};
