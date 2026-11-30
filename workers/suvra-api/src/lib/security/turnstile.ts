import { z } from 'zod';
import { ApiError } from '../errors';
import type { RuntimeConfig } from '../../types/api';

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TOKEN_FORMAT_PATTERN = /^[a-zA-Z0-9._-]{10,2048}$/;

const TurnstileApiResponseSchema = z.object({
  success: z.boolean(),
  hostname: z.string().optional(),
  action: z.string().optional(),
  'error-codes': z.array(z.string()).optional(),
});

export interface TurnstileVerifyInput {
  token: string | undefined;
  expectedAction?: string;
  remoteIp?: string;
  idempotencyKey: string;
}

export interface TurnstileVerifyOutcome {
  verified: true;
  mode: 'cloudflare_siteverify' | 'local_dev_bypass';
  hostname?: string;
  action?: string;
}

export type TurnstileFetch = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

export interface TurnstileVerifier {
  verify(input: TurnstileVerifyInput, config: RuntimeConfig): Promise<TurnstileVerifyOutcome>;
}

export function createTurnstileVerifier(fetchFn: TurnstileFetch = fetch): TurnstileVerifier {
  return {
    async verify(
      input: TurnstileVerifyInput,
      config: RuntimeConfig
    ): Promise<TurnstileVerifyOutcome> {
      if (!config.enforceTurnstile) {
        if (config.appEnv === 'local' && config.enableDevTurnstileBypass) {
          return {
            verified: true,
            mode: 'local_dev_bypass',
          };
        }
        if (config.appEnv !== 'local') {
          throw new ApiError(
            500,
            'CONFIG_ERROR',
            'Turnstile enforcement cannot be disabled outside local development.'
          );
        }
      }

      if (!config.turnstileSecretKey) {
        throw new ApiError(
          500,
          'CONFIG_ERROR',
          'Turnstile verification is enabled without a configured secret key.'
        );
      }

      const token = input.token?.trim();
      if (!token || !TOKEN_FORMAT_PATTERN.test(token)) {
        throw new ApiError(
          403,
          'TURNSTILE_FAILED',
          'Human verification token is missing or malformed.'
        );
      }

      const form = new URLSearchParams();
      form.set('secret', config.turnstileSecretKey);
      form.set('response', token);
      form.set('idempotency_key', input.idempotencyKey);
      if (input.remoteIp && input.remoteIp !== 'unknown-client') {
        form.set('remoteip', input.remoteIp);
      }

      let response: Response;
      try {
        response = await fetchFn(TURNSTILE_VERIFY_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
          signal: AbortSignal.timeout(5_000),
        });
      } catch {
        throw new ApiError(
          403,
          'TURNSTILE_FAILED',
          'Unable to verify human verification challenge.'
        );
      }

      if (!response.ok) {
        throw new ApiError(
          403,
          'TURNSTILE_FAILED',
          'Human verification service rejected the validation request.'
        );
      }

      let rawJson: unknown;
      try {
        rawJson = await response.json();
      } catch {
        throw new ApiError(403, 'TURNSTILE_FAILED', 'Invalid response from verification provider.');
      }

      const parsed = TurnstileApiResponseSchema.safeParse(rawJson);
      if (!parsed.success || !parsed.data.success) {
        throw new ApiError(
          403,
          'TURNSTILE_FAILED',
          'Human verification challenge failed or expired.'
        );
      }

      const returnedHostname = parsed.data.hostname?.trim().toLowerCase();
      if (config.turnstileAllowedHostnames.length > 0) {
        if (!returnedHostname || !config.turnstileAllowedHostnames.includes(returnedHostname)) {
          throw new ApiError(
            403,
            'TURNSTILE_FAILED',
            'Turnstile verification hostname did not match allowed domains.'
          );
        }
      } else if (config.appEnv !== 'local') {
        throw new ApiError(
          500,
          'CONFIG_ERROR',
          'Turnstile allowed hostnames must be configured outside local development.'
        );
      }

      if (input.expectedAction && parsed.data.action !== input.expectedAction) {
        throw new ApiError(
          403,
          'TURNSTILE_FAILED',
          'Turnstile verification action mismatch.'
        );
      }

      return {
        verified: true,
        mode: 'cloudflare_siteverify',
        ...(returnedHostname ? { hostname: returnedHostname } : {}),
        ...(parsed.data.action ? { action: parsed.data.action } : {}),
      };
    },
  };
}
