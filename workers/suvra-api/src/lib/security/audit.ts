import type { LogSink } from '../logger';
import { createLogger } from '../logger';
import type { AdminRole } from '../../types/api';

export type SecurityAuditEventType =
  | 'AUTH_SUCCESS'
  | 'AUTH_FAILURE'
  | 'RBAC_DENIED'
  | 'TURNSTILE_VERIFIED'
  | 'TURNSTILE_REJECTED'
  | 'RATE_LIMIT_EXCEEDED'
  | 'IDEMPOTENCY_REPLAYED'
  | 'IDEMPOTENCY_CONFLICT'
  | 'CORS_REJECTED'
  | 'JSON_REJECTED'
  | 'SECURITY_STATUS_INSPECTED'
  | 'REQUEST_INTEGRITY_VERIFIED';

export interface SecurityAuditEvent {
  id: string;
  timestamp: string;
  requestId: string;
  eventType: SecurityAuditEventType;
  target: string;
  outcome: 'allow' | 'deny' | 'error';
  reasonCode?: string;
  actorEmail?: string;
  actorRole?: AdminRole;
  ipHash?: string;
}

export type SecurityAuditInput = Omit<SecurityAuditEvent, 'id' | 'timestamp'>;

export interface SecurityAuditSink {
  record(event: SecurityAuditEvent): Promise<void> | void;
}

export function maskEmailForAudit(email: string): string {
  const parts = email.trim().toLowerCase().split('@');
  if (parts.length !== 2) {
    return '[REDACTED_EMAIL]';
  }
  const [localPart, domain] = parts;
  if (!localPart || !domain) {
    return '[REDACTED_EMAIL]';
  }
  const prefix = localPart.slice(0, 2);
  return `${prefix}***@${domain}`;
}

export class InMemorySecurityAuditSink implements SecurityAuditSink {
  private readonly maxEvents: number;
  private readonly events: SecurityAuditEvent[] = [];

  constructor(maxEvents = 500) {
    this.maxEvents = maxEvents;
  }

  record(event: SecurityAuditEvent): void {
    if (this.events.length >= this.maxEvents) {
      this.events.shift();
    }
    this.events.push(event);
  }

  getEvents(): readonly SecurityAuditEvent[] {
    return this.events;
  }

  clear(): void {
    this.events.length = 0;
  }
}

export class StructuredLogSecurityAuditSink implements SecurityAuditSink {
  private readonly logger: ReturnType<typeof createLogger>;

  constructor(logSink?: LogSink) {
    this.logger = createLogger(logSink);
  }

  record(event: SecurityAuditEvent): void {
    const level = event.outcome === 'allow' ? 'info' : 'warn';
    this.logger[level]('security.audit', event.requestId, {
      auditId: event.id,
      eventType: event.eventType,
      target: event.target,
      outcome: event.outcome,
      ...(event.reasonCode ? { reasonCode: event.reasonCode } : {}),
      ...(event.actorRole ? { actorRole: event.actorRole } : {}),
      ...(event.actorEmail ? { actorMasked: maskEmailForAudit(event.actorEmail) } : {}),
      ...(event.ipHash ? { ipHashPrefix: event.ipHash.slice(0, 12) } : {}),
    });
  }
}

export class CompositeSecurityAuditSink implements SecurityAuditSink {
  private readonly sinks: readonly SecurityAuditSink[];

  constructor(sinks: readonly SecurityAuditSink[]) {
    this.sinks = sinks;
  }

  async record(event: SecurityAuditEvent): Promise<void> {
    for (const sink of this.sinks) {
      await sink.record(event);
    }
  }
}

export async function recordSecurityAuditEvent(
  sink: SecurityAuditSink | undefined,
  input: SecurityAuditInput
): Promise<void> {
  if (!sink) {
    return;
  }

  const event: SecurityAuditEvent = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    requestId: input.requestId,
    eventType: input.eventType,
    target: input.target,
    outcome: input.outcome,
    ...(input.reasonCode ? { reasonCode: input.reasonCode } : {}),
    ...(input.actorEmail ? { actorEmail: maskEmailForAudit(input.actorEmail) } : {}),
    ...(input.actorRole ? { actorRole: input.actorRole } : {}),
    ...(input.ipHash ? { ipHash: input.ipHash } : {}),
  };

  await sink.record(event);
}
