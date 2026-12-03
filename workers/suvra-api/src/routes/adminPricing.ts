import { Hono, type Context } from 'hono';
import { createDatabaseClient } from '../db/client';
import { createPricingRepository } from '../db/repositories/pricingRepository';
import type { ZeroTrustJwtVerifier } from '../lib/auth/jwt';
import { PricingDraftPayloadSchema } from '../lib/cms/contentValidation';
import { jsonErrorResponse } from '../lib/errors';
import { parseSecureJsonBody } from '../lib/http/json';
import type { SecurityAuditSink } from '../lib/security/audit';
import { RATE_LIMIT_POLICIES, type RateLimiterAdapter } from '../lib/security/rateLimit';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import { requirePermission } from '../middleware/rbac';
import { createZeroTrustAuthMiddleware } from '../middleware/zeroTrustAuth';
import type { AppContextEnv } from '../types/api';
import {
  ApproveRevisionBodySchema,
  assertValidRevisionNumber,
  assertVerifiedServiceId,
  buildAuditActorContext,
  ExpectedVersionBodySchema,
  parsePaginationQuery,
  PublishRevisionBodySchema,
  RejectRevisionBodySchema,
  requireD1,
  RestoreRevisionBodySchema,
  throwForWorkflowFailure,
  UnpublishBodySchema,
} from './helpers';

export interface AdminPricingRoutesDeps {
  jwtVerifier: ZeroTrustJwtVerifier;
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

export function createAdminPricingRoutes(deps: AdminPricingRoutesDeps): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  const rateLimit = createRateLimitMiddleware({
    resolveAdapter: deps.resolveRateLimiter,
    policy: RATE_LIMIT_POLICIES.admin,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  const auth = createZeroTrustAuthMiddleware({
    jwtVerifier: deps.jwtVerifier,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  routes.use('/admin/pricing', rateLimit, auth);
  routes.use('/admin/pricing/*', rateLimit, auth);

  routes.get(
    '/admin/pricing',
    requirePermission('pricing:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const repo = createPricingRepository(createDatabaseClient(d1), d1);
      const items = await repo.listAllForAdmin();

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: { items } }, 200);
    }
  );

  routes.get(
    '/admin/pricing/:serviceId',
    requirePermission('pricing:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const serviceId = assertVerifiedServiceId(c.req.param('serviceId'));
      const repo = createPricingRepository(createDatabaseClient(d1), d1);
      const detail = await repo.getAdminDetailWithRevisions(serviceId);

      if (!detail) {
        return jsonErrorResponse(c, 404, 'NOT_FOUND', 'Pricing configuration was not found.');
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: detail }, 200);
    }
  );

  routes.get(
    '/admin/pricing/:serviceId/revisions',
    requirePermission('pricing:history', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const serviceId = assertVerifiedServiceId(c.req.param('serviceId'));
      const pagination = parsePaginationQuery(c);
      const repo = createPricingRepository(createDatabaseClient(d1), d1);
      const page = await repo.listRevisionsForService(
        serviceId,
        pagination.limit ?? 25,
        pagination.offset ?? 0
      );

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: page }, 200);
    }
  );

  routes.patch(
    '/admin/pricing/:serviceId/draft',
    requirePermission('pricing:draft_write', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const serviceId = assertVerifiedServiceId(c.req.param('serviceId'));
      const payload = await parseSecureJsonBody(c, PricingDraftPayloadSchema, {
        maxDepth: 5,
        maxKeys: 80,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createPricingRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.saveDraftRevision({
        serviceId,
        payload,
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: outcome.data }, 200);
    }
  );

  routes.post(
    '/admin/pricing/:serviceId/submit-review',
    requirePermission('pricing:submit_review', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const serviceId = assertVerifiedServiceId(c.req.param('serviceId'));
      const body = await parseSecureJsonBody(c, ExpectedVersionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createPricingRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.submitRevisionForReview({
        serviceId,
        ...(body.revisionId ? { revisionId: body.revisionId } : {}),
        expectedVersion: body.expectedVersion,
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: outcome.data }, 200);
    }
  );

  routes.post(
    '/admin/pricing/:serviceId/approve',
    requirePermission('pricing:approve', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const serviceId = assertVerifiedServiceId(c.req.param('serviceId'));
      const body = await parseSecureJsonBody(c, ApproveRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createPricingRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.approveRevision({
        serviceId,
        revisionId: body.revisionId,
        expectedVersion: body.expectedVersion,
        ...(body.approvalNote !== undefined ? { approvalNote: body.approvalNote } : {}),
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: outcome.data }, 200);
    }
  );

  routes.post(
    '/admin/pricing/:serviceId/reject',
    requirePermission('pricing:approve', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const serviceId = assertVerifiedServiceId(c.req.param('serviceId'));
      const body = await parseSecureJsonBody(c, RejectRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createPricingRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.rejectRevision({
        serviceId,
        revisionId: body.revisionId,
        expectedVersion: body.expectedVersion,
        reason: body.reason,
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: outcome.data }, 200);
    }
  );

  routes.post(
    '/admin/pricing/:serviceId/publish',
    requirePermission('pricing:publish', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const serviceId = assertVerifiedServiceId(c.req.param('serviceId'));
      const config = c.get('runtimeConfig');
      const body = await parseSecureJsonBody(c, PublishRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createPricingRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.publishRevision({
        serviceId,
        revisionId: body.revisionId,
        expectedVersion: body.expectedVersion,
        actor: buildAuditActorContext(c),
        enablePricingPublication: config.enablePricingPublication,
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: outcome.data }, 200);
    }
  );

  routes.post(
    '/admin/pricing/:serviceId/unpublish',
    requirePermission('pricing:unpublish', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const serviceId = assertVerifiedServiceId(c.req.param('serviceId'));
      const body = await parseSecureJsonBody(c, UnpublishBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createPricingRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.unpublishServicePricing({
        serviceId,
        expectedVersion: body.expectedVersion,
        ...(body.reason !== undefined ? { reason: body.reason } : {}),
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: outcome.data }, 200);
    }
  );

  routes.post(
    '/admin/pricing/:serviceId/revisions/:rev/restore',
    requirePermission('pricing:draft_write', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const serviceId = assertVerifiedServiceId(c.req.param('serviceId'));
      const revisionNumber = assertValidRevisionNumber(c.req.param('rev'));
      const body = await parseSecureJsonBody(c, RestoreRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 5,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createPricingRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.restoreRevisionToDraft({
        serviceId,
        revisionNumber,
        expectedVersion: body.expectedVersion,
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: outcome.data }, 200);
    }
  );

  const methodNotAllowed = (allow: string, path: string) => (c: Context<AppContextEnv>) => {
    c.header('Allow', allow);
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', `Method not allowed for ${path}.`);
  };

  routes.all('/admin/pricing', methodNotAllowed('GET, HEAD, OPTIONS', '/api/admin/pricing'));
  routes.all('/admin/pricing/:serviceId', methodNotAllowed('GET, HEAD, OPTIONS', '/api/admin/pricing/:serviceId'));
  routes.all(
    '/admin/pricing/:serviceId/revisions',
    methodNotAllowed('GET, HEAD, OPTIONS', '/api/admin/pricing/:serviceId/revisions')
  );
  routes.all('/admin/pricing/:serviceId/draft', methodNotAllowed('PATCH, OPTIONS', '/api/admin/pricing/:serviceId/draft'));
  routes.all('/admin/pricing/:serviceId/submit-review', methodNotAllowed('POST, OPTIONS', '/api/admin/pricing/:serviceId/submit-review'));
  routes.all('/admin/pricing/:serviceId/approve', methodNotAllowed('POST, OPTIONS', '/api/admin/pricing/:serviceId/approve'));
  routes.all('/admin/pricing/:serviceId/reject', methodNotAllowed('POST, OPTIONS', '/api/admin/pricing/:serviceId/reject'));
  routes.all('/admin/pricing/:serviceId/publish', methodNotAllowed('POST, OPTIONS', '/api/admin/pricing/:serviceId/publish'));
  routes.all('/admin/pricing/:serviceId/unpublish', methodNotAllowed('POST, OPTIONS', '/api/admin/pricing/:serviceId/unpublish'));
  routes.all(
    '/admin/pricing/:serviceId/revisions/:rev/restore',
    methodNotAllowed('POST, OPTIONS', '/api/admin/pricing/:serviceId/revisions/:rev/restore')
  );

  return routes;
}
