import { execFileSync } from 'node:child_process';
import path from 'node:path';

/**
 * Vite plugin that automatically detects transparent PNG idol assets dropped
 * into `assets/raw-idols/<group>/<member>/*.png`, copies valid assets into
 * `public/idols/`, regenerates `public/idols/manifest.json`, and reloads dev.
 */
export function idolAutoSyncPlugin() {
  const rawIdolsDir = path.resolve(process.cwd(), 'assets/raw-idols');
  const scriptPath = path.resolve(process.cwd(), 'scripts/generate_idol_manifest.py');

  const runSync = (logger) => {
    try {
      const output = execFileSync('python3', [scriptPath], {
        cwd: process.cwd(),
        encoding: 'utf-8',
      }).trim();
      if (output && logger) {
        logger.info(output);
      }
    } catch (err) {
      if (logger) {
        logger.warn(
          `[idols:auto-sync] Sync skipped: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  };

  return {
    name: 'cekreklabs-idol-auto-sync',
    buildStart() {
      runSync();
    },
    configureServer(server) {
      runSync(server.config.logger);
      server.watcher.add(rawIdolsDir);

      let debounceTimer = null;
      const handleRawIdolChange = (changedFile) => {
        if (!changedFile.startsWith(rawIdolsDir)) return;
        const lower = changedFile.toLowerCase();
        if (
          !lower.endsWith('.png') &&
          !lower.endsWith('.jpg') &&
          !lower.endsWith('.jpeg') &&
          !lower.endsWith('.webp')
        ) {
          return;
        }

        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          runSync(server.config.logger);
          server.ws.send({ type: 'full-reload' });
        }, 250);
      };

      server.watcher.on('add', handleRawIdolChange);
      server.watcher.on('change', handleRawIdolChange);
      server.watcher.on('unlink', handleRawIdolChange);
    },
  };
}
