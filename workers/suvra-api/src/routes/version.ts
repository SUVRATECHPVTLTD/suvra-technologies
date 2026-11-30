import { Hono } from 'hono';
import { jsonErrorResponse } from '../lib/errors';
import type { AppContextEnv } from '../types/api';

export const versionRoutes = new Hono<AppContextEnv>();

versionRoutes.get('/version', (c) => {
  const runtimeConfig = c.get('runtimeConfig');

  return c.json(
    {
      success: true,
      data: {
        service: runtimeConfig.appName,
        version: runtimeConfig.appVersion,
        environment: runtimeConfig.appEnv,
      },
    },
    200
  );
});

versionRoutes.all('/version', (c) => {
  c.header('Allow', 'GET, HEAD, OPTIONS');
  return jsonErrorResponse(c, 405, 'METHOD_NOT_ALLOWED', 'Method not allowed for /api/version.');
});
