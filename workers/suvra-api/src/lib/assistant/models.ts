import {
  DEFAULT_WORKERS_AI_MODEL,
  VERIFIED_WORKERS_AI_MODELS,
  type VerifiedWorkersAiModel,
} from '../../db/constants';

export interface WorkersAiModelSpec {
  id: VerifiedWorkersAiModel;
  displayName: string;
  inputNeuronsPer1MTokens: number;
  outputNeuronsPer1MTokens: number;
  contextWindowTokens: number;
  supportsMultilingual: boolean;
  recommendedDefault: boolean;
  verificationNote: string;
}

/**
 * Verified Cloudflare Workers AI catalog (checked 2026-12 for Suvra Technologies B07).
 * Neuron conversion rates mirror Cloudflare Workers AI published per-1M-token rates
 * against the 10,000 Neurons/day Workers AI free allocation (Suvra hard cap: 8,000/day).
 */
export const WORKERS_AI_MODEL_CATALOG: Record<VerifiedWorkersAiModel, WorkersAiModelSpec> = {
  '@cf/meta/llama-3.1-8b-instruct-fp8-fast': {
    id: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
    displayName: 'Llama 3.1 8B Instruct (FP8 Fast)',
    inputNeuronsPer1MTokens: 4_119,
    outputNeuronsPer1MTokens: 34_868,
    contextWindowTokens: 128_000,
    supportsMultilingual: true,
    recommendedDefault: true,
    verificationNote: 'Recommended production default for grounded EN/HI/Hinglish responses.',
  },
  '@cf/meta/llama-3.2-3b-instruct': {
    id: '@cf/meta/llama-3.2-3b-instruct',
    displayName: 'Llama 3.2 3B Instruct',
    inputNeuronsPer1MTokens: 4_625,
    outputNeuronsPer1MTokens: 30_475,
    contextWindowTokens: 128_000,
    supportsMultilingual: true,
    recommendedDefault: false,
    verificationNote: 'Mid-tier compact instruction model.',
  },
  '@cf/meta/llama-3.2-1b-instruct': {
    id: '@cf/meta/llama-3.2-1b-instruct',
    displayName: 'Llama 3.2 1B Instruct',
    inputNeuronsPer1MTokens: 2_457,
    outputNeuronsPer1MTokens: 18_252,
    contextWindowTokens: 60_000,
    supportsMultilingual: true,
    recommendedDefault: false,
    verificationNote: 'Ultra-low-cost budget fallback model maximizing daily request headroom.',
  },
};

export function resolveModelSpec(modelId: string): WorkersAiModelSpec {
  if ((VERIFIED_WORKERS_AI_MODELS as readonly string[]).includes(modelId)) {
    return WORKERS_AI_MODEL_CATALOG[modelId as VerifiedWorkersAiModel];
  }
  return WORKERS_AI_MODEL_CATALOG[DEFAULT_WORKERS_AI_MODEL];
}

/**
 * Conservative token estimator (~3.5 chars or UTF-8 bytes / 3) accounting for Devanagari overhead.
 */
export function estimateTokensFromText(text: string): number {
  if (!text) {
    return 0;
  }
  const byteLen = new TextEncoder().encode(text).length;
  return Math.max(1, Math.ceil(byteLen / 3));
}

export function calculateNeurons(
  modelId: string,
  inputTokens: number,
  outputTokens: number
): number {
  const spec = resolveModelSpec(modelId);
  const raw =
    (Math.max(0, inputTokens) * spec.inputNeuronsPer1MTokens +
      Math.max(0, outputTokens) * spec.outputNeuronsPer1MTokens) /
    1_000_000;
  return Math.max(1, Math.ceil(raw));
}

/**
 * Computes conservative worst-case pre-invocation Neuron reservation using
 * estimated prompt tokens + safety margin and configured max_output_tokens.
 */
export function calculateWorstCaseReservationNeurons(
  modelId: string,
  estimatedInputTokens: number,
  maxOutputTokens: number
): number {
  const paddedInput = Math.max(128, Math.ceil(estimatedInputTokens * 1.15));
  return calculateNeurons(modelId, paddedInput, Math.max(64, maxOutputTokens));
}
