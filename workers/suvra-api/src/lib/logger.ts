const SENSITIVE_KEY_PATTERN =
  /^(authorization|cookie|set-cookie|cf-access-jwt-assertion|cf_authorization|turnstiletoken|password|secret|token|uploadtoken|downloadtoken|mediasigningsecret|apikey|api_key|fullname|email|phone|mobile|whatsapp|projectdescription|description|message|body|rawbody|env|bindings|salt|ip|clientip|remoteip|query|payload|startingprice|internalnotes|internalevidenceref|rejectedreason|approvalnote|changesummary|publishedsnapshot|sections|implementation|intendedoutcomes|challenge|approach|summary|objectkey|quarantinekey|originalfilename|attachmentkey|privatekey)$/i;

const JWT_LIKE_PATTERN = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\b/g;
const EMAIL_LIKE_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

export type LogLevel = 'info' | 'warn' | 'error';

export type LogMetaValue =
  | string
  | number
  | boolean
  | null
  | undefined
  | LogMetaValue[]
  | { [key: string]: LogMetaValue };

export interface StructuredLogEntry {
  timestamp: string;
  level: LogLevel;
  event: string;
  requestId?: string;
  meta?: Record<string, LogMetaValue>;
}

function scrubString(input: string): string {
  const scrubbed = input
    .replace(JWT_LIKE_PATTERN, '[REDACTED_JWT]')
    .replace(EMAIL_LIKE_PATTERN, '[REDACTED_EMAIL]');
  return scrubbed.length > 240 ? `${scrubbed.slice(0, 240)}...` : scrubbed;
}

function sanitizeValue(value: unknown, depth: number): LogMetaValue {
  if (depth > 4) {
    return '[OMITTED_DEEP_VALUE]';
  }
  if (value === null || value === undefined || typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    return scrubString(value);
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, LogMetaValue> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const normalized = k.replace(/[^a-zA-Z0-9_]/g, '').toLowerCase();
      if (SENSITIVE_KEY_PATTERN.test(k) || SENSITIVE_KEY_PATTERN.test(normalized)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = sanitizeValue(v, depth + 1);
      }
    }
    return out;
  }
  return '[OMITTED_UNSERIALIZABLE]';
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

    sanitized[key] = sanitizeValue(value, 1);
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
