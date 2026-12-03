import path from 'node:path';

/**
 * Watches `assets/example.png` without modifying it so adding or updating the
 * filter reference image automatically refreshes Vite dev previews.
 */
export function exampleImageWatchPlugin() {
  const assetsDir = path.resolve(process.cwd(), 'assets');
  const watchedNames = new Set(['example.jpeg', 'example.jpg', 'example.png', 'example.webp']);

  return {
    name: 'blockphoto-example-image-watch',
    configureServer(server) {
      server.watcher.add(assetsDir);

      const handleChange = (changedFile) => {
        const resolved = path.resolve(changedFile);
        if (path.dirname(resolved) === assetsDir && watchedNames.has(path.basename(resolved))) {
          server.ws.send({ type: 'full-reload' });
        }
      };

      server.watcher.on('add', handleChange);
      server.watcher.on('change', handleChange);
      server.watcher.on('unlink', handleChange);
    },
  };
}
