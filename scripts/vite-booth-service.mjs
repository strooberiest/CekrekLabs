import { handleBoothApiRequest } from '../server/boothService.mjs';
import { ensureIsolatedWebhookAndTunnelStarted } from '../server/webhookTunnelManager.mjs';

/**
 * Mounts the local Silent Print & Email Delivery Service inside Vite dev & preview
 * servers at `/api/booth/*` so printing continues uninterrupted in the background
 * across React route changes without requiring a separate server terminal.
 */
export function boothServicePlugin() {
  const middleware = (req, res, next) => {
    if (
      !req.url ||
      (!req.url.startsWith('/api/booth') &&
        !req.url.startsWith('/api/payments') &&
        !req.url.startsWith('/api/gallery') &&
        !req.url.startsWith('/api/admin') &&
        !req.url.startsWith('/api/catalog') &&
        !req.url.startsWith('/api/webhooks/fintar'))
    ) {
      next();
      return;
    }
    void handleBoothApiRequest(req, res).then((handled) => {
      if (!handled) next();
    });
  };

  return {
    name: 'cekreklabs-booth-service',
    configureServer(server) {
      server.middlewares.use(middleware);
      server.httpServer?.once('listening', () => {
        void ensureIsolatedWebhookAndTunnelStarted({ silent: false });
      });
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
      server.httpServer?.once('listening', () => {
        void ensureIsolatedWebhookAndTunnelStarted({ silent: false });
      });
    },
  };
}
