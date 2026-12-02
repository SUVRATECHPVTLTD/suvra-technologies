import { Hono, type Context } from 'hono';
import { D1EnquiryTransactionService } from '../db/repositories/enquiryTransactionService';
import { isValidD1DatabaseBinding } from '../lib/db/boundary';
import {
  CanonicalEnquiryPayloadSchema,
  normalizeAndValidateEnquiry,
} from '../lib/enquiries/validation';
import { ApiError, jsonErrorResponse } from '../lib/errors';
import { parseSecureJsonBody } from '../lib/http/json';
import type { EnquiryNotificationAdapter } from '../lib/notifications/enquiryNotifier';
import type { SecurityAuditSink } from '../lib/security/audit';
import { validateIdempotencyKey } from '../lib/security/idempotency';
import {
  extractClientIp,
  RATE_LIMIT_POLICIES,
  type RateLimiterAdapter,
} from '../lib/security/rateLimit';
import type { TurnstileVerifier } from '../lib/security/turnstile';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import type { AppContextEnv } from '../types/api';

export interface EnquiryRoutesDeps {
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  turnstileVerifier: TurnstileVerifier;
  auditSink?: SecurityAuditSink;
  notificationAdapter?: EnquiryNotificationAdapter;
}

export function createEnquiryRoutes(deps: EnquiryRoutesDeps): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();
  const transactionService = new D1EnquiryTransactionService();

  const rateLimit = createRateLimitMiddleware({
    resolveAdapter: deps.resolveRateLimiter,
    policy: RATE_LIMIT_POLICIES.enquiry,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  const handleIntake = (endpoint: 'enquiries' | 'contact') => {
    return async (c: Context<AppContextEnv>) => {
      const config = c.get('runtimeConfig');
      if (!config.enableEnquiryIntake) {
        throw new ApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'Enquiry intake is currently disabled in this environment.'
        );
      }

      if (!isValidD1DatabaseBinding(c.env?.DB)) {
        throw new ApiError(
          503,
          'SERVICE_UNAVAILABLE',
          'Enquiry database is not available in this environment.'
        );
      }

      const rawIdempotencyKey = c.req.header('Idempotency-Key');
      const idempotencyKey = validateIdempotencyKey(rawIdempotencyKey);
      if (!idempotencyKey) {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          'Idempotency-Key header is required for enquiry submission.',
          { idempotencyKey: ['Idempotency-Key header is required.'] }
        );
      }

      const parsedPayload = await parseSecureJsonBody(c, CanonicalEnquiryPayloadSchema, {
        maxDepth: 6,
        maxKeys: 32,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const normalized = normalizeAndValidateEnquiry(parsedPayload, {
        endpoint,
        config,
      });

      const resolvedAuditSink = c.get('requestAuditSink') ?? deps.auditSink;

      const result = await transactionService.submitAtomic({
        d1: c.env.DB,
        config,
        requestId: c.get('requestId'),
        idempotencyKey,
        normalized,
        turnstileExpectedAction: endpoint === 'contact' ? 'contact_submit' : 'enquiry_submit',
        remoteIp: extractClientIp(c.req.raw.headers),
        ipHash: c.get('clientIpHash') ?? null,
        turnstileVerifier: deps.turnstileVerifier,
        ...(resolvedAuditSink ? { auditSink: resolvedAuditSink } : {}),
        ...(deps.notificationAdapter ? { notificationAdapter: deps.notificationAdapter } : {}),
      });

      c.header('Cache-Control', 'no-store');
      if (result.replayed) {
        c.header('X-Idempotency-Replayed', 'true');
      }

      return c.json(
        {
          success: true,
          data: result.confirmation,
        },
        201
      );
    };
  };

  routes.use('/enquiries', rateLimit);
  routes.use('/contact', rateLimit);

  routes.post('/enquiries', handleIntake('enquiries'));
  routes.post('/contact', handleIntake('contact'));

  routes.all('/enquiries', (c) => {
    c.header('Allow', 'POST, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/enquiries.');
  });

  routes.all('/contact', (c) => {
    c.header('Allow', 'POST, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/contact.');
  });

  return routes;
}
