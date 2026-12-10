import React, { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, RefreshCw } from 'lucide-react';
import {
  adminApi,
  formatIdr,
  type UnifiedTransaction,
} from '../../features/admin/adminApi';

export const AdminTransactionsPage: React.FC = () => {
  const [rows, setRows] = useState<UnifiedTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [mode, setMode] = useState('all');
  const [method, setMethod] = useState('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await adminApi.listTransactions({
        mode,
        method,
        from: dateFrom || undefined,
        to: dateTo || undefined,
      });
      setRows(res.transactions);
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, method, mode]);

  useEffect(() => {
    void load();
  }, [load]);

  const buildExportUrl = (format: 'csv' | 'xlsx') => {
    const qs = new URLSearchParams({ format, mode, method });
    if (dateFrom) qs.set('from', dateFrom);
    if (dateTo) qs.set('to', dateTo);
    return `/api/admin/transactions/export?${qs.toString()}`;
  };

  const totalRevenue = rows
    .filter((r) => r.countsAsRevenue && (r.status === 'PAID' || r.status === 'CASH_RECEIVED'))
    .reduce((sum, r) => sum + r.amount, 0);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-black text-[#0B2540]">Manajemen Transaksi</h1>
          <p className="text-xs text-slate-500">
            Seluruh transaksi QRIS Fintar, Tunai (CASH), Overtime, Sesi Gratis, dan Pembebasan Overtime
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a
            href={buildExportUrl('csv')}
            className="inline-flex items-center gap-1.5 bg-[#0B2540] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#143961]"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Export CSV</span>
          </a>
          <a
            href={buildExportUrl('xlsx')}
            className="inline-flex items-center gap-1.5 border-b-2 border-[#B88E00] bg-[#F4C521] px-3.5 py-2 text-xs font-black text-[#0B2540] hover:bg-[#FFD233]"
          >
            <FileSpreadsheet className="h-3.5 w-3.5" />
            <span>Export XLSX</span>
          </a>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-wrap items-center gap-2.5 border border-slate-200 bg-white p-3.5 shadow-sm">
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value)}
          className="border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
        >
          <option value="all">Semua Mode (Live & Sandbox)</option>
          <option value="live">Live Only</option>
          <option value="test">Sandbox Only</option>
        </select>
        <select
          value={method}
          onChange={(e) => setMethod(e.target.value)}
          className="border border-slate-300 px-2.5 py-1.5 text-xs font-semibold"
        >
          <option value="all">Semua Metode</option>
          <option value="QRIS">QRIS Fintar</option>
          <option value="CASH">CASH (Tunai)</option>
          <option value="OVERTIME_QRIS">Overtime QRIS</option>
          <option value="OVERTIME_CASH">Overtime CASH</option>
          <option value="COMPLIMENTARY">Sesi Gratis (Rp0)</option>
          <option value="OVERTIME_WAIVED">Pembebasan Overtime</option>
        </select>
        <input
          type="date"
          value={dateFrom}
          onChange={(e) => setDateFrom(e.target.value)}
          className="border border-slate-300 px-2.5 py-1.5 text-xs"
        />
        <input
          type="date"
          value={dateTo}
          onChange={(e) => setDateTo(e.target.value)}
          className="border border-slate-300 px-2.5 py-1.5 text-xs"
        />
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1 bg-slate-100 px-3 py-1.5 text-xs font-bold text-slate-700"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          <span>Muat Ulang</span>
        </button>
        <div className="ml-auto text-xs font-bold text-[#0B2540]">
          Total Pendapatan Terfilter: <span className="font-mono text-sm">{formatIdr(totalRevenue)}</span>
        </div>
      </div>

      {/* Transactions Table */}
      <div className="overflow-x-auto border border-slate-200 bg-white shadow-sm">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2.5">ID Transaksi</th>
              <th className="px-3 py-2.5">Paket</th>
              <th className="px-3 py-2.5">Nominal</th>
              <th className="px-3 py-2.5">Metode</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5">Waktu</th>
              <th className="px-3 py-2.5">ID Sesi</th>
              <th className="px-3 py-2.5">Petugas</th>
              <th className="px-3 py-2.5">Durasi / OT</th>
              <th className="px-3 py-2.5">Cetak / Galeri</th>
              <th className="px-3 py-2.5">Mode</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr>
                <td colSpan={11} className="px-4 py-8 text-center text-slate-400">
                  Memuat transaksi...
                </td>
              </tr>
            ) : rows.length === 0 ? (
              <tr>
                <td colSpan={11} className="px-4 py-8 text-center text-slate-400">
                  Tidak ada transaksi yang cocok dengan filter.
                </td>
              </tr>
            ) : (
              rows.map((t) => (
                <tr key={t.id} className="hover:bg-slate-50">
                  <td className="px-3 py-2 font-mono text-[11px] font-bold text-[#0B2540]">
                    {t.id}
                  </td>
                  <td className="px-3 py-2 font-bold">{t.packageId}</td>
                  <td className="px-3 py-2 font-mono font-bold">
                    {t.countsAsRevenue ? formatIdr(t.amount) : 'Rp0 (Non-Revenue)'}
                  </td>
                  <td className="px-3 py-2">
                    <span className="bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-slate-700">
                      {t.paymentMethod}
                    </span>
                  </td>
                  <td className="px-3 py-2 font-bold text-emerald-700">{t.status}</td>
                  <td className="px-3 py-2 text-slate-500">
                    {t.paidAt ? new Date(t.paidAt).toLocaleString('id-ID') : '—'}
                  </td>
                  <td className="px-3 py-2 font-mono text-[11px]">{t.sessionId || '—'}</td>
                  <td className="px-3 py-2">{t.operatorName}</td>
                  <td className="px-3 py-2 font-mono text-[11px]">
                    {t.actualDurationSeconds !== null ? `${t.actualDurationSeconds}d` : '—'} / OT{' '}
                    {t.overtimeSeconds}d
                  </td>
                  <td className="px-3 py-2 text-[11px]">
                    {t.printStatus} / {t.galleryStatus}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                        t.mode === 'live'
                          ? 'bg-emerald-100 text-emerald-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {t.mode}
                    </span>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
};
