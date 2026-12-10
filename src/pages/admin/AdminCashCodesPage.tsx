import React, { useCallback, useEffect, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  AlertTriangle,
  Banknote,
  Check,
  Clock,
  Copy,
  Plus,
  RefreshCw,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import {
  adminApi,
  formatIdr,
  type AdminUser,
  type CashCodeRecord,
} from '../../features/admin/adminApi';

export const AdminCashCodesPage: React.FC = () => {
  const { user } = useOutletContext<{ user: AdminUser }>();
  const [codes, setCodes] = useState<CashCodeRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [pkgFilter, setPkgFilter] = useState('');
  const [hideInactive, setHideInactive] = useState(false);

  // Generator modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedPkg, setSelectedPkg] = useState<'BASIC' | 'PREMIUM' | 'OVERTIME' | 'FILTER_UPGRADE' | 'FREE'>('BASIC');
  const [targetSessionId, setTargetSessionId] = useState('');
  const [freeReason, setFreeReason] = useState('');
  const [confirmStep, setConfirmStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  // Latest generated code spotlight
  const [latestCode, setLatestCode] = useState<CashCodeRecord | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const loadCodes = useCallback(async () => {
    try {
      const res = await adminApi.listCashCodes({
        status: statusFilter || undefined,
        packageId: pkgFilter || undefined,
      });
      setCodes(res.codes);
      if (latestCode) {
        const refreshed = res.codes.find((c) => c.id === latestCode.id);
        if (refreshed) setLatestCode(refreshed);
      }
    } finally {
      setLoading(false);
    }
  }, [latestCode, pkgFilter, statusFilter]);

  useEffect(() => {
    void loadCodes();
    const poll = window.setInterval(() => void loadCodes(), 5000);
    const tick = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      window.clearInterval(poll);
      window.clearInterval(tick);
    };
  }, [loadCodes]);

  const handleGenerate = async () => {
    setSubmitting(true);
    setModalError(null);
    try {
      const res = await adminApi.createCashCode({
        packageId: selectedPkg,
        targetSessionId:
          selectedPkg === 'OVERTIME' || selectedPkg === 'FILTER_UPGRADE'
            ? targetSessionId.trim()
            : null,
        reason: selectedPkg === 'FREE' ? freeReason.trim() : null,
      });
      setLatestCode(res.codeRecord);
      setModalOpen(false);
      setConfirmStep(false);
      setTargetSessionId('');
      setFreeReason('');
      await loadCodes();
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Gagal membuat kode pembayaran.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCopy = async (code: string, id: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // ignore clipboard error
    }
  };

  const handleCancel = async (id: string) => {
    if (!window.confirm('Batalkan kode pembayaran yang belum digunakan ini?')) return;
    await adminApi.cancelCashCode(id);
    await loadCodes();
  };

  const handleReplace = async (id: string) => {
    if (
      !window.confirm(
        'Terbitkan kode pengganti 6 digit baru untuk transaksi tunai ini? Pendapatan tidak akan dicatat dua kali.',
      )
    ) {
      return;
    }
    const res = await adminApi.replaceCashCode(id);
    setLatestCode(res.codeRecord);
    await loadCodes();
  };

  const formatCountdown = (expiresAt: number) => {
    const rem = Math.max(0, Math.floor((expiresAt - nowMs) / 1000));
    const mm = String(Math.floor(rem / 60)).padStart(2, '0');
    const ss = String(rem % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  };

  const displayedCodes = hideInactive ? codes.filter((c) => c.status === 'ACTIVE') : codes;

  return (
    <div className="space-y-6">
      {/* Header + Big Primary CTA */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-black text-[#0B2540]">Kode Pembayaran CASH</h1>
          <p className="text-xs text-slate-500">
            Buat kode unik 6 digit sekali pakai (berlaku 10 menit) untuk pembayaran tunai tanpa API Fintar
          </p>
        </div>
        <button
          type="button"
          data-testid="open-cash-code-modal"
          onClick={() => {
            setModalOpen(true);
            setConfirmStep(false);
            setModalError(null);
          }}
          className="inline-flex items-center gap-2 border-b-4 border-[#B88E00] bg-[#F4C521] px-5 py-3 font-display text-sm font-black uppercase tracking-wider text-[#0B2540] shadow hover:bg-[#FFD233] active:translate-y-0.5"
        >
          <Plus className="h-5 w-5" />
          <span>Buat Kode Pembayaran</span>
        </button>
      </div>

      {/* Latest Generated Code Spotlight */}
      {latestCode && (
        <div className="border-2 border-[#F4C521] bg-[#0B2540] p-5 text-white shadow-lg">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-[#F4C521]">
                <Banknote className="h-4 w-4" />
                <span>
                  Kode {latestCode.packageId} · {formatIdr(latestCode.amount)}
                </span>
                <span className="bg-white/15 px-2 py-0.5 text-[10px] text-white">
                  {latestCode.status}
                </span>
              </div>
              <div
                data-testid="generated-cash-code"
                className="mt-2 font-mono text-5xl font-black tracking-[0.2em] text-[#F4C521]"
              >
                {latestCode.code || latestCode.codeMasked}
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-4 text-xs text-slate-300">
                <span>Dibuat: {new Date(latestCode.createdAt).toLocaleTimeString('id-ID')}</span>
                {latestCode.status === 'ACTIVE' && (
                  <span className="inline-flex items-center gap-1 font-mono font-bold text-[#F4C521]">
                    <Clock className="h-3.5 w-3.5" />
                    Berlaku {formatCountdown(latestCode.expiresAt)}
                  </span>
                )}
                <span>Tx: {latestCode.transactionId}</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              {latestCode.code && latestCode.status === 'ACTIVE' && (
                <button
                  type="button"
                  onClick={() => void handleCopy(latestCode.code!, latestCode.id)}
                  className="inline-flex items-center gap-1.5 bg-[#F4C521] px-4 py-2.5 text-xs font-black text-[#0B2540]"
                >
                  {copiedId === latestCode.id ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
                  <span>{copiedId === latestCode.id ? 'Tersalin' : 'Salin Kode'}</span>
                </button>
              )}
              {latestCode.status === 'ACTIVE' && (
                <button
                  type="button"
                  onClick={() => void handleCancel(latestCode.id)}
                  className="inline-flex items-center gap-1.5 bg-red-600 px-4 py-2.5 text-xs font-bold text-white hover:bg-red-700"
                >
                  <XCircle className="h-4 w-4" />
                  <span>Batalkan</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-3 border border-slate-200 bg-white p-3.5 shadow-sm">
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
        >
          <option value="">Semua Status</option>
          <option value="ACTIVE">ACTIVE</option>
          <option value="USED">USED</option>
          <option value="EXPIRED">EXPIRED</option>
          <option value="CANCELLED">CANCELLED</option>
        </select>
        <select
          value={pkgFilter}
          onChange={(e) => setPkgFilter(e.target.value)}
          className="border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
        >
          <option value="">Semua Paket</option>
          <option value="BASIC">BASIC (Rp27.000)</option>
          <option value="PREMIUM">PREMIUM (Rp30.000)</option>
          <option value="OVERTIME">OVERTIME (Rp5.000)</option>
          <option value="FILTER_UPGRADE">UNLOCK FILTER (Rp5.000)</option>
          <option value="FREE">FREE (Rp0)</option>
        </select>
        <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
          <input
            type="checkbox"
            checked={hideInactive}
            onChange={(e) => setHideInactive(e.target.checked)}
          />
          Sembunyikan kode tidak aktif
        </label>
        <button
          type="button"
          onClick={() => void loadCodes()}
          className="ml-auto inline-flex items-center gap-1 bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-200"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Segarkan</span>
        </button>
      </div>

      {/* Management Table */}
      <div className="overflow-x-auto border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2.5">Kode</th>
              <th className="px-3 py-2.5">Paket</th>
              <th className="px-3 py-2.5">Nominal</th>
              <th className="px-3 py-2.5">Petugas</th>
              <th className="px-3 py-2.5">Dibuat</th>
              <th className="px-3 py-2.5">Kedaluwarsa</th>
              <th className="px-3 py-2.5">Digunakan</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">ID Transaksi / Sesi</th>
              <th className="px-3 py-2.5">Aksi</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                  Memuat daftar kode CASH...
                </td>
              </tr>
            ) : displayedCodes.length === 0 ? (
              <tr>
                <td colSpan={10} className="px-4 py-8 text-center text-slate-400">
                  Belum ada kode pembayaran CASH.
                </td>
              </tr>
            ) : (
              displayedCodes.map((c) => (
                <tr key={c.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2.5 font-mono text-sm font-black text-[#0B2540]">
                    {c.status === 'ACTIVE' && c.code ? c.code : c.codeMasked}
                  </td>
                  <td className="px-3 py-2.5 font-bold">{c.packageId}</td>
                  <td className="px-3 py-2.5 font-mono font-bold">{formatIdr(c.amount)}</td>
                  <td className="px-3 py-2.5">{c.createdByName}</td>
                  <td className="px-3 py-2.5 text-slate-500">
                    {new Date(c.createdAt).toLocaleString('id-ID')}
                  </td>
                  <td className="px-3 py-2.5 font-mono text-slate-600">
                    {c.status === 'ACTIVE' ? formatCountdown(c.expiresAt) : new Date(c.expiresAt).toLocaleTimeString('id-ID')}
                  </td>
                  <td className="px-3 py-2.5 text-slate-500">
                    {c.usedAt ? new Date(c.usedAt).toLocaleTimeString('id-ID') : '—'}
                  </td>
                  <td className="px-3 py-2.5">
                    <span
                      className={`inline-block px-2 py-0.5 text-[10px] font-black uppercase ${
                        c.status === 'ACTIVE'
                          ? 'bg-emerald-100 text-emerald-800'
                          : c.status === 'USED'
                            ? 'bg-blue-100 text-blue-800'
                            : c.status === 'EXPIRED'
                              ? 'bg-amber-100 text-amber-800'
                              : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {c.status}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500">
                    <div>{c.transactionId}</div>
                    {c.boothSessionId && <div className="text-[#0B2540]">{c.boothSessionId}</div>}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex flex-wrap gap-1">
                      {c.status === 'ACTIVE' && c.code && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleCopy(c.code!, c.id)}
                            className="bg-slate-100 px-2 py-1 text-[11px] font-bold hover:bg-slate-200"
                          >
                            {copiedId === c.id ? 'Disalin' : 'Salin'}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleCancel(c.id)}
                            className="bg-red-50 px-2 py-1 text-[11px] font-bold text-red-700 hover:bg-red-100"
                          >
                            Batal
                          </button>
                        </>
                      )}
                      {(c.status === 'EXPIRED' || c.status === 'CANCELLED') && (
                        <button
                          type="button"
                          onClick={() => void handleReplace(c.id)}
                          className="inline-flex items-center gap-1 bg-amber-100 px-2 py-1 text-[11px] font-bold text-amber-900 hover:bg-amber-200"
                        >
                          <RotateCcw className="h-3 w-3" />
                          <span>Ganti Kode</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Create Cash Code Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md border-t-4 border-[#F4C521] bg-white p-6 shadow-2xl">
            <h2 className="font-display text-lg font-black text-[#0B2540]">
              {confirmStep ? 'Konfirmasi Penerimaan Tunai' : 'Pilih Paket Kode CASH'}
            </h2>

            {modalError && (
              <div className="mt-3 flex items-center gap-2 bg-red-50 px-3 py-2 text-xs font-bold text-red-700">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{modalError}</span>
              </div>
            )}

            {!confirmStep ? (
              <div className="mt-4 space-y-3">
                <div className="grid grid-cols-1 gap-2">
                  {(
                    [
                      { id: 'BASIC', label: 'Tanpa Filter', price: 'Rp27.000' },
                      { id: 'PREMIUM', label: 'Dengan Filter (74 Filter)', price: 'Rp30.000' },
                      { id: 'FILTER_UPGRADE', label: 'Unlock Filter (Upgrade Basic)', price: 'Rp5.000' },
                      { id: 'OVERTIME', label: 'Overtime (Tambahan Waktu)', price: 'Rp5.000' },
                      ...(user.role === 'SUPER_ADMIN'
                        ? [{ id: 'FREE' as const, label: 'Sesi Gratis / Testing', price: 'Rp0' }]
                        : []),
                    ] as Array<{ id: 'BASIC' | 'PREMIUM' | 'OVERTIME' | 'FILTER_UPGRADE' | 'FREE'; label: string; price: string }>
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSelectedPkg(opt.id)}
                      className={`flex items-center justify-between border-2 px-4 py-3 text-left transition ${
                        selectedPkg === opt.id
                          ? 'border-[#0B2540] bg-[#FEF9E7]'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <span className="text-sm font-bold text-[#0B2540]">{opt.label}</span>
                      <span className="font-mono text-sm font-black text-[#0B2540]">
                        {opt.price}
                      </span>
                    </button>
                  ))}
                </div>

                {(selectedPkg === 'OVERTIME' || selectedPkg === 'FILTER_UPGRADE') && (
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-600">
                      ID Sesi Photobox Aktif
                    </label>
                    <input
                      type="text"
                      value={targetSessionId}
                      onChange={(e) => setTargetSessionId(e.target.value)}
                      placeholder="bp-xxxx-xxxxxx"
                      className="w-full border border-slate-300 px-3 py-2 font-mono text-xs"
                    />
                  </div>
                )}

                {selectedPkg === 'FREE' && (
                  <div>
                    <label className="mb-1 block text-xs font-bold text-slate-600">
                      Alasan Sesi Gratis (wajib)
                    </label>
                    <input
                      type="text"
                      value={freeReason}
                      onChange={(e) => setFreeReason(e.target.value)}
                      placeholder="Contoh: Testing kamera / promo VIP"
                      className="w-full border border-slate-300 px-3 py-2 text-xs"
                    />
                  </div>
                )}

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setModalOpen(false)}
                    className="bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmStep(true)}
                    className="bg-[#0B2540] px-4 py-2 text-xs font-bold text-white"
                  >
                    Lanjutkan
                  </button>
                </div>
              </div>
            ) : (
              <div className="mt-4 space-y-4">
                <div className="border-l-4 border-[#F4C521] bg-amber-50 p-3.5 text-xs font-semibold text-amber-950">
                  {selectedPkg === 'FREE'
                    ? `Konfirmasi pembuatan kode Sesi Gratis (Rp0). Alasan: "${freeReason || '-'}". Tidak akan dicatat sebagai pendapatan.`
                    : 'Pastikan uang tunai sudah diterima sebelum membuat kode pembayaran.'}
                </div>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmStep(false)}
                    className="bg-slate-100 px-4 py-2 text-xs font-bold text-slate-700"
                  >
                    Kembali
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    data-testid="confirm-generate-cash-code"
                    onClick={() => void handleGenerate()}
                    className="border-b-4 border-[#B88E00] bg-[#F4C521] px-4 py-2 text-xs font-black text-[#0B2540]"
                  >
                    {submitting ? 'Membuat Kode...' : 'Ya, Buat Kode 6 Digit'}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
