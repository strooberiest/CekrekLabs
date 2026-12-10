import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Activity,
  Banknote,
  Camera,
  Clock,
  Images,
  Printer,
  QrCode,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  adminApi,
  formatIdr,
  type AdminOverviewData,
} from '../../features/admin/adminApi';

export const AdminOverviewPage: React.FC = () => {
  const navigate = useNavigate();
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'live' | 'test'>('all');
  const [busySessionId, setBusySessionId] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    try {
      setError(null);
      const res = await adminApi.overview({
        from: dateFrom || undefined,
        to: dateTo || undefined,
        mode: modeFilter,
      });
      setData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memuat statistik.');
    } finally {
      setLoading(false);
    }
  }, [dateFrom, dateTo, modeFilter]);

  useEffect(() => {
    void loadOverview();
    const timer = window.setInterval(() => void loadOverview(), 10000);
    return () => window.clearInterval(timer);
  }, [loadOverview]);

  const handleSessionAction = async (
    sessionId: string,
    action: 'extend' | 'waive-overtime' | 'end',
  ) => {
    const labels: Record<typeof action, string> = {
      extend: 'Tambah waktu sesi 5 menit?',
      'waive-overtime': 'Bebaskan biaya overtime Rp5.000 untuk sesi ini?',
      end: 'Akhiri sesi photobox ini sekarang?',
    };
    if (!window.confirm(labels[action])) return;
    setBusySessionId(sessionId);
    try {
      await adminApi.sessionAction(
        sessionId,
        action,
        action === 'extend' ? { extraSeconds: 300 } : undefined,
      );
      await loadOverview();
    } catch (err) {
      window.alert(err instanceof Error ? err.message : 'Tindakan gagal.');
    } finally {
      setBusySessionId(null);
    }
  };

  if (loading && !data) {
    return <div className="p-6 text-sm font-semibold text-slate-600">Memuat ringkasan real-time...</div>;
  }

  const stats = data?.stats;
  const sys = data?.systemStatus;
  const maxDaily = Math.max(1, ...(data?.charts.dailyRevenue.map((d) => d.revenue) || [1]));
  const maxHourly = Math.max(1, ...(data?.charts.hourlyCustomers.map((h) => h.count) || [1]));

  return (
    <div className="space-y-6">
      {/* Header + Filters */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl font-black text-[#0B2540]">Ringkasan Dashboard</h1>
          <p className="text-xs text-slate-500">
            Statistik real-time berdasarkan data transaksi asli CekrekLabs
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            className="border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
            aria-label="Tanggal mulai"
          />
          <input
            type="date"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            className="border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium"
            aria-label="Tanggal akhir"
          />
          <select
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value as 'all' | 'live' | 'test')}
            className="border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-bold text-slate-700"
          >
            <option value="all">Semua Mode</option>
            <option value="live">Live Only</option>
            <option value="test">Sandbox Only</option>
          </select>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="inline-flex items-center gap-1.5 bg-[#0B2540] px-3 py-1.5 text-xs font-bold text-white hover:bg-[#143961]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>Segarkan</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="border border-red-300 bg-red-50 px-4 py-3 text-xs font-bold text-red-700">
          {error}
        </div>
      )}

      {/* Primary KPI Cards */}
      {stats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <StatCard label="Total Pendapatan" value={formatIdr(stats.totalRevenue)} accent="navy" icon={<TrendingUp className="h-4 w-4" />} />
          <StatCard label="Pendapatan Hari Ini" value={formatIdr(stats.todayRevenue)} accent="yellow" icon={<TrendingUp className="h-4 w-4" />} />
          <StatCard label="Pendapatan QRIS" value={formatIdr(stats.qrisRevenue)} accent="blue" icon={<QrCode className="h-4 w-4" />} />
          <StatCard label="Pendapatan CASH" value={formatIdr(stats.cashRevenue)} accent="green" icon={<Banknote className="h-4 w-4" />} />
          <StatCard label="Pendapatan Filter Upgrade" value={formatIdr(stats.filterUpgradeRevenue || 0)} accent="yellow" />
          <StatCard label="Pendapatan Overtime" value={formatIdr(stats.overtimeRevenue)} accent="red" icon={<Clock className="h-4 w-4" />} />
          <StatCard label="Total Pelanggan" value={String(stats.totalCustomers)} icon={<Users className="h-4 w-4" />} />
          <StatCard label="Sesi Basic" value={String(stats.basicCount)} />
          <StatCard label="Sesi Premium" value={String(stats.premiumCount)} />
          <StatCard label="Sesi Gratis (Rp0)" value={String(stats.freeCount)} />
          <StatCard label="Kode CASH Aktif" value={String(stats.activeCashCodesCount)} accent="yellow" />
        </div>
      )}

      {/* Live Hardware & System Status */}
      {sys && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <StatusPill
            icon={<QrCode className="h-4 w-4" />}
            label="Pembayaran"
            detail={`Mode ${sys.paymentMode.toUpperCase()} · QRIS ${sys.qrisEnabled ? 'ON' : 'OFF'} · CASH ${sys.cashEnabled ? 'ON' : 'OFF'}`}
            ok={sys.qrisEnabled || sys.cashEnabled}
          />
          <StatusPill
            icon={<Camera className="h-4 w-4" />}
            label="Kamera"
            detail={sys.cameraOnline ? `${sys.cameraCount} kamera terdeteksi` : 'Kamera belum terdeteksi'}
            ok={sys.cameraOnline}
          />
          <StatusPill
            icon={<Printer className="h-4 w-4" />}
            label="Printer"
            detail={`${sys.printerName} (${sys.printerOnline ? 'Siap' : 'Offline'})`}
            ok={sys.printerOnline}
          />
          <StatusPill
            icon={<Activity className="h-4 w-4" />}
            label="Koneksi Photobox"
            detail={sys.boothConnected ? 'Lokal Terhubung' : 'Terputus'}
            ok={sys.boothConnected}
          />
          <StatusPill
            icon={<Images className="h-4 w-4" />}
            label="Galeri Digital"
            detail={`${sys.galleriesReady}/${sys.galleriesTotal} galeri siap`}
            ok={true}
          />
        </div>
      )}

      {/* Active Sessions Operational Panel */}
      <div className="border border-slate-200 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-display text-base font-extrabold text-[#0B2540]">
            Sesi Photobox Berlangsung ({data?.activeSessions.length || 0})
          </h2>
          <button
            type="button"
            onClick={() => navigate('/admin/cash-codes')}
            className="bg-[#F4C521] px-3 py-1.5 text-xs font-extrabold text-[#0B2540] hover:bg-[#FFD233]"
          >
            + Buat Kode CASH
          </button>
        </div>

        {!data?.activeSessions.length ? (
          <p className="py-4 text-center text-xs text-slate-500">
            Tidak ada sesi photobox yang sedang berjalan saat ini.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2">ID Sesi</th>
                  <th className="px-3 py-2">Paket</th>
                  <th className="px-3 py-2">Metode</th>
                  <th className="px-3 py-2">Sisa Waktu</th>
                  <th className="px-3 py-2">Overtime</th>
                  <th className="px-3 py-2">Aksi Petugas</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {data.activeSessions.map((s) => {
                  const isNeg = s.remainingSeconds < 0;
                  const abs = Math.abs(s.remainingSeconds);
                  const mm = String(Math.floor(abs / 60)).padStart(2, '0');
                  const ss = String(abs % 60).padStart(2, '0');
                  return (
                    <tr key={s.sessionId}>
                      <td className="px-3 py-2 font-mono font-bold text-[#0B2540]">{s.sessionId}</td>
                      <td className="px-3 py-2 font-bold">{s.packageId}</td>
                      <td className="px-3 py-2">{s.paymentMethod}</td>
                      <td className={`px-3 py-2 font-mono font-black ${isNeg ? 'text-red-600' : 'text-emerald-700'}`}>
                        {isNeg ? `-${mm}:${ss}` : `${mm}:${ss}`}
                      </td>
                      <td className="px-3 py-2">{s.overtimeFeeStatus}</td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap gap-1.5">
                          <button
                            type="button"
                            disabled={busySessionId === s.sessionId}
                            onClick={() => void handleSessionAction(s.sessionId, 'extend')}
                            className="bg-blue-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-blue-700"
                          >
                            +5 Mnt
                          </button>
                          <button
                            type="button"
                            disabled={busySessionId === s.sessionId}
                            onClick={() => void handleSessionAction(s.sessionId, 'waive-overtime')}
                            className="bg-emerald-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-emerald-700"
                          >
                            Bebaskan OT
                          </button>
                          <button
                            type="button"
                            disabled={busySessionId === s.sessionId}
                            onClick={() => void handleSessionAction(s.sessionId, 'end')}
                            className="bg-red-600 px-2 py-1 text-[11px] font-bold text-white hover:bg-red-700"
                          >
                            Akhiri
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Charts Grid */}
      {data && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Daily Revenue Bar Chart */}
          <div className="border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="mb-3 font-display text-sm font-extrabold text-[#0B2540]">
              Pendapatan per Hari
            </h3>
            {data.charts.dailyRevenue.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-400">Belum ada data pendapatan pada periode ini.</p>
            ) : (
              <div className="flex h-40 items-end gap-2 border-b border-slate-200 pb-2">
                {data.charts.dailyRevenue.map((item) => (
                  <div key={item.date} className="flex flex-1 flex-col items-center gap-1">
                    <div
                      title={`${item.date}: ${formatIdr(item.revenue)}`}
                      className="w-full max-w-[36px] bg-[#0B2540] transition-all hover:bg-[#F4C521]"
                      style={{ height: `${Math.max(6, Math.round((item.revenue / maxDaily) * 120))}px` }}
                    />
                    <span className="text-[10px] font-semibold text-slate-500">
                      {item.date.slice(5)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Hourly Customers Chart */}
          <div className="border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="mb-3 font-display text-sm font-extrabold text-[#0B2540]">
              Jumlah Pelanggan per Jam (00–23)
            </h3>
            <div className="flex h-40 items-end gap-1 border-b border-slate-200 pb-2">
              {data.charts.hourlyCustomers.map((h) => (
                <div key={h.hour} className="flex flex-1 flex-col items-center gap-1">
                  <div
                    title={`Jam ${String(h.hour).padStart(2, '0')}:00 — ${h.count} pelanggan`}
                    className="w-full bg-[#F4C521]"
                    style={{ height: `${h.count > 0 ? Math.max(8, Math.round((h.count / maxHourly) * 115)) : 2}px` }}
                  />
                  {h.hour % 3 === 0 && (
                    <span className="text-[9px] font-semibold text-slate-500">
                      {String(h.hour).padStart(2, '0')}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Package Comparison + Payment Method + Overtime */}
          <div className="border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="mb-3 font-display text-sm font-extrabold text-[#0B2540]">
              Perbandingan Paket & Overtime
            </h3>
            <div className="space-y-2.5">
              {[...data.charts.packageComparison, ...data.charts.overtimeStats].map((row) => (
                <div key={row.label} className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-700">{row.label}</span>
                  <span className="font-mono font-black text-[#0B2540]">{row.value}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="border border-slate-200 bg-white p-4 shadow-sm">
            <h3 className="mb-3 font-display text-sm font-extrabold text-[#0B2540]">
              Perbandingan Metode Pembayaran
            </h3>
            <div className="space-y-3">
              {data.charts.paymentMethodComparison.map((row) => {
                const total = Math.max(
                  1,
                  data.charts.paymentMethodComparison.reduce((s, r) => s + r.value, 0),
                );
                const pct = Math.round((row.value / total) * 100);
                return (
                  <div key={row.label}>
                    <div className="mb-1 flex justify-between text-xs">
                      <span className="font-semibold text-slate-700">{row.label}</span>
                      <span className="font-mono font-bold text-[#0B2540]">
                        {formatIdr(row.value)} ({pct}%)
                      </span>
                    </div>
                    <div className="h-2.5 w-full bg-slate-100">
                      <div className="h-full bg-[#0B2540]" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const StatCard: React.FC<{
  label: string;
  value: string;
  accent?: 'navy' | 'yellow' | 'blue' | 'green' | 'red';
  icon?: React.ReactNode;
}> = ({ label, value, accent, icon }) => {
  const borderClass =
    accent === 'yellow'
      ? 'border-t-4 border-t-[#F4C521]'
      : accent === 'navy'
        ? 'border-t-4 border-t-[#0B2540]'
        : accent === 'green'
          ? 'border-t-4 border-t-emerald-600'
          : accent === 'red'
            ? 'border-t-4 border-t-red-600'
            : accent === 'blue'
              ? 'border-t-4 border-t-sky-600'
              : 'border-t-4 border-t-slate-300';
  return (
    <div className={`border border-slate-200 bg-white p-3.5 shadow-sm ${borderClass}`}>
      <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-slate-500">
        <span>{label}</span>
        {icon && <span className="text-slate-400">{icon}</span>}
      </div>
      <div className="mt-1.5 font-display text-lg font-black text-[#0B2540]">{value}</div>
    </div>
  );
};

const StatusPill: React.FC<{
  icon: React.ReactNode;
  label: string;
  detail: string;
  ok: boolean;
}> = ({ icon, label, detail, ok }) => (
  <div className="flex items-start gap-2.5 border border-slate-200 bg-white p-3 shadow-sm">
    <div className={`p-1.5 ${ok ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-700'}`}>
      {ok ? icon : <ShieldAlert className="h-4 w-4" />}
    </div>
    <div className="min-w-0">
      <div className="text-xs font-bold text-[#0B2540]">{label}</div>
      <div className="truncate text-[11px] text-slate-500">{detail}</div>
    </div>
  </div>
);
