import { env, exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { WorkerBindings } from '../src/types/api';

describe('Suvra API Worker — B01 Endpoints & Security Middleware', () => {
  it('1. GET /api/health returns 200 liveness JSON without fake DB claims', async () => {
    const res = await exports.default.fetch('http://localhost:8787/api/health');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');

    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toEqual({
      success: true,
      data: {
        status: 'ok',
      },
    });
    expect(JSON.stringify(body)).not.toContain('d1Connected');
  });

  it('2. GET /api/version returns sanitized service, version, and environment only', async () => {
    const res = await exports.default.fetch('http://localhost:8787/api/version');
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('application/json');

    const body = (await res.json()) as {
      success: boolean;
      data: Record<string, unknown>;
    };

    expect(body).toEqual({
      success: true,
      data: {
        service: 'suvra-api',
        version: '0.10.0-b10',
        environment: 'local',
      },
    });
    expect(Object.keys(body.data).sort()).toEqual(['environment', 'service', 'version']);
  });

  it('3. Sets security headers and Cache-Control: no-store across API responses', async () => {
    const res = await exports.default.fetch('http://localhost:8787/api/health');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('referrer-policy')).toBe('strict-origin-when-cross-origin');
    expect(res.headers.get('cache-control')).toBe('no-store');
  });

  it('4. Always generates a fresh trusted server UUIDv4 X-Request-Id and ignores spoofed inbound headers', async () => {
    const uuidV4Regex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

    const generatedRes = await exports.default.fetch('http://localhost:8787/api/health');
    const generatedId = generatedRes.headers.get('x-request-id');
    expect(generatedId).toBeTruthy();
    expect(generatedId).toMatch(uuidV4Regex);

    const clientSupplied = 'req-b01-trace_01';
    const spoofAttemptRes = await exports.default.fetch('http://localhost:8787/api/health', {
      headers: { 'X-Request-Id': clientSupplied },
    });
    const serverIssuedId = spoofAttemptRes.headers.get('x-request-id');
    expect(serverIssuedId).toMatch(uuidV4Regex);
    expect(serverIssuedId).not.toBe(clientSupplied);

    const maliciousInboundRes = await exports.default.fetch('http://localhost:8787/api/health', {
      headers: { 'X-Request-Id': '<script>alert(1)</script>' },
    });
    expect(maliciousInboundRes.headers.get('x-request-id')).toMatch(uuidV4Regex);
    expect(maliciousInboundRes.headers.get('x-request-id')).not.toContain('<script>');
  });

  it('5. Returns structured 404 JSON envelope for unknown routes', async () => {
    const res = await exports.default.fetch('http://localhost:8787/api/non-existent');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');

    const body = (await res.json()) as {
      success: boolean;
      error: { code: string; message: string; requestId: string };
    };
    expect(body.success).toBe(false);
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.requestId).toBe(res.headers.get('x-request-id'));
  });

  it('6. Returns 405 METHOD_NOT_ALLOWED with Allow header for unsupported methods', async () => {
    for (const path of ['/api/health', '/api/version']) {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const res = await exports.default.fetch(`http://localhost:8787${path}`, {
          method,
          body: method === 'DELETE' ? null : JSON.stringify({ probe: true }),
        });
        expect(res.status).toBe(405);
        expect(res.headers.get('allow')).toBe('GET, HEAD, OPTIONS');

        const body = (await res.json()) as {
          success: boolean;
          error: { code: string; requestId: string };
        };
        expect(body.success).toBe(false);
        expect(body.error.code).toBe('METHOD_NOT_ALLOWED');
        expect(body.error.requestId).toBeTruthy();
      }
    }
  });

  it('7. Allows configured CORS origins and echoes exact origin (never wildcard)', async () => {
    const res = await exports.default.fetch('http://localhost:8787/api/health', {
      headers: { Origin: 'http://localhost:3000' },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:3000');
    expect(res.headers.get('vary')).toContain('Origin');
  });

  it('8. Rejects unapproved CORS origins on both regular requests and OPTIONS preflight', async () => {
    const blockedGet = await exports.default.fetch('http://localhost:8787/api/health', {
      headers: { Origin: 'https://evil-attacker.example' },
    });
    expect(blockedGet.status).toBe(403);
    expect(blockedGet.headers.get('access-control-allow-origin')).toBeNull();

    const blockedBody = (await blockedGet.json()) as {
      success: boolean;
      error: { code: string };
    };
    expect(blockedBody.success).toBe(false);
    expect(blockedBody.error.code).toBe('FORBIDDEN');

    const blockedOptions = await exports.default.fetch('http://localhost:8787/api/health', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://evil-attacker.example',
        'Access-Control-Request-Method': 'GET',
      },
    });
    expect(blockedOptions.status).toBe(403);
    expect(blockedOptions.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('9. Handles valid OPTIONS preflight with 204 and strict methods/headers', async () => {
    const res = await exports.default.fetch('http://localhost:8787/api/health', {
      method: 'OPTIONS',
      headers: {
        Origin: 'http://localhost:3000',
        'Access-Control-Request-Method': 'GET',
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-origin')).toBe('http://localhost:3000');
    expect(res.headers.get('access-control-allow-methods')).toContain('GET');
  });

  it('10. Rejects oversized POST payloads cleanly (413 PAYLOAD_TOO_LARGE) with or without Content-Length', async () => {
    const oversizedText = 'a'.repeat(70_000);
    const resWithLength = await exports.default.fetch('http://localhost:8787/api/health', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': String(oversizedText.length),
      },
      body: oversizedText,
    });
    expect(resWithLength.status).toBe(413);
    const body1 = (await resWithLength.json()) as { error: { code: string } };
    expect(body1.error.code).toBe('PAYLOAD_TOO_LARGE');

    // Stream without declaring Content-Length to prove actual byte enforcement
    const app = createApp({ logSink: () => {} });
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('b'.repeat(70_000)));
        controller.close();
      },
    });
    const req = new Request('http://localhost:8787/api/health', {
      method: 'POST',
      body: stream,
      duplex: 'half',
    } as RequestInit);
    const resStreamed = await app.request(req, undefined, env as unknown as WorkerBindings);
    expect(resStreamed.status).toBe(413);
    const body2 = (await resStreamed.json()) as { error: { code: string } };
    expect(body2.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});
