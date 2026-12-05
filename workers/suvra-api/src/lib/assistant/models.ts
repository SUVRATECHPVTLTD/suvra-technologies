import {
  DEFAULT_WORKERS_AI_MODEL,
  VERIFIED_WORKERS_AI_MODELS,
  type VerifiedWorkersAiModel,
} from '../../db/constants';
import { ApiError } from '../errors';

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
 * Total prompt & template overheads per Cloudflare Workers AI Llama 3.1/3.2 chat template.
 * Accounts for BOS/header/EOT control tokens plus conservative tokenizer margin.
 */
export const PROMPT_TEMPLATE_OVERHEAD_TOKENS = 48;
export const PER_MESSAGE_ROLE_OVERHEAD_TOKENS = 16;
export const MAX_GROUNDING_PROMPT_CHARS = 7_200;
export const MAX_TOTAL_PROMPT_TOKENS = 3_600;
export const MAX_TOTAL_PROMPT_BYTES = 14_000;

/**
 * Verified Cloudflare Workers AI catalog (checked 2026-12 for Suvra Technologies B07).
 * Neuron conversion rates mirror Cloudflare Workers AI published per-1M-token rates
 * against the 10,000 Neurons/day Workers AI free allocation resetting daily at 00:00 UTC
 * (Suvra hard ceiling: 8,000/day in seed defaults, max 9,500 in env validation).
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

export function resolveModelSpecStrict(modelId: string): WorkersAiModelSpec | null {
  if ((VERIFIED_WORKERS_AI_MODELS as readonly string[]).includes(modelId)) {
    return WORKERS_AI_MODEL_CATALOG[modelId as VerifiedWorkersAiModel];
  }
  return null;
}

export function resolveModelSpec(modelId: string): WorkersAiModelSpec {
  const strict = resolveModelSpecStrict(modelId);
  if (!strict) {
    throw new ApiError(
      400,
      'VALIDATION_ERROR',
      `Model '${modelId}' is not in the verified Workers AI catalog (default: ${DEFAULT_WORKERS_AI_MODEL}).`
    );
  }
  return strict;
}

/**
 * Conservative UTF-8 byte-based token estimator (~3 UTF-8 bytes/token) accounting for Devanagari multi-byte overhead.
 */
export function estimateTokensFromText(text: string): number {
  if (!text) {
    return 0;
  }
  const byteLen = new TextEncoder().encode(text).length;
  return Math.max(1, Math.ceil(byteLen / 3));
}

export function estimateConversationInputTokens(
  messages: ReadonlyArray<{ role: string; content: string }>
): { tokens: number; totalBytes: number } {
  const encoder = new TextEncoder();
  let tokens = PROMPT_TEMPLATE_OVERHEAD_TOKENS;
  let totalBytes = 0;

  for (const msg of messages) {
    const byteLen = encoder.encode(msg.content).length;
    totalBytes += byteLen;
    tokens += PER_MESSAGE_ROLE_OVERHEAD_TOKENS + Math.max(1, Math.ceil(byteLen / 3));
  }

  return { tokens, totalBytes };
}

export function calculateNeuronsStrict(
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

export const calculateNeurons = calculateNeuronsStrict;

/**
 * Computes conservative worst-case pre-invocation Neuron reservation using
 * estimated prompt tokens (including template overhead + 20% safety buffer) and configured max_output_tokens.
 */
export function calculateWorstCaseReservationNeurons(
  modelId: string,
  estimatedInputTokens: number,
  maxOutputTokens: number
): number {
  const paddedInput = Math.max(128, Math.ceil((estimatedInputTokens + PROMPT_TEMPLATE_OVERHEAD_TOKENS) * 1.2));
  return calculateNeuronsStrict(modelId, paddedInput, Math.max(64, maxOutputTokens));
}
