import { Hono, type Context } from 'hono';
import { z } from 'zod';
import { createDatabaseClient } from '../db/client';
import {
  ENQUIRY_CHANNELS,
  ENQUIRY_STATUSES,
  type EnquiryChannel,
  type EnquiryStatus,
} from '../db/constants';
import { createEnquiriesRepository } from '../db/repositories/enquiriesRepository';
import type { ZeroTrustJwtVerifier } from '../lib/auth/jwt';
import { isValidD1DatabaseBinding } from '../lib/db/boundary';
import { ApiError, jsonErrorResponse } from '../lib/errors';
import { parseSecureJsonBody } from '../lib/http/json';
import { recordSecurityAuditEvent, type SecurityAuditSink } from '../lib/security/audit';
import { RATE_LIMIT_POLICIES, type RateLimiterAdapter } from '../lib/security/rateLimit';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import { requirePermission } from '../middleware/rbac';
import { createZeroTrustAuthMiddleware } from '../middleware/zeroTrustAuth';
import type { AppContextEnv } from '../types/api';

export interface AdminEnquiriesRoutesDeps {
  jwtVerifier: ZeroTrustJwtVerifier;
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

const STRICT_ENQUIRY_ID_REGEX = /^[a-zA-Z0-9-]{8,64}$/;
const CONTROL_CHAR_REGEX = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;

const ListEnquiriesQuerySchema = z.object({
  status: z.enum(ENQUIRY_STATUSES).optional(),
  sourceChannel: z.enum(ENQUIRY_CHANNELS).optional(),
  q: z
    .string()
    .trim()
    .min(1, 'Search query must not be empty.')
    .max(120, 'Search query must not exceed 120 characters.')
    .refine((s) => !CONTROL_CHAR_REGEX.test(s), {
      message: 'Search query contains unsupported control characters.',
    })
    .optional(),
  limit: z
    .string()
    .regex(/^\d+$/, 'limit must be a positive integer.')
    .transform((s) => Number.parseInt(s, 10))
    .refine((n) => n >= 1 && n <= 50, 'limit must be between 1 and 50.')
    .optional(),
  offset: z
    .string()
    .regex(/^\d+$/, 'offset must be a non-negative integer.')
    .transform((s) => Number.parseInt(s, 10))
    .refine((n) => n >= 0 && n <= 100_000, 'offset is out of allowed bounds.')
    .optional(),
});

const ExportEnquiriesQuerySchema = z.object({
  status: z.enum(ENQUIRY_STATUSES).optional(),
  sourceChannel: z.enum(ENQUIRY_CHANNELS).optional(),
  q: z
    .string()
    .trim()
    .min(1, 'Search query must not be empty.')
    .max(120, 'Search query must not exceed 120 characters.')
    .refine((s) => !CONTROL_CHAR_REGEX.test(s), {
      message: 'Search query contains unsupported control characters.',
    })
    .optional(),
  limit: z
    .string()
    .regex(/^\d+$/, 'limit must be a positive integer.')
    .transform((s) => Number.parseInt(s, 10))
    .refine((n) => n >= 1 && n <= 250, 'limit must be between 1 and 250.')
    .optional(),
});

const CSV_LEADING_NOISE_REGEX =
  /^[\s\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u2060\uFEFF]+/;
const CSV_UNSAFE_CONTROL_OR_ZWSP_REGEX =
  /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\u2060\uFEFF]/g;

export function neutralizeCsvCell(value: unknown): string {
  const raw =
    value === null || value === undefined
      ? ''
      : Array.isArray(value)
        ? value.join('; ')
        : String(value);

  const collapsedNewlines = raw.replace(/\r\n|\r|\n/g, ' ');
  const cleaned = collapsedNewlines.replace(CSV_UNSAFE_CONTROL_OR_ZWSP_REGEX, '');
  const normalizedProbe = cleaned.replace(CSV_LEADING_NOISE_REGEX, '').normalize('NFKC');

  const isFormulaTrigger =
    /^[\t\r]/.test(raw) ||
    /^[\t\r]/.test(cleaned) ||
    /^[=+\-@]/.test(normalizedProbe) ||
    normalizedProbe.startsWith('\u2212');

  const formulaSafe = isFormulaTrigger ? `'${cleaned}` : cleaned;
  const escaped = formulaSafe.replace(/"/g, '""');
  return `"${escaped}"`;
}

const PatchEnquiryStatusBodySchema = z
  .object({
    status: z.enum(ENQUIRY_STATUSES),
    expectedVersion: z.number().int().min(1).max(1_000_000),
    internalNotes: z.preprocess(
      (v) => {
        if (v === undefined || v === null) return v;
        if (typeof v !== 'string') return v;
        const trimmed = v.trim();
        return trimmed.length === 0 ? null : trimmed;
      },
      z
        .string()
        .max(4000, 'Internal notes must not exceed 4000 characters.')
        .refine((s) => !CONTROL_CHAR_REGEX.test(s), {
          message: 'Internal notes contain unsupported control characters.',
        })
        .nullable()
        .optional()
    ),
  })
  .strict();

function assertValidEnquiryId(rawId: string | undefined): string {
  const id = rawId?.trim() ?? '';
  if (!STRICT_ENQUIRY_ID_REGEX.test(id)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid enquiry identifier format.', {
      id: ['Enquiry identifier must be 8-64 alphanumeric or hyphen characters.'],
    });
  }
  return id;
}

export function createAdminEnquiryRoutes(deps: AdminEnquiriesRoutesDeps): Hono<AppContextEnv> {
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

  routes.use('/admin/enquiries', rateLimit, auth);
  routes.use('/admin/enquiries/*', rateLimit, auth);

  routes.get(
    '/admin/enquiries',
    requirePermission('enquiries:read', deps.auditSink),
    async (c) => {
      if (!isValidD1DatabaseBinding(c.env?.DB)) {
        throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Database binding is not available.');
      }

      const rawQuery = c.req.query();
      const parsedQuery = ListEnquiriesQuerySchema.safeParse({
        ...(rawQuery.status !== undefined && rawQuery.status !== '' ? { status: rawQuery.status } : {}),
        ...(rawQuery.sourceChannel !== undefined && rawQuery.sourceChannel !== ''
          ? { sourceChannel: rawQuery.sourceChannel }
          : {}),
        ...(rawQuery.q !== undefined && rawQuery.q.trim() !== '' ? { q: rawQuery.q } : {}),
        ...(rawQuery.limit !== undefined ? { limit: rawQuery.limit } : {}),
        ...(rawQuery.offset !== undefined ? { offset: rawQuery.offset } : {}),
      });

      if (!parsedQuery.success) {
        const details: Record<string, string[]> = {};
        for (const issue of parsedQuery.error.issues) {
          const key = issue.path.length > 0 ? issue.path.join('.') : 'query';
          details[key] = [...(details[key] ?? []), issue.message];
        }
        throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid pagination or filter parameters.', details);
      }

      const repo = createEnquiriesRepository(createDatabaseClient(c.env.DB));
      const page = await repo.listMinimalForAdmin({
        ...(parsedQuery.data.status ? { status: parsedQuery.data.status as EnquiryStatus } : {}),
        ...(parsedQuery.data.sourceChannel
          ? { sourceChannel: parsedQuery.data.sourceChannel as EnquiryChannel }
          : {}),
        ...(parsedQuery.data.q ? { q: parsedQuery.data.q } : {}),
        ...(parsedQuery.data.limit !== undefined ? { limit: parsedQuery.data.limit } : {}),
        ...(parsedQuery.data.offset !== undefined ? { offset: parsedQuery.data.offset } : {}),
      });

      const actor = c.get('actor')!;
      const sink = c.get('requestAuditSink') ?? deps.auditSink;

      await recordSecurityAuditEvent(sink, {
        requestId: c.get('requestId'),
        eventCategory: 'data_access',
        eventType: 'ENQUIRY_ACCESSED',
        targetCategory: 'enquiry',
        target: 'admin_enquiries_list',
        outcome: 'allow',
        ...(actor.identityId ? { actorIdentityId: actor.identityId } : {}),
        actorEmail: actor.email,
        actorRole: actor.role,
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
        metadata: {
          returnedCount: page.items.length,
          limit: page.limit,
          offset: page.offset,
          ...(parsedQuery.data.status ? { statusFilter: parsedQuery.data.status } : {}),
          ...(parsedQuery.data.sourceChannel
            ? { sourceChannelFilter: parsedQuery.data.sourceChannel }
            : {}),
          ...(parsedQuery.data.q ? { hasSearchQuery: true } : {}),
        },
      });

      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: page,
        },
        200
      );
    }
  );

  routes.get(
    '/admin/enquiries/export',
    requirePermission('enquiries:export', deps.auditSink),
    async (c) => {
      if (!isValidD1DatabaseBinding(c.env?.DB)) {
        throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Database binding is not available.');
      }

      const rawQuery = c.req.query();
      const parsedQuery = ExportEnquiriesQuerySchema.safeParse({
        ...(rawQuery.status !== undefined && rawQuery.status !== '' ? { status: rawQuery.status } : {}),
        ...(rawQuery.sourceChannel !== undefined && rawQuery.sourceChannel !== ''
          ? { sourceChannel: rawQuery.sourceChannel }
          : {}),
        ...(rawQuery.q !== undefined && rawQuery.q.trim() !== '' ? { q: rawQuery.q } : {}),
        ...(rawQuery.limit !== undefined ? { limit: rawQuery.limit } : {}),
      });

      if (!parsedQuery.success) {
        const details: Record<string, string[]> = {};
        for (const issue of parsedQuery.error.issues) {
          const key = issue.path.length > 0 ? issue.path.join('.') : 'query';
          details[key] = [...(details[key] ?? []), issue.message];
        }
        throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid export filter parameters.', details);
      }

      const repo = createEnquiriesRepository(createDatabaseClient(c.env.DB));
      const rows = await repo.listForExportBounded({
        ...(parsedQuery.data.status ? { status: parsedQuery.data.status as EnquiryStatus } : {}),
        ...(parsedQuery.data.sourceChannel
          ? { sourceChannel: parsedQuery.data.sourceChannel as EnquiryChannel }
          : {}),
        ...(parsedQuery.data.q ? { q: parsedQuery.data.q } : {}),
        limit: parsedQuery.data.limit ?? 250,
      });

      const headers = [
        'referenceCode',
        'status',
        'sourceChannel',
        'fullName',
        'email',
        'phone',
        'companyName',
        'services',
        'budgetRange',
        'timeline',
        'notificationStatus',
        'createdAt',
        'updatedAt',
      ];

      const lines = [
        headers.map((h) => neutralizeCsvCell(h)).join(','),
        ...rows.map((row) =>
          [
            row.referenceCode,
            row.status,
            row.sourceChannel,
            row.fullName,
            row.email,
            row.phone ?? '',
            row.companyName ?? '',
            row.services,
            row.budgetRange,
            row.timeline,
            row.notificationStatus,
            row.createdAt,
            row.updatedAt,
          ]
            .map((cell) => neutralizeCsvCell(cell))
            .join(',')
        ),
      ];

      const actor = c.get('actor')!;
      const sink = c.get('requestAuditSink') ?? deps.auditSink;

      await recordSecurityAuditEvent(sink, {
        requestId: c.get('requestId'),
        eventCategory: 'data_access',
        eventType: 'ENQUIRY_EXPORTED',
        targetCategory: 'enquiry',
        target: 'admin_enquiries_export',
        outcome: 'allow',
        ...(actor.identityId ? { actorIdentityId: actor.identityId } : {}),
        actorEmail: actor.email,
        actorRole: actor.role,
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
        metadata: {
          exportedCount: rows.length,
          ...(parsedQuery.data.status ? { statusFilter: parsedQuery.data.status } : {}),
          ...(parsedQuery.data.sourceChannel
            ? { sourceChannelFilter: parsedQuery.data.sourceChannel }
            : {}),
          ...(parsedQuery.data.q ? { hasSearchQuery: true } : {}),
        },
      });

      const dateStr = new Date().toISOString().slice(0, 10);
      return new Response(lines.join('\r\n'), {
        status: 200,
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="suvra-enquiries-export-${dateStr}.csv"`,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
  );

  routes.get(
    '/admin/enquiries/:id',
    requirePermission('enquiries:read', deps.auditSink),
    async (c) => {
      if (!isValidD1DatabaseBinding(c.env?.DB)) {
        throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Database binding is not available.');
      }

      const id = assertValidEnquiryId(c.req.param('id'));
      const repo = createEnquiriesRepository(createDatabaseClient(c.env.DB));
      const detail = await repo.getDetailForAdmin(id);

      if (!detail) {
        throw new ApiError(404, 'NOT_FOUND', 'Enquiry record was not found.');
      }

      const actor = c.get('actor')!;
      const sink = c.get('requestAuditSink') ?? deps.auditSink;

      await recordSecurityAuditEvent(sink, {
        requestId: c.get('requestId'),
        eventCategory: 'data_access',
        eventType: 'ENQUIRY_ACCESSED',
        targetCategory: 'enquiry',
        target: detail.id,
        outcome: 'allow',
        ...(actor.identityId ? { actorIdentityId: actor.identityId } : {}),
        actorEmail: actor.email,
        actorRole: actor.role,
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
        metadata: {
          referenceCode: detail.referenceCode,
        },
      });

      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            enquiry: detail,
          },
        },
        200
      );
    }
  );

  routes.patch(
    '/admin/enquiries/:id/status',
    requirePermission('enquiries:triage', deps.auditSink),
    async (c) => {
      if (!isValidD1DatabaseBinding(c.env?.DB)) {
        throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Database binding is not available.');
      }

      const id = assertValidEnquiryId(c.req.param('id'));
      const body = await parseSecureJsonBody(c, PatchEnquiryStatusBodySchema, {
        maxDepth: 4,
        maxKeys: 10,
        ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
      });

      const repo = createEnquiriesRepository(createDatabaseClient(c.env.DB));
      const outcome = await repo.updateStatusWithConcurrency({
        id,
        status: body.status,
        expectedVersion: body.expectedVersion,
        ...(body.internalNotes !== undefined ? { internalNotes: body.internalNotes } : {}),
      });

      if (outcome.outcome === 'not_found') {
        throw new ApiError(404, 'NOT_FOUND', 'Enquiry record was not found.');
      }

      if (outcome.outcome === 'invalid_transition') {
        throw new ApiError(
          400,
          'VALIDATION_ERROR',
          `Status transition from '${outcome.currentStatus}' to '${body.status}' is not permitted.`,
          { status: [`Transition from '${outcome.currentStatus}' to '${body.status}' is not allowed.`] }
        );
      }

      if (outcome.outcome === 'version_conflict') {
        throw new ApiError(
          409,
          'CONFLICT',
          'Enquiry was updated concurrently. Fetch the latest record before retrying.',
          {
            expectedVersion: [`Expected version ${body.expectedVersion}, current version ${outcome.currentVersion}.`],
          }
        );
      }

      const actor = c.get('actor')!;
      const sink = c.get('requestAuditSink') ?? deps.auditSink;

      await recordSecurityAuditEvent(sink, {
        requestId: c.get('requestId'),
        eventCategory: 'commercial',
        eventType: 'ENQUIRY_STATUS_UPDATED',
        targetCategory: 'enquiry',
        target: outcome.enquiry.id,
        outcome: 'allow',
        ...(actor.identityId ? { actorIdentityId: actor.identityId } : {}),
        actorEmail: actor.email,
        actorRole: actor.role,
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
        metadata: {
          referenceCode: outcome.enquiry.referenceCode,
          previousStatus: outcome.previousStatus,
          nextStatus: outcome.enquiry.status,
          newVersion: outcome.enquiry.version,
          notesUpdated: body.internalNotes !== undefined,
        },
      });

      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            enquiry: outcome.enquiry,
          },
        },
        200
      );
    }
  );

  routes.all('/admin/enquiries', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/admin/enquiries.');
  });

  routes.all('/admin/enquiries/export', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/admin/enquiries/export.');
  });

  routes.all('/admin/enquiries/:id', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/admin/enquiries/:id.');
  });

  routes.all('/admin/enquiries/:id/status', (c) => {
    c.header('Allow', 'PATCH, OPTIONS');
    return jsonErrorResponse(
      c,
      405,
      'METHOD_NOT_ALLOWED',
      'Method not allowed for /api/admin/enquiries/:id/status.'
    );
  });

  return routes;
}
