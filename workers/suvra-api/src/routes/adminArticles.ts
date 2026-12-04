import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createDatabaseClient } from '../db/client';
import { CMS_RESOURCE_STATUSES, type CmsResourceStatus } from '../db/constants';
import { createCmsArticlesRepository } from '../db/repositories/cmsArticlesRepository';
import type { ZeroTrustJwtVerifier } from '../lib/auth/jwt';
import {
  CreateArticlePayloadSchema,
  UpdateArticleDraftPayloadSchema,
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

export interface AdminArticlesRoutesDeps {
  jwtVerifier: ZeroTrustJwtVerifier;
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

const StatusFilterSchema = z.enum(CMS_RESOURCE_STATUSES);

export function createAdminArticleRoutes(deps: AdminArticlesRoutesDeps): Hono<AppContextEnv> {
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

  routes.use('/admin/articles', rateLimit, auth);
  routes.use('/admin/articles/*', rateLimit, auth);

  routes.get(
    '/admin/articles',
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
            status: ['Unsupported article status filter.'],
          });
        }
        status = parsedStatus.data;
      }

      const repo = createCmsArticlesRepository(createDatabaseClient(d1), d1);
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
    '/admin/articles',
    requirePermission('cms:draft_write', deps.auditSink),
    requirePermission('seo:draft_write', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const payload = await parseSecureJsonBody(c, CreateArticlePayloadSchema, {
        maxDepth: 6,
        maxKeys: 120,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsArticlesRepository(createDatabaseClient(d1), d1);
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
    '/admin/articles/:id',
    requirePermission('cms:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Article ID');
      const repo = createCmsArticlesRepository(createDatabaseClient(d1), d1);
      const detail = await repo.getAdminDetail(id);

      if (!detail) {
        throw new ApiError(404, 'NOT_FOUND', 'Article was not found.');
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: detail }, 200);
    }
  );

  routes.get(
    '/admin/articles/:id/revisions',
    requirePermission('cms:history', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Article ID');
      const pagination = parsePaginationQuery(c);
      const repo = createCmsArticlesRepository(createDatabaseClient(d1), d1);

      const detail = await repo.getAdminDetail(id);
      if (!detail) {
        throw new ApiError(404, 'NOT_FOUND', 'Article was not found.');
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
    '/admin/articles/:id/draft',
    requirePermission('cms:draft_write', deps.auditSink),
    requirePermission('seo:draft_write', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Article ID');
      const payload = await parseSecureJsonBody(c, UpdateArticleDraftPayloadSchema, {
        maxDepth: 6,
        maxKeys: 120,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsArticlesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.saveDraftRevision({
        articleId: id,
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
    '/admin/articles/:id/submit-review',
    requirePermission('cms:submit_review', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Article ID');
      const body = await parseSecureJsonBody(c, ExpectedVersionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsArticlesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.submitForReview({
        articleId: id,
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
    '/admin/articles/:id/approve',
    requirePermission('cms:approve', deps.auditSink),
    requirePermission('seo:approve', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Article ID');
      const body = await parseSecureJsonBody(c, ApproveRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsArticlesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.approveRevision({
        articleId: id,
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
    '/admin/articles/:id/reject',
    requirePermission('cms:approve', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Article ID');
      const body = await parseSecureJsonBody(c, RejectRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsArticlesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.rejectRevision({
        articleId: id,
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
    '/admin/articles/:id/publish',
    requirePermission('cms:publish', deps.auditSink),
    requirePermission('seo:publish', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Article ID');
      const body = await parseSecureJsonBody(c, PublishRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsArticlesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.publishRevision({
        articleId: id,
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
    '/admin/articles/:id/unpublish',
    requirePermission('cms:unpublish', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Article ID');
      const body = await parseSecureJsonBody(c, UnpublishBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsArticlesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.unpublish({
        articleId: id,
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
    '/admin/articles/:id/archive',
    requirePermission('cms:archive', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Article ID');
      const body = await parseSecureJsonBody(c, UnpublishBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsArticlesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.archive({
        articleId: id,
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
    '/admin/articles/:id/revisions/:rev/restore',
    requirePermission('cms:draft_write', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const id = assertValidResourceId(c.req.param('id'), 'Article ID');
      const revisionNumber = assertValidRevisionNumber(c.req.param('rev'));
      const body = await parseSecureJsonBody(c, RestoreRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 5,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createCmsArticlesRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.restoreRevisionToDraft({
        articleId: id,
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

  routes.all('/admin/articles', methodNotAllowed('GET, HEAD, POST, OPTIONS', '/api/admin/articles'));
  routes.all('/admin/articles/:id', methodNotAllowed('GET, HEAD, OPTIONS', '/api/admin/articles/:id'));
  routes.all('/admin/articles/:id/revisions', methodNotAllowed('GET, HEAD, OPTIONS', '/api/admin/articles/:id/revisions'));
  routes.all('/admin/articles/:id/draft', methodNotAllowed('PATCH, OPTIONS', '/api/admin/articles/:id/draft'));
  routes.all('/admin/articles/:id/submit-review', methodNotAllowed('POST, OPTIONS', '/api/admin/articles/:id/submit-review'));
  routes.all('/admin/articles/:id/approve', methodNotAllowed('POST, OPTIONS', '/api/admin/articles/:id/approve'));
  routes.all('/admin/articles/:id/reject', methodNotAllowed('POST, OPTIONS', '/api/admin/articles/:id/reject'));
  routes.all('/admin/articles/:id/publish', methodNotAllowed('POST, OPTIONS', '/api/admin/articles/:id/publish'));
  routes.all('/admin/articles/:id/unpublish', methodNotAllowed('POST, OPTIONS', '/api/admin/articles/:id/unpublish'));
  routes.all('/admin/articles/:id/archive', methodNotAllowed('POST, OPTIONS', '/api/admin/articles/:id/archive'));
  routes.all(
    '/admin/articles/:id/revisions/:rev/restore',
    methodNotAllowed('POST, OPTIONS', '/api/admin/articles/:id/revisions/:rev/restore')
  );

  return routes;
}
