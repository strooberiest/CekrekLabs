import React, { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { SceneRoot } from '../scene/SceneRoot';
import { WebGLSupportProvider } from '../scene/webglSupport';
import type { BaseplateTheme } from '../scene/Baseplate';
import { Navbar } from '../components/Navbar';
import { PaidSessionGuard } from '../components/PaidSessionGuard';
import { SessionTimerBadge } from '../components/SessionTimerBadge';
import { WebGLFallbackBanner } from '../components/WebGLFallbackBanner';
import { HomePage } from '../pages/HomePage';
import { PaymentPage } from '../pages/PaymentPage';
import { FramesPage } from '../pages/FramesPage';
import { BoothPage } from '../pages/BoothPage';
import { ReviewPage } from '../pages/ReviewPage';
import { SessionCompletePage } from '../pages/SessionCompletePage';
import { GalleryPage } from '../pages/GalleryPage';
import { SampleBoardPage } from '../pages/SampleBoardPage';
import { AdminLayout } from '../pages/admin/AdminLayout';
import { AdminLoginPage } from '../pages/admin/AdminLoginPage';
import { AdminOverviewPage } from '../pages/admin/AdminOverviewPage';
import { AdminCashCodesPage } from '../pages/admin/AdminCashCodesPage';
import { AdminTransactionsPage } from '../pages/admin/AdminTransactionsPage';
import { AdminFramesPage } from '../pages/admin/AdminFramesPage';
import { AdminFiltersPage } from '../pages/admin/AdminFiltersPage';
import { AdminIdolsPage, AdminStickersPage } from '../pages/admin/AdminStickersIdolsPage';
import {
  AdminAuditLogsPage,
  AdminCameraPage,
  AdminGalleriesPage,
  AdminPrinterPage,
  AdminSettingsPage,
  AdminUsersPage,
} from '../pages/admin/AdminOperationsPages';
import { id } from '../i18n';

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F4C521] p-6">
          <div className="brick-plate max-w-md rounded-3xl p-6 text-center">
            <h1 className="font-display text-2xl font-bold text-[#222222]">
              {id.common.errorBoundaryTitle}
            </h1>
            <p className="mt-2 text-sm text-[#444B57]">{this.state.error.message}</p>
            <button
              type="button"
              onClick={() => window.location.assign('/')}
              className="mt-4 rounded-xl border-2 border-[#222222] bg-[#E63832] px-5 py-2.5 font-display text-sm font-bold text-white shadow-[0_4px_0_#222222]"
            >
              {id.common.reloadApp}
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function getBaseplateThemeForPath(): BaseplateTheme {
  // V3 design system: textured blue baseplate across the entire kiosk experience
  return 'blue';
}

const AppShell: React.FC = () => {
  const location = useLocation();
  const [containerEl, setContainerEl] = useState<HTMLDivElement | null>(null);
  const theme = getBaseplateThemeForPath();
  const isPrivateGalleryRoute = location.pathname.startsWith('/gallery/');
  const isAdminRoute =
    location.pathname === '/admin' || location.pathname.startsWith('/admin/');

  // Admin Dashboard (`/admin/*`) is completely separated from customer LEGO UI
  if (isAdminRoute) {
    return (
      <Routes>
        <Route path="/admin/login" element={<AdminLoginPage />} />
        <Route path="/admin" element={<AdminLayout />}>
          <Route index element={<AdminOverviewPage />} />
          <Route path="cash-codes" element={<AdminCashCodesPage />} />
          <Route path="transactions" element={<AdminTransactionsPage />} />
          <Route path="frames" element={<AdminFramesPage />} />
          <Route path="filters" element={<AdminFiltersPage />} />
          <Route path="stickers" element={<AdminStickersPage />} />
          <Route path="idols" element={<AdminIdolsPage />} />
          <Route path="galleries" element={<AdminGalleriesPage />} />
          <Route path="camera" element={<AdminCameraPage />} />
          <Route path="printer" element={<AdminPrinterPage />} />
          <Route path="settings" element={<AdminSettingsPage />} />
          <Route path="users" element={<AdminUsersPage />} />
          <Route path="audit-logs" element={<AdminAuditLogsPage />} />
        </Route>
        <Route path="*" element={<Navigate to="/admin" replace />} />
      </Routes>
    );
  }

  // Private QR Gallery (`/gallery/:secureToken`) renders on a clean minimalist white surface
  // without LEGO 3D background, booth navbar, session timer, or booth footer.
  if (isPrivateGalleryRoute) {
    return (
      <Routes>
        <Route path="/gallery/:secureToken" element={<GalleryPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    );
  }

  const hideGlobalNavbar =
    location.pathname === '/' ||
    location.pathname.startsWith('/payment') ||
    location.pathname.startsWith('/booth') ||
    location.pathname.startsWith('/review') ||
    location.pathname.startsWith('/complete') ||
    location.pathname.startsWith('/send-photo') ||
    location.pathname.startsWith('/thank-you');

  const isViewportLockedRoute =
    location.pathname === '/' ||
    location.pathname.startsWith('/booth') ||
    location.pathname.startsWith('/review');

  return (
    <div
      ref={setContainerEl}
      className={`relative flex min-h-[100dvh] w-full flex-col overflow-x-clip ${
        isViewportLockedRoute ? 'lg:h-[100dvh] lg:overflow-hidden' : ''
      }`}
    >
      <SceneRoot theme={theme} eventSource={containerEl} />
      {!hideGlobalNavbar && <Navbar />}
      <SessionTimerBadge />
      <WebGLFallbackBanner />
      <div className="flex min-h-0 flex-1 flex-col">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/payment" element={<PaymentPage />} />
          <Route path="/mode" element={<Navigate to="/frames" replace />} />
          <Route path="/idols" element={<Navigate to="/frames" replace />} />
          <Route path="/idols/:groupId" element={<Navigate to="/frames" replace />} />
          <Route path="/idols/poses" element={<Navigate to="/frames" replace />} />
          <Route
            path="/frames"
            element={
              <PaidSessionGuard>
                <FramesPage />
              </PaidSessionGuard>
            }
          />
          <Route
            path="/booth"
            element={
              <PaidSessionGuard>
                <BoothPage />
              </PaidSessionGuard>
            }
          />
          <Route
            path="/review"
            element={
              <PaidSessionGuard>
                <ReviewPage />
              </PaidSessionGuard>
            }
          />
          <Route
            path="/complete"
            element={
              <PaidSessionGuard>
                <SessionCompletePage />
              </PaidSessionGuard>
            }
          />
          <Route path="/send-photo" element={<Navigate to="/complete" replace />} />
          <Route path="/thank-you" element={<Navigate to="/complete" replace />} />
          <Route path="/print" element={<Navigate to="/complete" replace />} />
          <Route path="/result" element={<Navigate to="/complete" replace />} />
          <Route path="/gallery/:secureToken" element={<GalleryPage />} />
          <Route path="/sample-board" element={<SampleBoardPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
      <footer
        aria-label="Hak cipta CekrekLabs"
        className="relative z-10 flex w-full shrink-0 flex-wrap items-center justify-center gap-x-4 gap-y-1 bg-[#051F33]/80 px-4 py-1.5 text-center text-xs font-medium tracking-wide text-[#E6F4FF]/85"
      >
        <p data-testid="app-copyright">{id.meta.copyright()}</p>
      </footer>
    </div>
  );
};

export const App: React.FC = () => {
  return (
    <AppErrorBoundary>
      <WebGLSupportProvider>
        <BrowserRouter>
          <AppShell />
        </BrowserRouter>
      </WebGLSupportProvider>
    </AppErrorBoundary>
  );
};

export default App;
