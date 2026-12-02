import { and, eq } from 'drizzle-orm';
import type { SuvraDatabase } from '../../db/client';
import {
  NOTIFICATION_STATUSES,
  type EnquiryChannel,
  type NotificationChannel,
  type NotificationStatus,
} from '../../db/constants';
import { enquiries, enquiryNotifications } from '../../db/schema';
import { recordSecurityAuditEvent, type SecurityAuditSink } from '../security/audit';

export interface EnquiryNotificationPayload {
  notificationId: string;
  enquiryId: string;
  referenceCode: string;
  sourceChannel: EnquiryChannel;
  serviceCount: number;
  timeline: string;
  budgetRange: string;
  receivedAt: string;
}

export interface NotificationDispatchOutcome {
  outcome: 'sent' | 'skipped';
  providerRef?: string;
}

export interface EnquiryNotificationAdapter {
  send(payload: EnquiryNotificationPayload): Promise<NotificationDispatchOutcome>;
}

/**
 * Local/test notification adapter for Phase B04.
 * Never transmits real emails, WhatsApp messages, or paid external notifications.
 */
export class NoopLocalTestNotificationAdapter implements EnquiryNotificationAdapter {
  async send(payload: EnquiryNotificationPayload): Promise<NotificationDispatchOutcome> {
    return {
      outcome: 'skipped',
      providerRef: `noop-local-test:${payload.referenceCode}`,
    };
  }
}

export interface EnquiryNotifierOptions {
  adapter?: EnquiryNotificationAdapter;
  auditSink?: SecurityAuditSink;
  requestId: string;
  ipHash?: string;
  channel?: NotificationChannel;
}

function computeNextRetryIso(nowIso: string, attemptCount: number): string {
  const baseMs = Date.parse(nowIso);
  const backoffSeconds = Math.min(3600, 60 * Math.pow(2, Math.max(0, attemptCount - 1)));
  return new Date(baseMs + backoffSeconds * 1000).toISOString();
}

function toSanitizedErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return err.code.replace(/[^a-zA-Z0-9_:-]/g, '_').slice(0, 64) || 'NOTIFICATION_ERROR';
  }
  return 'NOTIFICATION_DELIVERY_FAILED';
}

export async function dispatchEnquiryNotification(
  db: SuvraDatabase,
  payload: EnquiryNotificationPayload,
  options: EnquiryNotifierOptions
): Promise<{ status: NotificationStatus; attemptCount: number }> {
  const adapter = options.adapter ?? new NoopLocalTestNotificationAdapter();
  const nowIso = new Date().toISOString();

  const [existingJob] = await db
    .select({
      id: enquiryNotifications.id,
      status: enquiryNotifications.status,
      attemptCount: enquiryNotifications.attemptCount,
      maxAttempts: enquiryNotifications.maxAttempts,
    })
    .from(enquiryNotifications)
    .where(eq(enquiryNotifications.id, payload.notificationId))
    .limit(1);

  if (!existingJob) {
    return { status: 'failed', attemptCount: 0 };
  }

  // Duplicate-notification prevention: never re-send already-sent or intentionally skipped jobs.
  if (existingJob.status === 'sent' || existingJob.status === 'skipped') {
    return {
      status: existingJob.status as NotificationStatus,
      attemptCount: existingJob.attemptCount,
    };
  }

  if (existingJob.attemptCount >= existingJob.maxAttempts) {
    return { status: 'failed', attemptCount: existingJob.attemptCount };
  }

  const nextAttemptCount = existingJob.attemptCount + 1;

  try {
    const result = await adapter.send(payload);
    const nextStatus: NotificationStatus =
      result.outcome === 'sent' ? 'sent' : 'skipped';

    if (!NOTIFICATION_STATUSES.includes(nextStatus)) {
      throw new Error('Invalid notification outcome');
    }

    const safeProviderRef = result.providerRef
      ? result.providerRef.slice(0, 128)
      : nextStatus === 'skipped'
        ? 'noop-local-test'
        : null;

    await db.batch([
      db
        .update(enquiryNotifications)
        .set({
          status: nextStatus,
          attemptCount: nextAttemptCount,
          nextRetryAt: null,
          providerRef: safeProviderRef,
          lastErrorCode: null,
          updatedAt: nowIso,
        })
        .where(
          and(
            eq(enquiryNotifications.id, payload.notificationId),
            eq(enquiryNotifications.attemptCount, existingJob.attemptCount)
          )
        ),
      db
        .update(enquiries)
        .set({
          notificationStatus: nextStatus,
          updatedAt: nowIso,
        })
        .where(eq(enquiries.id, payload.enquiryId)),
    ]);

    return { status: nextStatus, attemptCount: nextAttemptCount };
  } catch (err) {
    const errorCode = toSanitizedErrorCode(err);
    const retryAt =
      nextAttemptCount < existingJob.maxAttempts
        ? computeNextRetryIso(nowIso, nextAttemptCount)
        : null;

    await db.batch([
      db
        .update(enquiryNotifications)
        .set({
          status: 'failed',
          attemptCount: nextAttemptCount,
          nextRetryAt: retryAt,
          lastErrorCode: errorCode,
          updatedAt: nowIso,
        })
        .where(
          and(
            eq(enquiryNotifications.id, payload.notificationId),
            eq(enquiryNotifications.attemptCount, existingJob.attemptCount)
          )
        ),
      db
        .update(enquiries)
        .set({
          notificationStatus: 'failed',
          updatedAt: nowIso,
        })
        .where(eq(enquiries.id, payload.enquiryId)),
    ]);

    await recordSecurityAuditEvent(options.auditSink, {
      requestId: options.requestId,
      eventCategory: 'system',
      eventType: 'ENQUIRY_NOTIFICATION_FAILED',
      targetCategory: 'enquiry_notification',
      target: payload.notificationId,
      outcome: 'error',
      reasonCode: errorCode,
      ...(options.ipHash ? { ipHash: options.ipHash } : {}),
      metadata: {
        enquiryId: payload.enquiryId,
        referenceCode: payload.referenceCode,
        attemptCount: nextAttemptCount,
      },
    });

    return { status: 'failed', attemptCount: nextAttemptCount };
  }
}
