import { Hono, type Context } from 'hono';
import { createDatabaseClient } from '../db/client';
import { PRICING_CURRENCY, PRICING_LOCALE, VERIFIED_SERVICE_SLUGS } from '../db/constants';
import { createPricingRepository } from '../db/repositories/pricingRepository';
import { isValidD1DatabaseBinding } from '../lib/db/boundary';
import { ApiError, jsonErrorResponse } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { RATE_LIMIT_POLICIES, type RateLimiterAdapter } from '../lib/security/rateLimit';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import type { AppContextEnv } from '../types/api';

export interface PublicPricingRoutesDeps {
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

export function createPublicPricingRoutes(deps: PublicPricingRoutesDeps): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  const rateLimit = createRateLimitMiddleware({
    resolveAdapter: deps.resolveRateLimiter,
    policy: RATE_LIMIT_POLICIES.publicContent,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  routes.use('/pricing', rateLimit);
  routes.use('/pricing/*', rateLimit);

  /**
   * Returns a published-only collection of approved commercial pricing snapshots.
   * When ENABLE_PRICING_PUBLICATION !== 'true', fails closed with an empty published collection
   * so frontends strictly render Custom Pricing and zero draft prices are exposed.
   */
  routes.get('/pricing', async (c) => {
    const config = c.get('runtimeConfig');
    c.header('Cache-Control', 'no-store');

    if (!config.enablePricingPublication) {
      return c.json(
        {
          success: true,
          data: {
            publicationEnabled: false,
            mode: 'published_only',
            currency: PRICING_CURRENCY,
            locale: PRICING_LOCALE,
            services: [],
          },
        },
        200
      );
    }

    if (!isValidD1DatabaseBinding(c.env?.DB)) {
      throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Pricing database binding is not available.');
    }

    const repo = createPricingRepository(createDatabaseClient(c.env.DB), c.env.DB);
    const services = await repo.listPublicPublished();

    return c.json(
      {
        success: true,
        data: {
          publicationEnabled: true,
          mode: 'published_only',
          currency: PRICING_CURRENCY,
          locale: PRICING_LOCALE,
          services,
        },
      },
      200
    );
  });

  routes.get('/pricing/:serviceId', async (c) => {
    const serviceId = c.req.param('serviceId')?.trim() ?? '';
    if (!(VERIFIED_SERVICE_SLUGS as readonly string[]).includes(serviceId)) {
      throw new ApiError(404, 'NOT_FOUND', 'Requested service was not found.');
    }

    const config = c.get('runtimeConfig');
    c.header('Cache-Control', 'no-store');

    if (!config.enablePricingPublication) {
      return c.json(
        {
          success: true,
          data: {
            publicationEnabled: false,
            published: false,
            serviceId,
            pricingType: 'unpublished',
            startingPrice: null,
            currency: PRICING_CURRENCY,
            locale: PRICING_LOCALE,
            displayLabel: 'Custom Pricing',
          },
        },
        200
      );
    }

    if (!isValidD1DatabaseBinding(c.env?.DB)) {
      throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Pricing database binding is not available.');
    }

    const repo = createPricingRepository(createDatabaseClient(c.env.DB), c.env.DB);
    const published = await repo.getPublicPublishedByServiceId(serviceId);

    if (!published) {
      return c.json(
        {
          success: true,
          data: {
            publicationEnabled: true,
            published: false,
            serviceId,
            pricingType: 'unpublished',
            startingPrice: null,
            currency: PRICING_CURRENCY,
            locale: PRICING_LOCALE,
            displayLabel: 'Custom Pricing',
          },
        },
        200
      );
    }

    return c.json(
      {
        success: true,
        data: {
          publicationEnabled: true,
          published: true,
          ...published,
        },
      },
      200
    );
  });

  routes.all('/pricing', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/pricing.');
  });

  routes.all('/pricing/:serviceId', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/pricing/:serviceId.');
  });

  return routes;
}
