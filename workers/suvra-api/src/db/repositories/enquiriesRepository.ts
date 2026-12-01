import { and, desc, eq, isNull, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import type { SuvraDatabase } from '../client';
import {
  ENQUIRY_CHANNELS,
  ENQUIRY_STATUSES,
  ENQUIRY_TIMELINES,
  LAWFUL_BASES,
  NOTIFICATION_STATUSES,
  PRIVACY_NOTICE_DEFAULT_VERSION,
  VERIFIED_SERVICE_SLUGS,
  type EnquiryChannel,
  type EnquiryStatus,
  type LawfulBasis,
  type NotificationStatus,
} from '../constants';
import { enquiries } from '../schema';
import type {
  AdminEnquirySummary,
  PaginatedResult,
  PublicSafeEnquiryConfirmation,
} from '../types';

const CreateEnquiryInputSchema = z
  .object({
    sourceChannel: z.enum(ENQUIRY_CHANNELS).default('start_project'),
    fullName: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(160),
    phone: z.string().trim().min(7).max(32).nullable().optional(),
    companyName: z.string().trim().min(1).max(160).nullable().optional(),
    services: z.array(z.string().trim().min(1).max(80)).min(1).max(VERIFIED_SERVICE_SLUGS.length),
    projectDescription: z.string().trim().min(15).max(4000).nullable().optional(),
    budgetRange: z.string().trim().min(2).max(120),
    timeline: z.enum(ENQUIRY_TIMELINES),
    lawfulBasis: z.enum(LAWFUL_BASES),
    enquiryNoticeAcknowledged: z.boolean(),
    marketingConsent: z.boolean().default(false),
    privacyNoticeVersion: z.string().trim().min(1).max(40).default(PRIVACY_NOTICE_DEFAULT_VERSION),
    consentRecordedAt: z.string().datetime({ offset: false }).nullable().optional(),
    ipHash: z.string().regex(/^[a-f0-9]{64}$/).nullable().optional(),
    retentionUntil: z.string().datetime({ offset: false }).nullable().optional(),
  })
  .strict();

export type CreateEnquiryInput = z.input<typeof CreateEnquiryInputSchema>;

const UpdateEnquiryStatusInputSchema = z
  .object({
    id: z.string().trim().min(8).max(64),
    status: z.enum(ENQUIRY_STATUSES),
    internalNotes: z.string().trim().max(4000).nullable().optional(),
    notificationStatus: z.enum(NOTIFICATION_STATUSES).optional(),
  })
  .strict();

export type UpdateEnquiryStatusInput = z.infer<typeof UpdateEnquiryStatusInputSchema>;

function generateEnquiryReferenceCode(): string {
  const year = new Date().getUTCFullYear();
  const suffix = crypto.randomUUID().replace(/-/g, '').slice(0, 6).toUpperCase();
  return `SUV-${year}-${suffix}`;
}

export function clampPagination(limit = 20, offset = 0): { limit: number; offset: number } {
  const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 50);
  const safeOffset = Math.max(0, Math.trunc(offset));
  return { limit: safeLimit, offset: safeOffset };
}

export function createEnquiriesRepository(db: SuvraDatabase) {
  return {
    async create(
      rawInput: CreateEnquiryInput,
      options?: { id?: string; referenceCode?: string; nowIso?: string }
    ): Promise<PublicSafeEnquiryConfirmation> {
      const input = CreateEnquiryInputSchema.parse(rawInput);

      if (input.lawfulBasis === 'consent' && !input.enquiryNoticeAcknowledged) {
        throw new Error('Consent-based enquiry processing requires explicit acknowledgement.');
      }

      const nowIso = options?.nowIso ?? new Date().toISOString();
      const id = options?.id ?? crypto.randomUUID();
      const referenceCode = options?.referenceCode ?? generateEnquiryReferenceCode();

      const consentRecordedAt =
        input.consentRecordedAt !== undefined
          ? input.consentRecordedAt
          : input.enquiryNoticeAcknowledged || input.marketingConsent
            ? nowIso
            : null;

      await db.insert(enquiries).values({
        id,
        referenceCode,
        sourceChannel: input.sourceChannel as EnquiryChannel,
        fullName: input.fullName,
        email: input.email.toLowerCase(),
        phone: input.phone ?? null,
        companyName: input.companyName ?? null,
        servicesJson: JSON.stringify(input.services),
        projectDescription: input.projectDescription ?? null,
        budgetRange: input.budgetRange,
        timeline: input.timeline,
        lawfulBasis: input.lawfulBasis as LawfulBasis,
        enquiryNoticeAcknowledged: input.enquiryNoticeAcknowledged ? 1 : 0,
        marketingConsent: input.marketingConsent ? 1 : 0,
        privacyNoticeVersion: input.privacyNoticeVersion,
        consentRecordedAt,
        status: 'new',
        internalNotes: null,
        ipHash: input.ipHash ?? null,
        notificationStatus: 'pending',
        retentionUntil: input.retentionUntil ?? null,
        deletionRequestedAt: null,
        legalHold: 0,
        createdAt: nowIso,
        updatedAt: nowIso,
      });

      return {
        referenceCode,
        status: 'new',
        createdAt: nowIso,
      };
    },

    async getPublicConfirmationByReference(
      referenceCode: string
    ): Promise<PublicSafeEnquiryConfirmation | null> {
      const [row] = await db
        .select({
          referenceCode: enquiries.referenceCode,
          status: enquiries.status,
          createdAt: enquiries.createdAt,
        })
        .from(enquiries)
        .where(eq(enquiries.referenceCode, referenceCode))
        .limit(1);

      return row ?? null;
    },

    async listForAdmin(params?: {
      status?: EnquiryStatus;
      limit?: number;
      offset?: number;
    }): Promise<PaginatedResult<AdminEnquirySummary>> {
      const { limit, offset } = clampPagination(params?.limit ?? 20, params?.offset ?? 0);
      const condition = params?.status ? eq(enquiries.status, params.status) : undefined;

      const rows = await db
        .select({
          id: enquiries.id,
          referenceCode: enquiries.referenceCode,
          sourceChannel: enquiries.sourceChannel,
          fullName: enquiries.fullName,
          email: enquiries.email,
          phone: enquiries.phone,
          companyName: enquiries.companyName,
          servicesJson: enquiries.servicesJson,
          projectDescription: enquiries.projectDescription,
          budgetRange: enquiries.budgetRange,
          timeline: enquiries.timeline,
          lawfulBasis: enquiries.lawfulBasis,
          enquiryNoticeAcknowledged: enquiries.enquiryNoticeAcknowledged,
          marketingConsent: enquiries.marketingConsent,
          privacyNoticeVersion: enquiries.privacyNoticeVersion,
          consentRecordedAt: enquiries.consentRecordedAt,
          status: enquiries.status,
          internalNotes: enquiries.internalNotes,
          notificationStatus: enquiries.notificationStatus,
          retentionUntil: enquiries.retentionUntil,
          deletionRequestedAt: enquiries.deletionRequestedAt,
          legalHold: enquiries.legalHold,
          createdAt: enquiries.createdAt,
          updatedAt: enquiries.updatedAt,
        })
        .from(enquiries)
        .where(condition)
        .orderBy(desc(enquiries.createdAt))
        .limit(limit + 1)
        .offset(offset);

      const hasMore = rows.length > limit;
      const sliced = rows.slice(0, limit);

      return {
        items: sliced.map((row) => ({
          id: row.id,
          referenceCode: row.referenceCode,
          sourceChannel: row.sourceChannel,
          fullName: row.fullName,
          email: row.email,
          phone: row.phone,
          companyName: row.companyName,
          services: JSON.parse(row.servicesJson) as string[],
          projectDescription: row.projectDescription,
          budgetRange: row.budgetRange,
          timeline: row.timeline,
          lawfulBasis: row.lawfulBasis,
          enquiryNoticeAcknowledged: row.enquiryNoticeAcknowledged === 1,
          marketingConsent: row.marketingConsent === 1,
          privacyNoticeVersion: row.privacyNoticeVersion,
          consentRecordedAt: row.consentRecordedAt,
          status: row.status,
          internalNotes: row.internalNotes,
          notificationStatus: row.notificationStatus,
          retentionUntil: row.retentionUntil,
          deletionRequestedAt: row.deletionRequestedAt,
          legalHold: row.legalHold === 1,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        })),
        limit,
        offset,
        hasMore,
      };
    },

    async updateAdminTriage(
      rawInput: UpdateEnquiryStatusInput,
      nowIso = new Date().toISOString()
    ): Promise<boolean> {
      const input = UpdateEnquiryStatusInputSchema.parse(rawInput);

      const updateValues: Partial<typeof enquiries.$inferInsert> = {
        status: input.status,
        updatedAt: nowIso,
      };
      if (input.internalNotes !== undefined) {
        updateValues.internalNotes = input.internalNotes;
      }
      if (input.notificationStatus !== undefined) {
        updateValues.notificationStatus = input.notificationStatus as NotificationStatus;
      }

      const result = await db
        .update(enquiries)
        .set(updateValues)
        .where(eq(enquiries.id, input.id))
        .returning({ id: enquiries.id });

      return result.length > 0;
    },

    async markDeletionRequested(
      id: string,
      nowIso = new Date().toISOString()
    ): Promise<boolean> {
      const result = await db
        .update(enquiries)
        .set({
          deletionRequestedAt: nowIso,
          updatedAt: nowIso,
        })
        .where(and(eq(enquiries.id, id), isNull(enquiries.deletionRequestedAt)))
        .returning({ id: enquiries.id });

      return result.length > 0;
    },

    async purgeExpiredEligible(
      cutoffIso: string,
      limit = 50
    ): Promise<{ purgedCount: number }> {
      const safeLimit = Math.min(Math.max(1, Math.trunc(limit)), 50);
      const candidates = await db
        .select({ id: enquiries.id })
        .from(enquiries)
        .where(
          and(
            eq(enquiries.legalHold, 0),
            lte(enquiries.retentionUntil, cutoffIso)
          )
        )
        .limit(safeLimit);

      if (candidates.length === 0) {
        return { purgedCount: 0 };
      }

      const ids = candidates.map((c) => c.id);
      const deleted = await db
        .delete(enquiries)
        .where(
          and(
            eq(enquiries.legalHold, 0),
            sql`${enquiries.id} IN (${sql.join(
              ids.map((id) => sql`${id}`),
              sql`, `
            )})`
          )
        )
        .returning({ id: enquiries.id });

      return { purgedCount: deleted.length };
    },
  };
}
