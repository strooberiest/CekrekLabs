import React, { createContext, useContext, useEffect, useState } from 'react';

function detectWebGL(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl =
      canvas.getContext('webgl2', { failIfMajorPerformanceCaveat: false }) ||
      canvas.getContext('webgl', { failIfMajorPerformanceCaveat: false });
    return Boolean(gl);
  } catch {
    return false;
  }
}

interface WebGLContextValue {
  available: boolean;
  contextLost: boolean;
  setContextLost: (lost: boolean) => void;
}

const WebGLSupportContext = createContext<WebGLContextValue>({
  available: true,
  contextLost: false,
  setContextLost: () => undefined,
});

export const WebGLSupportProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [available, setAvailable] = useState<boolean>(() => detectWebGL());
  const [contextLost, setContextLost] = useState(false);

  useEffect(() => {
    setAvailable(detectWebGL());
  }, []);

  return (
    <WebGLSupportContext.Provider
      value={{ available: available && !contextLost, contextLost, setContextLost }}
    >
      {children}
    </WebGLSupportContext.Provider>
  );
};

export function useWebGLSupport(): boolean {
  return useContext(WebGLSupportContext).available;
}

export function useWebGLState(): WebGLContextValue {
  return useContext(WebGLSupportContext);
}
