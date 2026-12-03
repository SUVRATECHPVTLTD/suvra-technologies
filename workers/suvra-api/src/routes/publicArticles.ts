import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createDatabaseClient } from '../db/client';
import { ARTICLE_CATEGORIES, type ArticleCategory } from '../db/constants';
import { createCmsArticlesRepository } from '../db/repositories/cmsArticlesRepository';
import { SlugFieldSchema } from '../lib/cms/contentValidation';
import { isValidD1DatabaseBinding } from '../lib/db/boundary';
import { ApiError, jsonErrorResponse } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { RATE_LIMIT_POLICIES, type RateLimiterAdapter } from '../lib/security/rateLimit';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import type { AppContextEnv } from '../types/api';
import { parsePaginationQuery } from './helpers';

export interface PublicArticlesRoutesDeps {
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

const CategoryFilterSchema = z.enum(ARTICLE_CATEGORIES);

export function createPublicArticleRoutes(deps: PublicArticlesRoutesDeps): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  const rateLimit = createRateLimitMiddleware({
    resolveAdapter: deps.resolveRateLimiter,
    policy: RATE_LIMIT_POLICIES.publicContent,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  routes.use('/articles', rateLimit);
  routes.use('/articles/*', rateLimit);

  routes.get('/articles', async (c) => {
    const config = c.get('runtimeConfig');
    c.header('Cache-Control', 'no-store');

    if (!config.enablePublicCmsApi) {
      throw new ApiError(
        503,
        'SERVICE_UNAVAILABLE',
        'Public CMS content API is currently disabled in this environment.'
      );
    }

    if (!isValidD1DatabaseBinding(c.env?.DB)) {
      throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Content database binding is not available.');
    }

    const pagination = parsePaginationQuery(c);
    const rawCategory = c.req.query('category');
    let category: ArticleCategory | undefined;
    if (rawCategory !== undefined) {
      const parsed = CategoryFilterSchema.safeParse(rawCategory);
      if (!parsed.success) {
        throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid category filter parameter.', {
          category: ['Unsupported article category filter.'],
        });
      }
      category = parsed.data;
    }

    const repo = createCmsArticlesRepository(createDatabaseClient(c.env.DB), c.env.DB);
    const page = await repo.listPublicPublished({
      ...(category ? { category } : {}),
      ...(pagination.limit !== undefined ? { limit: pagination.limit } : {}),
      ...(pagination.offset !== undefined ? { offset: pagination.offset } : {}),
    });

    return c.json({ success: true, data: page }, 200);
  });

  routes.get('/articles/:slug', async (c) => {
    const config = c.get('runtimeConfig');
    c.header('Cache-Control', 'no-store');

    if (!config.enablePublicCmsApi) {
      throw new ApiError(
        503,
        'SERVICE_UNAVAILABLE',
        'Public CMS content API is currently disabled in this environment.'
      );
    }

    if (!isValidD1DatabaseBinding(c.env?.DB)) {
      throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Content database binding is not available.');
    }

    const parsedSlug = SlugFieldSchema.safeParse(c.req.param('slug'));
    if (!parsedSlug.success) {
      throw new ApiError(404, 'NOT_FOUND', 'Article was not found.');
    }

    const repo = createCmsArticlesRepository(createDatabaseClient(c.env.DB), c.env.DB);
    const article = await repo.getPublicPublishedBySlug(parsedSlug.data);

    if (!article) {
      throw new ApiError(404, 'NOT_FOUND', 'Article was not found.');
    }

    return c.json({ success: true, data: { article } }, 200);
  });

  routes.all('/articles', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/articles.');
  });

  routes.all('/articles/:slug', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/articles/:slug.');
  });

  return routes;
}
