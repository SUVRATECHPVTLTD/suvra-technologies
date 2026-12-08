import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ command, mode }) => {
  const rootDir = import.meta.dirname;
  const env = loadEnv(mode, rootDir, '');
  const apiProxyTarget = (env.VITE_API_PROXY_TARGET || 'http://127.0.0.1:8787').trim();

  const isBuild = command === 'build';
  const isE2eMode = mode === 'e2e';
  const buildProfile = (env.VITE_ADMIN_BUILD_PROFILE || process.env.VITE_ADMIN_BUILD_PROFILE || '').trim();
  const localDevAuthFlag = (env.VITE_ENABLE_LOCAL_DEV_AUTH || process.env.VITE_ENABLE_LOCAL_DEV_AUTH || '').trim();
  const devAuthRequested = localDevAuthFlag === 'true';

  const prodPublicDir = path.resolve(rootDir, '../../dist');
  const prodAdminDir = path.resolve(rootDir, '../../dist-admin');
  const configuredOutDirRaw = (env.VITE_ADMIN_OUT_DIR || process.env.VITE_ADMIN_OUT_DIR || '').trim();
  const outDir = configuredOutDirRaw ? path.resolve(rootDir, configuredOutDirRaw) : prodAdminDir;

  if (isBuild && !isE2eMode) {
    if (devAuthRequested) {
      throw new Error(
        'SECURITY BUILD ERROR: VITE_ENABLE_LOCAL_DEV_AUTH=true is forbidden in normal production builds. Use "vite build --mode e2e" with VITE_ADMIN_BUILD_PROFILE=e2e and an isolated VITE_ADMIN_OUT_DIR.'
      );
    }
    if (buildProfile === 'e2e') {
      throw new Error(
        'SECURITY BUILD ERROR: VITE_ADMIN_BUILD_PROFILE=e2e is only allowed with Vite "--mode e2e".'
      );
    }
  }

  if (isBuild && isE2eMode) {
    if (buildProfile !== 'e2e') {
      throw new Error(
        'SECURITY BUILD ERROR: Vite "--mode e2e" requires VITE_ADMIN_BUILD_PROFILE=e2e.'
      );
    }
    if (!configuredOutDirRaw) {
      throw new Error(
        'SECURITY BUILD ERROR: E2E build mode requires an explicit non-production VITE_ADMIN_OUT_DIR.'
      );
    }
    if (
      outDir === prodPublicDir ||
      outDir === prodAdminDir ||
      outDir.startsWith(`${prodPublicDir}${path.sep}`) ||
      outDir.startsWith(`${prodAdminDir}${path.sep}`)
    ) {
      throw new Error(
        `SECURITY BUILD ERROR: E2E build output directory (${outDir}) must not target production dist/ or dist-admin/.`
      );
    }
  }

  const requestedDevHost = (env.VITE_DEV_HOST || process.env.VITE_DEV_HOST || '127.0.0.1').trim() || '127.0.0.1';
  const loopbackHosts = new Set(['127.0.0.1', 'localhost', '::1']);
  const isLoopbackHost = loopbackHosts.has(requestedDevHost);
  if (!isLoopbackHost && (env.ALLOW_UNTRUSTED_DEV_BIND || process.env.ALLOW_UNTRUSTED_DEV_BIND) !== 'true') {
    throw new Error(
      `SECURITY CONFIG ERROR: Non-loopback dev host "${requestedDevHost}" requires ALLOW_UNTRUSTED_DEV_BIND=true (local dev auth UI will remain disabled).`
    );
  }

  return {
    root: rootDir,
    plugins: [react(), tailwindcss()],
    define: {
      'import.meta.env.VITE_LOCAL_DEV_UNTRUSTED_HOST': JSON.stringify(isLoopbackHost ? 'false' : 'true'),
      ...(isBuild && !isE2eMode
        ? {
            'import.meta.env.VITE_ENABLE_LOCAL_DEV_AUTH': JSON.stringify('false'),
            'import.meta.env.VITE_ADMIN_BUILD_PROFILE': JSON.stringify('production'),
          }
        : {}),
    },
    build: {
      outDir,
      emptyOutDir: true,
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/lucide-react')) {
              return 'icons';
            }
            if (
              id.includes('node_modules/react/') ||
              id.includes('node_modules/react-dom/') ||
              id.includes('node_modules/react-router')
            ) {
              return 'vendor';
            }
            return undefined;
          },
        },
      },
    },
    server: {
      port: 3001,
      host: requestedDevHost,
      proxy: {
        '/api': {
          target: apiProxyTarget,
          changeOrigin: true,
        },
      },
    },
    preview: {
      port: 4174,
      host: '127.0.0.1',
      proxy: {
        '/api': {
          target: apiProxyTarget,
          changeOrigin: true,
        },
      },
    },
  };
});
