import { Hono } from 'hono';
import { jsonErrorResponse } from '../lib/errors';
import type { AppContextEnv } from '../types/api';

export const healthRoutes = new Hono<AppContextEnv>();

healthRoutes.get('/health', (c) => {
  return c.json(
    {
      success: true,
      data: {
        status: 'ok',
      },
    },
    200
  );
});

healthRoutes.all('/health', (c) => {
  c.header('Allow', 'GET, HEAD, OPTIONS');
  return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/health.');
});
