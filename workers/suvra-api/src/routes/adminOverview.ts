import { Hono, type Context } from 'hono';
import { desc, eq, sql } from 'drizzle-orm';
import { createDatabaseClient } from '../db/client';
import { createAssistantConfigRepository } from '../db/repositories/assistantConfigRepository';
import { createAssistantUsageRepository } from '../db/repositories/assistantUsageRepository';
import { createStorageQuotaRepository } from '../db/repositories/storageQuotaRepository';
import {
  aiKnowledgeEntries,
  auditLogs,
  clientAuthorizations,
  cmsArticles,
  cmsCaseStudies,
  enquiries,
  mediaAssets,
  pricingConfigs,
} from '../db/schema';
import type { ZeroTrustJwtVerifier } from '../lib/auth/jwt';
import { jsonErrorResponse } from '../lib/errors';
import type { SecurityAuditSink } from '../lib/security/audit';
import { RATE_LIMIT_POLICIES, type RateLimiterAdapter } from '../lib/security/rateLimit';
import { createRateLimitMiddleware } from '../middleware/rateLimit';
import { requirePermission } from '../middleware/rbac';
import { createZeroTrustAuthMiddleware } from '../middleware/zeroTrustAuth';
import type { AppContextEnv } from '../types/api';
import { requireD1 } from './helpers';

export interface AdminOverviewRoutesDeps {
  jwtVerifier: ZeroTrustJwtVerifier;
  resolveRateLimiter: (c: Context<AppContextEnv>) => RateLimiterAdapter;
  auditSink?: SecurityAuditSink;
}

function toCountMap(rows: Array<{ key: string | null; count: number }>): Record<string, number> {
  const result: Record<string, number> = {};
  for (const row of rows) {
    if (row.key) {
      result[row.key] = Number(row.count ?? 0);
    }
  }
  return result;
}

export function createAdminOverviewRoutes(deps: AdminOverviewRoutesDeps): Hono<AppContextEnv> {
  const routes = new Hono<AppContextEnv>();

  const rateLimit = createRateLimitMiddleware({
    resolveAdapter: deps.resolveRateLimiter,
    policy: RATE_LIMIT_POLICIES.admin,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  const auth = createZeroTrustAuthMiddleware({
    jwtVerifier: deps.jwtVerifier,
    ...(deps.auditSink ? { auditSink: deps.auditSink } : {}),
  });

  routes.use('/admin/overview', rateLimit, auth);

  routes.get(
    '/admin/overview',
    requirePermission('enquiries:read', deps.auditSink),
    async (c) => {
      const d1 = requireD1(c);
      const db = createDatabaseClient(d1);
      const actor = c.get('actor')!;
      const config = c.get('runtimeConfig');
      const dayBucket = new Date().toISOString().slice(0, 10);

      const storageRepo = createStorageQuotaRepository(db, d1);
      const assistantConfigRepo = createAssistantConfigRepository(db, d1);
      const assistantUsageRepo = createAssistantUsageRepository(db);

      const [
        enquiryStatusRows,
        pricingStatusRows,
        pricingNumericPublishedRows,
        articleStatusRows,
        caseStudyStatusRows,
        caseStudyClassificationRows,
        clientAuthStatusRows,
        publicMediaRows,
        storageCounters,
        assistantCfg,
        todayUsage,
        circuitBreaker,
        aiKnowledgeStatusRows,
      ] = await Promise.all([
        db
          .select({
            key: enquiries.status,
            count: sql<number>`count(*)`,
          })
          .from(enquiries)
          .groupBy(enquiries.status),
        db
          .select({
            key: pricingConfigs.pricingStatus,
            isPublished: pricingConfigs.isPublished,
            count: sql<number>`count(*)`,
          })
          .from(pricingConfigs)
          .groupBy(pricingConfigs.pricingStatus, pricingConfigs.isPublished),
        db
          .select({
            count: sql<number>`count(*)`,
          })
          .from(pricingConfigs)
          .where(
            sql`${pricingConfigs.isPublished} = 1 AND ${pricingConfigs.startingPrice} IS NOT NULL`
          ),
        db
          .select({
            key: cmsArticles.status,
            count: sql<number>`count(*)`,
          })
          .from(cmsArticles)
          .groupBy(cmsArticles.status),
        db
          .select({
            key: cmsCaseStudies.status,
            count: sql<number>`count(*)`,
          })
          .from(cmsCaseStudies)
          .groupBy(cmsCaseStudies.status),
        db
          .select({
            key: cmsCaseStudies.projectClassification,
            count: sql<number>`count(*)`,
          })
          .from(cmsCaseStudies)
          .groupBy(cmsCaseStudies.projectClassification),
        db
          .select({
            key: clientAuthorizations.verificationStatus,
            count: sql<number>`count(*)`,
          })
          .from(clientAuthorizations)
          .groupBy(clientAuthorizations.verificationStatus),
        db
          .select({
            key: mediaAssets.lifecycleStatus,
            count: sql<number>`count(*)`,
          })
          .from(mediaAssets)
          .where(eq(mediaAssets.bucketScope, 'public_cms'))
          .groupBy(mediaAssets.lifecycleStatus),
        storageRepo.listAllCounters(),
        assistantConfigRepo.getForAdmin(),
        assistantUsageRepo.getByDayBucket(dayBucket),
        assistantUsageRepo.getCircuitBreaker(),
        db
          .select({
            key: aiKnowledgeEntries.status,
            count: sql<number>`count(*)`,
          })
          .from(aiKnowledgeEntries)
          .groupBy(aiKnowledgeEntries.status),
      ]);

      const enquiriesByStatus = toCountMap(enquiryStatusRows);
      const totalEnquiries = Object.values(enquiriesByStatus).reduce((acc, n) => acc + n, 0);

      const pricingByStatus: Record<string, number> = {};
      let pricingPublishedCount = 0;
      let pricingTotalServices = 0;
      for (const row of pricingStatusRows) {
        const count = Number(row.count ?? 0);
        pricingTotalServices += count;
        pricingByStatus[row.key] = (pricingByStatus[row.key] ?? 0) + count;
        if (row.isPublished === 1) {
          pricingPublishedCount += count;
        }
      }

      const articlesByStatus = toCountMap(articleStatusRows);
      const articlesTotal = Object.values(articlesByStatus).reduce((acc, n) => acc + n, 0);

      const caseStudiesByStatus = toCountMap(caseStudyStatusRows);
      const caseStudiesByClassification = toCountMap(caseStudyClassificationRows);
      const caseStudiesTotal = Object.values(caseStudiesByStatus).reduce((acc, n) => acc + n, 0);
      const clientAuthByStatus = toCountMap(clientAuthStatusRows);

      const publicMediaByStatus = toCountMap(publicMediaRows);
      const publicMediaCounter = storageCounters.find((cnt) => cnt.bucketScope === 'public_cms');
      const aiKnowledgeByStatus = toCountMap(aiKnowledgeStatusRows);
      const aiKnowledgeTotal = Object.values(aiKnowledgeByStatus).reduce((acc, n) => acc + n, 0);

      let ownerOnlyPrivateAttachments: {
        byStatus: Record<string, number>;
        totalAssets: number;
        storage: {
          activeBytes: number;
          reservedBytes: number;
          activeObjectCount: number;
          pendingSessionCount: number;
          maxBucketBytes: number;
          lastReconciledAt: string | null;
        };
      } | null = null;

      let ownerOnlyAuditSummary: {
        totalEvents: number;
        deniedEvents: number;
        errorEvents: number;
        latestEventAt: string | null;
      } | null = null;

      let ownerOnlyReadiness: {
        enableEnquiryIntake: boolean;
        enablePublicCmsApi: boolean;
        enablePricingPublication: boolean;
        enableMediaStorage: boolean;
        enablePublicMediaDelivery: boolean;
        enablePrivateAttachments: boolean;
        enableAssistantAi: boolean;
        assistantProviderMode: string;
        enforceZeroTrust: boolean;
        enforceTurnstile: boolean;
      } | null = null;

      if (actor.role === 'owner') {
        const [privateMediaRows, auditOutcomeRows, latestAuditRow] = await Promise.all([
          db
            .select({
              key: mediaAssets.lifecycleStatus,
              count: sql<number>`count(*)`,
            })
            .from(mediaAssets)
            .where(eq(mediaAssets.bucketScope, 'private_attachments'))
            .groupBy(mediaAssets.lifecycleStatus),
          db
            .select({
              key: auditLogs.outcome,
              count: sql<number>`count(*)`,
            })
            .from(auditLogs)
            .groupBy(auditLogs.outcome),
          db
            .select({ createdAt: auditLogs.createdAt })
            .from(auditLogs)
            .orderBy(desc(auditLogs.createdAt))
            .limit(1),
        ]);

        const privateByStatus = toCountMap(privateMediaRows);
        const privateTotal = Object.values(privateByStatus).reduce((acc, n) => acc + n, 0);
        const privateCounter = storageCounters.find(
          (cnt) => cnt.bucketScope === 'private_attachments'
        );

        ownerOnlyPrivateAttachments = {
          byStatus: privateByStatus,
          totalAssets: privateTotal,
          storage: {
            activeBytes: privateCounter?.activeBytes ?? 0,
            reservedBytes: privateCounter?.reservedBytes ?? 0,
            activeObjectCount: privateCounter?.activeObjectCount ?? 0,
            pendingSessionCount: privateCounter?.pendingSessionCount ?? 0,
            maxBucketBytes: config.maxPrivateAttachmentsBucketBytes,
            lastReconciledAt: privateCounter?.lastReconciledAt ?? null,
          },
        };

        const outcomeCounts = toCountMap(auditOutcomeRows);
        ownerOnlyAuditSummary = {
          totalEvents: Object.values(outcomeCounts).reduce((acc, n) => acc + n, 0),
          deniedEvents: outcomeCounts.deny ?? 0,
          errorEvents: outcomeCounts.error ?? 0,
          latestEventAt: latestAuditRow[0]?.createdAt ?? null,
        };

        ownerOnlyReadiness = {
          enableEnquiryIntake: config.enableEnquiryIntake,
          enablePublicCmsApi: config.enablePublicCmsApi,
          enablePricingPublication: config.enablePricingPublication,
          enableMediaStorage: config.enableMediaStorage,
          enablePublicMediaDelivery: config.enablePublicMediaDelivery,
          enablePrivateAttachments: config.enablePrivateAttachments,
          enableAssistantAi: config.enableAssistantAi,
          assistantProviderMode: config.assistantProviderMode,
          enforceZeroTrust: config.enforceZeroTrust,
          enforceTurnstile: config.enforceTurnstile,
        };
      }

      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          success: true,
          data: {
            generatedAt: new Date().toISOString(),
            environment: config.appEnv,
            actorRole: actor.role,
            enquiries: {
              total: totalEnquiries,
              byStatus: enquiriesByStatus,
              newCount: enquiriesByStatus.new ?? 0,
              reviewingCount: enquiriesByStatus.reviewing ?? 0,
            },
            pricing: {
              totalServices: pricingTotalServices,
              publishedCount: pricingPublishedCount,
              numericPublishedCount: Number(pricingNumericPublishedRows[0]?.count ?? 0),
              byStatus: pricingByStatus,
              publicationGateEnabled: config.enablePricingPublication,
            },
            cms: {
              articles: {
                total: articlesTotal,
                byStatus: articlesByStatus,
              },
              caseStudies: {
                total: caseStudiesTotal,
                byStatus: caseStudiesByStatus,
                byClassification: caseStudiesByClassification,
                authorizationsByStatus: clientAuthByStatus,
              },
              publicCmsGateEnabled: config.enablePublicCmsApi,
            },
            publicMedia: {
              totalAssets: Object.values(publicMediaByStatus).reduce((acc, n) => acc + n, 0),
              byStatus: publicMediaByStatus,
              storage: {
                activeBytes: publicMediaCounter?.activeBytes ?? 0,
                reservedBytes: publicMediaCounter?.reservedBytes ?? 0,
                activeObjectCount: publicMediaCounter?.activeObjectCount ?? 0,
                pendingSessionCount: publicMediaCounter?.pendingSessionCount ?? 0,
                maxBucketBytes: config.maxPublicMediaBucketBytes,
                lastReconciledAt: publicMediaCounter?.lastReconciledAt ?? null,
              },
            },
            assistant: {
              enabled: assistantCfg ? assistantCfg.enabled === 1 : false,
              aiBackendEnabled: assistantCfg ? assistantCfg.aiBackendEnabled === 1 : false,
              runtimeAiEnabled: config.enableAssistantAi,
              providerMode: config.assistantProviderMode,
              activeModelId: assistantCfg?.activeModelId ?? config.assistantAiModel,
              dailyAiBudgetRequests: assistantCfg?.dailyAiBudgetRequests ?? config.assistantMaxDailyRequests,
              dailyNeuronBudget: assistantCfg?.dailyNeuronBudget ?? config.assistantMaxDailyNeurons,
              todayUsage: {
                dayBucket,
                aiRequestCount: todayUsage?.aiRequestCount ?? 0,
                faqInterceptCount: todayUsage?.faqInterceptCount ?? 0,
                quotaRejectedCount: todayUsage?.quotaRejectedCount ?? 0,
                neuronsEstimated: todayUsage?.neuronsEstimated ?? 0,
                neuronsReserved: todayUsage?.neuronsReserved ?? 0,
                neuronsProviderConfirmed: todayUsage?.neuronsProviderConfirmed ?? 0,
                aiFailureCount: todayUsage?.aiFailureCount ?? 0,
                promptInjectionBlockedCount: todayUsage?.promptInjectionBlockedCount ?? 0,
                sensitiveDataBlockedCount: todayUsage?.sensitiveDataBlockedCount ?? 0,
              },
              circuitBreakerState: circuitBreaker?.state ?? 'closed',
              circuitBreakerFailures: circuitBreaker?.consecutiveFailures ?? 0,
              knowledgeTotal: aiKnowledgeTotal,
              knowledgeByStatus: aiKnowledgeByStatus,
            },
            privateAttachments: ownerOnlyPrivateAttachments,
            auditSummary: ownerOnlyAuditSummary,
            readinessGates: ownerOnlyReadiness,
          },
        },
        200
      );
    }
  );

  routes.all('/admin/overview', (c) => {
    c.header('Allow', 'GET, HEAD, OPTIONS');
    return jsonErrorResponse(
      c,
      405,
      'METHOD_NOT_ALLOWED',
      'Method not allowed for /api/admin/overview.'
    );
  });

  return routes;
}
