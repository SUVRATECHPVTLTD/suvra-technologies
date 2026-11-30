export type AppEnvironment = 'local' | 'staging' | 'production';

export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'METHOD_NOT_ALLOWED'
  | 'PAYLOAD_TOO_LARGE'
  | 'RATE_LIMITED'
  | 'CONFIG_ERROR'
  | 'INTERNAL_ERROR';

export interface ApiSuccessResponse<T> {
  success: true;
  data: T;
}

export interface ApiErrorDetail {
  code: ApiErrorCode;
  message: string;
  requestId: string;
  details?: Record<string, string[]>;
}

export interface ApiErrorResponse {
  success: false;
  error: ApiErrorDetail;
}

export interface WorkerBindings {
  APP_ENV?: string;
  APP_NAME?: string;
  APP_VERSION?: string;
  ALLOWED_ORIGINS?: string;
  ENABLE_ASSISTANT_AI?: string;
  MAX_BODY_BYTES?: string;
  // Future bindings/secrets typed optionally for forward safety (unprovisioned in B01):
  TURNSTILE_SECRET_KEY?: string;
  CLOUDFLARE_ACCESS_AUD?: string;
  CLOUDFLARE_ACCESS_TEAM_DOMAIN?: string;
}

export interface RuntimeConfig {
  appEnv: AppEnvironment;
  appName: string;
  appVersion: string;
  allowedOrigins: readonly string[];
  enableAssistantAi: boolean;
  maxBodyBytes: number;
}

export interface AppVariables {
  requestId: string;
  runtimeConfig: RuntimeConfig;
  rawBodyBytes?: Uint8Array;
}

export interface AppContextEnv {
  Bindings: WorkerBindings;
  Variables: AppVariables;
}
