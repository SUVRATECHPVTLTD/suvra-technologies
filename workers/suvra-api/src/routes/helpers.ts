import type { Context } from 'hono';
import { z } from 'zod';
import { VERIFIED_SERVICE_SLUGS, type VerifiedServiceSlug } from '../db/constants';
import type { WorkflowOutcome } from '../db/repositories/pricingRepository';
import type { AuditActorContext } from '../lib/cms/publicationService';
import { SafeTextField } from '../lib/cms/contentValidation';
import { isValidD1DatabaseBinding } from '../lib/db/boundary';
import { ApiError } from '../lib/errors';
import type { AppContextEnv } from '../types/api';

const UUID_OR_ID_REGEX = /^[a-zA-Z0-9-]{8,64}$/;

export const PaginationQuerySchema = z.object({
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

export const ExpectedVersionBodySchema = z
  .object({
    expectedVersion: z.number().int().min(1).max(1_000_000),
    revisionId: z.string().trim().min(8).max(64).optional(),
  })
  .strict();

export const ApproveRevisionBodySchema = z
  .object({
    revisionId: z.string().trim().min(8).max(64),
    expectedVersion: z.number().int().min(1).max(1_000_000),
    approvalNote: SafeTextField('Approval note', 2, 300).nullable().optional(),
  })
  .strict();

export const PublishRevisionBodySchema = z
  .object({
    revisionId: z.string().trim().min(8).max(64),
    expectedVersion: z.number().int().min(1).max(1_000_000),
  })
  .strict();

export const RejectRevisionBodySchema = z
  .object({
    revisionId: z.string().trim().min(8).max(64),
    expectedVersion: z.number().int().min(1).max(1_000_000),
    reason: SafeTextField('Rejection reason', 4, 400),
  })
  .strict();

export const UnpublishBodySchema = z
  .object({
    expectedVersion: z.number().int().min(1).max(1_000_000),
    reason: SafeTextField('Withdrawal reason', 3, 400).optional(),
  })
  .strict();

export const RestoreRevisionBodySchema = z
  .object({
    expectedVersion: z.number().int().min(1).max(1_000_000),
  })
  .strict();

export function requireD1(c: Context<AppContextEnv>): D1Database {
  if (!isValidD1DatabaseBinding(c.env?.DB)) {
    throw new ApiError(503, 'SERVICE_UNAVAILABLE', 'Database binding is not available.');
  }
  return c.env.DB;
}

export function buildAuditActorContext(c: Context<AppContextEnv>): AuditActorContext {
  const actor = c.get('actor')!;
  const ipHash = c.get('clientIpHash');
  return {
    requestId: c.get('requestId'),
    ...(actor.identityId ? { identityId: actor.identityId } : {}),
    email: actor.email,
    role: actor.role,
    ...(ipHash ? { ipHash } : {}),
  };
}

export function assertVerifiedServiceId(rawId: string | undefined): VerifiedServiceSlug {
  const id = rawId?.trim() ?? '';
  if (!(VERIFIED_SERVICE_SLUGS as readonly string[]).includes(id)) {
    throw new ApiError(404, 'NOT_FOUND', 'Service identifier is not part of the verified Suvra catalog.');
  }
  return id as VerifiedServiceSlug;
}

export function assertValidResourceId(rawId: string | undefined, label = 'Resource ID'): string {
  const id = rawId?.trim() ?? '';
  if (!UUID_OR_ID_REGEX.test(id)) {
    throw new ApiError(400, 'VALIDATION_ERROR', `Invalid ${label} format.`, {
      id: [`${label} must be 8-64 alphanumeric or hyphen characters.`],
    });
  }
  return id;
}

export function assertValidRevisionNumber(rawRev: string | undefined): number {
  const trimmed = rawRev?.trim() ?? '';
  if (!/^\d+$/.test(trimmed)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid revision number parameter.', {
      rev: ['Revision number must be a positive integer.'],
    });
  }
  const num = Number.parseInt(trimmed, 10);
  if (num < 1 || num > 1_000_000) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Revision number out of bounds.');
  }
  return num;
}

export function throwForWorkflowFailure(outcome: Extract<WorkflowOutcome<unknown>, { ok: false }>): never {
  switch (outcome.code) {
    case 'NOT_FOUND':
      throw new ApiError(404, 'NOT_FOUND', outcome.message);
    case 'VERSION_CONFLICT':
      throw new ApiError(409, 'CONFLICT', outcome.message);
    case 'PRECONDITION_FAILED':
      throw new ApiError(400, 'VALIDATION_ERROR', outcome.message);
  }
}

export function parsePaginationQuery(c: Context<AppContextEnv>): { limit?: number; offset?: number } {
  const raw = c.req.query();
  const parsed = PaginationQuerySchema.safeParse({
    ...(raw.limit !== undefined ? { limit: raw.limit } : {}),
    ...(raw.offset !== undefined ? { offset: raw.offset } : {}),
  });
  if (!parsed.success) {
    const details: Record<string, string[]> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path.length > 0 ? issue.path.join('.') : 'query';
      details[key] = [...(details[key] ?? []), issue.message];
    }
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid pagination parameters.', details);
  }
  return {
    ...(parsed.data.limit !== undefined ? { limit: parsed.data.limit } : {}),
    ...(parsed.data.offset !== undefined ? { offset: parsed.data.offset } : {}),
  };
}
