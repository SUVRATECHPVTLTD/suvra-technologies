import type { PublishedAiKnowledgeItem, PublicSafePricingProjection } from '../../db/types';
import type { AssistantAction, AssistantLanguage } from '../../types/api';
import { getLocalizedCustomPricingNote, getLocalizedFallbackGuidance } from './language';
import { buildApprovedActions, formatInrPublicAmount } from './safety';

export interface DeterministicFaqMatch {
  matched: boolean;
  intentKey: string;
  message: string;
  suggestedActions: AssistantAction[];
}

const COMPLEX_ADVISORY_PATTERNS: readonly RegExp[] = [
  /\b(compare|difference|versus|vs\.?|trade-?offs?|recommend|suggest|architecture|roadmap|strategy|phase|estimate timeline|which is better|how should (i|we)|plan (my|our)|combine)\b/i,
  /(तुलना|सुझाव|आर्किटेक्चर|रोडमैप|कैसे शुरू|योजना)/,
];

function selectLocalizedSummary(
  entry: PublishedAiKnowledgeItem,
  language: AssistantLanguage
): string {
  if (language === 'hi' && entry.summaryHi) return entry.summaryHi;
  if (language === 'hinglish' && entry.summaryHinglish) return entry.summaryHinglish;
  return entry.summaryEn;
}

function findEntryBySlug(
  entries: readonly PublishedAiKnowledgeItem[],
  slug: string
): PublishedAiKnowledgeItem | undefined {
  return entries.find((e) => e.slug === slug);
}

function findBestServiceEntry(
  queryLower: string,
  entries: readonly PublishedAiKnowledgeItem[]
): { entry: PublishedAiKnowledgeItem; score: number } | null {
  let best: { entry: PublishedAiKnowledgeItem; score: number } | null = null;
  for (const entry of entries) {
    if (entry.category !== 'service') continue;
    let score = 0;
    if (entry.serviceSlug && queryLower.includes(entry.serviceSlug.replace(/-/g, ' '))) {
      score += 10;
    }
    if (queryLower.includes(entry.title.toLowerCase())) {
      score += 8;
    }
    for (const kw of entry.keywords) {
      const k = kw.toLowerCase();
      if (k.length >= 3 && queryLower.includes(k)) {
        score += 4;
      }
    }
    if (score > 0 && (!best || score > best.score)) {
      best = { entry, score };
    }
  }
  return best;
}

export function routeDeterministicFaq(params: {
  message: string;
  language: AssistantLanguage;
  currentPage: string;
  knowledgeEntries: readonly PublishedAiKnowledgeItem[];
  publishedPricing: readonly PublicSafePricingProjection[];
}): DeterministicFaqMatch | null {
  const trimmed = params.message.trim();
  const q = trimmed.toLowerCase();
  const { language, knowledgeEntries, publishedPricing } = params;

  // 1. Simple greetings
  if (
    /^(hi+|hello+|hey+|namaste|नमस्ते|good\s+(morning|afternoon|evening)|hlo)[!.\s]*$/i.test(
      trimmed
    )
  ) {
    const greetingText =
      language === 'hi'
        ? 'नमस्ते! Suvra Technologies में आपका स्वागत है। मैं आपकी हमारी सेवाओं, कार्यप्रणाली, INR कोटेशन प्रक्रिया या संपर्क जानकारी समझने में मदद कर सकता हूँ। बताइए, आप क्या बनाना चाहते हैं?'
        : language === 'hinglish'
          ? 'Namaste! Suvra Technologies mein aapka swagat hai. Main aapko humari services, development process, INR pricing policy aur contact options ke baare mein guide kar sakta hoon. Aap kis project ke baare mein baat karna chahte hain?'
          : 'Hello! Welcome to Suvra Technologies ("Engineering Tomorrow. Empowering Today."). Ask me about our 14 engineering services, project planning, published INR pricing policy, or how to reach our team.';

    return {
      matched: true,
      intentKey: 'greeting',
      message: greetingText,
      suggestedActions: buildApprovedActions({ language, internalRoute: '/services' }),
    };
  }

  // Complex multi-part or advisory prompts should go to AI when backend AI is enabled
  const wordCount = trimmed.split(/\s+/).length;
  const isComplexAdvisory =
    COMPLEX_ADVISORY_PATTERNS.some((re) => re.test(trimmed)) || wordCount > 18;

  // 2. Founder / SUVRIXA distinction (authoritative corporate truthfulness guard)
  if (
    /\b(ravi\s*ranjan|founder|ceo|owner|who\s+founded|suvrixa)\b/i.test(q) ||
    /(संस्थापक|रवि रंजन|किसने बनाई)/.test(q)
  ) {
    const founderEntry = findEntryBySlug(knowledgeEntries, 'company-founder-and-suvrixa');
    if (founderEntry) {
      return {
        matched: true,
        intentKey: 'founder_suvrixa',
        message: selectLocalizedSummary(founderEntry, language),
        suggestedActions: buildApprovedActions({ language, internalRoute: '/leadership' }),
      };
    }
  }

  // 3. Contact & Headquarters location
  if (
    /\b(contact|phone|whatsapp|email|gmail|office|address|headquarters|location|where\s+are\s+you|reach\s+you)\b/i.test(
      q
    ) ||
    /(संपर्क|पता|मुख्यालय|कहाँ|फ़ोन|ईमेल)/.test(q)
  ) {
    const contactEntry = findEntryBySlug(knowledgeEntries, 'contact-and-location');
    if (contactEntry) {
      return {
        matched: true,
        intentKey: 'contact_location',
        message: selectLocalizedSummary(contactEntry, language),
        suggestedActions: buildApprovedActions({ language, internalRoute: '/contact' }),
      };
    }
  }

  // 4. Company identity overview
  if (
    /\b(what\s+is\s+suvra|about\s+suvra|tell\s+me\s+about\s+suvra|company\s+profile|when\s+was\s+suvra\s+founded)\b/i.test(
      q
    ) ||
    /(Suvra\s+Technologies\s+क्या|कंपनी\s+के\s+बारे)/i.test(trimmed)
  ) {
    const aboutEntry = findEntryBySlug(knowledgeEntries, 'company-profile-suvra');
    if (aboutEntry) {
      return {
        matched: true,
        intentKey: 'company_profile',
        message: selectLocalizedSummary(aboutEntry, language),
        suggestedActions: buildApprovedActions({ language, internalRoute: '/about' }),
      };
    }
  }

  // 5. General services list
  if (
    /\b(what\s+services|which\s+services|all\s+services|list\s+services|services\s+do\s+you|kya\s+services)\b/i.test(
      q
    ) ||
    /(कौन-?सी\s+सेवाएँ|सभी\s+सेवाएँ|सेवाएं\s+देते)/.test(q)
  ) {
    const serviceMsg =
      language === 'hi'
        ? 'Suvra Technologies 14 मुख्य सेवाएँ प्रदान करता है: Website Development, Mobile App Development, Custom Software, E-commerce, AI & Business Automation, AI Chatbots & Agents, CRM & ERP Solutions, UI/UX Design & Branding, Digital Marketing, SEO & Local SEO, Cloud & DevOps, IT Consulting, API Integrations, और Website Maintenance & Support।'
        : language === 'hinglish'
          ? 'Suvra Technologies 14 core services deta hai: Website Development, Mobile Apps, Custom Software, E-commerce, AI & Business Automation, AI Chatbots & Agents, CRM & ERP, UI/UX Design, Digital Marketing, SEO, Cloud & DevOps, IT Consulting, API Integrations, aur Website Maintenance.'
          : 'Suvra Technologies delivers 14 specialized services across Engineering & AI: Website Development, Mobile App Development, Custom Software, E-commerce, AI & Business Automation, AI Chatbots & Agents, CRM & ERP Solutions, UI/UX Design & Branding, Digital Marketing, SEO & Local SEO, Cloud & DevOps, IT Consulting, API Development & Integrations, and Website Maintenance & Support.';

    return {
      matched: true,
      intentKey: 'services_overview',
      message: serviceMsg,
      suggestedActions: buildApprovedActions({ language, internalRoute: '/services' }),
    };
  }

  // Allow AI to handle complex advisory/comparison queries instead of forcing simple FAQ
  if (isComplexAdvisory) {
    return null;
  }

  const isPricingQuery =
    /\b(price|pricing|cost|quote|quotation|charges|fees|budget|rate|how\s+much|kitna|paisa|kharcha)\b/i.test(
      q
    ) || /(लागत|कीमत|मूल्य|कितना\s+खर्च|शुल्क)/.test(q);

  const matchedService = findBestServiceEntry(q, knowledgeEntries);

  // 6. Pricing query (with optional service match, strictly consulting published INR rows only)
  if (isPricingQuery) {
    if (matchedService && matchedService.entry.serviceSlug) {
      const pubPrice = publishedPricing.find(
        (p) => p.serviceId === matchedService.entry.serviceSlug
      );
      if (pubPrice && pubPrice.startingPrice !== null) {
        const formatted = formatInrPublicAmount(pubPrice.startingPrice);
        const msg =
          language === 'hi'
            ? `${matchedService.entry.title} के लिए प्रकाशित शुरुआती मूल्य ${formatted} INR (${pubPrice.billingInterval}) है। सटीक कोटेशन के लिए /start-a-project पर विवरण भेजें।`
            : language === 'hinglish'
              ? `${matchedService.entry.title} ki published starting price ${formatted} INR (${pubPrice.billingInterval}) hai. Exact quote ke liye /start-a-project par requirements share karein.`
              : `${matchedService.entry.title} has an approved published starting rate of ${formatted} INR (${pubPrice.billingInterval}). Share your scope on /start-a-project for an exact quotation.`;
        return {
          matched: true,
          intentKey: `pricing:${matchedService.entry.serviceSlug}`,
          message: msg,
          suggestedActions: buildApprovedActions({
            language,
            matchedServiceSlug: matchedService.entry.serviceSlug,
          }),
        };
      }

      const customMsg = `${matchedService.entry.title}: ${getLocalizedCustomPricingNote(language)}`;
      return {
        matched: true,
        intentKey: `pricing_custom:${matchedService.entry.serviceSlug}`,
        message: customMsg,
        suggestedActions: buildApprovedActions({
          language,
          matchedServiceSlug: matchedService.entry.serviceSlug,
        }),
      };
    }

    const pricingPolicyEntry = findEntryBySlug(knowledgeEntries, 'pricing-policy-inr');
    return {
      matched: true,
      intentKey: 'pricing_policy',
      message: pricingPolicyEntry
        ? selectLocalizedSummary(pricingPolicyEntry, language)
        : getLocalizedCustomPricingNote(language),
      suggestedActions: buildApprovedActions({ language, internalRoute: '/start-a-project' }),
    };
  }

  // 7. Single-service factual lookup
  if (matchedService && matchedService.score >= 8) {
    return {
      matched: true,
      intentKey: `service:${matchedService.entry.serviceSlug ?? matchedService.entry.slug}`,
      message: selectLocalizedSummary(matchedService.entry, language),
      suggestedActions: buildApprovedActions({
        language,
        matchedServiceSlug: matchedService.entry.serviceSlug,
        internalRoute: matchedService.entry.internalRoute,
      }),
    };
  }

  return null;
}

/**
 * Used when live AI is disabled, kill-switched, quota-exhausted, or encounters a timeout/error.
 */
export function buildDeterministicFallbackResponse(params: {
  message: string;
  language: AssistantLanguage;
  currentPage: string;
  knowledgeEntries: readonly PublishedAiKnowledgeItem[];
  publishedPricing: readonly PublicSafePricingProjection[];
  defaultFallbackMessage: string;
}): {
  message: string;
  suggestedActions: AssistantAction[];
} {
  const faqMatch = routeDeterministicFaq(params);
  if (faqMatch) {
    return {
      message: faqMatch.message,
      suggestedActions: faqMatch.suggestedActions,
    };
  }

  const q = params.message.toLowerCase();
  const bestService = findBestServiceEntry(q, params.knowledgeEntries);
  if (bestService && bestService.score >= 4) {
    return {
      message: selectLocalizedSummary(bestService.entry, params.language),
      suggestedActions: buildApprovedActions({
        language: params.language,
        matchedServiceSlug: bestService.entry.serviceSlug,
        internalRoute: bestService.entry.internalRoute,
      }),
    };
  }

  return {
    message: getLocalizedFallbackGuidance(params.language, params.defaultFallbackMessage),
    suggestedActions: buildApprovedActions({ language: params.language }),
  };
}
