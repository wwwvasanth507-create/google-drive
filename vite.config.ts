import { Readable } from 'node:stream';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function localApiBridge(): Plugin {
  const attachMiddleware = (
    middlewares: {
      use: (
        fn: (req: IncomingMessage, res: ServerResponse, next: () => void) => void
      ) => void;
    },
    loadHandler: () => Promise<(request: Request) => Promise<Response | null>>
  ) => {
    middlewares.use((req, res, next) => {
      if (!req.url || !req.url.startsWith('/api/')) {
        next();
        return;
      }

      void (async () => {
        try {
          const handleApiRequest = await loadHandler();
          const origin = `http://${req.headers.host || '127.0.0.1'}`;
          const headers = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            if (typeof value === 'string') {
              headers.set(key, value);
            } else if (Array.isArray(value)) {
              headers.set(key, value.join(', '));
            }
          }

          const webRequest = new Request(new URL(req.url!, origin), {
            method: req.method || 'GET',
            headers,
          });

          const webResponse = await handleApiRequest(webRequest);
          if (!webResponse) {
            next();
            return;
          }

          res.statusCode = webResponse.status;
          webResponse.headers.forEach((value, key) => {
            res.setHeader(key, value);
          });

          if (!webResponse.body || req.method === 'HEAD') {
            res.end();
            return;
          }

          const nodeStream = Readable.fromWeb(
            webResponse.body as unknown as import('node:stream/web').ReadableStream
          );
          nodeStream.on('error', () => {
            if (!res.writableEnded) res.end();
          });
          nodeStream.pipe(res);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('Content-Type', 'application/json');
          res.end(
            JSON.stringify({
              error: err instanceof Error ? err.message : 'Local API proxy error',
            })
          );
        }
      })();
    });
  };

  return {
    name: 'cinedrive-local-api-bridge',
    configureServer(server) {
      attachMiddleware(server.middlewares, async () => {
        const mod = await server.ssrLoadModule('/src/worker/driveProxy.ts');
        return mod.handleApiRequest;
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), localApiBridge()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
