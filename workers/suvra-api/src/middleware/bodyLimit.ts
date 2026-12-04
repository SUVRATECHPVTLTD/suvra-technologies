import type { MiddlewareHandler } from 'hono';
import { ApiError } from '../lib/errors';
import type { AppContextEnv } from '../types/api';

const BODY_INSPECTED_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const MEDIA_BINARY_UPLOAD_PATH_REGEX = /^\/api\/admin\/media\/uploads\/[^/]+\/content$/;

export const bodyLimitMiddleware: MiddlewareHandler<AppContextEnv> = async (c, next) => {
  const method = c.req.method.toUpperCase();
  if (!BODY_INSPECTED_METHODS.has(method)) {
    await next();
    return;
  }

  const pathname = new URL(c.req.url).pathname;
  if (method === 'PUT' && MEDIA_BINARY_UPLOAD_PATH_REGEX.test(pathname)) {
    // Dedicated binary quarantine upload streams chunk-by-chunk inside its authenticated handler
    // against session-declared bounds (5 MiB public image / 10 MiB private document).
    await next();
    return;
  }

  const { maxBodyBytes } = c.get('runtimeConfig');
  const contentLengthHeader = c.req.header('Content-Length');

  if (contentLengthHeader !== undefined) {
    const trimmedLength = contentLengthHeader.trim();
    if (!/^\d+$/.test(trimmedLength)) {
      throw new ApiError(400, 'VALIDATION_ERROR', 'Malformed Content-Length header.');
    }
    const declaredLength = Number.parseInt(trimmedLength, 10);
    if (declaredLength > maxBodyBytes) {
      throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request payload exceeds maximum allowed size.');
    }
  }

  const bodyStream = c.req.raw.body;
  if (!bodyStream) {
    await next();
    return;
  }

  const reader = bodyStream.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      break;
    }
    if (value) {
      totalBytes += value.byteLength;
      if (totalBytes > maxBodyBytes) {
        await reader.cancel();
        throw new ApiError(413, 'PAYLOAD_TOO_LARGE', 'Request payload exceeds maximum allowed size.');
      }
      chunks.push(value);
    }
  }

  if (totalBytes > 0) {
    const combined = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.byteLength;
    }
    c.set('rawBodyBytes', combined);
  }

  await next();
};
