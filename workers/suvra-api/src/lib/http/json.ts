import type { Context } from 'hono';
import type { ZodType } from 'zod';
import { ApiError } from '../errors';
import type { SecurityAuditSink } from '../security/audit';
import { recordSecurityAuditEvent } from '../security/audit';
import type { AppContextEnv } from '../../types/api';

const FORBIDDEN_JSON_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_JSON_DEPTH = 12;
const MAX_JSON_KEY_COUNT = 100;

export interface SecureJsonOptions {
  maxDepth?: number;
  maxKeys?: number;
  auditSink?: SecurityAuditSink;
}

function inspectJsonStructure(
  value: unknown,
  depth: number,
  maxDepth: number,
  state: { keyCount: number; maxKeys: number }
): void {
  if (depth > maxDepth) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'JSON payload exceeds maximum nesting depth.');
  }

  if (value === null || typeof value !== 'object') {
    return;
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      inspectJsonStructure(item, depth + 1, maxDepth, state);
    }
    return;
  }

  const record = value as Record<string, unknown>;
  for (const key of Object.keys(record)) {
    if (FORBIDDEN_JSON_KEYS.has(key)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'JSON payload contains prohibited property names.');
    }
    state.keyCount += 1;
    if (state.keyCount > state.maxKeys) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'JSON payload exceeds maximum allowed field count.');
    }
    inspectJsonStructure(record[key], depth + 1, maxDepth, state);
  }
}

function checkRawForbiddenKeys(rawText: string): boolean {
  return /"(?:__proto__|constructor|prototype)"\s*:/.test(rawText);
}

export async function parseSecureJsonBody<T>(
  c: Context<AppContextEnv>,
  schema: ZodType<T>,
  options?: SecureJsonOptions
): Promise<T> {
  const canonicalRouteId = c.get('canonicalRouteId') ?? 'unknown_route';
  const requestId = c.get('requestId');
  const auditFailure = async (reasonCode: string) => {
    await recordSecurityAuditEvent(c.get('requestAuditSink') ?? options?.auditSink, {
      requestId,
      eventCategory: 'security',
      eventType: 'JSON_REJECTED',
      targetCategory: 'route',
      target: canonicalRouteId,
      outcome: 'deny',
      reasonCode,
      ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
    });
  };

  const contentType = c.req.header('Content-Type')?.trim().toLowerCase() ?? '';
  if (!contentType || (!contentType.startsWith('application/json') && !contentType.includes('+json'))) {
    await auditFailure('INVALID_CONTENT_TYPE');
    throw new ApiError(
      415,
      'UNSUPPORTED_MEDIA_TYPE',
      'Content-Type must be application/json.'
    );
  }

  let rawBytes = c.get('rawBodyBytes');
  if (!rawBytes) {
    const buffer = await c.req.raw.arrayBuffer();
    rawBytes = new Uint8Array(buffer);
    if (rawBytes.byteLength > 0) {
      c.set('rawBodyBytes', rawBytes);
    }
  }

  if (!rawBytes || rawBytes.byteLength === 0) {
    await auditFailure('EMPTY_BODY');
    throw new ApiError(400, 'VALIDATION_ERROR', 'Request JSON body cannot be empty.');
  }

  let rawText: string;
  try {
    rawText = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(rawBytes);
  } catch {
    await auditFailure('INVALID_UTF8');
    throw new ApiError(400, 'VALIDATION_ERROR', 'Request body contains invalid UTF-8 bytes.');
  }

  if (checkRawForbiddenKeys(rawText)) {
    await auditFailure('PROTOTYPE_POLLUTION_KEY');
    throw new ApiError(400, 'VALIDATION_ERROR', 'JSON payload contains prohibited property names.');
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(rawText);
  } catch {
    await auditFailure('MALFORMED_JSON');
    throw new ApiError(400, 'VALIDATION_ERROR', 'Malformed JSON request body.');
  }

  if (parsedUnknown === null || typeof parsedUnknown !== 'object' || Array.isArray(parsedUnknown)) {
    await auditFailure('NON_OBJECT_JSON');
    throw new ApiError(400, 'VALIDATION_ERROR', 'Request body must be a JSON object.');
  }

  try {
    inspectJsonStructure(parsedUnknown, 1, options?.maxDepth ?? MAX_JSON_DEPTH, {
      keyCount: 0,
      maxKeys: options?.maxKeys ?? MAX_JSON_KEY_COUNT,
    });
  } catch (err) {
    await auditFailure('STRUCTURAL_LIMIT_EXCEEDED');
    throw err;
  }

  const result = schema.safeParse(parsedUnknown);
  if (!result.success) {
    await auditFailure('SCHEMA_VALIDATION_FAILED');
    const details: Record<string, string[]> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.length > 0 ? issue.path.join('.') : '_root';
      if (!details[key]) {
        details[key] = [];
      }
      details[key].push(issue.message);
    }
    throw new ApiError(400, 'VALIDATION_ERROR', 'Request payload failed validation.', details);
  }

  return result.data;
}
