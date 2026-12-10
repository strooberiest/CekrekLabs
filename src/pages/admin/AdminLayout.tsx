import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  Banknote,
  Camera,
  FileText,
  Frame,
  Images,
  LayoutDashboard,
  LogOut,
  Menu,
  Printer,
  Receipt,
  Settings,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sticker,
  Users,
  X,
} from 'lucide-react';
import { adminApi, type AdminUser } from '../../features/admin/adminApi';
import { id } from '../../i18n';

interface NavItem {
  to: string;
  label: string;
  icon: React.ReactNode;
  superAdminOnly?: boolean;
  end?: boolean;
}

const NAV_ITEMS: NavItem[] = [
  { to: '/admin', label: 'Ringkasan', icon: <LayoutDashboard className="h-4 w-4" />, end: true },
  { to: '/admin/cash-codes', label: 'Kode CASH', icon: <Banknote className="h-4 w-4" /> },
  { to: '/admin/transactions', label: 'Transaksi', icon: <Receipt className="h-4 w-4" /> },
  { to: '/admin/frames', label: 'Bingkai & Slot', icon: <Frame className="h-4 w-4" /> },
  { to: '/admin/filters', label: 'Filter (74+)', icon: <Sliders className="h-4 w-4" /> },
  { to: '/admin/stickers', label: 'Stiker', icon: <Sticker className="h-4 w-4" /> },
  { to: '/admin/idols', label: 'Idol Overlay', icon: <Sparkles className="h-4 w-4" /> },
  { to: '/admin/galleries', label: 'Galeri Digital', icon: <Images className="h-4 w-4" /> },
  { to: '/admin/camera', label: 'Kamera', icon: <Camera className="h-4 w-4" /> },
  { to: '/admin/printer', label: 'Printer', icon: <Printer className="h-4 w-4" /> },
  {
    to: '/admin/settings',
    label: 'Pengaturan',
    icon: <Settings className="h-4 w-4" />,
    superAdminOnly: true,
  },
  {
    to: '/admin/users',
    label: 'Pengguna',
    icon: <Users className="h-4 w-4" />,
    superAdminOnly: true,
  },
  { to: '/admin/audit-logs', label: 'Audit Log', icon: <FileText className="h-4 w-4" /> },
];

export const AdminLayout: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [user, setUser] = useState<AdminUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [mobileOpen, setMobileOpen] = useState(false);

  useEffect(() => {
    let active = true;
    adminApi
      .me()
      .then((res) => {
        if (active) {
          setUser(res.user);
          setLoading(false);
        }
      })
      .catch(() => {
        if (active) {
          setLoading(false);
          navigate('/admin/login', { replace: true, state: { from: location.pathname } });
        }
      });
    return () => {
      active = false;
    };
  }, [location.pathname, navigate]);

  const handleLogout = async () => {
    try {
      await adminApi.logout();
    } finally {
      navigate('/admin/login', { replace: true });
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-100 text-slate-700">
        <div className="flex items-center gap-3 bg-white px-6 py-4 shadow-sm">
          <div className="h-4 w-4 animate-spin border-2 border-[#0B2540] border-t-[#F4C521]" />
          <span className="text-sm font-semibold">Memverifikasi sesi admin CekrekLabs...</span>
        </div>
      </div>
    );
  }

  if (!user) return null;

  const visibleNav = NAV_ITEMS.filter((item) => !item.superAdminOnly || user.role === 'SUPER_ADMIN');

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#0B2540] text-white">
      {/* Brand Header */}
      <div className="flex items-center justify-between border-b border-white/10 px-5 py-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center bg-[#F4C521] font-display text-sm font-black text-[#0B2540] shadow-[0_3px_0_#B88E00]">
            CL
          </div>
          <div>
            <div className="font-display text-sm font-black tracking-wide text-white">
              CEKREKLABS
            </div>
            <div className="text-[10px] font-bold uppercase tracking-widest text-[#F4C521]">
              Admin Panel
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          className="p-1 text-slate-300 hover:text-white lg:hidden"
          aria-label="Tutup menu"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      {/* Navigation */}
      <nav className="flex-1 space-y-0.5 overflow-y-auto px-3 py-3">
        {visibleNav.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              `flex items-center gap-3 px-3 py-2.5 text-sm font-semibold transition ${
                isActive
                  ? 'bg-[#F4C521] text-[#0B2540] shadow-[0_2px_0_#B88E00]'
                  : 'text-slate-200 hover:bg-white/10 hover:text-white'
              }`
            }
          >
            {item.icon}
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      {/* User & Logout */}
      <div className="border-t border-white/10 p-4">
        <div className="mb-3 flex items-center gap-2.5">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center bg-white/10 text-[#F4C521]">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div className="min-w-0">
            <div className="truncate text-xs font-bold text-white">{user.displayName}</div>
            <div className="text-[10px] font-bold uppercase tracking-wider text-[#F4C521]">
              {user.role === 'SUPER_ADMIN' ? 'Super Admin' : 'Operator'}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void handleLogout()}
          className="flex w-full items-center justify-center gap-2 bg-white/10 px-3 py-2 text-xs font-bold text-slate-100 transition hover:bg-[#E52420]"
        >
          <LogOut className="h-3.5 w-3.5" />
          <span>Keluar</span>
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-slate-100 text-slate-900">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 lg:block">{sidebarContent}</aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="w-64 shrink-0 shadow-2xl">{sidebarContent}</div>
          <button
            type="button"
            aria-label="Tutup latar belakang menu"
            onClick={() => setMobileOpen(false)}
            className="flex-1 bg-black/50"
          />
        </div>
      )}

      {/* Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-slate-200 bg-white px-4 py-3 lg:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              className="p-1.5 text-slate-700 hover:bg-slate-100 lg:hidden"
              aria-label="Buka menu navigasi"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="font-display text-sm font-extrabold text-[#0B2540]">
              Dashboard Operasional CekrekLabs
            </span>
          </div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-500">
            <span className="hidden sm:inline">@{user.username}</span>
            <span className="bg-[#0B2540] px-2 py-0.5 text-[10px] font-bold uppercase text-[#F4C521]">
              {user.role}
            </span>
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-6">
          <Outlet context={{ user }} />
        </main>

        <footer className="border-t border-slate-200 bg-white px-4 py-2.5 text-center text-xs text-slate-500">
          {id.meta.copyright()}
        </footer>
      </div>
    </div>
  );
};
