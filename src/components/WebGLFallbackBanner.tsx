import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { useWebGLState } from '../scene/webglSupport';
import { id } from '../i18n';

export const WebGLFallbackBanner: React.FC = () => {
  const { available, contextLost } = useWebGLState();

  if (available) return null;

  return (
    <div
      role="status"
      className="mx-auto mt-3 flex max-w-6xl items-center gap-3 rounded-xl border-[3px] border-[#222222] bg-[#FFF9E8] px-4 py-2.5 text-sm font-semibold text-[#222222] shadow-[0_4px_0_#222222]"
    >
      <AlertTriangle className="h-5 w-5 shrink-0 text-[#E63832]" />
      <p>{contextLost ? id.common.webglContextLost : id.common.webglUnavailable}</p>
    </div>
  );
};
