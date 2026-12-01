import { drizzle, type DrizzleD1Database } from 'drizzle-orm/d1';
import { ApiError } from '../lib/errors';
import * as schema from './schema';

export type SuvraDatabase = DrizzleD1Database<typeof schema>;

export function createDatabaseClient(d1: D1Database | undefined): SuvraDatabase {
  if (!d1 || typeof d1.prepare !== 'function' || typeof d1.batch !== 'function') {
    throw new ApiError(
      503,
      'SERVICE_UNAVAILABLE',
      'Database binding is unavailable in the current environment.'
    );
  }
  return drizzle(d1, { schema });
}
