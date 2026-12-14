import { createReadStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

const DEMO_ROUTE = '/data/demo.json';
const SNAPSHOT_ROUTE = '/data/latest.json';
const OPTIONS_ROUTE = '/data/options-sample.json';
const demoFile = new URL('./public/data/demo.json', import.meta.url);
const snapshotFile = new URL('./data/latest.json', import.meta.url);
const optionsFile = new URL('./data/options-sample.json', import.meta.url);
const loopbackAddresses = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);

function isLocalRequest(request) {
  const { host = '', origin, 'sec-fetch-site': fetchSite } = request.headers;
  return loopbackAddresses.has(request.socket.remoteAddress) &&
    /^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host) &&
    (!origin || origin === `http://${host}`) &&
    (!fetchSite || fetchSite === 'same-origin' || fetchSite === 'none');
}

function marketDataFiles(includeDemo) {
  return {
    name: 'market-data-files',
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const route = request.url?.split('?', 1)[0];
        if (route !== DEMO_ROUTE && route !== SNAPSHOT_ROUTE && route !== OPTIONS_ROUTE) return next();
        if (route === OPTIONS_ROUTE && !includeDemo) return next();
        const privateData = route !== DEMO_ROUTE;
        if (privateData && !isLocalRequest(request)) {
          response.statusCode = 403;
          response.end();
          return;
        }
        if (request.method !== 'GET' && request.method !== 'HEAD') {
          response.statusCode = 405;
          response.setHeader('Allow', 'GET, HEAD');
          response.end();
          return;
        }
        const file = route === OPTIONS_ROUTE ? optionsFile : privateData ? snapshotFile : demoFile;
        try {
          await stat(file);
        } catch (error) {
          response.statusCode = error.code === 'ENOENT' ? 404 : 500;
          response.end();
          return;
        }
        response.setHeader('Content-Type', 'application/json');
        response.setHeader('Cache-Control', 'no-store');
        if (request.method === 'HEAD') return response.end();
        const stream = createReadStream(file);
        stream.on('error', () => response.destroy());
        stream.pipe(response);
      });
    },
    async generateBundle() {
      if (includeDemo) {
        this.emitFile({ type: 'asset', fileName: DEMO_ROUTE.slice(1), source: await readFile(demoFile) });
      }
    },
  };
}

export default defineConfig(({ mode }) => ({
  base: './',
  publicDir: false,
  server: {
    cors: false,
    fs: {
      deny: ['.env', '.env.*', '.npmrc', '*.{crt,pem,key,p12,pfx}', '**/.git/**',
        '**/.rsc/**', '**/.codex/**', '**/.agents/**', '**/.aws/**',
        '**/01-TOOLS/**', '**/02-DOCS/**', '**/data/**'],
    },
  },
  plugins: [tailwindcss(), marketDataFiles(mode !== 'pages')],
}));
