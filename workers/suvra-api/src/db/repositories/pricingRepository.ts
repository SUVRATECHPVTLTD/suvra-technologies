import { and, asc, eq } from 'drizzle-orm';
import { z } from 'zod';
import type { SuvraDatabase } from '../client';
import {
  BILLING_INTERVALS,
  PRICING_CURRENCY,
  PRICING_LOCALE,
  PRICING_STATUSES,
  PRICING_TYPES,
  VERIFIED_SERVICE_SLUGS,
} from '../constants';
import { pricingConfigs } from '../schema';
import type { PricingConfigRow, PublicSafePricingProjection } from '../types';

const UpdatePricingInputSchema = z
  .object({
    serviceId: z.enum(VERIFIED_SERVICE_SLUGS),
    pricingType: z.enum(PRICING_TYPES),
    startingPrice: z.number().int().positive().nullable(),
    billingInterval: z.enum(BILLING_INTERVALS),
    pricingStatus: z.enum(PRICING_STATUSES),
    estimatedDuration: z.string().trim().min(1).max(120).nullable().optional(),
    includedDeliverables: z.array(z.string().trim().min(1).max(200)).max(25),
    exclusions: z.array(z.string().trim().min(1).max(200)).max(25),
    isPublished: z.boolean(),
    updatedByIdentityId: z.string().trim().min(8).max(64).nullable().optional(),
    updatedByActor: z.string().trim().min(1).max(160),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (val.isPublished) {
      if (val.pricingStatus !== 'approved') {
        ctx.addIssue({
          code: 'custom',
          path: ['pricingStatus'],
          message: 'Published pricing requires explicit approved status.',
        });
      }
      if (val.pricingType === 'unpublished') {
        ctx.addIssue({
          code: 'custom',
          path: ['pricingType'],
          message: 'Published pricing cannot use pricingType unpublished.',
        });
      }
      if (val.pricingType === 'custom_quotation' && val.startingPrice !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['startingPrice'],
          message: 'Published custom_quotation pricing must keep startingPrice null.',
        });
      }
      if (val.pricingType !== 'custom_quotation' && (val.startingPrice === null || val.startingPrice <= 0)) {
        ctx.addIssue({
          code: 'custom',
          path: ['startingPrice'],
          message: 'Published numeric pricing requires a positive whole-rupee INR integer.',
        });
      }
    }
  });

export type UpdatePricingInput = z.infer<typeof UpdatePricingInputSchema>;

export function createPricingRepository(db: SuvraDatabase) {
  return {
    /**
     * Public-safe projection filtering strictly `pricingStatus = 'approved' AND isPublished = 1`
     * at query level and projecting only approved commercial fields (never drafts or internal actor IDs).
     */
    async listPublicPublished(): Promise<PublicSafePricingProjection[]> {
      const rows = await db
        .select({
          serviceId: pricingConfigs.serviceId,
          pricingType: pricingConfigs.pricingType,
          startingPrice: pricingConfigs.startingPrice,
          currency: pricingConfigs.currency,
          locale: pricingConfigs.locale,
          billingInterval: pricingConfigs.billingInterval,
          estimatedDuration: pricingConfigs.estimatedDuration,
          includedDeliverablesJson: pricingConfigs.includedDeliverablesJson,
          exclusionsJson: pricingConfigs.exclusionsJson,
          updatedAt: pricingConfigs.updatedAt,
        })
        .from(pricingConfigs)
        .where(
          and(
            eq(pricingConfigs.pricingStatus, 'approved'),
            eq(pricingConfigs.isPublished, 1),
            eq(pricingConfigs.currency, PRICING_CURRENCY)
          )
        )
        .orderBy(asc(pricingConfigs.serviceId))
        .limit(VERIFIED_SERVICE_SLUGS.length);

      return rows.map((row) => ({
        serviceId: row.serviceId,
        pricingType: row.pricingType,
        startingPrice: row.startingPrice,
        currency: 'INR',
        locale: PRICING_LOCALE,
        billingInterval: row.billingInterval,
        estimatedDuration: row.estimatedDuration,
        includedDeliverables: JSON.parse(row.includedDeliverablesJson) as string[],
        exclusions: JSON.parse(row.exclusionsJson) as string[],
        updatedAt: row.updatedAt,
      }));
    },

    async listAllForAdmin(): Promise<PricingConfigRow[]> {
      return db
        .select({
          serviceId: pricingConfigs.serviceId,
          pricingType: pricingConfigs.pricingType,
          startingPrice: pricingConfigs.startingPrice,
          currency: pricingConfigs.currency,
          locale: pricingConfigs.locale,
          billingInterval: pricingConfigs.billingInterval,
          pricingStatus: pricingConfigs.pricingStatus,
          estimatedDuration: pricingConfigs.estimatedDuration,
          includedDeliverablesJson: pricingConfigs.includedDeliverablesJson,
          exclusionsJson: pricingConfigs.exclusionsJson,
          isPublished: pricingConfigs.isPublished,
          updatedByIdentityId: pricingConfigs.updatedByIdentityId,
          updatedByActor: pricingConfigs.updatedByActor,
          updatedAt: pricingConfigs.updatedAt,
        })
        .from(pricingConfigs)
        .orderBy(asc(pricingConfigs.serviceId))
        .limit(VERIFIED_SERVICE_SLUGS.length);
    },

    async getByServiceIdForAdmin(serviceId: string): Promise<PricingConfigRow | null> {
      const [row] = await db
        .select({
          serviceId: pricingConfigs.serviceId,
          pricingType: pricingConfigs.pricingType,
          startingPrice: pricingConfigs.startingPrice,
          currency: pricingConfigs.currency,
          locale: pricingConfigs.locale,
          billingInterval: pricingConfigs.billingInterval,
          pricingStatus: pricingConfigs.pricingStatus,
          estimatedDuration: pricingConfigs.estimatedDuration,
          includedDeliverablesJson: pricingConfigs.includedDeliverablesJson,
          exclusionsJson: pricingConfigs.exclusionsJson,
          isPublished: pricingConfigs.isPublished,
          updatedByIdentityId: pricingConfigs.updatedByIdentityId,
          updatedByActor: pricingConfigs.updatedByActor,
          updatedAt: pricingConfigs.updatedAt,
        })
        .from(pricingConfigs)
        .where(eq(pricingConfigs.serviceId, serviceId))
        .limit(1);

      return row ?? null;
    },

    async updatePricingConfig(
      rawInput: UpdatePricingInput,
      nowIso = new Date().toISOString()
    ): Promise<PricingConfigRow | null> {
      const input = UpdatePricingInputSchema.parse(rawInput);

      const updated = await db
        .update(pricingConfigs)
        .set({
          pricingType: input.pricingType,
          startingPrice: input.startingPrice,
          currency: PRICING_CURRENCY,
          locale: PRICING_LOCALE,
          billingInterval: input.billingInterval,
          pricingStatus: input.pricingStatus,
          estimatedDuration: input.estimatedDuration ?? null,
          includedDeliverablesJson: JSON.stringify(input.includedDeliverables),
          exclusionsJson: JSON.stringify(input.exclusions),
          isPublished: input.isPublished ? 1 : 0,
          updatedByIdentityId: input.updatedByIdentityId ?? null,
          updatedByActor: input.updatedByActor,
          updatedAt: nowIso,
        })
        .where(eq(pricingConfigs.serviceId, input.serviceId))
        .returning();

      return updated[0] ?? null;
    },
  };
}
