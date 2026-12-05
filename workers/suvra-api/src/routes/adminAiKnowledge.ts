import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createDatabaseClient } from '../db/client';
import { CMS_RESOURCE_STATUSES, type CmsResourceStatus } from '../db/constants';
import {
  CreateAiKnowledgePayloadSchema,
  createAiKnowledgeRepository,
  UpdateAiKnowledgeDraftPayloadSchema,
} from '../db/repositories/aiKnowledgeRepository';
import type { ZeroTrustJwtVerifier } from '../lib/auth/jwt';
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

export interface AdminAiKnowledgeRoutesDeps {
  jwtVerifier: ZeroTrustJwtVerifier;
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

const StatusFilterSchema = z.enum(CMS_RESOURCE_STATUSES);

export function createAdminAiKnowledgeRoutes(
  deps: AdminAiKnowledgeRoutesDeps
): Hono<AppContextEnv> {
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

  routes.use('/admin/ai-knowledge', rateLimit, auth);
  routes.use('/admin/ai-knowledge/*', rateLimit, auth);

  routes.get(
    '/admin/ai-knowledge',
    requirePermission('assistant:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const pagination = parsePaginationQuery(c);
      const rawStatus = c.req.query('status');
      let status: CmsResourceStatus | undefined;

      if (rawStatus !== undefined) {
        const parsed = StatusFilterSchema.safeParse(rawStatus);
        if (!parsed.success) {
          throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid status filter parameter.', {
            status: ['Unsupported AI knowledge status filter.'],
          });
        }
        status = parsed.data;
      }

      const repo = createAiKnowledgeRepository(createDatabaseClient(d1), d1);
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
    '/admin/ai-knowledge',
    requirePermission('assistant:knowledge_draft', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const payload = await parseSecureJsonBody(c, CreateAiKnowledgePayloadSchema, {
        maxDepth: 4,
        maxKeys: 40,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createAiKnowledgeRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.createDraft({
        rawInput: payload,
        actor: buildAuditActorContext(c),
      });

      if (!outcome.ok) {
        throw new ApiError(409, 'CONFLICT', outcome.message, {
          slug: [outcome.message],
        });
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: outcome.data }, 201);
    }
  );

  routes.get(
    '/admin/ai-knowledge/:id',
    requirePermission('assistant:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const entryId = assertValidResourceId(c.req.param('id'), 'Knowledge ID');
      const repo = createAiKnowledgeRepository(createDatabaseClient(d1), d1);
      const detail = await repo.getAdminDetail(entryId);

      if (!detail) {
        return jsonErrorResponse(c, 404, 'NOT_FOUND', 'AI knowledge entry was not found.');
      }

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: detail }, 200);
    }
  );

  routes.get(
    '/admin/ai-knowledge/:id/revisions',
    requirePermission('assistant:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const entryId = assertValidResourceId(c.req.param('id'), 'Knowledge ID');
      const pagination = parsePaginationQuery(c);
      const repo = createAiKnowledgeRepository(createDatabaseClient(d1), d1);
      const page = await repo.listRevisions(
        entryId,
        pagination.limit ?? 25,
        pagination.offset ?? 0
      );

      c.header('Cache-Control', 'no-store');
      return c.json({ success: true, data: page }, 200);
    }
  );

  routes.patch(
    '/admin/ai-knowledge/:id/draft',
    requirePermission('assistant:knowledge_draft', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const entryId = assertValidResourceId(c.req.param('id'), 'Knowledge ID');
      const payload = await parseSecureJsonBody(c, UpdateAiKnowledgeDraftPayloadSchema, {
        maxDepth: 4,
        maxKeys: 40,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createAiKnowledgeRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.saveDraftRevision({
        entryId,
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
    '/admin/ai-knowledge/:id/submit-review',
    requirePermission('assistant:knowledge_draft', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const entryId = assertValidResourceId(c.req.param('id'), 'Knowledge ID');
      const body = await parseSecureJsonBody(c, ExpectedVersionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createAiKnowledgeRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.submitForReview({
        entryId,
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
    '/admin/ai-knowledge/:id/approve',
    requirePermission('assistant:knowledge_approve', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const entryId = assertValidResourceId(c.req.param('id'), 'Knowledge ID');
      const body = await parseSecureJsonBody(c, ApproveRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createAiKnowledgeRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.approveRevision({
        entryId,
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
    '/admin/ai-knowledge/:id/reject',
    requirePermission('assistant:knowledge_approve', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const entryId = assertValidResourceId(c.req.param('id'), 'Knowledge ID');
      const body = await parseSecureJsonBody(c, RejectRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createAiKnowledgeRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.rejectRevision({
        entryId,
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
    '/admin/ai-knowledge/:id/publish',
    requirePermission('assistant:knowledge_publish', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const entryId = assertValidResourceId(c.req.param('id'), 'Knowledge ID');
      const body = await parseSecureJsonBody(c, PublishRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createAiKnowledgeRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.publishRevision({
        entryId,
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
    '/admin/ai-knowledge/:id/unpublish',
    requirePermission('assistant:knowledge_unpublish', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const entryId = assertValidResourceId(c.req.param('id'), 'Knowledge ID');
      const body = await parseSecureJsonBody(c, UnpublishBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createAiKnowledgeRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.unpublish({
        entryId,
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
    '/admin/ai-knowledge/:id/archive',
    requirePermission('assistant:knowledge_archive', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const entryId = assertValidResourceId(c.req.param('id'), 'Knowledge ID');
      const body = await parseSecureJsonBody(c, UnpublishBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createAiKnowledgeRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.archive({
        entryId,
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
    '/admin/ai-knowledge/:id/revisions/:rev/restore',
    requirePermission('assistant:knowledge_draft', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const entryId = assertValidResourceId(c.req.param('id'), 'Knowledge ID');
      const revisionNumber = assertValidRevisionNumber(c.req.param('rev'));
      const body = await parseSecureJsonBody(c, RestoreRevisionBodySchema, {
        maxDepth: 3,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createAiKnowledgeRepository(createDatabaseClient(d1), d1);
      const outcome = await repo.restoreRevisionToDraft({
        entryId,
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

  routes.all('/admin/ai-knowledge', (c) => {
    c.header('Allow', 'GET, HEAD, POST, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/admin/ai-knowledge.');
  });
  routes.all('/admin/ai-knowledge/:id', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/admin/ai-knowledge/:id.');
  });
  routes.all('/admin/ai-knowledge/:id/revisions', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for revisions.');
  });
  routes.all('/admin/ai-knowledge/:id/draft', (c) => {
    c.header('Allow', 'PATCH, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for draft.');
  });
  routes.all('/admin/ai-knowledge/:id/submit-review', (c) => {
    c.header('Allow', 'POST, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for submit-review.');
  });
  routes.all('/admin/ai-knowledge/:id/approve', (c) => {
    c.header('Allow', 'POST, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for approve.');
  });
  routes.all('/admin/ai-knowledge/:id/reject', (c) => {
    c.header('Allow', 'POST, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for reject.');
  });
  routes.all('/admin/ai-knowledge/:id/publish', (c) => {
    c.header('Allow', 'POST, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for publish.');
  });
  routes.all('/admin/ai-knowledge/:id/unpublish', (c) => {
    c.header('Allow', 'POST, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for unpublish.');
  });
  routes.all('/admin/ai-knowledge/:id/archive', (c) => {
    c.header('Allow', 'POST, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for archive.');
  });
  routes.all('/admin/ai-knowledge/:id/revisions/:rev/restore', (c) => {
    c.header('Allow', 'POST, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for restore.');
  });

  return routes;
}
