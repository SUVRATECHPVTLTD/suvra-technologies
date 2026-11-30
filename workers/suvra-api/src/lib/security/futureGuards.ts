export type AdminRole = 'owner' | 'editor';

export interface SecurityPhaseStatus {
  turnstileEngine: 'implemented_b02';
  zeroTrustJwtVerifier: 'implemented_b02';
  rbacEngine: 'implemented_b02';
  rateLimiting: 'implemented_b02';
  idempotency: 'implemented_b02';
  d1Persistence: 'deferred_to_b03';
}

export function getB02SecurityPhaseStatus(): SecurityPhaseStatus {
  return {
    turnstileEngine: 'implemented_b02',
    zeroTrustJwtVerifier: 'implemented_b02',
    rbacEngine: 'implemented_b02',
    rateLimiting: 'implemented_b02',
    idempotency: 'implemented_b02',
    d1Persistence: 'deferred_to_b03',
  };
}
