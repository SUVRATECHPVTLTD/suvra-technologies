const SENSITIVE_KEY_PATTERN =
  /^(authorization|cookie|set-cookie|cf-access-jwt-assertion|turnstiletoken|password|secret|token|apikey|api_key|fullname|email|phone|mobile|whatsapp|projectdescription|description|message|body|rawbody|env|bindings)$/i;

export type LogLevel = 'info' | 'warn' | 'error';

export type LogMetaValue = string | number | boolean | null | undefined;

export interface StructuredLogEntry {
  timestamp: string;
  level: LogLevel;
  event: string;
  requestId?: string;
  meta?: Record<string, LogMetaValue>;
}

export function sanitizeLogMeta(
  input?: Record<string, unknown>
): Record<string, LogMetaValue> | undefined {
  if (!input) {
    return undefined;
  }

  const sanitized: Record<string, LogMetaValue> = {};
  for (const [key, value] of Object.entries(input)) {
    const normalized = key.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase();
    if (SENSITIVE_KEY_PATTERN.test(key) || SENSITIVE_KEY_PATTERN.test(normalized)) {
      sanitized[key] = '[REDACTED]';
      continue;
    }

    if (
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean' ||
      value === null ||
      value === undefined
    ) {
      sanitized[key] = typeof value === 'string' && value.length > 240 ? `${value.slice(0, 240)}...` : value;
    } else {
      sanitized[key] = '[OMITTED_OBJECT]';
    }
  }

  return sanitized;
}

export type LogSink = (entry: StructuredLogEntry) => void;

const defaultSink: LogSink = (entry) => {
  const serialized = JSON.stringify(entry);
  if (entry.level === 'error') {
    console.error(serialized);
  } else if (entry.level === 'warn') {
    console.warn(serialized);
  } else {
    console.info(serialized);
  }
};

export function createLogger(sink: LogSink = defaultSink) {
  const write = (
    level: LogLevel,
    event: string,
    requestId?: string,
    meta?: Record<string, unknown>
  ): void => {
    const sanitizedMeta = sanitizeLogMeta(meta);
    const entry: StructuredLogEntry = {
      timestamp: new Date().toISOString(),
      level,
      event,
      ...(requestId ? { requestId } : {}),
      ...(sanitizedMeta && Object.keys(sanitizedMeta).length > 0 ? { meta: sanitizedMeta } : {}),
    };
    sink(entry);
  };

  return {
    info: (event: string, requestId?: string, meta?: Record<string, unknown>) =>
      write('info', event, requestId, meta),
    warn: (event: string, requestId?: string, meta?: Record<string, unknown>) =>
      write('warn', event, requestId, meta),
    error: (event: string, requestId?: string, meta?: Record<string, unknown>) =>
      write('error', event, requestId, meta),
  };
}
