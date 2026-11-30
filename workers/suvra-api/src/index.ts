import { createApp } from './app';
import type { WorkerBindings } from './types/api';

const app = createApp();

export { createApp };

export default {
  fetch(request: Request, env: WorkerBindings, ctx: ExecutionContext): Promise<Response> | Response {
    return app.fetch(request, env, ctx);
  },
};
