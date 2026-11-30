export type AdminRole = 'owner' | 'editor';

export interface TurnstileVerificationResult {
  enforced: false;
  state: 'deferred_to_b02';
}

export interface ZeroTrustIdentityContext {
  authenticated: false;
  state: 'deferred_to_b04';
}

export interface RetentionAuditHookBoundary {
  checkTurnstileDeferred(): TurnstileVerificationResult;
  checkZeroTrustDeferred(): ZeroTrustIdentityContext;
}

/**
 * B01 typed interface contracts preparing Turnstile (B02), Cloudflare Zero Trust RBAC (B04),
 * and DPDP Act retention/audit hooks without pretending enforcement before cloud provisioning.
 */
export const b01SecurityBoundaryContract: RetentionAuditHookBoundary = {
  checkTurnstileDeferred(): TurnstileVerificationResult {
    return { enforced: false, state: 'deferred_to_b02' };
  },
  checkZeroTrustDeferred(): ZeroTrustIdentityContext {
    return { authenticated: false, state: 'deferred_to_b04' };
  },
};
