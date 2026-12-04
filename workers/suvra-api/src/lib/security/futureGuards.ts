export type AdminRole = 'owner' | 'editor';

export interface SecurityPhaseStatus {
  turnstileEngine: 'implemented_b02';
  zeroTrustJwtVerifier: 'implemented_b02';
  rbacEngine: 'implemented_b02';
  rateLimiting: 'implemented_b02';
  idempotency: 'implemented_b02';
  d1Persistence: 'deferred_to_b03';
}

export interface PersistencePhaseStatus {
  d1LocalBinding: 'implemented_b03';
  drizzleSchemaAndMigrations: 'implemented_b03';
  repositoriesAndIdempotency: 'implemented_b03';
  publicEnquiryApi: 'deferred_to_b04';
  r2AndWorkersAi: 'deferred_to_b05';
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

export function getB03PersistencePhaseStatus(): PersistencePhaseStatus {
  return {
    d1LocalBinding: 'implemented_b03',
    drizzleSchemaAndMigrations: 'implemented_b03',
    repositoriesAndIdempotency: 'implemented_b03',
    publicEnquiryApi: 'deferred_to_b04',
    r2AndWorkersAi: 'deferred_to_b05',
  };
}

export interface EnquiryPhaseStatus {
  publicEnquiryIntake: 'implemented_b04_local_gated';
  atomicD1IdempotencyTransaction: 'implemented_b04';
  adminLeadManagementApi: 'implemented_b04_backend_only';
  notificationOutboxNoopLocal: 'implemented_b04_local_noop';
  productionDataCollection: 'disabled_pending_compliance_gates';
}

export function getB04EnquiryPhaseStatus(): EnquiryPhaseStatus {
  return {
    publicEnquiryIntake: 'implemented_b04_local_gated',
    atomicD1IdempotencyTransaction: 'implemented_b04',
    adminLeadManagementApi: 'implemented_b04_backend_only',
    notificationOutboxNoopLocal: 'implemented_b04_local_noop',
    productionDataCollection: 'disabled_pending_compliance_gates',
  };
}

export interface CmsPhaseStatus {
  versionedPricingCms: 'implemented_b05';
  versionedArticlesCms: 'implemented_b05';
  versionedCaseStudiesCms: 'implemented_b05';
  clientAuthorizationSafeguards: 'implemented_b05';
  publicCmsAndPricingApi: 'implemented_b05_local_gated';
  r2StorageAndWorkersAi: 'deferred_to_b06_b07';
  visualAdminDashboard: 'deferred_to_b08';
}

export function getB05CmsPhaseStatus(): CmsPhaseStatus {
  return {
    versionedPricingCms: 'implemented_b05',
    versionedArticlesCms: 'implemented_b05',
    versionedCaseStudiesCms: 'implemented_b05',
    clientAuthorizationSafeguards: 'implemented_b05',
    publicCmsAndPricingApi: 'implemented_b05_local_gated',
    r2StorageAndWorkersAi: 'deferred_to_b06_b07',
    visualAdminDashboard: 'deferred_to_b08',
  };
}

export interface MediaPhaseStatus {
  r2LocalBindings: 'implemented_b06_local_only';
  standardStorageTierPolicy: 'enforced_standard_only';
  quarantineFirstUploadPipeline: 'implemented_b06';
  authorizedPrivateDownloads: 'implemented_b06_owner_only';
  publicCmsMediaDelivery: 'implemented_b06_local_gated';
  malwareScreening: 'synthetic_local_only_production_fail_closed';
  workersAiIntegration: 'deferred_to_b07';
  visualAdminDashboard: 'deferred_to_b08';
}

export function getB06MediaPhaseStatus(): MediaPhaseStatus {
  return {
    r2LocalBindings: 'implemented_b06_local_only',
    standardStorageTierPolicy: 'enforced_standard_only',
    quarantineFirstUploadPipeline: 'implemented_b06',
    authorizedPrivateDownloads: 'implemented_b06_owner_only',
    publicCmsMediaDelivery: 'implemented_b06_local_gated',
    malwareScreening: 'synthetic_local_only_production_fail_closed',
    workersAiIntegration: 'deferred_to_b07',
    visualAdminDashboard: 'deferred_to_b08',
  };
}
