import React, { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AlertTriangle, Lock, LogIn, ShieldCheck, Terminal } from 'lucide-react';
import { adminApi } from '../../features/admin/adminApi';
import { id } from '../../i18n';

export const AdminLoginPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasAdminUsers, setHasAdminUsers] = useState<boolean | null>(null);

  useEffect(() => {
    adminApi
      .bootstrapStatus()
      .then((res) => setHasAdminUsers(res.hasAdminUsers))
      .catch(() => setHasAdminUsers(true));
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await adminApi.login(username, password);
      const from = (location.state as { from?: string } | null)?.from || '/admin';
      navigate(from.startsWith('/admin') && from !== '/admin/login' ? from : '/admin', {
        replace: true,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login gagal.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#0B2540] px-4 py-10">
      <div className="w-full max-w-md border-t-4 border-[#F4C521] bg-white p-7 shadow-2xl">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center bg-[#F4C521] font-display text-lg font-black text-[#0B2540] shadow-[0_3px_0_#B88E00]">
            CL
          </div>
          <div>
            <h1 className="font-display text-xl font-black tracking-tight text-[#0B2540]">
              CEKREKLABS ADMIN
            </h1>
            <p className="text-xs font-medium text-slate-500">
              Panel Manajemen Photobox & Kode Pembayaran CASH
            </p>
          </div>
        </div>

        {hasAdminUsers === false && (
          <div className="mb-5 border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900">
            <div className="flex items-center gap-1.5 font-bold">
              <Terminal className="h-4 w-4" />
              <span>Belum ada akun Super Admin</span>
            </div>
            <p className="mt-1">
              Buat akun Super Admin pertama melalui terminal server dengan perintah:
            </p>
            <code className="mt-1.5 block bg-slate-900 px-2.5 py-1.5 font-mono text-[11px] text-[#F4C521]">
              npm run admin:create-user
            </code>
          </div>
        )}

        {error && (
          <div
            role="alert"
            className="mb-4 flex items-center gap-2 bg-red-50 px-3.5 py-2.5 text-xs font-bold text-red-700"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
          <div>
            <label
              htmlFor="admin-username"
              className="mb-1 block text-xs font-bold uppercase tracking-wider text-slate-600"
            >
              Username
            </label>
            <input
              id="admin-username"
              type="text"
              autoComplete="username"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="admin"
              className="w-full border border-slate-300 px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:border-[#0B2540] focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="admin-password"
              className="mb-1 block text-xs font-bold uppercase tracking-wider text-slate-600"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="admin-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="w-full border border-slate-300 px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:border-[#0B2540] focus:outline-none"
              />
              <Lock className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-slate-400" />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="flex w-full items-center justify-center gap-2 border-b-4 border-[#B88E00] bg-[#F4C521] px-4 py-3 font-display text-sm font-black uppercase tracking-wider text-[#0B2540] transition hover:bg-[#FFD233] active:translate-y-0.5 disabled:opacity-60"
          >
            <LogIn className="h-4 w-4" />
            <span>{loading ? 'Memverifikasi...' : 'Masuk Dashboard'}</span>
          </button>
        </form>

        <div className="mt-5 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>Dilindungi Bcrypt, HTTP-only Cookie & Brute-Force Protection</span>
        </div>
      </div>

      <p className="mt-6 text-center text-xs text-slate-300/80">{id.meta.copyright()}</p>
    </div>
  );
};
