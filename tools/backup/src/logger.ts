const SENSITIVE_KEY_PATTERN =
  /(secret|token|password|passphrase|key_?material|private_?key|authorization|x-amz-security|signature|email|phone|full_?name|internal_?notes|signed_?url)/i;

const SIGNED_URL_QUERY_PATTERN =
  /(https?:\/\/[^\s"'<>]+)\?([^\s"'<>]*(?:Signature|X-Amz-Signature|X-Amz-Credential|token|sig|Expires)=[^\s"'<>]*)/gi;

const BEARER_PATTERN = /(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

export function sanitizeTextForLogs(input: string): string {
  return input
    .replace(SIGNED_URL_QUERY_PATTERN, '$1?[REDACTED_QUERY]')
    .replace(BEARER_PATTERN, '$1[REDACTED_TOKEN]')
    .replace(EMAIL_PATTERN, '[REDACTED_EMAIL]');
}

export function sanitizeValueForLogs(value: unknown, depth = 0): unknown {
  if (depth > 6) {
    return '[TRUNCATED]';
  }
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    return sanitizeTextForLogs(value);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 50).map((item) => sanitizeValueForLogs(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        out[key] = '[REDACTED]';
      } else {
        out[key] = sanitizeValueForLogs(entry, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

export interface BackupLogger {
  info: (event: string, meta?: Record<string, unknown>) => void;
  warn: (event: string, meta?: Record<string, unknown>) => void;
  error: (event: string, meta?: Record<string, unknown>) => void;
  getEntries: () => Array<{ level: string; event: string; timestampUtc: string; meta?: unknown }>;
}

export function createSanitizedLogger(options?: { quiet?: boolean; jsonLines?: boolean }): BackupLogger {
  const entries: Array<{ level: string; event: string; timestampUtc: string; meta?: unknown }> = [];
  const quiet = options?.quiet ?? false;
  const jsonLines = options?.jsonLines ?? false;

  function emit(level: 'INFO' | 'WARN' | 'ERROR', event: string, meta?: Record<string, unknown>) {
    const sanitizedEvent = sanitizeTextForLogs(event);
    const sanitizedMeta = meta ? sanitizeValueForLogs(meta) : undefined;
    const record = {
      timestampUtc: new Date().toISOString(),
      level,
      event: sanitizedEvent,
      ...(sanitizedMeta !== undefined ? { meta: sanitizedMeta } : {}),
    };
    entries.push(record);
    if (quiet) {
      return;
    }
    const line = jsonLines
      ? JSON.stringify(record)
      : `[${record.timestampUtc}] [${level}] ${sanitizedEvent}${
          sanitizedMeta ? ` ${JSON.stringify(sanitizedMeta)}` : ''
        }`;
    if (level === 'ERROR') {
      process.stderr.write(`${line}\n`);
    } else {
      process.stderr.write(`${line}\n`);
    }
  }

  return {
    info: (event, meta) => emit('INFO', event, meta),
    warn: (event, meta) => emit('WARN', event, meta),
    error: (event, meta) => emit('ERROR', event, meta),
    getEntries: () => [...entries],
  };
}
