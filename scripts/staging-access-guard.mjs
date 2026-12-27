import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { VERIFIED_OWNER_CLOUD_RESOURCES } from './validate-production-release.mjs';

export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4';
export const VERIFIED_ACCOUNT_ID = VERIFIED_OWNER_CLOUD_RESOURCES.cloudflareAccountId;
export const VERIFIED_OWNER_POLICY_ID = VERIFIED_OWNER_CLOUD_RESOURCES.accessReusablePolicyId;
export const VERIFIED_OWNER_POLICY_NAME = VERIFIED_OWNER_CLOUD_RESOURCES.accessReusablePolicyName;
export const STAGING_ADMIN_APP_NAME = 'Suvra Staging Admin';
export const STAGING_API_ADMIN_APP_NAME = 'Suvra Staging API Admin Paths';
export const STAGING_ADMIN_WORKER_NAME = 'suvra-admin-staging';
export const STAGING_API_WORKER_NAME = 'suvra-api-staging';
export const STAGING_API_HOST = 'suvra-api-staging.suvratech.workers.dev';
export const STAGING_ADMIN_HOST = 'suvra-admin-staging.suvratech.workers.dev';
export const STAGING_ADMIN_API_EXACT_URI = `${STAGING_API_HOST}/api/admin`;
export const STAGING_ADMIN_API_WILDCARD_URI = `${STAGING_API_HOST}/api/admin/*`;

// Known public routes served by workers/suvra-api/src/app.ts (plus canary /api/administrator) that must stay reachable.
export const PUBLIC_STAGING_API_PATHS = Object.freeze([
  '/api/health',
  '/api/ready',
  '/api/version',
  '/api/enquiries',
  '/api/contact',
  '/api/pricing',
  '/api/articles',
  '/api/case-studies',
  '/api/media/public-sample',
  '/api/chat',
  '/api/administrator',
]);

export const PROTECTED_STAGING_ADMIN_SAMPLE_PATHS = Object.freeze([
  '/api/admin',
  '/api/admin/',
  '/api/admin/me',
  '/api/admin/overview',
  '/api/admin/pricing/tier-001/approve',
]);

const WORKER_DESTINATION_TYPES = new Set([
  'worker',
  'preview_worker',
  'all_workers',
  'all_preview_workers',
]);

const SUPPORTED_DESTINATION_TYPES = new Set([
  'public',
  'worker',
  'preview_worker',
  'all_workers',
  'all_preview_workers',
]);

const SUPPORTED_OVERRIDE_BEHAVIORS = new Set(['public', 'access']);

// Server-managed fields returned by GET /access/apps that must not be mutated in PUT/POST payloads.
const READ_ONLY_APP_FIELDS = new Set([
  'id',
  'uid',
  'aud',
  'created_at',
  'updated_at',
  'scim_config',
]);

// Mutable optional fields preserved verbatim when present on the remote app and hashed in canonical state.
const PRESERVED_APP_CONFIG_FIELDS = Object.freeze([
  'name',
  'type',
  'session_duration',
  'app_launcher_visible',
  'auto_redirect_to_identity',
  'allowed_idps',
  'custom_deny_message',
  'custom_deny_url',
  'custom_non_identity_deny_url',
  'enable_binding_cookie',
  'http_only_cookie_attribute',
  'same_site_cookie_attribute',
  'skip_interstitial',
  'service_auth_401_redirect',
  'options_preflight_bypass',
  'path_cookie_attribute',
  'cors_headers',
  'logo_url',
  'tags',
  'read_service_tokens_from_header',
  'allow_authenticate_via_warp',
  'allow_iframe',
  'target_criteria',
]);

// Array fields within app config whose element ordering is semantically irrelevant.
const ORDER_INSENSITIVE_APP_ARRAY_FIELDS = new Set([
  'allowed_idps',
  'tags',
]);

// Extra policy-level security fields included in deterministic policy fingerprinting.
const POLICY_EXTRA_SECURITY_FIELDS = Object.freeze([
  'approval_required',
  'approval_groups',
  'purpose_justification_required',
  'purpose_justification_prompt',
  'isolation_required',
  'mfa_config',
  'connection_rules',
]);

const HOSTNAME_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;
const SHA256_HEX_RE = /^[a-f0-9]{64}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OWNER_EMAIL_HASH_DOMAIN = 'suvra-access-owner-email-v1:';
const FORBIDDEN_MAP_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const UNTRUSTED_SNAPSHOT_VERIFICATION_FIELDS = Object.freeze([
  'ownerIdentityVerified',
  'stateVerified',
  'policyVerified',
  'verified',
  'trustedSnapshot',
]);

/**
 * Compute a domain-separated SHA-256 fingerprint for a normalized email address.
 * Never returns or logs the raw email.
 *
 * @param {string} email
 * @returns {string | null}
 */
export function computeOwnerEmailSha256(email) {
  if (typeof email !== 'string') return null;
  const normalized = email.trim().toLowerCase();
  if (!EMAIL_RE.test(normalized)) return null;
  return crypto.createHash('sha256').update(`${OWNER_EMAIL_HASH_DOMAIN}${normalized}`, 'utf8').digest('hex');
}

function isValidRuleSummary(summary) {
  if (!isPlainObject(summary)) return false;
  if (!Number.isInteger(summary.count) || summary.count < 0) return false;
  if (!Array.isArray(summary.ruleTypes)) return false;
  const seen = new Set();
  for (const t of summary.ruleTypes) {
    if (typeof t !== 'string' || !t.trim() || seen.has(t)) return false;
    seen.add(t);
  }
  if (summary.count === 0 && summary.ruleTypes.length > 0) return false;
  if (summary.count > 0 && summary.ruleTypes.length === 0) return false;
  return true;
}

function deriveIncludeChecksFromSummary(includeSummary) {
  if (!isValidRuleSummary(includeSummary)) {
    return {
      valid: false,
      singleEmailOnly: false,
      hasBroadInclude: false,
      hasInvalidRule: true,
    };
  }
  const hasBroadInclude = includeSummary.ruleTypes.some((t) => t !== 'email');
  const singleEmailOnly =
    includeSummary.count === 1 &&
    includeSummary.ruleTypes.length === 1 &&
    includeSummary.ruleTypes[0] === 'email';
  return {
    valid: true,
    singleEmailOnly,
    hasBroadInclude,
    hasInvalidRule: includeSummary.count === 0,
  };
}

function checkSanitizedPolicyConsistency(policy) {
  const issues = [];
  if (!isValidRuleSummary(policy?.includeSummary)) {
    issues.push('includeSummary is missing or structurally invalid.');
  }
  if (!isValidRuleSummary(policy?.excludeSummary)) {
    issues.push('excludeSummary is missing or structurally invalid.');
  }
  if (!isValidRuleSummary(policy?.requireSummary)) {
    issues.push('requireSummary is missing or structurally invalid.');
  }
  if (
    policy?.ownerEmailSha256 !== undefined &&
    policy?.ownerEmailSha256 !== null &&
    (typeof policy.ownerEmailSha256 !== 'string' || !SHA256_HEX_RE.test(policy.ownerEmailSha256))
  ) {
    issues.push('ownerEmailSha256 must be null or a 64-character lowercase hex SHA-256 string.');
  }
  if (isValidRuleSummary(policy?.includeSummary)) {
    const derived = deriveIncludeChecksFromSummary(policy.includeSummary);
    const pv = isPlainObject(policy?.policyValidation) ? policy.policyValidation : null;
    if (pv) {
      if (pv.singleEmailOnly === true && !derived.singleEmailOnly) {
        issues.push('Self-declared policyValidation.singleEmailOnly=true contradicts includeSummary.');
      }
      if (pv.hasBroadInclude === false && derived.hasBroadInclude) {
        issues.push('Self-declared policyValidation.hasBroadInclude=false contradicts includeSummary.');
      }
      if (
        pv.unexpectedDecision === false &&
        typeof policy?.decision === 'string' &&
        policy.decision.trim() !== 'allow'
      ) {
        issues.push('Self-declared policyValidation.unexpectedDecision=false contradicts decision.');
      }
    }
  }
  return issues;
}

export function redactSecrets(input) {
  return String(input ?? '')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [REDACTED]')
    .replace(/((?:CLOUDFLARE_API_TOKEN|api[_-]?token|authorization)\s*[:=]\s*["']?)[^\s"',}]+/gi, '$1[REDACTED]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[EMAIL_REDACTED]');
}

function stableNormalize(value) {
  if (Array.isArray(value)) return value.map(stableNormalize);
  if (value && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      if (value[key] !== undefined) out[key] = stableNormalize(value[key]);
    }
    return out;
  }
  return value;
}

function stableKey(value) {
  return JSON.stringify(stableNormalize(value));
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(JSON.stringify(stableNormalize(value)), 'utf8').digest('hex');
}

function canonicalizeRuleList(rules) {
  if (!Array.isArray(rules)) return null;
  return rules
    .map((item) => stableNormalize(item))
    .sort((a, b) => stableKey(a).localeCompare(stableKey(b)));
}

function extractRuleSummary(rules) {
  if (!Array.isArray(rules)) return null;
  const typeSet = new Set();
  for (const rule of rules) {
    if (rule && typeof rule === 'object' && !Array.isArray(rule)) {
      for (const k of Object.keys(rule)) typeSet.add(k);
    } else {
      typeSet.add(typeof rule);
    }
  }
  return {
    count: rules.length,
    ruleTypes: [...typeSet].sort(),
  };
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isRawPolicyComplete(policy) {
  return (
    isPlainObject(policy) &&
    typeof policy.id === 'string' &&
    policy.id.trim().length > 0 &&
    typeof policy.decision === 'string' &&
    policy.decision.trim().length > 0 &&
    typeof policy.reusable === 'boolean' &&
    typeof policy.session_duration === 'string' &&
    policy.session_duration.trim().length > 0 &&
    Array.isArray(policy.include) &&
    Array.isArray(policy.exclude) &&
    Array.isArray(policy.require)
  );
}

function isSanitizedPolicyComplete(policy) {
  return (
    isPlainObject(policy) &&
    typeof policy.id === 'string' &&
    policy.id.trim().length > 0 &&
    typeof policy.decision === 'string' &&
    policy.decision.trim().length > 0 &&
    typeof policy.reusable === 'boolean' &&
    typeof policy.session_duration === 'string' &&
    policy.session_duration.trim().length > 0 &&
    policy.rulesComplete === true &&
    typeof policy.policySecuritySha256 === 'string' &&
    SHA256_HEX_RE.test(policy.policySecuritySha256) &&
    isPlainObject(policy.policyValidation) &&
    isValidRuleSummary(policy.includeSummary) &&
    isValidRuleSummary(policy.excludeSummary) &&
    isValidRuleSummary(policy.requireSummary) &&
    (policy.ownerEmailSha256 === undefined ||
      policy.ownerEmailSha256 === null ||
      (typeof policy.ownerEmailSha256 === 'string' && SHA256_HEX_RE.test(policy.ownerEmailSha256)))
  );
}

function buildPolicySecurityObject(policy) {
  if (!isPlainObject(policy)) return null;
  const obj = {
    id: typeof policy.id === 'string' ? policy.id.trim() : null,
    name: typeof policy.name === 'string' ? policy.name.trim() : null,
    decision: typeof policy.decision === 'string' ? policy.decision.trim() : null,
    reusable: typeof policy.reusable === 'boolean' ? policy.reusable : null,
    session_duration:
      typeof policy.session_duration === 'string' && policy.session_duration.trim()
        ? policy.session_duration.trim()
        : null,
    include: canonicalizeRuleList(policy.include),
    exclude: canonicalizeRuleList(policy.exclude),
    require: canonicalizeRuleList(policy.require),
    approval_required:
      typeof policy.approval_required === 'boolean' ? policy.approval_required : null,
    approval_groups: Array.isArray(policy.approval_groups)
      ? canonicalizeRuleList(policy.approval_groups)
      : policy.approval_groups === undefined
        ? null
        : stableNormalize(policy.approval_groups),
    purpose_justification_required:
      typeof policy.purpose_justification_required === 'boolean'
        ? policy.purpose_justification_required
        : null,
    purpose_justification_prompt:
      typeof policy.purpose_justification_prompt === 'string'
        ? policy.purpose_justification_prompt
        : null,
    isolation_required:
      typeof policy.isolation_required === 'boolean' ? policy.isolation_required : null,
    mfa_config: policy.mfa_config !== undefined ? stableNormalize(policy.mfa_config) : null,
    connection_rules:
      policy.connection_rules !== undefined ? stableNormalize(policy.connection_rules) : null,
  };
  return stableNormalize(obj);
}

export function computePolicySecuritySha256(policy) {
  if (isRawPolicyComplete(policy)) {
    return sha256Hex(buildPolicySecurityObject(policy));
  }
  if (isSanitizedPolicyComplete(policy)) {
    return policy.policySecuritySha256;
  }
  return null;
}

function analyzeRawIncludeRules(include) {
  if (!Array.isArray(include) || include.length === 0) {
    return {
      singleEmailOnly: false,
      hasBroadInclude: false,
      emailCount: 0,
      hasInvalidRule: true,
    };
  }
  let emailCount = 0;
  let hasBroadInclude = false;
  let hasInvalidRule = false;
  for (const rule of include) {
    if (!isPlainObject(rule)) {
      hasInvalidRule = true;
      continue;
    }
    const keys = Object.keys(rule);
    if (keys.length !== 1) {
      hasInvalidRule = true;
      continue;
    }
    const key = keys[0];
    if (key !== 'email') {
      hasBroadInclude = true;
      continue;
    }
    const inner = rule.email;
    if (!isPlainObject(inner) || typeof inner.email !== 'string' || !EMAIL_RE.test(inner.email.trim())) {
      hasInvalidRule = true;
      continue;
    }
    emailCount += 1;
  }
  return {
    singleEmailOnly: include.length === 1 && emailCount === 1 && !hasBroadInclude && !hasInvalidRule,
    hasBroadInclude,
    emailCount,
    hasInvalidRule,
  };
}

function policyMatchesExpectedOwnerEmail(policy, expectedOwnerEmail) {
  if (!expectedOwnerEmail || typeof expectedOwnerEmail !== 'string') return null;
  if (!Array.isArray(policy?.include) || policy.include.length !== 1) return false;
  const rule = policy.include[0];
  const email = rule?.email?.email;
  if (typeof email !== 'string') return false;
  return email.trim().toLowerCase() === expectedOwnerEmail.trim().toLowerCase();
}

/**
 * Produce a redacted, deterministic representation of a policy record containing
 * security fingerprints and structural summaries with ZERO raw email addresses or rule payloads.
 *
 * @param {Record<string, any> | null | undefined} policy
 * @returns {Record<string, any>}
 */
export function sanitizePolicyRecord(policy) {
  if (!isPlainObject(policy)) {
    return {
      id: '',
      name: '',
      decision: '',
      reusable: null,
      session_duration: null,
      rulesComplete: false,
      policySecuritySha256: null,
      ownerEmailSha256: null,
      includeSummary: null,
      excludeSummary: null,
      requireSummary: null,
      approvalRequired: null,
      approvalGroupsCount: 0,
      approvalGroupsSha256: null,
      purposeJustificationRequired: null,
      purposeJustificationPromptSha256: null,
      isolationRequired: null,
      mfaConfigSha256: null,
      connectionRulesSha256: null,
      app_count: null,
      policyValidation: {
        singleEmailOnly: false,
        hasBroadInclude: false,
        emailCount: 0,
        hasInvalidRule: true,
        unexpectedDecision: true,
      },
    };
  }

  if (isSanitizedPolicyComplete(policy) && !Array.isArray(policy.include)) {
    const derived = deriveIncludeChecksFromSummary(policy.includeSummary);
    const decision = policy.decision.trim();
    const rawPv = isPlainObject(policy.policyValidation) ? policy.policyValidation : {};
    // Re-derive verifiable flags from structural summaries rather than trusting self-declared booleans.
    const verifiedSingleEmailOnly = derived.singleEmailOnly && rawPv.hasInvalidRule !== true;
    const ownerEmailSha256 =
      verifiedSingleEmailOnly &&
      typeof policy.ownerEmailSha256 === 'string' &&
      SHA256_HEX_RE.test(policy.ownerEmailSha256)
        ? policy.ownerEmailSha256
        : null;
    return stableNormalize({
      id: policy.id.trim(),
      name: typeof policy.name === 'string' ? policy.name.trim() : '',
      decision,
      reusable: policy.reusable,
      session_duration: policy.session_duration.trim(),
      rulesComplete: true,
      policySecuritySha256: policy.policySecuritySha256,
      ownerEmailSha256,
      includeSummary: policy.includeSummary,
      excludeSummary: policy.excludeSummary,
      requireSummary: policy.requireSummary,
      approvalRequired: typeof policy.approvalRequired === 'boolean' ? policy.approvalRequired : null,
      approvalGroupsCount: Number.isInteger(policy.approvalGroupsCount) ? policy.approvalGroupsCount : 0,
      approvalGroupsSha256:
        typeof policy.approvalGroupsSha256 === 'string' ? policy.approvalGroupsSha256 : null,
      purposeJustificationRequired:
        typeof policy.purposeJustificationRequired === 'boolean'
          ? policy.purposeJustificationRequired
          : null,
      purposeJustificationPromptSha256:
        typeof policy.purposeJustificationPromptSha256 === 'string'
          ? policy.purposeJustificationPromptSha256
          : null,
      isolationRequired:
        typeof policy.isolationRequired === 'boolean' ? policy.isolationRequired : null,
      mfaConfigSha256: typeof policy.mfaConfigSha256 === 'string' ? policy.mfaConfigSha256 : null,
      connectionRulesSha256:
        typeof policy.connectionRulesSha256 === 'string' ? policy.connectionRulesSha256 : null,
      app_count: policy.app_count ?? null,
      policyValidation: {
        singleEmailOnly: verifiedSingleEmailOnly,
        hasBroadInclude: derived.hasBroadInclude || rawPv.hasBroadInclude === true,
        emailCount: verifiedSingleEmailOnly ? 1 : (Number.isInteger(rawPv.emailCount) ? rawPv.emailCount : 0),
        hasInvalidRule: !derived.valid || derived.hasInvalidRule || rawPv.hasInvalidRule === true,
        unexpectedDecision: decision !== 'allow',
      },
    });
  }

  const rawComplete = isRawPolicyComplete(policy);
  const includeAnalysis = Array.isArray(policy.include)
    ? analyzeRawIncludeRules(policy.include)
    : {
        singleEmailOnly: false,
        hasBroadInclude: false,
        emailCount: 0,
        hasInvalidRule: true,
      };
  const decision = typeof policy.decision === 'string' ? policy.decision.trim() : '';
  const hasUnexpectedDecision = decision !== 'allow';
  const ownerEmailSha256 =
    includeAnalysis.singleEmailOnly && typeof policy.include?.[0]?.email?.email === 'string'
      ? computeOwnerEmailSha256(policy.include[0].email.email)
      : null;

  return stableNormalize({
    id: typeof policy.id === 'string' ? policy.id.trim() : '',
    name: typeof policy.name === 'string' ? policy.name.trim() : '',
    decision,
    reusable: typeof policy.reusable === 'boolean' ? policy.reusable : null,
    session_duration:
      typeof policy.session_duration === 'string' && policy.session_duration.trim()
        ? policy.session_duration.trim()
        : null,
    rulesComplete: rawComplete,
    policySecuritySha256: rawComplete ? sha256Hex(buildPolicySecurityObject(policy)) : null,
    ownerEmailSha256,
    includeSummary: extractRuleSummary(policy.include),
    excludeSummary: extractRuleSummary(policy.exclude),
    requireSummary: extractRuleSummary(policy.require),
    approvalRequired: typeof policy.approval_required === 'boolean' ? policy.approval_required : null,
    approvalGroupsCount: Array.isArray(policy.approval_groups) ? policy.approval_groups.length : 0,
    approvalGroupsSha256:
      policy.approval_groups !== undefined ? sha256Hex(policy.approval_groups) : null,
    purposeJustificationRequired:
      typeof policy.purpose_justification_required === 'boolean'
        ? policy.purpose_justification_required
        : null,
    purposeJustificationPromptSha256:
      typeof policy.purpose_justification_prompt === 'string'
        ? sha256Hex(policy.purpose_justification_prompt)
        : null,
    isolationRequired:
      typeof policy.isolation_required === 'boolean' ? policy.isolation_required : null,
    mfaConfigSha256: policy.mfa_config !== undefined ? sha256Hex(policy.mfa_config) : null,
    connectionRulesSha256:
      policy.connection_rules !== undefined ? sha256Hex(policy.connection_rules) : null,
    app_count: policy.app_count ?? null,
    policyValidation: {
      singleEmailOnly: includeAnalysis.singleEmailOnly,
      hasBroadInclude: includeAnalysis.hasBroadInclude,
      emailCount: includeAnalysis.emailCount,
      hasInvalidRule: includeAnalysis.hasInvalidRule,
      unexpectedDecision: hasUnexpectedDecision,
    },
  });
}

function sanitizeDestination(dest) {
  if (!isPlainObject(dest)) return dest;
  const out = {};
  for (const key of Object.keys(dest).sort()) {
    if (dest[key] === undefined) continue;
    if (key === 'overrides' && Array.isArray(dest.overrides)) {
      out.overrides = dest.overrides
        .map((ov) => stableNormalize(ov))
        .sort((a, b) => stableKey(a).localeCompare(stableKey(b)));
    } else {
      out[key] = stableNormalize(dest[key]);
    }
  }
  return out;
}

function sanitizePolicyRef(policy, remotePolicyIndex = null) {
  if (typeof policy === 'string') {
    return {
      id: policy.trim(),
      invalidRefFormat: true,
      precedence: null,
      reusable: null,
      decision: null,
      session_duration: null,
      policySecuritySha256: null,
      rulesComplete: false,
    };
  }
  if (!isPlainObject(policy)) {
    return {
      id: null,
      invalidRefFormat: true,
      precedence: null,
      reusable: null,
      decision: null,
      session_duration: null,
      policySecuritySha256: null,
      rulesComplete: false,
    };
  }

  const id = typeof policy.id === 'string' && policy.id.trim() ? policy.id.trim() : null;
  const precedence = Number.isInteger(policy.precedence) ? policy.precedence : null;
  const resolved = id && remotePolicyIndex ? remotePolicyIndex.get(id) ?? null : null;

  const isInline = policy.reusable === false && (!resolved || resolved.reusable === false);
  const effectiveSource = resolved ?? (isRawPolicyComplete(policy) || isSanitizedPolicyComplete(policy) ? policy : null);
  const effectiveSanitized = effectiveSource ? sanitizePolicyRecord(effectiveSource) : null;

  const out = {
    id,
    precedence,
    name:
      typeof policy.name === 'string' && policy.name.trim()
        ? policy.name.trim()
        : effectiveSanitized?.name || null,
    decision: effectiveSanitized?.decision || (typeof policy.decision === 'string' ? policy.decision.trim() : null),
    reusable:
      typeof policy.reusable === 'boolean'
        ? policy.reusable
        : (effectiveSanitized?.reusable ?? null),
    session_duration:
      effectiveSanitized?.session_duration ??
      (typeof policy.session_duration === 'string' && policy.session_duration.trim()
        ? policy.session_duration.trim()
        : null),
    rulesComplete: effectiveSanitized?.rulesComplete ?? false,
    policySecuritySha256: effectiveSanitized?.policySecuritySha256 ?? null,
  };

  // For inline policies whose raw rules exist directly on the app object, hash them deterministically even without a separate /access/policies entry.
  if (isInline && !out.policySecuritySha256 && (Array.isArray(policy.include) || Array.isArray(policy.exclude) || Array.isArray(policy.require))) {
    out.policySecuritySha256 = sha256Hex(buildPolicySecurityObject(policy));
  }

  // If the policy has inline rule extras directly attached and no resolved reusable record overrides it, ensure extra fields affect the hash.
  if (!effectiveSource) {
    for (const extraField of POLICY_EXTRA_SECURITY_FIELDS) {
      if (policy[extraField] !== undefined) {
        out[`${extraField}Sha256`] = sha256Hex(policy[extraField]);
      }
    }
  }

  return stableNormalize(out);
}

function getEffectiveDestinations(app) {
  if (Array.isArray(app?.destinations) && app.destinations.length > 0) {
    return app.destinations.map(sanitizeDestination);
  }
  if (Array.isArray(app?.self_hosted_domains) && app.self_hosted_domains.length > 0) {
    return app.self_hosted_domains.map((uri) => sanitizeDestination({ type: 'public', uri: String(uri) }));
  }
  if (typeof app?.domain === 'string' && app.domain.trim()) {
    return [sanitizeDestination({ type: 'public', uri: app.domain.trim() })];
  }
  return [];
}

function canonicalizeAppConfigField(field, value) {
  if (value === undefined) return undefined;
  if (ORDER_INSENSITIVE_APP_ARRAY_FIELDS.has(field) && Array.isArray(value)) {
    return [...value].map((v) => stableNormalize(v)).sort((a, b) => stableKey(a).localeCompare(stableKey(b)));
  }
  if (field === 'cors_headers' && isPlainObject(value)) {
    const out = {};
    for (const key of Object.keys(value).sort()) {
      const val = value[key];
      if (val === undefined) continue;
      if (Array.isArray(val)) {
        out[key] = [...val].map((v) => stableNormalize(v)).sort((a, b) => stableKey(a).localeCompare(stableKey(b)));
      } else {
        out[key] = stableNormalize(val);
      }
    }
    return out;
  }
  if (field === 'session_duration' && typeof value === 'string') {
    return value.trim();
  }
  return stableNormalize(value);
}

function buildRemotePolicyIndex(remotePolicies) {
  const index = new Map();
  if (!Array.isArray(remotePolicies)) return index;
  for (const policy of remotePolicies) {
    if (isPlainObject(policy) && typeof policy.id === 'string' && policy.id.trim()) {
      index.set(policy.id.trim(), policy);
    }
  }
  return index;
}

/**
 * Single canonical state projection shared by --inspect, --plan, and --snapshot-file.
 * Includes resolved reusable policy security fingerprints and all preserved application
 * security fields while keeping raw email addresses and rule payloads out of output.
 *
 * @param {Record<string, any> | null | undefined} app
 * @param {Array<Record<string, any>>} [remotePolicies]
 * @returns {Record<string, any>}
 */
export function canonicalizeAppState(app, remotePolicies = []) {
  const policyIndex = buildRemotePolicyIndex(remotePolicies);
  const destinations = getEffectiveDestinations(app).sort((a, b) =>
    stableKey(a).localeCompare(stableKey(b))
  );
  const policies = (Array.isArray(app?.policies)
    ? app.policies.map((p) => sanitizePolicyRef(p, policyIndex))
    : []
  ).sort((a, b) => {
    const pa = Number.isInteger(a?.precedence) ? a.precedence : Number.MAX_SAFE_INTEGER;
    const pb = Number.isInteger(b?.precedence) ? b.precedence : Number.MAX_SAFE_INTEGER;
    if (pa !== pb) return pa - pb;
    const idCmp = String(a?.id ?? '').localeCompare(String(b?.id ?? ''));
    if (idCmp !== 0) return idCmp;
    return stableKey(a).localeCompare(stableKey(b));
  });
  const selfHostedDomains =
    Array.isArray(app?.self_hosted_domains) && app.self_hosted_domains.length > 0
      ? [...app.self_hosted_domains].map((d) => String(d).trim()).sort()
      : null;

  const configFields = {};
  for (const field of PRESERVED_APP_CONFIG_FIELDS) {
    if (field === 'name' || field === 'type' || field === 'session_duration') continue;
    if (app?.[field] !== undefined) {
      configFields[field] = canonicalizeAppConfigField(field, app[field]);
    }
  }

  return stableNormalize({
    id: app?.id ? String(app.id) : null,
    name: app?.name ? String(app.name) : null,
    aud: app?.aud ? String(app.aud) : null,
    type: app?.type ? String(app.type) : null,
    domain: app?.domain ? String(app.domain).trim() : null,
    session_duration: app?.session_duration ? String(app.session_duration).trim() : null,
    destinations,
    self_hosted_domains: selfHostedDomains,
    policies,
    app_security_config: configFields,
  });
}

/**
 * @param {Record<string, any> | null | undefined} app
 * @param {Array<Record<string, any>>} [remotePolicies]
 * @returns {string}
 */
export function computeCanonicalAppStateSha256(app, remotePolicies = []) {
  const canonical = JSON.stringify(canonicalizeAppState(app, remotePolicies));
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex');
}

function buildRemediation({ scope, includeEdit = false }) {
  const permissionLabel = includeEdit
    ? 'Account -> Access: Apps and Policies -> Read (for --inspect/--plan), Edit (only for a future Owner-approved write)'
    : 'Account -> Access: Apps and Policies -> Read';
  return [
    `Create or update a scoped Cloudflare Account API Token limited to account ${VERIFIED_ACCOUNT_ID}.`,
    `Grant permission: ${permissionLabel} (affected endpoint scope: ${scope}).`,
    'Supply the token only through the CLOUDFLARE_API_TOKEN environment variable in your local shell; never pass tokens via CLI flags, committed files, or chat logs.',
  ].join(' ');
}

export function classifyAccessApiError({ endpoint, status, errorCodes = [], message = '' }) {
  const codes = Array.isArray(errorCodes) ? errorCodes.map(Number) : [];
  const safeMsg = redactSecrets(message || 'Cloudflare API request failed.');
  const isPolicies = endpoint.includes('/access/policies');
  const scope = isPolicies ? 'Access Policies' : 'Access Apps';

  if (status === 401 || status === 403 || codes.includes(10000) || codes.includes(9109)) {
    if (codes.includes(9109)) {
      return {
        code: 'UNAUTHORIZED_ACCOUNT_SCOPE',
        endpoint,
        status,
        errorCodes: codes,
        message: `${scope} request rejected for account ${VERIFIED_ACCOUNT_ID}: ${safeMsg}`,
        remediation: buildRemediation({ scope }),
      };
    }
    return {
      code: isPolicies ? 'MISSING_ACCESS_POLICIES_PERMISSION' : 'MISSING_ACCESS_APPS_PERMISSION',
      endpoint,
      status,
      errorCodes: codes,
      message: `Missing required ${scope} Read permission (HTTP ${status}): ${safeMsg}`,
      remediation: buildRemediation({ scope }),
    };
  }

  return {
    code: 'CLOUDFLARE_API_ERROR',
    endpoint,
    status,
    errorCodes: codes,
    message: `${scope} request failed (HTTP ${status || 'network'}): ${safeMsg}`,
    remediation: 'Verify network connectivity, exact account ID, and Cloudflare API status.',
  };
}

/**
 * Strictly validate and normalize a Cloudflare Access public destination URI.
 * Rejects non-HTTPS schemes, credentials, ports, query/hash, backslashes, dot-segments,
 * duplicate slashes, encoded path separators, and ambiguous wildcard patterns.
 */
export function parseAndValidatePublicUri(rawUri) {
  if (typeof rawUri !== 'string' || rawUri.trim().length === 0) {
    return { ok: false, code: 'MISSING_PUBLIC_DESTINATION_URI', message: 'Public destination URI must be a non-empty string.' };
  }
  const trimmed = rawUri.trim();
  if (/[\s\x00-\x1f\x7f]/.test(trimmed)) {
    return { ok: false, code: 'INVALID_PUBLIC_DESTINATION_URI', message: 'Public destination URI must not contain whitespace or control characters.' };
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) && !/^https:\/\//i.test(trimmed)) {
    return { ok: false, code: 'INVALID_PUBLIC_DESTINATION_URI', message: 'Public destination URI must not use a non-HTTPS scheme.' };
  }
  const withoutScheme = trimmed.replace(/^https:\/\//i, '');
  if (withoutScheme.includes('@') || withoutScheme.includes('?') || withoutScheme.includes('#') || withoutScheme.includes('\\')) {
    return { ok: false, code: 'INVALID_PUBLIC_DESTINATION_URI', message: 'Public destination URI must not contain userinfo, query strings, fragments, or backslashes.' };
  }

  const slashIdx = withoutScheme.indexOf('/');
  const hostPart = slashIdx === -1 ? withoutScheme : withoutScheme.slice(0, slashIdx);
  const pathPart = slashIdx === -1 ? '' : withoutScheme.slice(slashIdx);

  if (!hostPart || hostPart.includes(':') || hostPart.includes('*')) {
    return { ok: false, code: 'INVALID_PUBLIC_DESTINATION_URI', message: 'Public destination host must be an exact hostname without port or wildcards.' };
  }
  const labels = hostPart.split('.');
  if (labels.length < 2 || labels.some((l) => !HOSTNAME_LABEL_RE.test(l))) {
    return { ok: false, code: 'INVALID_PUBLIC_DESTINATION_URI', message: `Public destination host "${hostPart}" is invalid.` };
  }

  if (pathPart) {
    if (pathPart.includes('//')) {
      return { ok: false, code: 'INVALID_PUBLIC_DESTINATION_URI', message: 'Public destination path must not contain duplicate slashes.' };
    }
    if (/%(?:2f|5c|00|2e)/i.test(pathPart)) {
      return { ok: false, code: 'INVALID_PUBLIC_DESTINATION_URI', message: 'Public destination path must not contain encoded path separators or dot-segments.' };
    }
    try {
      decodeURIComponent(pathPart);
    } catch {
      return { ok: false, code: 'INVALID_PUBLIC_DESTINATION_URI', message: 'Public destination path contains malformed percent-encoding.' };
    }
    const segments = pathPart.split('/');
    if (segments.some((s) => s === '.' || s === '..')) {
      return { ok: false, code: 'INVALID_PUBLIC_DESTINATION_URI', message: 'Public destination path must not contain dot-segments.' };
    }
    const wildcardCount = (pathPart.match(/\*/g) || []).length;
    if (wildcardCount > 1) {
      return { ok: false, code: 'INVALID_PUBLIC_DESTINATION_URI', message: 'Public destination path must contain at most one wildcard.' };
    }
    if (wildcardCount === 1 && !pathPart.endsWith('/*')) {
      return { ok: false, code: 'INVALID_PUBLIC_DESTINATION_URI', message: 'Ambiguous wildcard in public destination path; use trailing "/*" boundary matching.' };
    }
  }

  const normalizedHost = hostPart.toLowerCase();
  const normalizedPath = pathPart.toLowerCase();
  return {
    ok: true,
    host: normalizedHost,
    path: normalizedPath,
    normalizedUri: `${normalizedHost}${normalizedPath}`,
  };
}

function validateWorkerIdentityConfig({
  workerIdMap = {},
  apiWorkerId = null,
  expectedAdminWorkerId = null,
} = {}) {
  const issues = [];
  if (!isPlainObject(workerIdMap)) {
    issues.push({
      code: 'INVALID_WORKER_ID_MAP',
      message: 'workerIdMap must be a plain JSON object mapping non-empty Worker IDs to non-empty Worker names.',
      remediation: 'Provide a valid --worker-id-map JSON file containing { "<worker_id>": "<worker_name>" } entries.',
    });
    return { ok: false, normalizedMap: {}, apiWorkerId: null, expectedAdminWorkerId: null, issues };
  }

  /** @type {Record<string, string>} */
  const normalizedMap = {};
  for (const rawKey of Object.keys(workerIdMap)) {
    if (FORBIDDEN_MAP_KEYS.has(rawKey)) {
      issues.push({
        code: 'INVALID_WORKER_ID_MAP',
        message: `workerIdMap contains forbidden key "${rawKey}".`,
        remediation: 'Remove reserved prototype keys from the Worker ID map.',
      });
      continue;
    }
    const key = rawKey.trim();
    const rawVal = workerIdMap[rawKey];
    if (!key || typeof rawVal !== 'string' || !rawVal.trim() || /\s/.test(rawVal.trim())) {
      issues.push({
        code: 'INVALID_WORKER_ID_MAP',
        message: `workerIdMap entry for "${rawKey}" must map a non-empty Worker ID to a single non-empty Worker name.`,
        remediation: 'Fix malformed Worker ID map entries before planning.',
      });
      continue;
    }
    const val = rawVal.trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(normalizedMap, key) && normalizedMap[key] !== val) {
      issues.push({
        code: 'WORKER_IDENTITY_CONFLICT',
        message: `workerIdMap contains conflicting normalized mappings for Worker ID "${key}".`,
        remediation: 'Keep exactly one verified Worker name per Worker ID.',
      });
      continue;
    }
    normalizedMap[key] = val;
  }

  const normApiId = typeof apiWorkerId === 'string' && apiWorkerId.trim() ? apiWorkerId.trim() : null;
  const normAdminId =
    typeof expectedAdminWorkerId === 'string' && expectedAdminWorkerId.trim()
      ? expectedAdminWorkerId.trim()
      : null;

  if (apiWorkerId !== null && apiWorkerId !== undefined && !normApiId) {
    issues.push({
      code: 'INVALID_WORKER_IDENTITY_CONFIG',
      message: '--api-worker-id must be a non-empty string when supplied.',
      remediation: 'Provide the exact Cloudflare Worker ID for suvra-api-staging.',
    });
  }
  if (expectedAdminWorkerId !== null && expectedAdminWorkerId !== undefined && !normAdminId) {
    issues.push({
      code: 'INVALID_WORKER_IDENTITY_CONFIG',
      message: '--expected-admin-worker-id must be a non-empty string when supplied.',
      remediation: 'Provide the exact Cloudflare Worker ID for suvra-admin-staging.',
    });
  }

  if (normApiId && normAdminId && normApiId === normAdminId) {
    issues.push({
      code: 'WORKER_IDENTITY_CONFLICT',
      message: `Conflicting Worker identity configuration: --api-worker-id and --expected-admin-worker-id are identical ("${normApiId}").`,
      remediation: 'Specify distinct verified Worker IDs for suvra-api-staging and suvra-admin-staging.',
    });
  }
  if (normApiId && normApiId.toLowerCase() === STAGING_ADMIN_WORKER_NAME) {
    issues.push({
      code: 'WORKER_IDENTITY_CONFLICT',
      message: `Conflicting Worker identity configuration: --api-worker-id cannot be "${STAGING_ADMIN_WORKER_NAME}".`,
      remediation: `Supply the Worker ID belonging to ${STAGING_API_WORKER_NAME}.`,
    });
  }
  if (normAdminId && normAdminId.toLowerCase() === STAGING_API_WORKER_NAME) {
    issues.push({
      code: 'WORKER_IDENTITY_CONFLICT',
      message: `Conflicting Worker identity configuration: --expected-admin-worker-id cannot be "${STAGING_API_WORKER_NAME}".`,
      remediation: `Supply the Worker ID belonging to ${STAGING_ADMIN_WORKER_NAME}.`,
    });
  }
  if (normApiId && normalizedMap[normApiId] && normalizedMap[normApiId] !== STAGING_API_WORKER_NAME) {
    issues.push({
      code: 'WORKER_IDENTITY_CONFLICT',
      message: `Conflicting Worker identity: --api-worker-id "${normApiId}" maps to "${normalizedMap[normApiId]}" in workerIdMap instead of "${STAGING_API_WORKER_NAME}".`,
      remediation: 'Reconcile --api-worker-id and --worker-id-map against verified Cloudflare Worker metadata.',
    });
  }
  if (normAdminId && normalizedMap[normAdminId] && normalizedMap[normAdminId] !== STAGING_ADMIN_WORKER_NAME) {
    issues.push({
      code: 'WORKER_IDENTITY_CONFLICT',
      message: `Conflicting Worker identity: --expected-admin-worker-id "${normAdminId}" maps to "${normalizedMap[normAdminId]}" in workerIdMap instead of "${STAGING_ADMIN_WORKER_NAME}".`,
      remediation: 'Reconcile --expected-admin-worker-id and --worker-id-map against verified Cloudflare Worker metadata.',
    });
  }

  return {
    ok: issues.length === 0,
    normalizedMap,
    apiWorkerId: normApiId,
    expectedAdminWorkerId: normAdminId,
    issues,
  };
}

function inspectWorkerDestinationIdentity(
  dest,
  { workerIdMap = {}, apiWorkerId = null, expectedAdminWorkerId = null } = {}
) {
  /** @type {Array<{ source: string; name: string }>} */
  const claims = [];

  if (typeof dest?.worker_name === 'string' && dest.worker_name.trim()) {
    claims.push({ source: 'worker_name', name: dest.worker_name.trim().toLowerCase() });
  }
  if (typeof dest?.name === 'string' && dest.name.trim()) {
    claims.push({ source: 'name', name: dest.name.trim().toLowerCase() });
  }
  if (typeof dest?.worker_id === 'string' && dest.worker_id.trim()) {
    const id = dest.worker_id.trim();
    const mapped = isPlainObject(workerIdMap) && !FORBIDDEN_MAP_KEYS.has(id) ? workerIdMap[id] : undefined;
    if (typeof mapped === 'string' && mapped.trim()) {
      claims.push({ source: 'worker_id_map', name: mapped.trim().toLowerCase() });
    }
    if (id.toLowerCase() === STAGING_API_WORKER_NAME || id.toLowerCase() === STAGING_ADMIN_WORKER_NAME) {
      claims.push({ source: 'worker_id_literal', name: id.toLowerCase() });
    }
    if (apiWorkerId && id === apiWorkerId) {
      claims.push({ source: 'api_worker_id', name: STAGING_API_WORKER_NAME });
    }
    if (expectedAdminWorkerId && id === expectedAdminWorkerId) {
      claims.push({ source: 'expected_admin_worker_id', name: STAGING_ADMIN_WORKER_NAME });
    }
  }

  const distinctNames = [...new Set(claims.map((c) => c.name))].sort();
  if (distinctNames.length > 1) {
    return {
      name: null,
      source: 'conflict',
      conflict: true,
      claimedNames: distinctNames,
      claims,
    };
  }
  if (distinctNames.length === 1) {
    return {
      name: distinctNames[0],
      source: claims[0].source,
      conflict: false,
      claimedNames: distinctNames,
      claims,
    };
  }
  return {
    name: null,
    source: 'unverified',
    conflict: false,
    claimedNames: [],
    claims,
  };
}

function resolveWorkerDestinationName(dest, workerIdMap = {}) {
  const res = inspectWorkerDestinationIdentity(dest, { workerIdMap });
  return { name: res.name, source: res.source };
}

function overrideMatchesPath(pattern, pathname) {
  if (typeof pattern !== 'string' || !pattern.startsWith('/')) return false;
  const p = pattern.toLowerCase();
  const target = pathname.toLowerCase();
  if (p === '/' || p === '/*') return true;
  if (p.endsWith('/*')) {
    const prefix = p.slice(0, -1); // retains trailing '/'
    return target.startsWith(prefix);
  }
  if (p.endsWith('*')) {
    return target.startsWith(p.slice(0, -1));
  }
  return target === p;
}

function validateDestinationOverrides(dest, index) {
  const issues = [];
  if (dest.overrides === undefined) return issues;
  if (!Array.isArray(dest.overrides)) {
    issues.push({
      code: 'INVALID_DESTINATION_OVERRIDE',
      message: `destinations[${index}].overrides must be an array.`,
      remediation: 'Remove malformed overrides or specify a valid array of override rules.',
    });
    return issues;
  }

  for (let j = 0; j < dest.overrides.length; j += 1) {
    const ov = dest.overrides[j];
    if (!isPlainObject(ov)) {
      issues.push({
        code: 'INVALID_DESTINATION_OVERRIDE',
        message: `destinations[${index}].overrides[${j}] must be an object.`,
        remediation: 'Remove invalid destination override entries.',
      });
      continue;
    }
    const pattern = ov.path_pattern;
    const behavior = ov.behavior;
    if (typeof pattern !== 'string' || !pattern.startsWith('/') || pattern.includes('//') || pattern.includes('..') || pattern.includes('\\') || /%(?:2f|5c|00|2e)/i.test(pattern)) {
      issues.push({
        code: 'INVALID_DESTINATION_OVERRIDE',
        message: `destinations[${index}].overrides[${j}] has an invalid or ambiguous path_pattern.`,
        remediation: 'Use normalized path patterns starting with "/".',
      });
    }
    if (typeof behavior !== 'string' || !SUPPORTED_OVERRIDE_BEHAVIORS.has(behavior)) {
      issues.push({
        code: 'UNSUPPORTED_DESTINATION_OVERRIDE',
        message: `destinations[${index}].overrides[${j}] has unsupported behavior "${String(behavior)}".`,
        remediation: 'Remove unsupported destination overrides before any Access update.',
      });
    } else if (behavior === 'public') {
      const exposesAdmin =
        typeof pattern === 'string' &&
        PROTECTED_STAGING_ADMIN_SAMPLE_PATHS.some((sample) => overrideMatchesPath(pattern, sample));
      issues.push({
        code: 'UNSAFE_DESTINATION_OVERRIDE',
        message: exposesAdmin
          ? `destinations[${index}].overrides[${j}] exposes protected Admin API path(s) via behavior="public".`
          : `destinations[${index}].overrides[${j}] configures behavior="public", bypassing Access authentication.`,
        remediation: 'Remove public bypass overrides on protected Admin/API destinations.',
      });
    }
  }
  return issues;
}

function destinationMatchesUrl(dest, host, pathname, { workerIdMap = {}, apiWorkerId = null, expectedAdminWorkerId = null } = {}) {
  if (!isPlainObject(dest)) return false;

  // If any override explicitly sets behavior="public" matching this path (or overrides is malformed), treat path as NOT protected.
  if (dest.overrides !== undefined) {
    if (!Array.isArray(dest.overrides)) return false;
    for (const ov of dest.overrides) {
      if (!isPlainObject(ov)) return false;
      if (ov.behavior === 'public' && overrideMatchesPath(ov.path_pattern, pathname)) {
        return false;
      }
    }
  }

  if (WORKER_DESTINATION_TYPES.has(dest.type)) {
    if (dest.type === 'all_workers' || dest.type === 'all_preview_workers') return true;
    const identity = inspectWorkerDestinationIdentity(dest, { workerIdMap, apiWorkerId, expectedAdminWorkerId });
    if (identity.conflict) {
      return identity.claimedNames.includes(STAGING_API_WORKER_NAME);
    }
    if (apiWorkerId && dest.worker_id === apiWorkerId) return true;
    return identity.name === STAGING_API_WORKER_NAME;
  }

  if (dest.type !== 'public' || typeof dest.uri !== 'string') return false;
  const parsed = parseAndValidatePublicUri(dest.uri);
  if (!parsed.ok) return false;
  if (parsed.host !== host.toLowerCase()) return false;

  const targetPath = pathname.toLowerCase();
  if (!parsed.path || parsed.path === '/' || parsed.path === '/*') return true;
  if (parsed.path.endsWith('/*')) {
    const prefix = parsed.path.slice(0, -1); // keep trailing '/'
    return targetPath.startsWith(prefix);
  }
  return targetPath === parsed.path;
}

function isApiWorkerWideDestination(dest, { workerIdMap = {}, apiWorkerId = null, expectedAdminWorkerId = null } = {}) {
  if (!isPlainObject(dest)) return false;
  if (dest.type === 'all_workers' || dest.type === 'all_preview_workers') return true;
  if (dest.type === 'worker' || dest.type === 'preview_worker') {
    const identity = inspectWorkerDestinationIdentity(dest, { workerIdMap, apiWorkerId, expectedAdminWorkerId });
    if (identity.conflict) {
      return identity.claimedNames.some((n) => n === STAGING_API_WORKER_NAME || n.includes(STAGING_API_WORKER_NAME));
    }
    if (apiWorkerId && dest.worker_id === apiWorkerId) return true;
    if (identity.name && (identity.name === STAGING_API_WORKER_NAME || identity.name.includes(STAGING_API_WORKER_NAME))) {
      return true;
    }
    return false;
  }
  if (dest.type === 'public' && typeof dest.uri === 'string') {
    const parsed = parseAndValidatePublicUri(dest.uri);
    if (!parsed.ok) return false;
    return parsed.host === STAGING_API_HOST && (!parsed.path || parsed.path === '/' || parsed.path === '/*');
  }
  return false;
}

function isValidAccountId(accountId) {
  return typeof accountId === 'string' && accountId.trim() === VERIFIED_ACCOUNT_ID;
}

function validatePolicyAttachmentList(
  policies,
  {
    remotePolicyIndex = null,
    expectedOwnerEmail = null,
    expectedOwnerPolicySecuritySha256 = null,
    requireResolved = false,
  } = {}
) {
  const issues = [];
  if (!Array.isArray(policies) || policies.length === 0) {
    issues.push({
      code: 'EMPTY_POLICIES',
      message: 'Access application "policies" must include at least one policy reference.',
      remediation: `Attach reusable policy ${VERIFIED_OWNER_POLICY_NAME} (${VERIFIED_OWNER_POLICY_ID}).`,
    });
    return issues;
  }

  const trimmedExpectedEmail =
    typeof expectedOwnerEmail === 'string' && expectedOwnerEmail.trim() ? expectedOwnerEmail.trim() : null;
  const expectedEmailHash = trimmedExpectedEmail ? computeOwnerEmailSha256(trimmedExpectedEmail) : null;
  if (expectedOwnerEmail !== null && expectedOwnerEmail !== undefined && expectedOwnerEmail !== '' && !expectedEmailHash) {
    issues.push({
      code: 'INVALID_EXPECTED_OWNER_EMAIL',
      message: 'Supplied expectedOwnerEmail is not a valid email address format.',
      remediation: 'Provide a valid Owner email via SUVRA_EXPECTED_OWNER_EMAIL or expectedOwnerEmail without logging it.',
    });
  }

  const trimmedExpectedPolicySha =
    typeof expectedOwnerPolicySecuritySha256 === 'string' && expectedOwnerPolicySecuritySha256.trim()
      ? expectedOwnerPolicySecuritySha256.trim()
      : null;
  const validExpectedPolicySha =
    trimmedExpectedPolicySha && SHA256_HEX_RE.test(trimmedExpectedPolicySha) ? trimmedExpectedPolicySha : null;
  if (
    expectedOwnerPolicySecuritySha256 !== null &&
    expectedOwnerPolicySecuritySha256 !== undefined &&
    expectedOwnerPolicySecuritySha256 !== '' &&
    !validExpectedPolicySha
  ) {
    issues.push({
      code: 'INVALID_EXPECTED_OWNER_POLICY_SHA256',
      message: 'Supplied expectedOwnerPolicySecuritySha256 must be a 64-character lowercase hex SHA-256 string.',
      remediation: 'Copy the exact ownerPolicySecuritySha256 from a verified --inspect run.',
    });
  }

  const seenIds = new Set();
  const seenPrecedences = new Set();

  for (let i = 0; i < policies.length; i += 1) {
    const p = policies[i];
    if (!isPlainObject(p)) {
      issues.push({
        code: 'INVALID_POLICY_REFERENCE',
        message: `policies[${i}] must be an object with explicit "id" and positive integer "precedence" (string refs and non-objects are rejected).`,
        remediation: 'Format each policy entry as { id: "<uuid>", precedence: <positive integer> }.',
      });
      continue;
    }

    const id = typeof p.id === 'string' ? p.id.trim() : '';
    if (!id || !Number.isInteger(p.precedence) || p.precedence < 1) {
      issues.push({
        code: 'INVALID_POLICY_REFERENCE',
        message: `policies[${i}] must contain a non-empty string "id" and integer "precedence" >= 1.`,
        remediation: 'Do not omit policy IDs or fabricate precedence values.',
      });
      continue;
    }

    if (seenIds.has(id)) {
      issues.push({
        code: 'DUPLICATE_POLICY_ATTACHMENT',
        message: `policies[${i}] duplicates policy ID "${id}".`,
        remediation: 'Attach each policy ID at most once.',
      });
    }
    seenIds.add(id);

    if (seenPrecedences.has(p.precedence)) {
      issues.push({
        code: 'DUPLICATE_POLICY_PRECEDENCE',
        message: `policies[${i}] duplicates precedence ${p.precedence}.`,
        remediation: 'Assign a unique positive integer precedence to each attached policy.',
      });
    }
    seenPrecedences.add(p.precedence);

    if (id !== VERIFIED_OWNER_POLICY_ID) {
      issues.push({
        code: 'UNEXPECTED_POLICY_ATTACHMENT',
        message: `policies[${i}] attaches unexpected policy "${id}"; only verified reusable policy ${VERIFIED_OWNER_POLICY_NAME} (${VERIFIED_OWNER_POLICY_ID}) is permitted.`,
        remediation: 'Remove unexpected policy attachments or seek explicit Owner architecture approval.',
      });
    }

    if (requireResolved && remotePolicyIndex) {
      const resolved = remotePolicyIndex.get(id);
      if (!resolved) {
        issues.push({
          code: 'UNRESOLVED_POLICY_REFERENCE',
          message: `Attached policy "${id}" could not be resolved from account reusable policies.`,
          remediation: 'Verify Access Policies Read permission and confirm the reusable policy exists in the account.',
        });
        continue;
      }

      const rawOk = isRawPolicyComplete(resolved);
      const sanitizedOk = isSanitizedPolicyComplete(resolved);
      if (!rawOk && !sanitizedOk) {
        issues.push({
          code: 'INCOMPLETE_POLICY_DETAILS',
          message: `Resolved policy "${id}" is missing required security fields (decision, reusable, session_duration, include/exclude/require or verified fingerprint bundle).`,
          remediation: 'Re-run --inspect with full Access Policies Read permission; incomplete legacy snapshots are rejected.',
        });
        continue;
      }

      // Never trust self-declared ownerIdentityVerified status on snapshot policies.
      if (Object.prototype.hasOwnProperty.call(resolved, 'ownerIdentityVerified')) {
        issues.push({
          code: 'UNTRUSTED_SNAPSHOT_VERIFICATION_CLAIM',
          message: `Policy "${id}" contains self-declared "ownerIdentityVerified" metadata, which is never trusted.`,
          remediation: 'Remove self-declared verification flags and supply an independent Owner identity anchor.',
        });
      }

      if (!rawOk && sanitizedOk) {
        const consistencyIssues = checkSanitizedPolicyConsistency(resolved);
        for (const msg of consistencyIssues) {
          issues.push({
            code: 'INCONSISTENT_POLICY_METADATA',
            message: `Sanitized policy "${id}" failed consistency validation: ${msg}`,
            remediation: 'Re-generate the snapshot via --inspect; never edit sanitized policy summaries or flags.',
          });
        }
      }

      const sanitized = sanitizePolicyRecord(resolved);
      if (sanitized.reusable !== true) {
        issues.push({
          code: 'OWNER_POLICY_NOT_REUSABLE',
          message: `Policy "${id}" must be reusable=true.`,
          remediation: `Use reusable policy ${VERIFIED_OWNER_POLICY_NAME} (${VERIFIED_OWNER_POLICY_ID}).`,
        });
      }
      if (sanitized.decision !== 'allow') {
        issues.push({
          code: 'UNEXPECTED_POLICY_DECISION',
          message: `Policy "${id}" has unexpected decision "${sanitized.decision}"; expected "allow".`,
          remediation: 'Restore policy decision to "allow" before proceeding.',
        });
      }

      const includeCheckOk = rawOk
        ? sanitized.policyValidation.singleEmailOnly &&
          !sanitized.policyValidation.hasBroadInclude &&
          !sanitized.policyValidation.hasInvalidRule
        : (() => {
            const derived = deriveIncludeChecksFromSummary(resolved.includeSummary);
            return (
              derived.singleEmailOnly &&
              !derived.hasBroadInclude &&
              !derived.hasInvalidRule &&
              sanitized.policyValidation.singleEmailOnly &&
              !sanitized.policyValidation.hasBroadInclude &&
              !sanitized.policyValidation.hasInvalidRule
            );
          })();

      if (!includeCheckOk) {
        issues.push({
          code: 'OWNER_POLICY_WIDENED',
          message: `Policy "${id}" include rules are empty, invalid, or wider than a single exact email rule.`,
          remediation: `Restrict ${VERIFIED_OWNER_POLICY_NAME} strictly to the single authorized Owner email rule.`,
        });
      }

      if (expectedEmailHash) {
        if (rawOk) {
          if (policyMatchesExpectedOwnerEmail(resolved, trimmedExpectedEmail) !== true) {
            issues.push({
              code: 'OWNER_POLICY_IDENTITY_MISMATCH',
              message: `Policy "${id}" single email rule does not match the expected Owner identity.`,
              remediation: 'Verify the Owner email configured on the reusable policy without exposing it in logs.',
            });
          }
        } else if (sanitizedOk) {
          const snapshotEmailHash =
            typeof resolved.ownerEmailSha256 === 'string' && SHA256_HEX_RE.test(resolved.ownerEmailSha256)
              ? resolved.ownerEmailSha256
              : null;
          if (!snapshotEmailHash) {
            issues.push({
              code: 'OWNER_POLICY_IDENTITY_UNVERIFIABLE',
              message: `Sanitized policy "${id}" does not include ownerEmailSha256; cannot verify expected Owner identity.`,
              remediation: 'Re-run --inspect with this guard version or supply --expected-owner-policy-sha256.',
            });
          } else if (snapshotEmailHash !== expectedEmailHash) {
            issues.push({
              code: 'OWNER_POLICY_IDENTITY_MISMATCH',
              message: `Sanitized policy "${id}" ownerEmailSha256 does not match the expected Owner identity.`,
              remediation: 'Verify the Owner email configured on the reusable policy without exposing it in logs.',
            });
          }
        }
      }

      if (validExpectedPolicySha && sanitized.policySecuritySha256 !== validExpectedPolicySha) {
        issues.push({
          code: 'OWNER_POLICY_DRIFT_DETECTED',
          message: `Policy "${id}" security fingerprint does not match the expected reusable policy SHA-256.`,
          remediation: 'Re-run --inspect and verify all reusable policy changes before proceeding.',
        });
      }
    }
  }

  return issues;
}

function evaluateOwnerIdentityVerification({
  ownerPolicyRecord,
  expectedOwnerEmail,
  expectedOwnerPolicySecuritySha256,
  issues,
}) {
  const emailProvided =
    typeof expectedOwnerEmail === 'string' && expectedOwnerEmail.trim().length > 0;
  const emailValid = emailProvided && Boolean(computeOwnerEmailSha256(expectedOwnerEmail));
  const shaProvided =
    typeof expectedOwnerPolicySecuritySha256 === 'string' &&
    expectedOwnerPolicySecuritySha256.trim().length > 0;
  const shaValid = shaProvided && SHA256_HEX_RE.test(expectedOwnerPolicySecuritySha256.trim());

  /** @type {string[]} */
  const anchorTypes = [];
  if (emailProvided) anchorTypes.push('expected_owner_email');
  if (shaProvided) anchorTypes.push('expected_owner_policy_sha256');

  if (!emailProvided && !shaProvided) {
    return {
      verified: false,
      method: 'unverified',
      trustedAnchorProvided: false,
      anchorTypes,
      note: 'No independent Owner email (SUVRA_EXPECTED_OWNER_EMAIL) or approved policy SHA-256 (--expected-owner-policy-sha256) was supplied. Owner identity is NOT verified.',
    };
  }

  const blockingCodes = new Set([
    'INVALID_EXPECTED_OWNER_EMAIL',
    'INVALID_EXPECTED_OWNER_POLICY_SHA256',
    'OWNER_POLICY_NOT_FOUND',
    'OWNER_POLICY_NOT_ATTACHED',
    'INCOMPLETE_POLICY_DETAILS',
    'INCONSISTENT_POLICY_METADATA',
    'UNTRUSTED_SNAPSHOT_VERIFICATION_CLAIM',
    'OWNER_POLICY_NOT_REUSABLE',
    'UNEXPECTED_POLICY_DECISION',
    'OWNER_POLICY_WIDENED',
    'OWNER_POLICY_IDENTITY_MISMATCH',
    'OWNER_POLICY_IDENTITY_UNVERIFIABLE',
    'OWNER_POLICY_DRIFT_DETECTED',
  ]);
  const hasBlockingIssue = issues.some((i) => blockingCodes.has(i.code));
  if (!ownerPolicyRecord || hasBlockingIssue) {
    return {
      verified: false,
      method: 'verification_failed',
      trustedAnchorProvided: true,
      anchorTypes,
      note: 'Independent Owner identity verification failed; inspect blocking issues.',
    };
  }

  const rawOk = isRawPolicyComplete(ownerPolicyRecord);
  const method =
    emailValid && shaValid
      ? rawOk
        ? 'owner_email_raw_and_policy_sha256'
        : 'owner_email_sha256_and_policy_sha256'
      : emailValid
        ? rawOk
          ? 'owner_email_raw'
          : 'owner_email_sha256'
        : 'policy_security_sha256';

  return {
    verified: true,
    method,
    trustedAnchorProvided: true,
    anchorTypes,
    note: 'Owner policy identity matched the independently supplied trusted anchor without exposing raw email addresses.',
  };
}

/**
 * Validate a proposed PUT/POST /accounts/{account_id}/access/apps payload.
 * Enforces Cloudflare schema constraints and project-specific safety restrictions.
 *
 * @param {Record<string, any>} payload
 * @param {object} [options]
 * @param {Record<string, string>} [options.workerIdMap]
 * @param {string | null} [options.apiWorkerId]
 * @param {string | null} [options.expectedAdminWorkerId]
 */
export function validateAccessUpdatePayload(
  payload,
  { workerIdMap = {}, apiWorkerId = null, expectedAdminWorkerId = null } = {}
) {
  const issues = [];
  const warnings = [];
  const workerConfig = validateWorkerIdentityConfig({ workerIdMap, apiWorkerId, expectedAdminWorkerId });
  issues.push(...workerConfig.issues);
  const resolvedWorkerOpts = {
    workerIdMap: workerConfig.normalizedMap,
    apiWorkerId: workerConfig.apiWorkerId,
    expectedAdminWorkerId: workerConfig.expectedAdminWorkerId,
  };

  if (!isPlainObject(payload)) {
    return {
      ok: false,
      destinationTypes: [],
      mixedDestinationTypes: false,
      issues: [
        ...issues,
        {
          code: 'INVALID_ACCESS_PAYLOAD',
          message: 'Access application payload must be a JSON object.',
          remediation: 'Provide a valid Access application request body.',
        },
      ],
      warnings,
    };
  }

  for (const field of READ_ONLY_APP_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(payload, field)) {
      issues.push({
        code: 'READ_ONLY_FIELD_IN_WRITE_PAYLOAD',
        message: `Server-managed read-only field "${field}" must not be sent in Access app write payloads.`,
        remediation: `Remove "${field}" from requestBody while preserving it in read-only assertions.`,
      });
    }
  }

  if (Object.prototype.hasOwnProperty.call(payload, 'self_hosted_domains')) {
    issues.push({
      code: 'DEPRECATED_SELF_HOSTED_DOMAINS_FIELD',
      message: 'Deprecated field "self_hosted_domains" must not be sent; use the unified "destinations" array.',
      remediation: 'Replace "self_hosted_domains" with destinations[] entries using type="public" and uri.',
    });
  }

  if (typeof payload.name !== 'string' || !payload.name.trim()) {
    issues.push({
      code: 'INVALID_APP_NAME',
      message: 'Access application "name" must be a non-empty string.',
      remediation: 'Preserve the existing Access application name.',
    });
  }

  if (payload.type !== 'self_hosted') {
    issues.push({
      code: 'INVALID_APP_TYPE',
      message: `Access application "type" must be "self_hosted" (received "${String(payload.type)}").`,
      remediation: 'Use type: "self_hosted".',
    });
  }

  const destinations = Array.isArray(payload.destinations) ? payload.destinations : [];
  if (destinations.length === 0) {
    issues.push({
      code: 'EMPTY_DESTINATIONS',
      message: 'Access application "destinations" array must contain at least one destination.',
      remediation: 'Include valid destination objects in destinations[].',
    });
  }

  const seenTypes = new Set();
  for (let i = 0; i < destinations.length; i += 1) {
    const dest = destinations[i];
    if (!isPlainObject(dest) || !SUPPORTED_DESTINATION_TYPES.has(dest.type)) {
      issues.push({
        code: 'INVALID_DESTINATION_TYPE',
        message: `destinations[${i}] has unsupported type "${String(dest?.type)}".`,
        remediation: 'Use a supported Cloudflare destination type (public, worker, preview_worker, all_workers, all_preview_workers).',
      });
      continue;
    }
    seenTypes.add(dest.type);

    if (dest.type === 'all_workers' || dest.type === 'all_preview_workers') {
      issues.push({
        code: 'ACCOUNT_WIDE_WORKER_ACCESS_BLOCKED',
        message: `destinations[${i}] uses "${dest.type}", which enables account-wide Worker Access and is strictly forbidden.`,
        remediation: 'Target only the specific staging Admin Worker; never enable account-wide Access.',
      });
    } else if (dest.type === 'public') {
      const uriCheck = parseAndValidatePublicUri(dest.uri);
      if (!uriCheck.ok) {
        issues.push({
          code: uriCheck.code,
          message: `destinations[${i}] (type="public"): ${uriCheck.message}`,
          remediation: 'Set uri to a strict HTTPS hostname or normalized hostname/path (e.g. suvra-api-staging.suvratech.workers.dev/api/admin/*).',
        });
      }
      if (Object.prototype.hasOwnProperty.call(dest, 'worker_id')) {
        issues.push({
          code: 'CROSS_TYPE_DESTINATION_FIELD',
          message: `destinations[${i}] (type="public") must not include worker-only field "worker_id".`,
          remediation: 'Keep public and worker destination fields strictly separated.',
        });
      }
    } else if (dest.type === 'worker' || dest.type === 'preview_worker') {
      if (typeof dest.worker_id !== 'string' || !dest.worker_id.trim()) {
        issues.push({
          code: 'MISSING_WORKER_DESTINATION_ID',
          message: `destinations[${i}] (type="${dest.type}") requires a non-empty "worker_id".`,
          remediation: 'Preserve the verified worker_id returned by Cloudflare Access.',
        });
      } else {
        const identity = inspectWorkerDestinationIdentity(dest, resolvedWorkerOpts);
        if (identity.conflict) {
          issues.push({
            code: 'WORKER_IDENTITY_CONFLICT',
            message: `destinations[${i}] has conflicting Worker identity claims (${identity.claimedNames.join(' vs ')}) for worker_id "${dest.worker_id}".`,
            remediation: 'Reconcile destination worker_name/name with --worker-id-map, --api-worker-id, and --expected-admin-worker-id.',
          });
        } else {
          const isKnownAdmin =
            (resolvedWorkerOpts.expectedAdminWorkerId && dest.worker_id.trim() === resolvedWorkerOpts.expectedAdminWorkerId) ||
            identity.name === STAGING_ADMIN_WORKER_NAME;
          const isKnownApi = isApiWorkerWideDestination(dest, resolvedWorkerOpts);
          if (!isKnownAdmin && !isKnownApi) {
            issues.push({
              code: 'UNVERIFIED_WORKER_DESTINATION_IDENTITY',
              message: `destinations[${i}] references unverified opaque worker_id "${dest.worker_id}" whose target Worker identity cannot be confirmed.`,
              remediation: 'Supply a verified --worker-id-map or --expected-admin-worker-id mapping before validating this destination.',
            });
          }
        }
      }
      if (Object.prototype.hasOwnProperty.call(dest, 'uri')) {
        issues.push({
          code: 'CROSS_TYPE_DESTINATION_FIELD',
          message: `destinations[${i}] (type="${dest.type}") must not include public-only field "uri".`,
          remediation: 'Keep worker and public URI destination fields strictly separated.',
        });
      }
    }

    issues.push(...validateDestinationOverrides(dest, i));
  }

  const destinationTypes = [...seenTypes].sort();
  const hasPublic = seenTypes.has('public');
  const hasWorker = [...seenTypes].some((t) => WORKER_DESTINATION_TYPES.has(t));
  const mixedDestinationTypes = hasPublic && hasWorker;

  if (mixedDestinationTypes) {
    issues.push({
      code: 'MIXED_DESTINATION_TYPES_BLOCKED',
      message:
        `Proposed destinations[] mixes "${destinationTypes.join(', ')}" in a single application. ` +
        'As a project-specific fail-closed safety restriction (not a confirmed Cloudflare API prohibition), this tool refuses to mutate an existing Worker-backed Access app into a mixed destination layout without explicit architecture approval.',
      remediation:
        `Keep "${STAGING_ADMIN_APP_NAME}" (id, aud, Worker destination, and Owner-only policy) untouched pending explicit Owner architecture approval. Any separate homogeneous type="public" app proposal is informational and dry-run only.`,
    });
  }

  issues.push(
    ...validatePolicyAttachmentList(payload.policies, {
      requireResolved: false,
    })
  );

  return {
    ok: issues.length === 0,
    destinationTypes,
    mixedDestinationTypes,
    issues,
    warnings,
  };
}

/**
 * Read-only inspection of Cloudflare Access applications and reusable policies.
 * Performs strictly HTTP GET requests and never exposes credentials or raw policy emails in output.
 *
 * @param {object} [options]
 * @param {string} [options.accountId]
 * @param {string | null} [options.appId]
 * @param {string | undefined} [options.token]
 * @param {typeof globalThis.fetch} [options.fetchImpl]
 */
export async function inspectStagingAccessRemote({
  accountId = VERIFIED_ACCOUNT_ID,
  appId = null,
  token = process.env.CLOUDFLARE_API_TOKEN,
  fetchImpl = globalThis.fetch,
} = {}) {
  const issues = [];
  if (!isValidAccountId(accountId)) {
    return {
      ok: false,
      mode: 'inspect',
      accountId: String(accountId ?? ''),
      writesExecuted: 0,
      issues: [
        {
          code: 'ACCOUNT_ID_MISMATCH',
          message: `Refused inspection: expected exact verified account ID ${VERIFIED_ACCOUNT_ID}.`,
          remediation: `Pass --account-id ${VERIFIED_ACCOUNT_ID} or omit to use the verified default.`,
        },
      ],
      apps: [],
      policies: [],
    };
  }

  const trimmedToken = typeof token === 'string' ? token.trim() : '';
  if (!trimmedToken) {
    return {
      ok: false,
      mode: 'inspect',
      accountId: VERIFIED_ACCOUNT_ID,
      writesExecuted: 0,
      issues: [
        {
          code: 'MISSING_API_TOKEN',
          message: 'CLOUDFLARE_API_TOKEN is not set in the environment; read-only inspection cannot run.',
          remediation: buildRemediation({ scope: 'Access Apps and Access Policies' }),
        },
      ],
      apps: [],
      policies: [],
    };
  }

  const getJson = async (endpoint) => {
    const url = `${CLOUDFLARE_API_BASE}${endpoint}`;
    let res;
    try {
      res = await fetchImpl(url, {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${trimmedToken}`,
          Accept: 'application/json',
        },
      });
    } catch (err) {
      issues.push(
        classifyAccessApiError({
          endpoint,
          status: 0,
          message: err instanceof Error ? err.message : 'Network error',
        })
      );
      return null;
    }

    let body = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }

    if (!res.ok || body?.success === false) {
      const apiErrors = Array.isArray(body?.errors) ? body.errors : [];
      issues.push(
        classifyAccessApiError({
          endpoint,
          status: res.status,
          errorCodes: apiErrors.map((e) => e?.code).filter((c) => c !== undefined),
          message: apiErrors.map((e) => e?.message).filter(Boolean).join('; ') || res.statusText,
        })
      );
      return null;
    }
    return body?.result ?? null;
  };

  const appsEndpoint = `/accounts/${VERIFIED_ACCOUNT_ID}/access/apps`;
  const policiesEndpoint = `/accounts/${VERIFIED_ACCOUNT_ID}/access/policies`;

  const [listedApps, listedPolicies] = await Promise.all([
    getJson(appsEndpoint),
    getJson(policiesEndpoint),
  ]);

  let apps = Array.isArray(listedApps) ? listedApps : [];
  const rawPolicies = Array.isArray(listedPolicies) ? listedPolicies : [];
  const policyIndex = buildRemotePolicyIndex(rawPolicies);

  if (appId && Array.isArray(listedApps)) {
    const detail = await getJson(`/accounts/${VERIFIED_ACCOUNT_ID}/access/apps/${encodeURIComponent(appId)}`);
    if (detail && typeof detail === 'object') {
      const idx = apps.findIndex((a) => a?.id === detail.id);
      if (idx === -1) apps = [...apps, detail];
      else apps = apps.map((a, i) => (i === idx ? detail : a));
    }
  } else if (Array.isArray(listedApps)) {
    const targetSummary = listedApps.find((a) => a?.name === STAGING_ADMIN_APP_NAME);
    if (targetSummary?.id) {
      const detail = await getJson(
        `/accounts/${VERIFIED_ACCOUNT_ID}/access/apps/${encodeURIComponent(targetSummary.id)}`
      );
      if (detail && typeof detail === 'object') {
        apps = apps.map((a) => (a?.id === detail.id ? detail : a));
      }
    }
  }

  const sanitizedPolicies = rawPolicies.map(sanitizePolicyRecord);

  const sanitizedApps = apps.map((app) => {
    const canonicalStateSha256 = computeCanonicalAppStateSha256(app, rawPolicies);
    const out = {};
    for (const field of PRESERVED_APP_CONFIG_FIELDS) {
      if (app?.[field] !== undefined) out[field] = canonicalizeAppConfigField(field, app[field]);
    }
    out.id = app?.id ? String(app.id) : null;
    out.aud = app?.aud ? String(app.aud) : null;
    out.domain = app?.domain ? String(app.domain).trim() : null;
    if (Array.isArray(app?.self_hosted_domains)) {
      out.self_hosted_domains = [...app.self_hosted_domains].map((d) => String(d).trim()).sort();
    }
    out.destinations = getEffectiveDestinations(app);
    out.policies = Array.isArray(app?.policies) ? app.policies.map((p) => sanitizePolicyRef(p, policyIndex)) : [];
    out.canonicalStateSha256 = canonicalStateSha256;
    return out;
  });

  const stagingAdminApp = sanitizedApps.find((a) => a?.name === STAGING_ADMIN_APP_NAME) ?? null;
  const ownerPolicy = sanitizedPolicies.find((p) => p.id === VERIFIED_OWNER_POLICY_ID) ?? null;

  return {
    ok: issues.length === 0,
    mode: 'inspect',
    accountId: VERIFIED_ACCOUNT_ID,
    writesExecuted: 0,
    summary: {
      appCount: sanitizedApps.length,
      policyCount: sanitizedPolicies.length,
      stagingAdminFound: Boolean(stagingAdminApp),
      stagingAdminAppId: stagingAdminApp?.id ?? null,
      stagingAdminAud: stagingAdminApp?.aud ?? null,
      stagingAdminStateSha256: stagingAdminApp?.canonicalStateSha256 ?? null,
      ownerPolicyFound: Boolean(ownerPolicy),
      ownerPolicyId: ownerPolicy?.id ?? null,
      ownerPolicyName: ownerPolicy?.name ?? null,
      ownerPolicySecuritySha256: ownerPolicy?.policySecuritySha256 ?? null,
      ownerPolicyRulesComplete: ownerPolicy?.rulesComplete ?? false,
    },
    apps: sanitizedApps,
    policies: sanitizedPolicies,
    issues,
  };
}

/**
 * Build a fail-closed dry-run plan preserving Suvra Staging Admin, its existing Worker
 * destination, Owner-only policy, and AUD while planning path-specific /api/admin protection.
 *
 * @param {object} [options]
 * @param {Array<Record<string, any>>} [options.remoteApps]
 * @param {Array<Record<string, any>>} [options.remotePolicies]
 * @param {string} [options.accountId]
 * @param {string} [options.targetAppName]
 * @param {string | null} [options.appId]
 * @param {Record<string, string>} [options.workerIdMap]
 * @param {string | null} [options.apiWorkerId]
 * @param {string | null} [options.expectedAdminWorkerId]
 * @param {string | null} [options.expectedOwnerEmail]
 * @param {string | null} [options.expectedOwnerPolicySecuritySha256]
 * @param {string | null} [options.expectedStateSha256]
 */
export function buildStagingAccessPlan({
  remoteApps = [],
  remotePolicies = [],
  accountId = VERIFIED_ACCOUNT_ID,
  targetAppName = STAGING_ADMIN_APP_NAME,
  appId = null,
  workerIdMap = {},
  apiWorkerId = null,
  expectedAdminWorkerId = null,
  expectedOwnerEmail = null,
  expectedOwnerPolicySecuritySha256 = null,
  expectedStateSha256 = null,
} = {}) {
  const issues = [];
  const warnings = [];
  const workerConfig = validateWorkerIdentityConfig({ workerIdMap, apiWorkerId, expectedAdminWorkerId });
  issues.push(...workerConfig.issues);
  const destOpts = {
    workerIdMap: workerConfig.normalizedMap,
    apiWorkerId: workerConfig.apiWorkerId,
    expectedAdminWorkerId: workerConfig.expectedAdminWorkerId,
  };

  const hasExpectedStateSha =
    expectedStateSha256 !== null && expectedStateSha256 !== undefined;
  const trimmedExpectedStateSha =
    typeof expectedStateSha256 === 'string' ? expectedStateSha256.trim() : '';
  const validExpectedStateSha =
    hasExpectedStateSha && SHA256_HEX_RE.test(trimmedExpectedStateSha)
      ? trimmedExpectedStateSha
      : null;
  if (hasExpectedStateSha && !validExpectedStateSha) {
    issues.push({
      code: 'INVALID_EXPECTED_STATE_SHA256',
      message: 'Supplied expectedStateSha256 must be a 64-character lowercase hex SHA-256 string.',
      remediation: 'Pass the exact 64-char hex stagingAdminStateSha256 produced by --inspect.',
    });
  }

  if (!isValidAccountId(accountId)) {
    issues.push({
      code: 'ACCOUNT_ID_MISMATCH',
      message: `Refused plan: expected exact verified account ID ${VERIFIED_ACCOUNT_ID}.`,
      remediation: `Use account ID ${VERIFIED_ACCOUNT_ID}.`,
    });
  }

  const matchingByName = remoteApps.filter((a) => a?.name === targetAppName);
  if (matchingByName.length === 0) {
    issues.push({
      code: 'STAGING_ADMIN_APP_NOT_FOUND',
      message: `Could not locate Access application named "${targetAppName}".`,
      remediation: 'Verify the exact remote app name via --inspect before planning any update.',
    });
  } else if (matchingByName.length > 1) {
    issues.push({
      code: 'AMBIGUOUS_STAGING_ADMIN_APP',
      message: `Found ${matchingByName.length} Access applications named "${targetAppName}".`,
      remediation: 'Pass --app-id <uuid> matching the exact intended application.',
    });
  }

  const targetApp = appId
    ? remoteApps.find((a) => a?.id === appId) ?? null
    : matchingByName.length === 1
      ? matchingByName[0]
      : null;

  if (appId && !targetApp) {
    issues.push({
      code: 'APP_ID_NOT_FOUND',
      message: `Specified --app-id "${appId}" was not found in inspected remote applications.`,
      remediation: 'Run --inspect to verify the exact Access application ID.',
    });
  } else if (appId && targetApp && targetApp.name !== targetAppName) {
    issues.push({
      code: 'APP_ID_NAME_MISMATCH',
      message: `Specified --app-id "${appId}" belongs to "${targetApp.name}", not "${targetAppName}".`,
      remediation: `Verify the ID for "${targetAppName}" before planning.`,
    });
  }

  const policyIndex = buildRemotePolicyIndex(remotePolicies);
  const ownerPolicyRecord = policyIndex.get(VERIFIED_OWNER_POLICY_ID) ?? null;
  if (!ownerPolicyRecord) {
    issues.push({
      code: 'OWNER_POLICY_NOT_FOUND',
      message: `Verified reusable policy ${VERIFIED_OWNER_POLICY_NAME} (${VERIFIED_OWNER_POLICY_ID}) was not found.`,
      remediation: 'Verify Access Policies Read permission and confirm policy ID has not changed.',
    });
  }

  if (!targetApp || issues.length > 0) {
    return {
      ok: false,
      mode: 'plan',
      dryRun: true,
      writesExecuted: 0,
      accountId: VERIFIED_ACCOUNT_ID,
      issues,
      warnings,
      plan: null,
    };
  }

  if (!targetApp.id || !targetApp.aud) {
    issues.push({
      code: 'MISSING_APP_IDENTITY_FIELDS',
      message: 'Remote app record is missing id or aud; cannot guarantee preservation.',
      remediation: 'Fetch full app details via GET /accounts/{account_id}/access/apps/{app_id}.',
    });
  }

  const existingDestinations = getEffectiveDestinations(targetApp);
  if (existingDestinations.length === 0) {
    issues.push({
      code: 'MISSING_EXISTING_DESTINATIONS',
      message: `Existing app "${targetApp.name}" has no destinations to preserve.`,
      remediation: 'Inspect the full app object before modifying destinations.',
    });
  }

  const existingWorkerDestinations = existingDestinations.filter((d) =>
    WORKER_DESTINATION_TYPES.has(d?.type)
  );
  const existingWideApiDestinations = existingDestinations.filter((d) =>
    isApiWorkerWideDestination(d, destOpts)
  );
  if (existingWideApiDestinations.length > 0) {
    issues.push({
      code: 'WORKER_WIDE_API_DESTINATION_DETECTED',
      message:
        `Existing destination covers all paths on ${STAGING_API_WORKER_NAME} / ${STAGING_API_HOST} (or account-wide Workers). ` +
        'Worker-wide and account-wide Access destinations are NOT permitted for the staging API.',
      remediation:
        'Remove the broad API/account-wide destination only in a separate Owner-approved change and use explicit type="public" URIs for /api/admin and /api/admin/*.',
    });
  }

  const existingPolicies = Array.isArray(targetApp.policies) ? targetApp.policies : [];
  const policyAttachmentIssues = validatePolicyAttachmentList(existingPolicies, {
    remotePolicyIndex: policyIndex,
    expectedOwnerEmail,
    expectedOwnerPolicySecuritySha256,
    requireResolved: true,
  });
  issues.push(...policyAttachmentIssues);

  const hasOwnerPolicyAttached = existingPolicies.some(
    (p) => isPlainObject(p) && typeof p.id === 'string' && p.id.trim() === VERIFIED_OWNER_POLICY_ID
  );
  if (!hasOwnerPolicyAttached) {
    issues.push({
      code: 'OWNER_POLICY_NOT_ATTACHED',
      message: `Existing app "${targetApp.name}" does not currently attach ${VERIFIED_OWNER_POLICY_NAME} (${VERIFIED_OWNER_POLICY_ID}).`,
      remediation: 'Confirm the intended Owner-only policy attachment before updating this app.',
    });
  }

  const plannedAdditions = [
    { type: 'public', uri: STAGING_ADMIN_API_EXACT_URI },
    { type: 'public', uri: STAGING_ADMIN_API_WILDCARD_URI },
  ];

  const existingPublicUris = new Set(
    existingDestinations
      .filter((d) => d?.type === 'public' && typeof d.uri === 'string')
      .map((d) => {
        const parsed = parseAndValidatePublicUri(d.uri);
        return parsed.ok ? parsed.normalizedUri : d.uri.trim().toLowerCase();
      })
  );

  const destinationsToAdd = plannedAdditions.filter((d) => !existingPublicUris.has(d.uri.toLowerCase()));
  const finalDestinations = [...existingDestinations, ...destinationsToAdd];

  const uncoveredAdminPaths = PROTECTED_STAGING_ADMIN_SAMPLE_PATHS.filter(
    (p) => !finalDestinations.some((d) => destinationMatchesUrl(d, STAGING_API_HOST, p, destOpts))
  );
  if (uncoveredAdminPaths.length > 0) {
    issues.push({
      code: 'ADMIN_PATH_NOT_COVERED',
      message: `Planned destinations do not cover admin paths: ${uncoveredAdminPaths.join(', ')}.`,
      remediation: 'Ensure both /api/admin and /api/admin/* public URI destinations are included without unsafe public overrides.',
    });
  }

  const interceptedPublicPaths = PUBLIC_STAGING_API_PATHS.filter((p) =>
    finalDestinations.some((d) => destinationMatchesUrl(d, STAGING_API_HOST, p, destOpts))
  );
  if (interceptedPublicPaths.length > 0) {
    issues.push({
      code: 'PUBLIC_API_PATH_CONFLICT',
      message: `Planned destinations would unexpectedly protect public API paths: ${interceptedPublicPaths.join(', ')}.`,
      remediation: 'Use strictly path-scoped type="public" URIs (/api/admin and /api/admin/*); never attach suvra-api-staging as a Worker-wide destination.',
    });
  }

  // Only format valid policy objects verbatim (never silently drop invalid entries or fabricate precedence).
  const finalPolicies = existingPolicies.map((policy) =>
    isPlainObject(policy) && typeof policy.id === 'string' && policy.id.trim() && Number.isInteger(policy.precedence)
      ? { id: policy.id.trim(), precedence: policy.precedence }
      : policy
  );

  const putBody = {};
  for (const field of PRESERVED_APP_CONFIG_FIELDS) {
    if (!READ_ONLY_APP_FIELDS.has(field) && targetApp[field] !== undefined) {
      putBody[field] = canonicalizeAppConfigField(field, targetApp[field]);
    }
  }
  putBody.name = targetApp.name;
  putBody.type = targetApp.type || 'self_hosted';
  putBody.destinations = finalDestinations;
  putBody.policies = finalPolicies;

  const schemaValidation = validateAccessUpdatePayload(putBody, destOpts);
  const existingIssueCodes = new Set(issues.map((i) => i.code));
  for (const issue of schemaValidation.issues) {
    // Avoid duplicating policy or worker config errors already reported with full resolution context above.
    if (
      (issue.code === 'EMPTY_POLICIES' ||
        issue.code === 'INVALID_POLICY_REFERENCE' ||
        issue.code === 'DUPLICATE_POLICY_ATTACHMENT' ||
        issue.code === 'DUPLICATE_POLICY_PRECEDENCE' ||
        issue.code === 'UNEXPECTED_POLICY_ATTACHMENT' ||
        issue.code === 'INVALID_WORKER_ID_MAP' ||
        issue.code === 'INVALID_WORKER_IDENTITY_CONFIG' ||
        issue.code === 'WORKER_IDENTITY_CONFLICT') &&
      existingIssueCodes.has(issue.code)
    ) {
      continue;
    }
    issues.push(issue);
  }
  warnings.push(...schemaValidation.warnings);

  // Informational dry-run proposal only (pending explicit architecture approval).
  const separateAppRequestBody = {
    name: STAGING_API_ADMIN_APP_NAME,
    type: 'self_hosted',
    session_duration: targetApp.session_duration || '24h',
    app_launcher_visible: false,
    destinations: [...plannedAdditions],
    policies: [{ id: VERIFIED_OWNER_POLICY_ID, precedence: 1 }],
  };
  const separateAppSchemaValidation = validateAccessUpdatePayload(separateAppRequestBody, destOpts);

  const recommendedSeparateAppPlan = schemaValidation.mixedDestinationTypes
    ? {
        operation: 'CREATE_SEPARATE_PUBLIC_PATH_ACCESS_APP_DRY_RUN',
        informationalOnly: true,
        pendingArchitectureApproval: true,
        method: 'POST',
        endpoint: `${CLOUDFLARE_API_BASE}/accounts/${VERIFIED_ACCOUNT_ID}/access/apps`,
        leavesExistingAppUntouched: {
          appId: targetApp.id,
          appName: targetApp.name,
          aud: targetApp.aud,
          ownerPolicyId: VERIFIED_OWNER_POLICY_ID,
          existingDestinations,
        },
        audAlignmentNote:
          'A separate Access application issues its own distinct AUD. Keep CLOUDFLARE_ACCESS_AUD on suvra-api-staging set to Suvra Staging Admin AUD unless architecture explicitly approves multi-AUD support (Admin gateway Service Binding requests carry the Suvra Staging Admin AUD).',
        schemaValidation: separateAppSchemaValidation,
        requestBody: separateAppRequestBody,
      }
    : null;

  if (targetApp.self_hosted_domains) {
    warnings.push(
      'Remote app returned legacy self_hosted_domains; proposed PUT payload uses destinations[] and omits deprecated self_hosted_domains.'
    );
  }
  if (existingWorkerDestinations.length > 0) {
    warnings.push(
      'Preserved existing Worker destination verbatim on Suvra Staging Admin. Mixed worker+public updates are blocked as a project-specific safety restriction (not a confirmed Cloudflare API prohibition).'
    );
  }
  warnings.push(
    'Defense-in-depth reminder: keep Cf-Access-Jwt-Assertion signature, iss, aud, and email verification enabled inside suvra-api-staging /api/admin/* routes.'
  );

  const expectedRemoteStateSha256 = computeCanonicalAppStateSha256(targetApp, remotePolicies);
  const sanitizedOwnerPolicy = sanitizePolicyRecord(ownerPolicyRecord);

  /** @type {{ provided: boolean; verified: boolean; expectedStateSha256: string | null; actualStateSha256: string; status: string }} */
  let stateVerification = {
    provided: false,
    verified: false,
    expectedStateSha256: null,
    actualStateSha256: expectedRemoteStateSha256,
    status: 'not_provided',
  };
  if (hasExpectedStateSha) {
    if (!validExpectedStateSha) {
      stateVerification = {
        provided: true,
        verified: false,
        expectedStateSha256: null,
        actualStateSha256: expectedRemoteStateSha256,
        status: 'malformed',
      };
    } else if (validExpectedStateSha !== expectedRemoteStateSha256) {
      issues.push({
        code: 'EXPECTED_STATE_SHA256_MISMATCH',
        message: `Computed canonical state SHA-256 (${expectedRemoteStateSha256}) does not match expected state SHA-256 (${validExpectedStateSha}).`,
        remediation: 'Re-run --inspect, review every remote Access app/policy change, and update --expected-state-sha256 only after approval.',
      });
      stateVerification = {
        provided: true,
        verified: false,
        expectedStateSha256: validExpectedStateSha,
        actualStateSha256: expectedRemoteStateSha256,
        status: 'mismatch',
      };
    } else {
      stateVerification = {
        provided: true,
        verified: true,
        expectedStateSha256: validExpectedStateSha,
        actualStateSha256: expectedRemoteStateSha256,
        status: 'matched',
      };
    }
  }

  const ownerIdentityVerification = evaluateOwnerIdentityVerification({
    ownerPolicyRecord,
    expectedOwnerEmail,
    expectedOwnerPolicySecuritySha256,
    issues,
  });
  if (!ownerIdentityVerification.trustedAnchorProvided) {
    warnings.push(ownerIdentityVerification.note);
  }

  return {
    ok: issues.length === 0,
    mode: 'plan',
    dryRun: true,
    writesExecuted: 0,
    accountId: VERIFIED_ACCOUNT_ID,
    issues,
    warnings,
    plan: {
      operation: 'UPDATE_EXISTING_ACCESS_APP_DRY_RUN',
      method: 'PUT',
      endpoint: `${CLOUDFLARE_API_BASE}/accounts/${VERIFIED_ACCOUNT_ID}/access/apps/${targetApp.id}`,
      schemaNote:
        'Uses unified destinations[] array (type="public" with explicit path URIs for API scoping). Blocking mixed worker+public destinations in one app is a project-specific fail-closed safety restriction, not a confirmed Cloudflare API prohibition.',
      schemaValidation,
      recommendedSeparateAppPlan,
      ownerIdentityVerification,
      stateVerification,
      preserved: {
        appId: targetApp.id,
        appName: targetApp.name,
        aud: targetApp.aud,
        ownerPolicyId: VERIFIED_OWNER_POLICY_ID,
        ownerPolicyName: VERIFIED_OWNER_POLICY_NAME,
        ownerPolicySecuritySha256: sanitizedOwnerPolicy.policySecuritySha256,
        ownerIdentityVerified: ownerIdentityVerification.verified,
        existingDestinations,
        existingWorkerDestinations,
        existingPolicies: existingPolicies.map((p) => sanitizePolicyRef(p, policyIndex)),
      },
      expectedRemoteStateSha256,
      destinationsAdded: destinationsToAdd,
      protectedApiSamplePaths: [...PROTECTED_STAGING_ADMIN_SAMPLE_PATHS],
      accessiblePublicApiSamplePaths: [...PUBLIC_STAGING_API_PATHS],
      requestBody: putBody,
      requiredForFutureWrite: [
        'OWNER_ACCESS_UPDATE_APPROVED=true',
        `--account-id ${VERIFIED_ACCOUNT_ID}`,
        `--app-id ${targetApp.id}`,
        `--expected-state-sha256 ${expectedRemoteStateSha256}`,
        'SUVRA_EXPECTED_OWNER_EMAIL=<owner-email> or --expected-owner-policy-sha256 <sha256>',
        'API Token permission: Account -> Access: Apps and Policies -> Edit',
      ],
    },
  };
}

/**
 * Validate prerequisites required before any future Owner-approved Access write.
 * Remote writes remain disabled in this implementation phase.
 *
 * @param {object} [options]
 * @param {string | null} [options.accountId]
 * @param {string | null} [options.appId]
 * @param {string | null} [options.expectedStateSha256]
 * @param {Record<string, string | undefined>} [options.env]
 * @param {Record<string, any> | null} [options.planResult]
 */
export function evaluateAccessWriteGate({
  accountId = null,
  appId = null,
  expectedStateSha256 = null,
  env = process.env,
  planResult = null,
} = {}) {
  const blockers = [];

  if (env.OWNER_ACCESS_UPDATE_APPROVED !== 'true') {
    blockers.push({
      code: 'OWNER_APPROVAL_REQUIRED',
      message: 'Explicit OWNER_ACCESS_UPDATE_APPROVED=true is required before any future Access write.',
    });
  }
  if (!isValidAccountId(accountId)) {
    blockers.push({
      code: 'ACCOUNT_ID_MISMATCH',
      message: `Exact verified account ID ${VERIFIED_ACCOUNT_ID} is required.`,
    });
  }
  if (!planResult?.ok || !planResult?.plan) {
    blockers.push({
      code: 'PLAN_NOT_READY',
      message: 'A passing dry-run plan with zero blockers is required before any future write.',
    });
  } else {
    if (!appId || appId !== planResult.plan.preserved.appId) {
      blockers.push({
        code: 'APP_ID_VERIFICATION_FAILED',
        message: 'Verified --app-id must exactly match the inspected Suvra Staging Admin app ID.',
      });
    }
    if (!expectedStateSha256 || !SHA256_HEX_RE.test(expectedStateSha256) || expectedStateSha256 !== planResult.plan.expectedRemoteStateSha256) {
      blockers.push({
        code: 'REMOTE_STATE_DRIFT_OR_UNVERIFIED',
        message: 'Remote state SHA-256 hash is missing, malformed, or does not match the inspected remote app state.',
      });
    }
    if (planResult.plan.ownerIdentityVerification?.verified !== true) {
      blockers.push({
        code: 'OWNER_IDENTITY_VERIFICATION_REQUIRED',
        message: 'Owner policy identity must be independently verified via expectedOwnerEmail or approved policy security SHA-256 before any future write.',
      });
    }
  }

  // Writes are permanently disabled in this implementation phase.
  blockers.push({
    code: 'WRITE_EXECUTION_DISABLED_IN_PHASE',
    message: 'API writes are intentionally disabled; this tool operates strictly in read-only inspect and dry-run plan modes.',
  });

  return {
    allowed: false,
    writesExecuted: 0,
    blockers,
  };
}

function readRequiredFlagValue(argv, index, flagName) {
  const next = argv[index + 1];
  if (typeof next !== 'string' || !next.trim() || next.startsWith('--')) {
    throw new Error(`Flag "${flagName}" requires an explicit non-empty value.`);
  }
  return next;
}

function parseCliArgs(argv) {
  const opts = {
    mode: 'inspect',
    accountId: VERIFIED_ACCOUNT_ID,
    appId: null,
    snapshotFile: null,
    expectedStateSha256: null,
    expectedOwnerPolicySecuritySha256: null,
    workerIdMapFile: null,
    apiWorkerId: null,
    expectedAdminWorkerId: null,
    json: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--inspect') {
      opts.mode = 'inspect';
    } else if (token === '--plan') {
      opts.mode = 'plan';
    } else if (token === '--account-id') {
      opts.accountId = readRequiredFlagValue(argv, i++, token);
    } else if (token === '--app-id') {
      opts.appId = readRequiredFlagValue(argv, i++, token);
    } else if (token === '--snapshot-file') {
      opts.snapshotFile = readRequiredFlagValue(argv, i++, token);
    } else if (token === '--expected-state-sha256') {
      opts.expectedStateSha256 = readRequiredFlagValue(argv, i++, token);
    } else if (token === '--expected-owner-policy-sha256') {
      opts.expectedOwnerPolicySecuritySha256 = readRequiredFlagValue(argv, i++, token);
    } else if (token === '--worker-id-map') {
      opts.workerIdMapFile = readRequiredFlagValue(argv, i++, token);
    } else if (token === '--api-worker-id') {
      opts.apiWorkerId = readRequiredFlagValue(argv, i++, token);
    } else if (token === '--expected-admin-worker-id') {
      opts.expectedAdminWorkerId = readRequiredFlagValue(argv, i++, token);
    } else if (token === '--json') {
      opts.json = true;
    } else if (/^--expected-owner-email$/i.test(token)) {
      throw new Error('Supply the expected Owner email via SUVRA_EXPECTED_OWNER_EMAIL env var (never via CLI args) or use --expected-owner-policy-sha256.');
    } else if (/^--(?:token|api-token|auth|secret)/i.test(token)) {
      throw new Error('Passing credentials via CLI flags is forbidden. Use CLOUDFLARE_API_TOKEN env var only.');
    } else if (/^--(?:apply|execute|execute-remote|write|put)$/i.test(token)) {
      throw new Error('Remote Access API writes are disabled in this phase. Use --inspect or --plan only.');
    } else {
      throw new Error(
        `Unsupported argument "${token}". Allowed flags: --inspect, --plan, --account-id, --app-id, --snapshot-file, --expected-state-sha256, --expected-owner-policy-sha256, --worker-id-map, --api-worker-id, --expected-admin-worker-id, --json.`
      );
    }
  }
  return opts;
}

function loadWorkerIdMapFile(filePath) {
  const abs = path.resolve(filePath);
  const stat = fs.lstatSync(abs);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error('Worker ID map path must be a regular file (symlinks rejected).');
  }
  const parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
  const check = validateWorkerIdentityConfig({ workerIdMap: parsed });
  if (!check.ok) {
    throw new Error(check.issues.map((i) => `${i.code}: ${i.message}`).join(' '));
  }
  return check.normalizedMap;
}

/**
 * Strictly validate inspection snapshot completeness, account identity, application/policy
 * integrity, recomputed security fingerprints, and summary consistency before offline planning.
 * Rejects missing, null, malformed, inconsistent, tampered, or self-verified fields.
 *
 * NOTE: Internal snapshot consistency checks structural integrity only; they do NOT
 * independently prove remote Cloudflare authenticity without trusted out-of-band anchors.
 *
 * @param {unknown} parsed
 * @returns {{ apps: Array<Record<string, any>>; policies: Array<Record<string, any>> }}
 */
export function validateSnapshotIntegrity(parsed) {
  if (!isPlainObject(parsed) || !Array.isArray(parsed.apps) || !Array.isArray(parsed.policies)) {
    throw new Error('Incomplete or legacy snapshot rejected: expected JSON object with "apps" and "policies" arrays.');
  }

  for (const field of UNTRUSTED_SNAPSHOT_VERIFICATION_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(parsed, field)) {
      throw new Error(`Untrusted snapshot rejected: self-declared verification field "${field}" is forbidden.`);
    }
  }

  if (!isValidAccountId(parsed.accountId)) {
    throw new Error(`Snapshot account integrity failed: expected exact verified accountId "${VERIFIED_ACCOUNT_ID}".`);
  }
  if (parsed.mode !== 'inspect') {
    throw new Error(`Snapshot mode rejected: required mode === "inspect", received ${JSON.stringify(parsed.mode)}.`);
  }
  if (parsed.ok !== true) {
    throw new Error('Snapshot rejected: required ok === true (missing, incomplete, or failed inspection).');
  }
  if (!Array.isArray(parsed.issues) || parsed.issues.length > 0) {
    throw new Error('Snapshot rejected: required "issues" as an empty array.');
  }
  if (parsed.writesExecuted !== 0) {
    throw new Error('Snapshot rejected: required writesExecuted === 0.');
  }
  if (!isPlainObject(parsed.summary)) {
    throw new Error('Snapshot rejected: required "summary" plain object is missing or invalid.');
  }

  const policyIds = new Set();
  const validatedPolicyHashes = new Map();
  for (let i = 0; i < parsed.policies.length; i += 1) {
    const p = parsed.policies[i];
    if (!isPlainObject(p) || typeof p.id !== 'string' || !p.id.trim()) {
      throw new Error(`Snapshot policy[${i}] rejected: expected object with non-empty string "id".`);
    }
    const pid = p.id.trim();
    if (policyIds.has(pid)) {
      throw new Error(`Snapshot rejected: duplicate policy ID "${pid}".`);
    }
    policyIds.add(pid);

    for (const field of UNTRUSTED_SNAPSHOT_VERIFICATION_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(p, field)) {
        throw new Error(`Snapshot policy "${pid}" rejected: self-declared verification field "${field}" is forbidden.`);
      }
    }

    const hasRawRules = Array.isArray(p.include) || Array.isArray(p.exclude) || Array.isArray(p.require);
    if (hasRawRules) {
      if (!isRawPolicyComplete(p)) {
        throw new Error(`Snapshot policy "${pid}" rejected: incomplete raw policy rules.`);
      }
      const expectedSha = sha256Hex(buildPolicySecurityObject(p));
      if (typeof p.policySecuritySha256 !== 'string' || !SHA256_HEX_RE.test(p.policySecuritySha256)) {
        throw new Error(`Snapshot policy "${pid}" rejected: required valid 64-char hex policySecuritySha256.`);
      }
      if (p.policySecuritySha256 !== expectedSha) {
        throw new Error(`Snapshot policy "${pid}" rejected: policySecuritySha256 does not match raw policy rules.`);
      }
      if (isPlainObject(p.policyValidation)) {
        const analysis = analyzeRawIncludeRules(p.include);
        const unexpectedDecision = p.decision.trim() !== 'allow';
        if (p.policyValidation.singleEmailOnly === true && !analysis.singleEmailOnly) {
          throw new Error(`Snapshot policy "${pid}" rejected: policyValidation.singleEmailOnly contradicts raw include rules.`);
        }
        if (p.policyValidation.hasBroadInclude === false && analysis.hasBroadInclude) {
          throw new Error(`Snapshot policy "${pid}" rejected: policyValidation.hasBroadInclude contradicts raw include rules.`);
        }
        if (p.policyValidation.hasInvalidRule === false && analysis.hasInvalidRule) {
          throw new Error(`Snapshot policy "${pid}" rejected: policyValidation.hasInvalidRule contradicts raw include rules.`);
        }
        if (p.policyValidation.unexpectedDecision === false && unexpectedDecision) {
          throw new Error(`Snapshot policy "${pid}" rejected: policyValidation.unexpectedDecision contradicts decision.`);
        }
      }
      validatedPolicyHashes.set(pid, expectedSha);
    } else {
      if (!isSanitizedPolicyComplete(p)) {
        throw new Error(`Snapshot policy "${pid}" rejected: incomplete sanitized policy metadata or invalid fingerprint.`);
      }
      const consistencyIssues = checkSanitizedPolicyConsistency(p);
      if (consistencyIssues.length > 0) {
        throw new Error(`Snapshot policy "${pid}" rejected: ${consistencyIssues.join(' ')}`);
      }
      validatedPolicyHashes.set(pid, p.policySecuritySha256);
    }
  }

  const appIds = new Set();
  for (let i = 0; i < parsed.apps.length; i += 1) {
    const app = parsed.apps[i];
    if (!isPlainObject(app)) {
      throw new Error(`Snapshot app[${i}] rejected: expected object.`);
    }
    for (const field of ['id', 'name', 'aud', 'type']) {
      if (typeof app[field] !== 'string' || !app[field].trim()) {
        throw new Error(`Snapshot app[${i}] rejected: missing or empty required identity field "${field}".`);
      }
    }
    const appId = app.id.trim();
    if (appIds.has(appId)) {
      throw new Error(`Snapshot rejected: duplicate application ID "${appId}".`);
    }
    appIds.add(appId);
    if (!Array.isArray(app.policies)) {
      throw new Error(`Snapshot app "${appId}" rejected: "policies" must be an array.`);
    }

    for (const field of UNTRUSTED_SNAPSHOT_VERIFICATION_FIELDS) {
      if (Object.prototype.hasOwnProperty.call(app, field)) {
        throw new Error(`Snapshot app "${appId}" rejected: self-declared verification field "${field}" is forbidden.`);
      }
    }

    for (let j = 0; j < app.policies.length; j += 1) {
      const ref = app.policies[j];
      if (!isPlainObject(ref)) continue;
      const rid = typeof ref.id === 'string' && ref.id.trim() ? ref.id.trim() : null;
      if (Array.isArray(ref.include) || Array.isArray(ref.exclude) || Array.isArray(ref.require)) {
        if (!isRawPolicyComplete(ref)) {
          throw new Error(`Snapshot app "${appId}" policies[${j}] rejected: incomplete raw policy rules.`);
        }
        const refSha = sha256Hex(buildPolicySecurityObject(ref));
        if (typeof ref.policySecuritySha256 !== 'string' || !SHA256_HEX_RE.test(ref.policySecuritySha256)) {
          throw new Error(`Snapshot app "${appId}" policies[${j}] rejected: required valid 64-char hex policySecuritySha256.`);
        }
        if (ref.policySecuritySha256 !== refSha) {
          throw new Error(`Snapshot app "${appId}" policies[${j}] rejected: policySecuritySha256 does not match raw rules.`);
        }
      }
      if (rid && validatedPolicyHashes.has(rid)) {
        if (typeof ref.policySecuritySha256 !== 'string' || !SHA256_HEX_RE.test(ref.policySecuritySha256)) {
          throw new Error(`Snapshot app "${appId}" policies[${j}] rejected: required valid 64-char hex policySecuritySha256 for policy "${rid}".`);
        }
        if (ref.policySecuritySha256 !== validatedPolicyHashes.get(rid)) {
          throw new Error(`Snapshot app "${appId}" policies[${j}] rejected: policySecuritySha256 conflicts with snapshot policies["${rid}"].`);
        }
      } else if (ref.policySecuritySha256 !== undefined && ref.policySecuritySha256 !== null) {
        if (typeof ref.policySecuritySha256 !== 'string' || !SHA256_HEX_RE.test(ref.policySecuritySha256)) {
          throw new Error(`Snapshot app "${appId}" policies[${j}] rejected: malformed policySecuritySha256.`);
        }
      }
    }

    if (typeof app.canonicalStateSha256 !== 'string' || !SHA256_HEX_RE.test(app.canonicalStateSha256)) {
      throw new Error(`Snapshot app "${appId}" rejected: required valid 64-char hex canonicalStateSha256.`);
    }
    const recomputed = computeCanonicalAppStateSha256(app, parsed.policies);
    if (app.canonicalStateSha256 !== recomputed) {
      throw new Error(`Snapshot app "${appId}" rejected: canonicalStateSha256 does not match recomputed application state.`);
    }
  }

  const s = parsed.summary;
  if (!Number.isInteger(s.appCount) || s.appCount !== parsed.apps.length) {
    throw new Error('Snapshot summary rejected: required appCount matching apps.length.');
  }
  if (!Number.isInteger(s.policyCount) || s.policyCount !== parsed.policies.length) {
    throw new Error('Snapshot summary rejected: required policyCount matching policies.length.');
  }

  const stagingAdminApp = parsed.apps.find((a) => a.name === STAGING_ADMIN_APP_NAME) ?? null;
  if (typeof s.stagingAdminFound !== 'boolean' || s.stagingAdminFound !== Boolean(stagingAdminApp)) {
    throw new Error('Snapshot summary rejected: required stagingAdminFound matching apps array.');
  }
  if (stagingAdminApp) {
    if (typeof s.stagingAdminAppId !== 'string' || s.stagingAdminAppId !== stagingAdminApp.id) {
      throw new Error('Snapshot summary rejected: required stagingAdminAppId matching target app.');
    }
    if (typeof s.stagingAdminAud !== 'string' || s.stagingAdminAud !== stagingAdminApp.aud) {
      throw new Error('Snapshot summary rejected: required stagingAdminAud matching target app.');
    }
    const recomputedTargetSha = computeCanonicalAppStateSha256(stagingAdminApp, parsed.policies);
    if (
      typeof s.stagingAdminStateSha256 !== 'string' ||
      !SHA256_HEX_RE.test(s.stagingAdminStateSha256) ||
      s.stagingAdminStateSha256 !== recomputedTargetSha
    ) {
      throw new Error('Snapshot summary rejected: required stagingAdminStateSha256 matching recomputed target app state.');
    }
  } else {
    if (s.stagingAdminAppId !== null) {
      throw new Error('Snapshot summary rejected: stagingAdminAppId must be null when stagingAdminFound is false.');
    }
    if (s.stagingAdminAud !== null) {
      throw new Error('Snapshot summary rejected: stagingAdminAud must be null when stagingAdminFound is false.');
    }
    if (s.stagingAdminStateSha256 !== null) {
      throw new Error('Snapshot summary rejected: stagingAdminStateSha256 must be null when stagingAdminFound is false.');
    }
  }

  const ownerPolicy = parsed.policies.find((p) => p.id.trim() === VERIFIED_OWNER_POLICY_ID) ?? null;
  if (typeof s.ownerPolicyFound !== 'boolean' || s.ownerPolicyFound !== Boolean(ownerPolicy)) {
    throw new Error('Snapshot summary rejected: required ownerPolicyFound matching policies array.');
  }
  if (ownerPolicy) {
    const ownerSha = validatedPolicyHashes.get(ownerPolicy.id.trim());
    const expectedOwnerName = ownerPolicy.name ?? null;
    if (typeof s.ownerPolicyId !== 'string' || s.ownerPolicyId !== ownerPolicy.id) {
      throw new Error('Snapshot summary rejected: required ownerPolicyId matching policies array.');
    }
    if (s.ownerPolicyName !== expectedOwnerName) {
      throw new Error('Snapshot summary rejected: required ownerPolicyName matching policies array.');
    }
    if (
      typeof ownerSha !== 'string' ||
      typeof s.ownerPolicySecuritySha256 !== 'string' ||
      !SHA256_HEX_RE.test(s.ownerPolicySecuritySha256) ||
      s.ownerPolicySecuritySha256 !== ownerSha
    ) {
      throw new Error('Snapshot summary rejected: required ownerPolicySecuritySha256 matching validated Owner policy fingerprint.');
    }
    if (s.ownerPolicyRulesComplete !== true) {
      throw new Error('Snapshot summary rejected: required ownerPolicyRulesComplete === true for complete Owner policy.');
    }
  } else {
    if (s.ownerPolicyId !== null) {
      throw new Error('Snapshot summary rejected: ownerPolicyId must be null when ownerPolicyFound is false.');
    }
    if (s.ownerPolicyName !== null) {
      throw new Error('Snapshot summary rejected: ownerPolicyName must be null when ownerPolicyFound is false.');
    }
    if (s.ownerPolicySecuritySha256 !== null) {
      throw new Error('Snapshot summary rejected: ownerPolicySecuritySha256 must be null when ownerPolicyFound is false.');
    }
    if (s.ownerPolicyRulesComplete !== false) {
      throw new Error('Snapshot summary rejected: ownerPolicyRulesComplete must be false when ownerPolicyFound is false.');
    }
  }

  return {
    apps: parsed.apps,
    policies: parsed.policies,
  };
}

function loadSnapshot(filePath) {
  const abs = path.resolve(filePath);
  const stat = fs.lstatSync(abs);
  if (stat.isSymbolicLink() || !stat.isFile()) {
    throw new Error('Snapshot path must be a regular file (symlinks rejected).');
  }
  const parsed = JSON.parse(fs.readFileSync(abs, 'utf8'));
  return validateSnapshotIntegrity(parsed);
}

function formatTextReport(result) {
  const lines = [];
  if (result.mode === 'inspect') {
    lines.push(`[STAGING ACCESS INSPECT ${result.ok ? 'OK' : 'BLOCKED'}] account=${result.accountId} writesExecuted=0`);
    if (result.summary) {
      lines.push(
        `  apps=${result.summary.appCount} policies=${result.summary.policyCount} stagingAdminFound=${result.summary.stagingAdminFound} ownerPolicyFound=${result.summary.ownerPolicyFound}`
      );
      if (result.summary.stagingAdminAppId) {
        lines.push(`  appId=${result.summary.stagingAdminAppId} stateSha256=${result.summary.stagingAdminStateSha256}`);
      }
      if (result.summary.ownerPolicySecuritySha256) {
        lines.push(`  ownerPolicySecuritySha256=${result.summary.ownerPolicySecuritySha256}`);
      }
    }
  } else {
    lines.push(`[STAGING ACCESS PLAN DRY-RUN ${result.ok ? 'OK' : 'BLOCKED'}] account=${result.accountId} writesExecuted=0`);
    if (result.plan) {
      lines.push(`  ${result.plan.method} ${result.plan.endpoint}`);
      lines.push(`  preserveAppId=${result.plan.preserved.appId} preservePolicyId=${result.plan.preserved.ownerPolicyId}`);
      lines.push(`  expectedRemoteStateSha256=${result.plan.expectedRemoteStateSha256}`);
      lines.push(`  stateVerification=${result.plan.stateVerification?.status ?? 'not_provided'}`);
      lines.push(
        `  ownerIdentityVerified=${Boolean(result.plan.ownerIdentityVerification?.verified)} (${result.plan.ownerIdentityVerification?.method ?? 'unverified'})`
      );
      lines.push(`  destinationsAdded=${result.plan.destinationsAdded.map((d) => d.uri).join(', ') || '(none)'}`);
      if (result.plan.recommendedSeparateAppPlan) {
        lines.push(
          `  recommendedSeparateApp=${result.plan.recommendedSeparateAppPlan.method} ${result.plan.recommendedSeparateAppPlan.endpoint} (${result.plan.recommendedSeparateAppPlan.requestBody.name}) [informational dry-run]`
        );
      }
    }
  }
  for (const w of result.warnings || []) {
    lines.push(`  [WARN] ${redactSecrets(w)}`);
  }
  for (const issue of result.issues || []) {
    lines.push(`  [${issue.code}] ${redactSecrets(issue.message)}`);
    if (issue.remediation) lines.push(`    remediation: ${redactSecrets(issue.remediation)}`);
  }
  return lines.join('\n');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  let cli;
  let workerIdMap = {};
  try {
    cli = parseCliArgs(process.argv.slice(2));
    if (cli.workerIdMapFile) {
      workerIdMap = loadWorkerIdMapFile(cli.workerIdMapFile);
    }
    const workerCfgCheck = validateWorkerIdentityConfig({
      workerIdMap,
      apiWorkerId: cli.apiWorkerId,
      expectedAdminWorkerId: cli.expectedAdminWorkerId,
    });
    if (!workerCfgCheck.ok) {
      throw new Error(workerCfgCheck.issues.map((i) => `${i.code}: ${i.message}`).join(' '));
    }
    workerIdMap = workerCfgCheck.normalizedMap;
  } catch (err) {
    console.error(`[STAGING ACCESS GUARD REFUSED] ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
    process.exit(1);
  }

  const expectedOwnerEmail =
    typeof process.env.SUVRA_EXPECTED_OWNER_EMAIL === 'string' &&
    process.env.SUVRA_EXPECTED_OWNER_EMAIL.trim()
      ? process.env.SUVRA_EXPECTED_OWNER_EMAIL.trim()
      : null;

  let result;
  if (cli.snapshotFile) {
    if (cli.mode !== 'plan') {
      console.error('[STAGING ACCESS GUARD REFUSED] --snapshot-file is supported with --plan for offline dry-run verification.');
      process.exit(1);
    }
    try {
      const snap = loadSnapshot(cli.snapshotFile);
      result = buildStagingAccessPlan({
        remoteApps: snap.apps,
        remotePolicies: snap.policies,
        accountId: cli.accountId,
        appId: cli.appId,
        workerIdMap,
        apiWorkerId: cli.apiWorkerId,
        expectedAdminWorkerId: cli.expectedAdminWorkerId,
        expectedOwnerEmail,
        expectedOwnerPolicySecuritySha256: cli.expectedOwnerPolicySecuritySha256,
        expectedStateSha256: cli.expectedStateSha256,
      });
    } catch (err) {
      console.error(`[STAGING ACCESS GUARD REFUSED] ${redactSecrets(err instanceof Error ? err.message : String(err))}`);
      process.exit(1);
    }
  } else {
    const inspection = await inspectStagingAccessRemote({
      accountId: cli.accountId,
      appId: cli.appId,
    });
    if (cli.mode === 'inspect' || !inspection.ok) {
      if (cli.mode === 'inspect' && cli.expectedStateSha256 !== null) {
        const trimmedExpected = cli.expectedStateSha256.trim();
        if (!SHA256_HEX_RE.test(trimmedExpected)) {
          inspection.ok = false;
          inspection.issues.push({
            code: 'INVALID_EXPECTED_STATE_SHA256',
            message: 'Supplied --expected-state-sha256 must be a 64-character lowercase hex SHA-256 string.',
            remediation: 'Pass the exact 64-char hex stagingAdminStateSha256 produced by --inspect.',
          });
        } else if (inspection.summary?.stagingAdminStateSha256 !== trimmedExpected) {
          inspection.ok = false;
          inspection.issues.push({
            code: 'EXPECTED_STATE_SHA256_MISMATCH',
            message: `Inspected stagingAdminStateSha256 (${inspection.summary?.stagingAdminStateSha256 ?? 'missing'}) does not match expected state SHA-256 (${trimmedExpected}).`,
            remediation: 'Review remote Access app/policy changes before accepting the new state hash.',
          });
        }
      }
      result = inspection;
    } else {
      result = buildStagingAccessPlan({
        remoteApps: inspection.apps,
        remotePolicies: inspection.policies,
        accountId: cli.accountId,
        appId: cli.appId,
        workerIdMap,
        apiWorkerId: cli.apiWorkerId,
        expectedAdminWorkerId: cli.expectedAdminWorkerId,
        expectedOwnerEmail,
        expectedOwnerPolicySecuritySha256: cli.expectedOwnerPolicySecuritySha256,
        expectedStateSha256: cli.expectedStateSha256,
      });
    }
  }

  if (cli.json) {
    console.log(redactSecrets(JSON.stringify(result, null, 2)));
  } else {
    console.log(formatTextReport(result));
  }
  if (!result.ok) process.exit(1);
}
