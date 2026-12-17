import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import { defineConfig, loadEnv } from 'vite';
import {
  getAllPrerenderRoutes,
  injectPrerenderedRouteHtml,
} from './src/config/prerenderCatalog.ts';
import {
  buildRobotsTxt,
  buildSitemapXml,
  isApprovedPublicOrigin,
  isNonIndexablePreviewOrigin,
  type PublicOriginApprovalOptions,
} from './src/config/seoRoutes.ts';
import { LEGAL_POLICY_LIST, isPolicyPublished } from './src/data/legalPolicies.ts';

function resolveEnvSiteOrigin(envMap: Record<string, string | undefined>): string {
  const raw =
    envMap.VITE_SITE_URL ||
    envMap.SITE_URL ||
    envMap.APP_URL ||
    '';
  return raw.trim().replace(/\/$/, '');
}

function resolveOriginApprovalOptions(
  envMap: Record<string, string | undefined>
): PublicOriginApprovalOptions {
  return {
    customDomainMigrationApproved:
      (envMap.CUSTOM_DOMAIN_MIGRATION_APPROVED || envMap.VITE_CUSTOM_DOMAIN_MIGRATION_APPROVED) ===
      'true',
    approvedCustomOrigin: (
      envMap.APPROVED_CUSTOM_PUBLIC_ORIGIN ||
      envMap.VITE_APPROVED_CUSTOM_PUBLIC_ORIGIN ||
      ''
    )
      .trim()
      .replace(/\/$/, ''),
  };
}

function isEnvIndexingAllowed(siteOrigin: string, envMap: Record<string, string | undefined>): boolean {
  const flag =
    (envMap.VITE_ALLOW_INDEXING || envMap.ALLOW_INDEXING) === 'true';
  const explicitProdUrl = Boolean(
    (envMap.VITE_SITE_URL || envMap.SITE_URL || '').trim()
  );
  return flag && explicitProdUrl && isApprovedPublicOrigin(siteOrigin, resolveOriginApprovalOptions(envMap));
}

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function buildEnvironmentHeadersFile(
  allowIndexing: boolean,
  isPreview: boolean,
  envMap: Record<string, string | undefined>
): string {
  const enableHsts = !isPreview && envMap.ENABLE_HSTS === 'true';
  const globalHeaders = [
    '/*',
    "  Content-Security-Policy: default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: https:; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; frame-ancestors 'self'; base-uri 'self'; form-action 'self' mailto: https://wa.me; object-src 'none';",
    '  X-Frame-Options: SAMEORIGIN',
    '  X-Content-Type-Options: nosniff',
    '  Referrer-Policy: strict-origin-when-cross-origin',
    '  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()',
    '  X-XSS-Protection: 0',
    ...(isPreview || !allowIndexing ? ['  X-Robots-Tag: noindex, nofollow'] : []),
    ...(enableHsts ? ['  Strict-Transport-Security: max-age=15552000'] : []),
  ].join('\n');

  const globalNoIndex = isPreview || !allowIndexing;
  const unpublishedLegalRules = LEGAL_POLICY_LIST.filter(
    (policy) => !isPolicyPublished(policy)
  )
    .flatMap((policy) => [
      '',
      `${policy.route}`,
      ...(globalNoIndex ? [] : ['  X-Robots-Tag: noindex, nofollow']),
      '  Cache-Control: public, max-age=0, must-revalidate',
      '',
      `${policy.route}/`,
      ...(globalNoIndex ? [] : ['  X-Robots-Tag: noindex, nofollow']),
      '  Cache-Control: public, max-age=0, must-revalidate',
    ])
    .join('\n');

  const cacheRules = [
    '',
    '/assets/*',
    '  Cache-Control: public, max-age=31536000, immutable',
    '',
    '/brand/*',
    '  Cache-Control: public, max-age=604800',
    '',
    '/icons/*',
    '  Cache-Control: public, max-age=604800',
    '',
    '/theme-init.js',
    '  Cache-Control: public, max-age=86400',
    '',
    '/index.html',
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/404',
    ...(globalNoIndex ? [] : ['  X-Robots-Tag: noindex, nofollow']),
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/404.html',
    ...(globalNoIndex ? [] : ['  X-Robots-Tag: noindex, nofollow']),
    '  Cache-Control: public, max-age=0, must-revalidate',
    '',
    '/admin',
    ...(globalNoIndex ? [] : ['  X-Robots-Tag: noindex, nofollow']),
    '  Cache-Control: no-store',
    '',
    '/admin/*',
    ...(globalNoIndex ? [] : ['  X-Robots-Tag: noindex, nofollow']),
    '  Cache-Control: no-store',
    '',
    '/api/*',
    ...(globalNoIndex ? [] : ['  X-Robots-Tag: noindex, nofollow']),
    '  Cache-Control: no-store',
    '',
    '/robots.txt',
    '  Cache-Control: public, max-age=3600',
    '',
    '/sitemap.xml',
    '  Cache-Control: public, max-age=3600',
    '',
  ].join('\n');

  return `${globalHeaders}\n${unpublishedLegalRules}\n${cacheRules}`;
}

export default defineConfig(({ mode }) => {
  const fileEnv = loadEnv(mode, process.cwd(), '');
  const mergedEnv: Record<string, string | undefined> = {
    ...fileEnv,
    ...process.env,
  };
  const envOrigin = resolveEnvSiteOrigin(mergedEnv);
  const originApprovalOpts = resolveOriginApprovalOptions(mergedEnv);
  const explicitSiteUrl = (mergedEnv.VITE_SITE_URL || mergedEnv.SITE_URL || '').trim().replace(/\/$/, '');
  const allowIndexing = isEnvIndexingAllowed(envOrigin, mergedEnv);
  const gscVerification = (
    mergedEnv.VITE_GSC_VERIFICATION ||
    mergedEnv.GOOGLE_SITE_VERIFICATION ||
    ''
  ).trim();

  let resolvedOutDir = path.resolve(import.meta.dirname, 'dist');

  return {
    define: {
      'import.meta.env.VITE_PREVIEW_URL': JSON.stringify(
        (mergedEnv.APP_URL || '').trim().replace(/\/$/, '')
      ),
      'import.meta.env.VITE_SITE_URL': JSON.stringify(explicitSiteUrl),
      'import.meta.env.VITE_ALLOW_INDEXING': JSON.stringify(
        allowIndexing ? 'true' : 'false'
      ),
      'import.meta.env.VITE_CUSTOM_DOMAIN_MIGRATION_APPROVED': JSON.stringify(
        originApprovalOpts.customDomainMigrationApproved ? 'true' : 'false'
      ),
      'import.meta.env.VITE_APPROVED_CUSTOM_PUBLIC_ORIGIN': JSON.stringify(
        originApprovalOpts.approvedCustomOrigin || ''
      ),
      'import.meta.env.VITE_GSC_VERIFICATION': JSON.stringify(gscVerification),
    },
    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'suvra-dynamic-seo-and-prerender',
        configResolved(config) {
          resolvedOutDir = path.resolve(config.root, config.build.outDir);
        },
        transformIndexHtml(html) {
          const robotsContent = allowIndexing ? 'index, follow' : 'noindex, nofollow';
          let nextHtml = html.replace(
            /<meta name="robots" content="[^"]*"\s*\/?>/,
            `<meta name="robots" content="${robotsContent}" />`
          );

          if (envOrigin) {
            const absOgImage = escapeHtmlAttr(`${envOrigin}/brand/social/og-image-1200x630.png`);
            nextHtml = nextHtml
              .replace(
                /<meta property="og:image" content="[^"]*"\s*\/?>/,
                `<meta property="og:image" content="${absOgImage}" />`
              )
              .replace(
                /<meta name="twitter:image" content="[^"]*"\s*\/?>/,
                `<meta name="twitter:image" content="${absOgImage}" />`
              );
          }

          if (gscVerification) {
            const verificationTag = `<meta name="google-site-verification" content="${escapeHtmlAttr(gscVerification)}" />`;
            if (/<meta\s+name="google-site-verification"[^>]*\/?>/i.test(nextHtml)) {
              nextHtml = nextHtml.replace(
                /<meta\s+name="google-site-verification"[^>]*\/?>/i,
                verificationTag
              );
            } else {
              nextHtml = nextHtml.replace('</head>', `    ${verificationTag}\n  </head>`);
            }
          }

          return nextHtml;
        },
        configureServer(server) {
          server.middlewares.use((req, res, next) => {
            const reqUrl = (req.url || '').split('?')[0];
            if (reqUrl.startsWith('/assets/aistudio')) {
              res.statusCode = 404;
              res.end('Not found');
              return;
            }
            if (reqUrl !== '/robots.txt' && reqUrl !== '/sitemap.xml') {
              return next();
            }

            const host = req.headers['x-forwarded-host'] || req.headers.host;
            const proto = req.headers['x-forwarded-proto'] || 'http';
            const requestOrigin =
              envOrigin || (host ? `${proto}://${host}` : 'http://localhost:3000');
            const isPreview =
              !allowIndexing || isNonIndexablePreviewOrigin(requestOrigin, originApprovalOpts);

            if (reqUrl === '/robots.txt') {
              res.setHeader('Content-Type', 'text/plain; charset=utf-8');
              res.end(buildRobotsTxt(requestOrigin, allowIndexing, originApprovalOpts));
              return;
            }

            res.setHeader('Content-Type', 'application/xml; charset=utf-8');
            res.end(buildSitemapXml(requestOrigin, isPreview));
          });
        },
        closeBundle(error?: Error) {
          if (error) return;
          if (!fs.existsSync(resolvedOutDir)) return;

          fs.rmSync(path.join(resolvedOutDir, 'assets', 'aistudio'), {
            recursive: true,
            force: true,
          });

          const buildOrigin = envOrigin || 'http://localhost:3000';
          const isPreview =
            !allowIndexing || isNonIndexablePreviewOrigin(buildOrigin, originApprovalOpts);

          fs.writeFileSync(
            path.join(resolvedOutDir, 'robots.txt'),
            buildRobotsTxt(buildOrigin, allowIndexing, originApprovalOpts),
            'utf8'
          );
          fs.writeFileSync(
            path.join(resolvedOutDir, 'sitemap.xml'),
            buildSitemapXml(buildOrigin, isPreview),
            'utf8'
          );
          fs.writeFileSync(
            path.join(resolvedOutDir, '_headers'),
            buildEnvironmentHeadersFile(allowIndexing, isPreview, mergedEnv),
            'utf8'
          );

          // Static build-time prerendering for all 57 public routes + 404 fallback
          const rootIndexPath = path.join(resolvedOutDir, 'index.html');
          if (fs.existsSync(rootIndexPath)) {
            const templateHtml = fs.readFileSync(rootIndexPath, 'utf8');
            const renderOptions = {
              siteUrl: explicitSiteUrl,
              allowIndexing,
              gscVerification,
              customDomainMigrationApproved: originApprovalOpts.customDomainMigrationApproved,
              approvedCustomOrigin: originApprovalOpts.approvedCustomOrigin,
            };

            for (const route of getAllPrerenderRoutes()) {
              const rendered = injectPrerenderedRouteHtml(templateHtml, route, renderOptions);
              if (route === '/') {
                fs.writeFileSync(rootIndexPath, rendered.html, 'utf8');
              } else {
                const relDir = route.replace(/^\/+/, '');
                const routeDir = path.join(resolvedOutDir, relDir);
                fs.mkdirSync(routeDir, { recursive: true });
                fs.writeFileSync(path.join(routeDir, 'index.html'), rendered.html, 'utf8');
              }
            }

            const notFoundRendered = injectPrerenderedRouteHtml(
              templateHtml,
              '/404-not-found',
              renderOptions
            );
            fs.writeFileSync(
              path.join(resolvedOutDir, '404.html'),
              notFoundRendered.html,
              'utf8'
            );
          }
        },
      },
    ],
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      rolldownOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/react-dom') || id.includes('node_modules/react/')) {
              return 'react-vendor';
            }
            if (id.includes('node_modules/react-router')) {
              return 'router-vendor';
            }
            if (id.includes('node_modules/motion') || id.includes('node_modules/framer-motion')) {
              return 'motion-vendor';
            }
            if (id.includes('node_modules/lucide-react')) {
              return 'icons-vendor';
            }
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
