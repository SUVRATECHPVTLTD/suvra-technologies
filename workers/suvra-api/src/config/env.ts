import { z } from 'zod';
import { ApiError } from '../lib/errors';
import type { AppEnvironment, RuntimeConfig, WorkerBindings } from '../types/api';

const DEFAULT_LOCAL_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'] as const;
const DEFAULT_MAX_BODY_BYTES = 65_536;
const MIN_BODY_BYTES = 1_024;
const MAX_ALLOWED_BODY_BYTES = 1_048_576;

const RawEnvSchema = z.object({
  APP_ENV: z.enum(['local', 'staging', 'production']).default('local'),
  APP_NAME: z.string().trim().min(1).max(64).default('suvra-api'),
  APP_VERSION: z.string().trim().min(1).max(40).default('0.1.0-b01'),
  ALLOWED_ORIGINS: z.string().optional(),
  ENABLE_ASSISTANT_AI: z.enum(['true', 'false']).default('false'),
  MAX_BODY_BYTES: z.string().optional(),
});

function parseOriginList(rawOrigins: string | undefined, appEnv: AppEnvironment): string[] {
  const trimmed = rawOrigins?.trim() ?? '';

  if (!trimmed) {
    if (appEnv === 'local') {
      return [...DEFAULT_LOCAL_ORIGINS];
    }
    throw new ApiError(500, 'CONFIG_ERROR', 'Service origin policy is not configured.');
  }

  const entries = trimmed
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    throw new ApiError(500, 'CONFIG_ERROR', 'Service origin policy is empty.');
  }

  const validated: string[] = [];
  for (const entry of entries) {
    if (entry === '*') {
      throw new ApiError(500, 'CONFIG_ERROR', 'Wildcard CORS origins are prohibited.');
    }

    let parsed: URL;
    try {
      parsed = new URL(entry);
    } catch {
      throw new ApiError(500, 'CONFIG_ERROR', 'Invalid origin configured in runtime environment.');
    }

    const expectedProtocol = appEnv === 'local' ? /^https?:$/ : /^https:$/;
    if (!expectedProtocol.test(parsed.protocol) || parsed.origin !== entry) {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'Configured origin violates protocol or canonical origin format.'
      );
    }

    validated.push(parsed.origin);
  }

  return Array.from(new Set(validated));
}

function parseMaxBodyBytes(rawValue: string | undefined): number {
  if (!rawValue || rawValue.trim() === '') {
    return DEFAULT_MAX_BODY_BYTES;
  }

  if (!/^\d+$/.test(rawValue.trim())) {
    throw new ApiError(500, 'CONFIG_ERROR', 'Invalid body size limit configuration.');
  }

  const parsed = Number.parseInt(rawValue.trim(), 10);
  if (parsed < MIN_BODY_BYTES || parsed > MAX_ALLOWED_BODY_BYTES) {
    throw new ApiError(500, 'CONFIG_ERROR', 'Body size limit configuration is out of safe bounds.');
  }

  return parsed;
}

export function validateRuntimeConfig(bindings: WorkerBindings): RuntimeConfig {
  const parsed = RawEnvSchema.safeParse({
    APP_ENV: bindings.APP_ENV,
    APP_NAME: bindings.APP_NAME,
    APP_VERSION: bindings.APP_VERSION,
    ALLOWED_ORIGINS: bindings.ALLOWED_ORIGINS,
    ENABLE_ASSISTANT_AI: bindings.ENABLE_ASSISTANT_AI,
    MAX_BODY_BYTES: bindings.MAX_BODY_BYTES,
  });

  if (!parsed.success) {
    throw new ApiError(500, 'CONFIG_ERROR', 'Backend runtime configuration validation failed.');
  }

  const data = parsed.data;
  const appEnv: AppEnvironment = data.APP_ENV;

  if (data.ENABLE_ASSISTANT_AI === 'true') {
    throw new ApiError(
      500,
      'CONFIG_ERROR',
      'Live AI mode cannot be enabled before Workers AI bindings and compliance gates are provisioned.'
    );
  }

  const allowedOrigins = parseOriginList(data.ALLOWED_ORIGINS, appEnv);
  const maxBodyBytes = parseMaxBodyBytes(data.MAX_BODY_BYTES);

  return {
    appEnv,
    appName: data.APP_NAME,
    appVersion: data.APP_VERSION,
    allowedOrigins,
    enableAssistantAi: false,
    maxBodyBytes,
  };
}
