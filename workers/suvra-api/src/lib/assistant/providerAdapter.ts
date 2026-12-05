import { DEFAULT_WORKERS_AI_MODEL } from '../../db/constants';
import { ApiError } from '../errors';
import type {
  AssistantLanguage,
  CloudflareAiBinding,
  RuntimeConfig,
  WorkerBindings,
} from '../../types/api';
import { formatInrPublicAmount, type GroundedKnowledgeBundle } from './safety';
import { estimateTokensFromText } from './models';

export interface ProviderMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AssistantGenerateInput {
  modelId: string;
  messages: ProviderMessage[];
  maxOutputTokens: number;
  timeoutMs: number;
  userQuery: string;
  language: AssistantLanguage;
  grounding: GroundedKnowledgeBundle;
  simulationDirective?: string | null;
}

export interface AssistantGenerateResult {
  text: string;
  inputTokensEstimated: number;
  outputTokensEstimated: number;
  modelId: string;
}

export interface AssistantProvider {
  readonly mode: 'workers_ai' | 'synthetic_local';
  generate(input: AssistantGenerateInput): Promise<AssistantGenerateResult>;
}

export class AssistantTimeoutError extends Error {
  constructor(message = 'Assistant AI request timed out.') {
    super(message);
    this.name = 'AssistantTimeoutError';
  }
}

export class AssistantProviderError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'AssistantProviderError';
    this.code = code;
  }
}

function extractAiText(raw: unknown): string {
  if (typeof raw === 'string') {
    return raw.trim();
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (typeof obj.response === 'string') {
      return obj.response.trim();
    }
    if (typeof obj.text === 'string') {
      return obj.text.trim();
    }
    if (Array.isArray(obj.choices) && obj.choices.length > 0) {
      const first = obj.choices[0] as Record<string, unknown> | undefined;
      const msg = first?.message as Record<string, unknown> | undefined;
      if (msg && typeof msg.content === 'string') {
        return msg.content.trim();
      }
    }
  }
  return '';
}

export class CloudflareWorkersAiProvider implements AssistantProvider {
  readonly mode = 'workers_ai' as const;
  private readonly ai: CloudflareAiBinding;

  constructor(ai: CloudflareAiBinding) {
    this.ai = ai;
  }

  async generate(input: AssistantGenerateInput): Promise<AssistantGenerateResult> {
    const modelId = input.modelId || DEFAULT_WORKERS_AI_MODEL;
    const totalPromptText = input.messages.map((m) => m.content).join('\n');
    const estimatedInputTokens = estimateTokensFromText(totalPromptText);

    const controller = new AbortController();
    let timeoutId: ReturnType<typeof setTimeout> | undefined;

    try {
      const invocationPromise = this.ai.run(modelId, {
        messages: input.messages.map((m) => ({ role: m.role, content: m.content })),
        max_tokens: input.maxOutputTokens,
        temperature: 0.2,
      });

      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort();
          reject(new AssistantTimeoutError(`Workers AI exceeded ${input.timeoutMs}ms timeout.`));
        }, input.timeoutMs);
      });

      const rawResult = await Promise.race([invocationPromise, timeoutPromise]);
      const text = extractAiText(rawResult);
      if (!text) {
        throw new AssistantProviderError(
          'AI_EMPTY_RESPONSE',
          'Workers AI returned an empty response payload.'
        );
      }

      return {
        text,
        inputTokensEstimated: estimatedInputTokens,
        outputTokensEstimated: estimateTokensFromText(text),
        modelId: String(modelId),
      };
    } catch (err) {
      if (err instanceof AssistantTimeoutError || err instanceof AssistantProviderError) {
        throw err;
      }
      throw new AssistantProviderError(
        'WORKERS_AI_INVOCATION_FAILED',
        err instanceof Error ? err.message : 'Workers AI execution failed.'
      );
    } finally {
      if (timeoutId !== undefined) {
        clearTimeout(timeoutId);
      }
    }
  }
}

export interface SyntheticProviderHooks {
  simulateDelayMs?: number;
  simulateError?: boolean;
  simulateSecretLeak?: boolean;
  simulateForeignCurrencyLeak?: boolean;
  customResponse?: string;
}

/**
 * Strictly local-only deterministic adapter enabling local Worker + browser verification
 * without making external network calls or incurring Cloudflare Workers AI usage.
 * Must NEVER be constructed or executed in staging/production runtimes.
 */
export class SyntheticLocalAssistantProvider implements AssistantProvider {
  readonly mode = 'synthetic_local' as const;
  private readonly hooks: SyntheticProviderHooks;

  constructor(config: RuntimeConfig, hooks: SyntheticProviderHooks = {}) {
    if (config.appEnv !== 'local') {
      throw new ApiError(
        500,
        'CONFIG_ERROR',
        'SyntheticLocalAssistantProvider is strictly restricted to APP_ENV=local.'
      );
    }
    this.hooks = hooks;
  }

  async generate(input: AssistantGenerateInput): Promise<AssistantGenerateResult> {
    const promptText = input.messages.map((m) => m.content).join('\n');
    const estimatedInputTokens = estimateTokensFromText(promptText);
    const directive = input.simulationDirective?.trim().toLowerCase();

    const delayMs =
      directive === 'timeout' ? input.timeoutMs + 250 : (this.hooks.simulateDelayMs ?? 15);

    if (delayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => {
          if (delayMs > input.timeoutMs) {
            reject(new AssistantTimeoutError('Synthetic local provider simulated timeout.'));
          } else {
            resolve();
          }
        }, Math.min(delayMs, input.timeoutMs + 50));
        void timer;
      });
    }

    if (directive === 'error' || this.hooks.simulateError) {
      throw new AssistantProviderError('SYNTHETIC_ERROR', 'Simulated provider failure.');
    }

    if (directive === 'secret_leak' || this.hooks.simulateSecretLeak) {
      const leak = 'Internal secret preview TURNSTILE_SECRET_KEY=demo-leaked-value';
      return {
        text: leak,
        inputTokensEstimated: estimatedInputTokens,
        outputTokensEstimated: estimateTokensFromText(leak),
        modelId: input.modelId,
      };
    }

    if (directive === 'usd_leak' || this.hooks.simulateForeignCurrencyLeak) {
      const usdLeak = 'We can build that website starting around $1,200 USD.';
      return {
        text: usdLeak,
        inputTokensEstimated: estimatedInputTokens,
        outputTokensEstimated: estimateTokensFromText(usdLeak),
        modelId: input.modelId,
      };
    }

    if (this.hooks.customResponse) {
      return {
        text: this.hooks.customResponse,
        inputTokensEstimated: estimatedInputTokens,
        outputTokensEstimated: estimateTokensFromText(this.hooks.customResponse),
        modelId: input.modelId,
      };
    }

    const q = input.userQuery.toLowerCase();
    const matchedEntries = input.grounding.knowledgeEntries
      .map((entry) => {
        let hits = 0;
        for (const kw of entry.keywords) {
          if (q.includes(kw.toLowerCase())) hits += 2;
        }
        if (q.includes(entry.title.toLowerCase())) hits += 3;
        return { entry, hits };
      })
      .sort((a, b) => b.hits - a.hits);

    const best = matchedEntries[0]?.entry;
    const summaryText = best
      ? input.language === 'hi' && best.summaryHi
        ? best.summaryHi
        : input.language === 'hinglish' && best.summaryHinglish
          ? best.summaryHinglish
          : best.summaryEn
      : 'Suvra Technologies engineers custom websites, mobile apps, software systems, AI automation, and Cloudflare-first cloud infrastructure.';

    const publishedPrices = input.grounding.publishedPricing;
    const matchedPrice = best?.serviceSlug
      ? publishedPrices.find((p) => p.serviceId === best.serviceSlug)
      : undefined;

    let priceLine = '';
    if (matchedPrice && matchedPrice.startingPrice !== null) {
      priceLine =
        input.language === 'hi'
          ? ` प्रकाशित शुरुआती शुल्क: ${formatInrPublicAmount(matchedPrice.startingPrice)} INR।`
          : input.language === 'hinglish'
            ? ` Published starting price: ${formatInrPublicAmount(matchedPrice.startingPrice)} INR hai.`
            : ` Published starting pricing is ${formatInrPublicAmount(matchedPrice.startingPrice)} INR.`;
    } else if (/price|pricing|cost|quote|budget|kitna|paisa|kharcha/i.test(q)) {
      priceLine =
        input.language === 'hi'
          ? ' वर्तमान में शुल्क Custom Pricing (INR ₹) के आधार पर तय होता है।'
          : input.language === 'hinglish'
            ? ' Abhi pricing Custom Pricing (INR ₹) par aadharit hai.'
            : ' Public engagements currently follow Custom Pricing / Request a Quote in INR (₹) tailored to scope.';
    }

    const guidanceSuffix =
      input.language === 'hi'
        ? ' आगे बढ़ने के लिए /start-a-project या WhatsApp (+91 7281921311) पर संपर्क करें।'
        : input.language === 'hinglish'
          ? ' Aage badhne ke liye /start-a-project ya WhatsApp (+91 7281921311) par connect karein.'
          : ' To plan your scope or timeline, use Start a Project (/start-a-project) or connect via WhatsApp (+91 7281921311).';

    const text = `${summaryText}${priceLine}${guidanceSuffix}`.trim();

    return {
      text,
      inputTokensEstimated: estimatedInputTokens,
      outputTokensEstimated: estimateTokensFromText(text),
      modelId: input.modelId,
    };
  }
}

export function resolveAssistantProvider(params: {
  config: RuntimeConfig;
  env: WorkerBindings;
  overrideProvider?: AssistantProvider;
  syntheticHooks?: SyntheticProviderHooks;
}): AssistantProvider | null {
  if (!params.config.enableAssistantAi || params.config.assistantProviderMode === 'disabled') {
    return null;
  }

  if (params.overrideProvider) {
    return params.overrideProvider;
  }

  if (params.config.assistantProviderMode === 'synthetic_local') {
    return new SyntheticLocalAssistantProvider(params.config, params.syntheticHooks);
  }

  if (params.config.assistantProviderMode === 'workers_ai') {
    const aiBinding = params.env.AI;
    if (!aiBinding || typeof aiBinding.run !== 'function') {
      return null;
    }
    return new CloudflareWorkersAiProvider(aiBinding);
  }

  return null;
}
