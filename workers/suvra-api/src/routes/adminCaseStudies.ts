import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createDatabaseClient } from '../db/client';
import { CMS_RESOURCE_STATUSES, type CmsResourceStatus } from '../db/constants';
import { createCmsCaseStudiesRepository } from '../db/repositories/cmsCaseStudiesRepository';
import type { ZeroTrustJwtVerifier } from '../lib/auth/jwt';
import {
  CreateCaseStudyPayloadSchema,
  CreateClientAuthorizationSchema,
  RevokeClientAuthorizationSchema,
  UpdateCaseStudyDraftPayloadSchema,
} from '../lib/cms/contentValidation';
import { ApiError, jsonErrorResponse } from '../lib/errors';
import { parseSecureJsonBody } from '../lib/http/json';
import type { SecurityAuditSink } from '../lib/security/audit';
import { RATE_LIMIT_POLICIES, type RateLimiterAdapter } from '../lib/security/rateLimit';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import { requirePermission } from '../middleware/rbac';
import { createZeroTrustAuthMiddleware } from '../middleware/zeroTrustAuth';
import type { AppContextEnv } from '../types/api';
import {
  ApproveRevisionBodySchema,
  assertValidResourceId,
  assertValidRevisionNumber,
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

export interface AdminCaseStudiesRoutesDeps {
  jwtVerifier: ZeroTrustJwtVerifier;
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

const StatusFilterSchema = z.enum(CMS_RESOURCE_STATUSES);

export function createAdminCaseStudyRoutes(deps: AdminCaseStudiesRoutesDeps): Hono<AppContextEnv> {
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

  routes.use('/admin/case-studies', rateLimit, auth);
  routes.use('/admin/case-studies/*', rateLimit, auth);

  routes.get(
    '/admin/case-studies',
    requirePermission('cms:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const pagination = parsePaginationQuery(c);
      const rawStatus = c.req.query('status');
      let status: CmsResourceStatus | undefined;
      if (rawStatus !== undefined) {
        const parsedStatus = StatusFilterSchema.safeParse(rawStatus);
        if (!parsedStatus.success) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid status filter parameter.', {
            status: ['Unsupported case study status filter.'],
          });
        }
        status = parsedStatus.data;
      }

      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);
      const page = await repo.listForAdmin({
        ...(status ? { status } : {}),
        ...(pagination.limit !== undefined ? { limit: pagination.limit } : {}),
        ...(pagination.offset !== undefined ? { offset: pagination.offset } : {}),
      });

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: page }, 200);
    }
  );

  routes.post(
    '/admin/case-studies',
    requirePermission('cms:draft_write', deps.auditSink),
    requirePermission('seo:draft_write', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const payload = await parseSecureJsonBody(c, CreateCaseStudyPayloadSchema, {
        maxDepth: 6,
        maxKeys: 120,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.createDraft({
        rawInput: payload,
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        if (outcome.code === 'CONFLICT') {
          throw new ApiError(409, 'CONFLICT', outcome.message, {
            slug: [outcome.message],
          });
        }
        throwForWorkflowFailure({
          ok: false,
          code: 'PRECONDITION_FAILED',
          message: outcome.message,
        });
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: outcome.data }, 201);
    }
  );

  routes.get(
    '/admin/case-studies/:id',
    requirePermission('cms:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Case study ID');
      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);
      const detail = await repo.getAdminDetail(id);

      if (!detail) {
        throw new ApiError(404, 'NOT_FOUND', 'Case study was not found.');
      }

      const actor = c.get('actor');
      const safeDetail =
        actor?.role === 'owner'
          ? detail
          : {
              ...detail,
              authorizations: detail.authorizations.map((a) => ({
                ...a,
                internalEvidenceRef: '[OWNER_RESTRICTED]',
              })),
            };

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: safeDetail }, 200);
    }
  );

  routes.get(
    '/admin/case-studies/:id/revisions',
    requirePermission('cms:history', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Case study ID');
      const pagination = parsePaginationQuery(c);
      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);

      const detail = await repo.getAdminDetail(id);
      if (!detail) {
        throw new ApiError(404, 'NOT_FOUND', 'Case study was not found.');
      }

      const page = await repo.listRevisions(
        id,
        pagination.limit ?? 25,
        pagination.offset ?? 0
      );

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: page }, 200);
    }
  );

  routes.patch(
    '/admin/case-studies/:id/draft',
    requirePermission('cms:draft_write', deps.auditSink),
    requirePermission('seo:draft_write', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Case study ID');
      const payload = await parseSecureJsonBody(c, UpdateCaseStudyDraftPayloadSchema, {
        maxDepth: 6,
        maxKeys: 120,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.saveDraftRevision({
        caseStudyId: id,
        rawInput: payload,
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
    '/admin/case-studies/:id/submit-review',
    requirePermission('cms:submit_review', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Case study ID');
      const body = await parseSecureJsonBody(c, ExpectedVersionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.submitForReview({
        caseStudyId: id,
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
    '/admin/case-studies/:id/approve',
    requirePermission('cms:approve', deps.auditSink),
    requirePermission('seo:approve', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Case study ID');
      const body = await parseSecureJsonBody(c, ApproveRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.approveRevision({
        caseStudyId: id,
        revisionId: body.revisionId,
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
    '/admin/case-studies/:id/reject',
    requirePermission('cms:approve', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Case study ID');
      const body = await parseSecureJsonBody(c, RejectRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.rejectRevision({
        caseStudyId: id,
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
    '/admin/case-studies/:id/publish',
    requirePermission('cms:publish', deps.auditSink),
    requirePermission('seo:publish', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Case study ID');
      const body = await parseSecureJsonBody(c, PublishRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.publishRevision({
        caseStudyId: id,
        revisionId: body.revisionId,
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
    '/admin/case-studies/:id/unpublish',
    requirePermission('cms:unpublish', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Case study ID');
      const body = await parseSecureJsonBody(c, UnpublishBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.unpublish({
        caseStudyId: id,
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
    '/admin/case-studies/:id/archive',
    requirePermission('cms:archive', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Case study ID');
      const body = await parseSecureJsonBody(c, UnpublishBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.archive({
        caseStudyId: id,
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
    '/admin/case-studies/:id/revisions/:rev/restore',
    requirePermission('cms:draft_write', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Case study ID');
      const revisionNumber = assertValidRevisionNumber(c.req.param('rev'));
      const body = await parseSecureJsonBody(c, RestoreRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 5,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.restoreRevisionToDraft({
        caseStudyId: id,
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

  routes.post(
    '/admin/case-studies/:id/authorizations',
    requirePermission('cms:approve', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Case study ID');
      const payload = await parseSecureJsonBody(c, CreateClientAuthorizationSchema, {
        maxDepth: 4,
        maxKeys: 20,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.createClientAuthorization({
        caseStudyId: id,
        rawInput: payload,
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throwForWorkflowFailure(outcome);
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: outcome.data }, 201);
    }
  );

  routes.post(
    '/admin/case-studies/:id/authorizations/:authId/revoke',
    requirePermission('cms:unpublish', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Case study ID');
      const authId = assertValidResourceId(c.req.param('authId'), 'Client authorization ID');
      const payload = await parseSecureJsonBody(c, RevokeClientAuthorizationSchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsCaseStudiesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.revokeClientAuthorization({
        caseStudyId: id,
        authorizationId: authId,
        rawInput: payload,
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

  routes.all('/admin/case-studies', methodNotAllowed('GET, HEAD, POST, OPTIONS', '/api/admin/case-studies'));
  routes.all('/admin/case-studies/:id', methodNotAllowed('GET, HEAD, OPTIONS', '/api/admin/case-studies/:id'));
  routes.all('/admin/case-studies/:id/revisions', methodNotAllowed('GET, HEAD, OPTIONS', '/api/admin/case-studies/:id/revisions'));
  routes.all('/admin/case-studies/:id/draft', methodNotAllowed('PATCH, OPTIONS', '/api/admin/case-studies/:id/draft'));
  routes.all('/admin/case-studies/:id/submit-review', methodNotAllowed('POST, OPTIONS', '/api/admin/case-studies/:id/submit-review'));
  routes.all('/admin/case-studies/:id/approve', methodNotAllowed('POST, OPTIONS', '/api/admin/case-studies/:id/approve'));
  routes.all('/admin/case-studies/:id/reject', methodNotAllowed('POST, OPTIONS', '/api/admin/case-studies/:id/reject'));
  routes.all('/admin/case-studies/:id/publish', methodNotAllowed('POST, OPTIONS', '/api/admin/case-studies/:id/publish'));
  routes.all('/admin/case-studies/:id/unpublish', methodNotAllowed('POST, OPTIONS', '/api/admin/case-studies/:id/unpublish'));
  routes.all('/admin/case-studies/:id/archive', methodNotAllowed('POST, OPTIONS', '/api/admin/case-studies/:id/archive'));
  routes.all(
    '/admin/case-studies/:id/revisions/:rev/restore',
    methodNotAllowed('POST, OPTIONS', '/api/admin/case-studies/:id/revisions/:rev/restore')
  );
  routes.all(
    '/admin/case-studies/:id/authorizations',
    methodNotAllowed('POST, OPTIONS', '/api/admin/case-studies/:id/authorizations')
  );
  routes.all(
    '/admin/case-studies/:id/authorizations/:authId/revoke',
    methodNotAllowed('POST, OPTIONS', '/api/admin/case-studies/:id/authorizations/:authId/revoke')
  );

  return routes;
}
