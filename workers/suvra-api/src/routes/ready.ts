import { Hono } from 'hono';
import { probeDatabaseReadiness } from '../lib/db/boundary';
import { jsonErrorResponse } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { recordSecurityAuditEvent } from '../lib/security/audit';
import type { AppContextEnv } from '../types/api';

export interface ReadyRoutesDeps {
  auditSink?: SecurityAuditSink;
}

export function createReadyRoutes(deps?: ReadyRoutesDeps): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  routes.get('/ready', async (c) => {
    const config = c.get('runtimeConfig');
    const readiness = await probeDatabaseReadiness(c.env?.DB, config.appEnv);
    const sink = c.get('requestAuditSink') ?? deps?.auditSink;

    if (!readiness.ready) {
      await recordSecurityAuditEvent(sink, {
        requestId: c.get('requestId'),
        eventCategory: 'system',
        eventType: 'DB_READINESS_FAILED',
        targetCategory: 'database',
        target: 'd1.DB',
        outcome: 'error',
        reasonCode: readiness.state.toUpperCase(),
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });

      return jsonErrorResponse(
        c,
        503,
        'SERVICE_UNAVAILABLE',
        'Database readiness check failed.'
      );
    }

    // Distinguish disabled optional capabilities from enabled-but-unprovisioned dependencies.
    if (
      config.enableMediaStorage &&
      (!c.env?.PUBLIC_MEDIA_BUCKET || !c.env?.PRIVATE_ATTACHMENTS_BUCKET)
    ) {
      await recordSecurityAuditEvent(sink, {
        requestId: c.get('requestId'),
        eventCategory: 'system',
        eventType: 'DB_READINESS_FAILED',
        targetCategory: 'system',
        target: 'r2.buckets',
        outcome: 'error',
        reasonCode: 'ENABLED_MEDIA_BINDINGS_MISSING',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });

      return jsonErrorResponse(
        c,
        503,
        'SERVICE_UNAVAILABLE',
        'Enabled media storage dependencies are unavailable.'
      );
    }

    if (
      config.enableAssistantAi &&
      config.assistantProviderMode === 'workers_ai' &&
      (!c.env?.AI || typeof c.env.AI.run !== 'function')
    ) {
      await recordSecurityAuditEvent(sink, {
        requestId: c.get('requestId'),
        eventCategory: 'system',
        eventType: 'DB_READINESS_FAILED',
        targetCategory: 'system',
        target: 'ai.binding',
        outcome: 'error',
        reasonCode: 'ENABLED_AI_BINDING_MISSING',
        ...(c.get('clientIpHash') ? { ipHash: c.get('clientIpHash') } : {}),
      });

      return jsonErrorResponse(
        c,
        503,
        'SERVICE_UNAVAILABLE',
        'Enabled AI inference dependencies are unavailable.'
      );
    }

    return c.json(
      {
        success: true,
        data: {
          status: 'ready',
          database: 'connected',
        },
      },
      200
    );
  });

  routes.all('/ready', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/ready.');
  });

  return routes;
}
