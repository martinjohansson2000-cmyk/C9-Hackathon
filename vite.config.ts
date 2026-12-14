import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import type { PreviewServer, ViteDevServer } from 'vite';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'path';
import { fileURLToPath } from 'url';
import { createGridGraphqlProxyPlugin } from './scripts/gridGraphqlProxy.ts';
import { createLaunchIngestionRunner } from './scripts/launchIngestion.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

type ReplayBundlePluginOptions = { root?: string; readFileImpl?: typeof readFile };
type MiddlewareNext = (error?: Error) => void;

export function createReplayBundlePlugin({ root = __dirname, readFileImpl = readFile }: ReplayBundlePluginOptions = {}) {
  const createMiddleware = (publicReplayRoot: string) => (request: IncomingMessage, response: ServerResponse, next: MiddlewareNext) => {
    if (request.method !== 'GET' || !request.url) return next();

    let pathname;
    try {
      pathname = new URL(request.url, 'http://localhost').pathname;
    } catch {
      return next();
    }

    const prefix = '/grid-data/replays/';
    if (!pathname.startsWith(prefix)) return next();

    let filename;
    try {
      filename = decodeURIComponent(pathname.slice(prefix.length));
    } catch {
      response.statusCode = 400;
      response.end('Invalid replay bundle path');
      return;
    }
    if (!/^[\w.-]+\.json$/.test(filename) || filename.includes('..')) {
      response.statusCode = 400;
      response.end('Invalid replay bundle path');
      return;
    }

    const publicPath = path.resolve(publicReplayRoot, filename);
    const privatePath = path.resolve(root, '.draft-lab', 'replay-bundles', filename);
    void readFileImpl(publicPath)
      .catch((error) => {
        if (error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT') return readFileImpl(privatePath);
        throw error;
      })
      .then((bundle) => {
        response.statusCode = 200;
        response.setHeader('Content-Type', 'application/json; charset=utf-8');
        response.setHeader('Cache-Control', 'no-store');
        response.end(bundle);
      })
      .catch((error) => {
        response.statusCode = error && typeof error === 'object' && 'code' in error && error.code === 'ENOENT' ? 404 : 500;
        response.end(response.statusCode === 404 ? 'Replay bundle unavailable for this game' : 'Unable to read replay bundle');
      });
  };

  return {
    name: 'grid-replay-bundle-resolver',
    configureServer(server: ViteDevServer) {
      server.middlewares.use(createMiddleware(path.resolve(server.config.root, 'public', 'grid-data', 'replays')));
    },
    configurePreviewServer(server: PreviewServer) {
      server.middlewares.use(createMiddleware(path.resolve(server.config.root, server.config.build.outDir, 'grid-data', 'replays')));
    },
  };
}

type LaunchIngestionRunner = ReturnType<typeof createLaunchIngestionRunner>;

/**
 * Dev/preview-only launch ingestion trigger. POST starts the Node ingestion
 * sweep (which reads GRID_API_KEY itself from env/.env.local) followed by
 * the read-only role audit; GET reports progress. The key never reaches the
 * client, and this middleware does not exist in production builds.
 */
export function createLaunchIngestionPlugin({ root = __dirname, runner }: { root?: string; runner?: LaunchIngestionRunner } = {}) {
  const launchRunner = runner ?? createLaunchIngestionRunner({ projectRoot: root });
  const middleware = (request: IncomingMessage, response: ServerResponse, next: MiddlewareNext) => {
    if (!request.url?.startsWith('/api/grid/launch-ingestion')) return next();
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    if (request.method === 'POST') {
      void launchRunner.start();
      response.statusCode = 202;
      response.end(JSON.stringify(launchRunner.getStatus()));
      return;
    }
    if (request.method === 'GET') {
      response.statusCode = 200;
      response.end(JSON.stringify(launchRunner.getStatus()));
      return;
    }
    response.statusCode = 405;
    response.end(JSON.stringify({ error: 'Method not allowed' }));
  };
  return {
    name: 'grid-launch-ingestion',
    configureServer(server: ViteDevServer) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server: PreviewServer) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig(({ mode }) => {
  const localEnv = loadEnv(mode, __dirname, '');
  if (!process.env.GRID_API_KEY && localEnv.GRID_API_KEY) process.env.GRID_API_KEY = localEnv.GRID_API_KEY;

  return {
    plugins: [createReplayBundlePlugin(), createLaunchIngestionPlugin(), createGridGraphqlProxyPlugin(), tailwindcss(), react()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, './src'),
      },
    },
  };
});
