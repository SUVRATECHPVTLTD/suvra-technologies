import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { sanitizeTextForLogs, sanitizeValueForLogs } from './logger';
import { assertNoSymlinksAlongPath } from './pathSafety';
import { appendAlertToState, type ExtendedBackupOperationalState } from './state';
import type { AlertEventType, AlertSeverity, SanitizedAlertEvent } from './types';

export function emitSanitizedAlert(params: {
  stateDir: string;
  state: ExtendedBackupOperationalState;
  severity: AlertSeverity;
  eventType: AlertEventType;
  message: string;
  runId?: string;
  backupId?: string;
  metadata?: Record<string, string | number | boolean>;
}): SanitizedAlertEvent {
  const sanitizedMeta = params.metadata
    ? (sanitizeValueForLogs(params.metadata) as Record<string, string | number | boolean>)
    : undefined;

  const event: SanitizedAlertEvent = {
    id: crypto.randomUUID(),
    timestampUtc: new Date().toISOString(),
    severity: params.severity,
    eventType: params.eventType,
    message: sanitizeTextForLogs(params.message),
    ...(params.runId ? { runId: params.runId } : {}),
    ...(params.backupId ? { backupId: params.backupId } : {}),
    ...(sanitizedMeta ? { metadata: sanitizedMeta } : {}),
  };

  appendAlertToState(params.state, event);

  // Append to local JSONL alert sink (no external email/WhatsApp dispatch in B09)
  const dir = path.resolve(params.stateDir);
  assertNoSymlinksAlongPath(dir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const alertLogPath = path.join(dir, 'alerts.jsonl');
  assertNoSymlinksAlongPath(alertLogPath);
  fs.appendFileSync(alertLogPath, `${JSON.stringify(event)}\n`, { mode: 0o600 });

  return event;
}
