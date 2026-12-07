import type { LogSink } from '../logger';
import { createLogger, sanitizeLogMeta } from '../logger';
import type { AdminRole } from '../../types/api';

export type SecurityAuditEventCategory =
  | 'security'
  | 'auth'
  | 'rbac'
  | 'data_access'
  | 'commercial'
  | 'cms'
  | 'media'
  | 'assistant'
  | 'system';

export type SecurityAuditTargetCategory =
  | 'route'
  | 'enquiry'
  | 'enquiry_notification'
  | 'pricing'
  | 'pricing_revision'
  | 'article'
  | 'article_revision'
  | 'case_study'
  | 'case_study_revision'
  | 'client_authorization'
  | 'media_asset'
  | 'media_upload'
  | 'storage_quota'
  | 'admin_identity'
  | 'assistant_config'
  | 'assistant_usage'
  | 'assistant_session'
  | 'assistant_circuit_breaker'
  | 'ai_knowledge'
  | 'ai_knowledge_revision'
  | 'idempotency'
  | 'database'
  | 'system';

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
  | 'REQUEST_INTEGRITY_VERIFIED'
  | 'DB_READINESS_FAILED'
  | 'RETENTION_CLEANUP_EXECUTED'
  | 'ENQUIRY_CREATED'
  | 'ENQUIRY_DUPLICATE_REPLAYED'
  | 'ENQUIRY_ACCESSED'
  | 'ENQUIRY_STATUS_UPDATED'
  | 'ENQUIRY_EXPORTED'
  | 'ENQUIRY_NOTIFICATION_FAILED'
  | 'ENQUIRY_RETENTION_CLEANUP'
  | 'PRICING_DRAFT_CREATED'
  | 'PRICING_DRAFT_UPDATED'
  | 'PRICING_REVIEW_SUBMITTED'
  | 'PRICING_APPROVED'
  | 'PRICING_REJECTED'
  | 'PRICING_PUBLISHED'
  | 'PRICING_UNPUBLISHED'
  | 'PRICING_REVISION_RESTORED'
  | 'CONTENT_DRAFT_CREATED'
  | 'CONTENT_DRAFT_UPDATED'
  | 'CONTENT_REVIEW_SUBMITTED'
  | 'CONTENT_APPROVED'
  | 'CONTENT_REJECTED'
  | 'CONTENT_PUBLISHED'
  | 'CONTENT_UNPUBLISHED'
  | 'CONTENT_ARCHIVED'
  | 'CONTENT_REVISION_RESTORED'
  | 'CLIENT_AUTHORIZATION_CREATED'
  | 'CLIENT_AUTHORIZATION_VERIFIED'
  | 'CLIENT_AUTHORIZATION_REVOKED'
  | 'MEDIA_UPLOAD_INITIATED'
  | 'MEDIA_UPLOAD_COMPLETED'
  | 'MEDIA_UPLOAD_FAILED'
  | 'MEDIA_VALIDATION_FAILED'
  | 'MEDIA_QUARANTINED'
  | 'MEDIA_REVIEW_SUBMITTED'
  | 'MEDIA_APPROVED'
  | 'MEDIA_WITHDRAWN'
  | 'MEDIA_DELETED'
  | 'MEDIA_DOWNLOAD_TOKEN_ISSUED'
  | 'MEDIA_DOWNLOADED'
  | 'MEDIA_PUBLIC_ACCESS_DENIED'
  | 'MEDIA_QUOTA_EXCEEDED'
  | 'MEDIA_RECONCILIATION_EXECUTED'
  | 'ASSISTANT_CHAT_FAQ_SERVED'
  | 'ASSISTANT_CHAT_AI_SERVED'
  | 'ASSISTANT_CHAT_FALLBACK'
  | 'ASSISTANT_PROMPT_INJECTION_BLOCKED'
  | 'ASSISTANT_SENSITIVE_DATA_BLOCKED'
  | 'ASSISTANT_QUOTA_EXHAUSTED'
  | 'ASSISTANT_CONCURRENCY_LIMITED'
  | 'ASSISTANT_AI_TIMEOUT'
  | 'ASSISTANT_AI_FAILURE'
  | 'ASSISTANT_CIRCUIT_OPENED'
  | 'ASSISTANT_CIRCUIT_CLOSED'
  | 'ASSISTANT_ACCOUNTING_DISCREPANCY'
  | 'ASSISTANT_STALE_RESERVATION_CANCELLED'
  | 'ASSISTANT_UNKNOWN_MODEL_BLOCKED'
  | 'ASSISTANT_CONFIG_UPDATED'
  | 'ASSISTANT_KILL_SWITCH_TOGGLED'
  | 'AI_KNOWLEDGE_DRAFT_CREATED'
  | 'AI_KNOWLEDGE_DRAFT_UPDATED'
  | 'AI_KNOWLEDGE_REVIEW_SUBMITTED'
  | 'AI_KNOWLEDGE_APPROVED'
  | 'AI_KNOWLEDGE_REJECTED'
  | 'AI_KNOWLEDGE_PUBLISHED'
  | 'AI_KNOWLEDGE_UNPUBLISHED'
  | 'AI_KNOWLEDGE_ARCHIVED'
  | 'AI_KNOWLEDGE_REVISION_RESTORED';

export interface SecurityAuditEvent {
  id: string;
  timestamp: string;
  requestId: string;
  eventCategory: SecurityAuditEventCategory;
  eventType: SecurityAuditEventType;
  targetCategory: SecurityAuditTargetCategory;
  target: string;
  outcome: 'allow' | 'deny' | 'error';
  reasonCode?: string;
  actorIdentityId?: string;
  actorEmail?: string;
  actorRole?: AdminRole;
  ipHash?: string;
  metadata?: Record<string, unknown>;
}

export type SecurityAuditInput = Omit<
  SecurityAuditEvent,
  'id' | 'timestamp' | 'eventCategory' | 'targetCategory'
> & {
  eventCategory?: SecurityAuditEventCategory;
  targetCategory?: SecurityAuditTargetCategory;
};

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

export function inferEventCategory(eventType: SecurityAuditEventType): SecurityAuditEventCategory {
  switch (eventType) {
    case 'AUTH_SUCCESS':
    case 'AUTH_FAILURE':
      return 'auth';
    case 'RBAC_DENIED':
      return 'rbac';
    case 'SECURITY_STATUS_INSPECTED':
    case 'ENQUIRY_ACCESSED':
    case 'ENQUIRY_STATUS_UPDATED':
    case 'ENQUIRY_EXPORTED':
      return 'data_access';
    case 'PRICING_DRAFT_CREATED':
    case 'PRICING_DRAFT_UPDATED':
    case 'PRICING_REVIEW_SUBMITTED':
    case 'PRICING_APPROVED':
    case 'PRICING_REJECTED':
    case 'PRICING_PUBLISHED':
    case 'PRICING_UNPUBLISHED':
    case 'PRICING_REVISION_RESTORED':
      return 'commercial';
    case 'CONTENT_DRAFT_CREATED':
    case 'CONTENT_DRAFT_UPDATED':
    case 'CONTENT_REVIEW_SUBMITTED':
    case 'CONTENT_APPROVED':
    case 'CONTENT_REJECTED':
    case 'CONTENT_PUBLISHED':
    case 'CONTENT_UNPUBLISHED':
    case 'CONTENT_ARCHIVED':
    case 'CONTENT_REVISION_RESTORED':
    case 'CLIENT_AUTHORIZATION_CREATED':
    case 'CLIENT_AUTHORIZATION_VERIFIED':
    case 'CLIENT_AUTHORIZATION_REVOKED':
      return 'cms';
    case 'MEDIA_UPLOAD_INITIATED':
    case 'MEDIA_UPLOAD_COMPLETED':
    case 'MEDIA_UPLOAD_FAILED':
    case 'MEDIA_VALIDATION_FAILED':
    case 'MEDIA_QUARANTINED':
    case 'MEDIA_REVIEW_SUBMITTED':
    case 'MEDIA_APPROVED':
    case 'MEDIA_WITHDRAWN':
    case 'MEDIA_DELETED':
    case 'MEDIA_DOWNLOAD_TOKEN_ISSUED':
    case 'MEDIA_DOWNLOADED':
    case 'MEDIA_PUBLIC_ACCESS_DENIED':
    case 'MEDIA_QUOTA_EXCEEDED':
    case 'MEDIA_RECONCILIATION_EXECUTED':
      return 'media';
    case 'ASSISTANT_CHAT_FAQ_SERVED':
    case 'ASSISTANT_CHAT_AI_SERVED':
    case 'ASSISTANT_CHAT_FALLBACK':
    case 'ASSISTANT_PROMPT_INJECTION_BLOCKED':
    case 'ASSISTANT_SENSITIVE_DATA_BLOCKED':
    case 'ASSISTANT_QUOTA_EXHAUSTED':
    case 'ASSISTANT_CONCURRENCY_LIMITED':
    case 'ASSISTANT_AI_TIMEOUT':
    case 'ASSISTANT_AI_FAILURE':
    case 'ASSISTANT_CIRCUIT_OPENED':
    case 'ASSISTANT_CIRCUIT_CLOSED':
    case 'ASSISTANT_ACCOUNTING_DISCREPANCY':
    case 'ASSISTANT_STALE_RESERVATION_CANCELLED':
    case 'ASSISTANT_UNKNOWN_MODEL_BLOCKED':
    case 'ASSISTANT_CONFIG_UPDATED':
    case 'ASSISTANT_KILL_SWITCH_TOGGLED':
    case 'AI_KNOWLEDGE_DRAFT_CREATED':
    case 'AI_KNOWLEDGE_DRAFT_UPDATED':
    case 'AI_KNOWLEDGE_REVIEW_SUBMITTED':
    case 'AI_KNOWLEDGE_APPROVED':
    case 'AI_KNOWLEDGE_REJECTED':
    case 'AI_KNOWLEDGE_PUBLISHED':
    case 'AI_KNOWLEDGE_UNPUBLISHED':
    case 'AI_KNOWLEDGE_ARCHIVED':
    case 'AI_KNOWLEDGE_REVISION_RESTORED':
      return 'assistant';
    case 'DB_READINESS_FAILED':
    case 'RETENTION_CLEANUP_EXECUTED':
    case 'ENQUIRY_CREATED':
    case 'ENQUIRY_NOTIFICATION_FAILED':
    case 'ENQUIRY_RETENTION_CLEANUP':
      return 'system';
    default:
      return 'security';
  }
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
      eventCategory: event.eventCategory,
      eventType: event.eventType,
      targetCategory: event.targetCategory,
      target: event.target,
      outcome: event.outcome,
      ...(event.reasonCode ? { reasonCode: event.reasonCode } : {}),
      ...(event.actorIdentityId ? { actorIdentityId: event.actorIdentityId } : {}),
      ...(event.actorRole ? { actorRole: event.actorRole } : {}),
      ...(event.actorEmail ? { actorMasked: maskEmailForAudit(event.actorEmail) } : {}),
      ...(event.ipHash ? { ipHashPrefix: event.ipHash.slice(0, 12) } : {}),
      ...(event.metadata ? { metadata: event.metadata } : {}),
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

  const sanitizedMeta = input.metadata ? sanitizeLogMeta(input.metadata) : undefined;

  const event: SecurityAuditEvent = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    requestId: input.requestId,
    eventCategory: input.eventCategory ?? inferEventCategory(input.eventType),
    eventType: input.eventType,
    targetCategory: input.targetCategory ?? 'route',
    target: input.target,
    outcome: input.outcome,
    ...(input.reasonCode ? { reasonCode: input.reasonCode } : {}),
    ...(input.actorIdentityId ? { actorIdentityId: input.actorIdentityId } : {}),
    ...(input.actorEmail ? { actorEmail: maskEmailForAudit(input.actorEmail) } : {}),
    ...(input.actorRole ? { actorRole: input.actorRole } : {}),
    ...(input.ipHash ? { ipHash: input.ipHash } : {}),
    ...(sanitizedMeta && Object.keys(sanitizedMeta).length > 0 ? { metadata: sanitizedMeta } : {}),
  };

  await sink.record(event);
}
