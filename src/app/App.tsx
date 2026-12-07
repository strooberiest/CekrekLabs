import React, { useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { SceneRoot } from '../scene/SceneRoot';
import { WebGLSupportProvider } from '../scene/webglSupport';
import type { BaseplateTheme } from '../scene/Baseplate';
import { Navbar } from '../components/Navbar';
import { FlowStepper } from '../components/FlowStepper';
import { WebGLFallbackBanner } from '../components/WebGLFallbackBanner';
import { HomePage } from '../pages/HomePage';
import { FramesPage } from '../pages/FramesPage';
import { BoothPage } from '../pages/BoothPage';
import { ReviewPage } from '../pages/ReviewPage';
import { SendPhotoPage } from '../pages/SendPhotoPage';
import { ThankYouPage } from '../pages/ThankYouPage';
import { SampleBoardPage } from '../pages/SampleBoardPage';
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
  const hideGlobalNavbar =
    location.pathname.startsWith('/booth') ||
    location.pathname.startsWith('/review') ||
    location.pathname.startsWith('/send-photo') ||
    location.pathname.startsWith('/thank-you');

  const isViewportLockedRoute =
    location.pathname.startsWith('/booth') || location.pathname.startsWith('/review');

  // FlowStepper tampil di semua halaman alur (termasuk /booth & /review yang
  // navbar-nya disembunyikan), tapi tidak di /sample-board yang bukan alur.
  const showFlowStepper =
    location.pathname === '/' ||
    ['/frames', '/booth', '/review', '/send-photo', '/thank-you', '/print', '/result'].some(
      (p) => location.pathname === p || location.pathname.startsWith(`${p}/`),
    );

  return (
    <div
      ref={setContainerEl}
      className={`relative flex min-h-[100dvh] w-full flex-col overflow-x-clip ${
        isViewportLockedRoute ? 'lg:h-[100dvh] lg:overflow-hidden' : ''
      }`}
    >
      <SceneRoot theme={theme} eventSource={containerEl} />
      {!hideGlobalNavbar && <Navbar />}
      {showFlowStepper && <FlowStepper />}
      <WebGLFallbackBanner />
      <div className="flex min-h-0 flex-1 flex-col">
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/mode" element={<Navigate to="/frames" replace />} />
          <Route path="/idols" element={<Navigate to="/frames" replace />} />
          <Route path="/idols/:groupId" element={<Navigate to="/frames" replace />} />
          <Route path="/idols/poses" element={<Navigate to="/frames" replace />} />
          <Route path="/frames" element={<FramesPage />} />
          <Route path="/booth" element={<BoothPage />} />
          <Route path="/review" element={<ReviewPage />} />
          <Route path="/send-photo" element={<SendPhotoPage />} />
          <Route path="/thank-you" element={<ThankYouPage />} />
          <Route path="/print" element={<Navigate to="/send-photo" replace />} />
          <Route path="/result" element={<Navigate to="/thank-you" replace />} />
          <Route path="/sample-board" element={<SampleBoardPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
      <footer
        aria-label="Hak cipta CekrekLabs"
        className="relative z-10 w-full shrink-0 px-4 py-2 text-center text-xs font-medium tracking-wide text-[#E6F4FF]/85"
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
