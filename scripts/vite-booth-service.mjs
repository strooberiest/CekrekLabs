import { handleBoothApiRequest } from '../server/boothService.mjs';

/**
 * Mounts the local Silent Print & Email Delivery Service inside Vite dev & preview
 * servers at `/api/booth/*` so printing continues uninterrupted in the background
 * across React route changes without requiring a separate server terminal.
 */
export function boothServicePlugin() {
  const middleware = (req, res, next) => {
    if (!req.url || !req.url.startsWith('/api/booth')) {
      next();
      return;
    }
    void handleBoothApiRequest(req, res).then((handled) => {
      if (!handled) next();
    });
  };

  return {
    name: 'blockphoto-booth-service',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
