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
export const MAX_TOTAL_PROMPT_UPPER_BOUND_TOKENS = 14_500;

/**
 * Verified Cloudflare Workers AI catalog (checked 2026-12 for Suvra Technologies B07).
 * Neuron conversion rates mirror Cloudflare Workers AI published per-1M-token rates
 * against the 10,000 Neurons/day Workers AI free allocation resetting daily at 00:00 UTC
 * (Suvra enforced application ceilings: 8,000 estimated Neurons/day and 500 AI invocations/day).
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
 * Ordinary display/telemetry token estimator (~3 UTF-8 bytes/token).
 * Used ONLY for approximate post-execution estimates when provider usage counts are absent,
 * NEVER as a pre-execution worst-case budget bound.
 */
export function estimateTokensFromText(text: string): number {
  if (!text) {
    return 0;
  }
  const byteLen = new TextEncoder().encode(text).length;
  return Math.max(1, Math.ceil(byteLen / 3));
}

/**
 * Provable worst-case byte-level BPE token upper bound (`1 UTF-8 byte = 1 base BPE token`).
 * For Llama 3.1/3.2 tiktoken byte-level BPE, base tokens cover every byte 0x00..0xFF and merges
 * can only decrease or preserve token count, guaranteeing `actual_tokens <= utf8_byte_length`
 * across arbitrary ASCII, Devanagari, emojis, symbols, and mixed punctuation.
 */
export function calculateUpperBoundTokensFromText(text: string): number {
  if (!text) {
    return 0;
  }
  return new TextEncoder().encode(text).length;
}

export interface ConversationTokenBounds {
  ordinaryTokens: number;
  upperBoundTokens: number;
  totalBytes: number;
}

/**
 * Computes both ordinary estimated input tokens and the provable BPE worst-case upper bound
 * across formatted Llama chat messages. Returns `null` (fail closed) on malformed messages
 * or whenever byte/token/context-window bounds are exceeded.
 */
export function calculateConversationInputTokenBounds(
  messages: ReadonlyArray<{ role: string; content: string }>,
  maxOutputTokens: number,
  modelId?: string
): ConversationTokenBounds | null {
  if (!Array.isArray(messages) || messages.length === 0) {
    return null;
  }
  if (!Number.isFinite(maxOutputTokens) || maxOutputTokens < 1) {
    return null;
  }

  const encoder = new TextEncoder();
  let ordinaryTokens = PROMPT_TEMPLATE_OVERHEAD_TOKENS;
  let upperBoundTokens = PROMPT_TEMPLATE_OVERHEAD_TOKENS;
  let totalBytes = 0;

  for (const msg of messages) {
    if (
      !msg ||
      (msg.role !== 'system' && msg.role !== 'user' && msg.role !== 'assistant') ||
      typeof msg.content !== 'string'
    ) {
      return null;
    }
    const byteLen = encoder.encode(msg.content).length;
    totalBytes += byteLen;
    ordinaryTokens += PER_MESSAGE_ROLE_OVERHEAD_TOKENS + Math.max(1, Math.ceil(byteLen / 3));
    upperBoundTokens += PER_MESSAGE_ROLE_OVERHEAD_TOKENS + byteLen;
  }

  if (
    !Number.isFinite(totalBytes) ||
    !Number.isFinite(upperBoundTokens) ||
    totalBytes > MAX_TOTAL_PROMPT_BYTES ||
    upperBoundTokens > MAX_TOTAL_PROMPT_UPPER_BOUND_TOKENS
  ) {
    return null;
  }

  if (modelId) {
    const spec = resolveModelSpecStrict(modelId);
    if (!spec || upperBoundTokens + Math.ceil(maxOutputTokens) > spec.contextWindowTokens) {
      return null;
    }
  }

  return { ordinaryTokens, upperBoundTokens, totalBytes };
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
  if (!Number.isFinite(inputTokens) || inputTokens < 0 || !Number.isFinite(outputTokens) || outputTokens < 0) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Invalid negative or non-finite token count.');
  }
  const spec = resolveModelSpec(modelId);
  const raw =
    (inputTokens * spec.inputNeuronsPer1MTokens +
      outputTokens * spec.outputNeuronsPer1MTokens) /
    1_000_000;
  return Math.max(1, Math.ceil(raw));
}

export const calculateNeurons = calculateNeuronsStrict;

/**
 * Computes conservative worst-case pre-invocation Neuron reservation from a provable
 * upper-bound input token count (chat-template headers + 1 token per UTF-8 byte)
 * and configured max_output_tokens.
 */
export function calculateWorstCaseReservationNeurons(
  modelId: string,
  upperBoundInputTokens: number,
  maxOutputTokens: number
): number {
  if (
    !Number.isFinite(upperBoundInputTokens) ||
    upperBoundInputTokens < 0 ||
    !Number.isFinite(maxOutputTokens) ||
    maxOutputTokens < 0
  ) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Unable to establish valid upper-bound token limits.');
  }
  const boundedInput = Math.max(128, Math.ceil(upperBoundInputTokens));
  const boundedOutput = Math.max(64, Math.ceil(maxOutputTokens));
  return calculateNeuronsStrict(modelId, boundedInput, boundedOutput);
}
