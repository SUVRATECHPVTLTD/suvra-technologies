import type { SuvraDatabase } from '../client';
import {
  ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
  ASSISTANT_DEFAULT_WELCOME_MESSAGE,
  ASSISTANT_SINGLETON_ID,
  PRICING_CURRENCY,
  PRICING_LOCALE,
  VERIFIED_SERVICE_SLUGS,
} from '../constants';
import { assistantConfig, pricingConfigs } from '../schema';
import type { NewAssistantConfigRow, NewPricingConfigRow } from '../types';

export function buildBaselinePricingSeedRows(nowIso: string): NewPricingConfigRow[] {
  return VERIFIED_SERVICE_SLUGS.map((serviceId) => ({
    serviceId,
    pricingType: 'unpublished',
    startingPrice: null,
    currency: PRICING_CURRENCY,
    locale: PRICING_LOCALE,
    billingInterval: 'custom',
    pricingStatus: 'unpublished',
    estimatedDuration: null,
    includedDeliverablesJson: '[]',
    exclusionsJson: '[]',
    isPublished: 0,
    updatedByIdentityId: null,
    updatedByActor: 'system_seed',
    updatedAt: nowIso,
  }));
}

export function buildBaselineAssistantSeedRow(nowIso: string): NewAssistantConfigRow {
  return {
    id: ASSISTANT_SINGLETON_ID,
    enabled: 1,
    aiBackendEnabled: 0,
    maxInputChars: 500,
    maxOutputTokens: 450,
    maxSessionAiRequests: 10,
    dailyAiBudgetRequests: 500,
    welcomeMessage: ASSISTANT_DEFAULT_WELCOME_MESSAGE,
    fallbackMessage: ASSISTANT_DEFAULT_FALLBACK_MESSAGE,
    updatedByIdentityId: null,
    updatedByActor: 'system_seed',
    updatedAt: nowIso,
  };
}

export interface SeedExecutionSummary {
  seededPricingServiceCount: number;
  assistantSingletonSeeded: boolean;
  nonDestructive: true;
}

/**
 * Repeatable, non-destructive seed routine using `ON CONFLICT DO NOTHING`.
 * Repeated runs never overwrite approved commercial pricing records or admin assistant config updates.
 */
export async function seedBaselineDatabase(
  db: SuvraDatabase,
  nowIso = new Date().toISOString()
): Promise<SeedExecutionSummary> {
  const pricingRows = buildBaselinePricingSeedRows(nowIso);
  const assistantRow = buildBaselineAssistantSeedRow(nowIso);

  const [firstPricing, ...restPricing] = pricingRows.map((row) =>
    db.insert(pricingConfigs).values(row).onConflictDoNothing({
      target: pricingConfigs.serviceId,
    })
  );

  await db.batch([
    firstPricing!,
    ...restPricing,
    db.insert(assistantConfig).values(assistantRow).onConflictDoNothing({
      target: assistantConfig.id,
    }),
  ]);

  return {
    seededPricingServiceCount: pricingRows.length,
    assistantSingletonSeeded: true,
    nonDestructive: true,
  };
}
