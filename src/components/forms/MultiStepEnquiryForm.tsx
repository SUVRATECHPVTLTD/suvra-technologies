import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Copy,
  Mail,
  MessageSquare,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { formatINR, formatINRRange, QUOTATION_LABELS } from '../../config/currency';
import { SITE_CONFIG } from '../../config/site';
import { useToast } from '../../context/ToastContext';
import { SERVICES_DATA } from '../../data/services';
import { suvraApi, type EnquirySubmissionResponse } from '../../services/apiClient';
import type { EnquiryPayload } from '../../types/cms';
import { ErrorState, LoadingState } from '../ui/FeedbackStates';
import { FormField } from './FormField';

const STEPS = [
  { id: 1, title: 'Services' },
  { id: 2, title: 'Requirements' },
  { id: 3, title: 'Budget & Timeline' },
  { id: 4, title: 'Contact & Review' },
] as const;

const BUDGET_OPTIONS = [
  `${QUOTATION_LABELS.customPricing} — ${QUOTATION_LABELS.requestQuote}`,
  `Under ${formatINR(100000)}`,
  formatINRRange(100000, 350000),
  formatINRRange(350000, 1000000),
  `Above ${formatINR(1000000)}`,
] as const;

const TIMELINE_OPTIONS = [
  'Flexible / Exploratory',
  '4 – 8 Weeks',
  '2 – 4 Months',
  'Ongoing Partnership',
] as const;

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          action?: string;
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
          theme?: 'light' | 'dark' | 'auto';
        }
      ) => string;
      reset: (widgetId?: string) => void;
      remove: (widgetId?: string) => void;
    };
  }
}

function normalizePreselectedServiceSlug(raw?: string): string[] {
  if (!raw) return [];
  const trimmed = raw.trim().toLowerCase();
  const matched = SERVICES_DATA.find(
    (item) => item.slug.toLowerCase() === trimmed || item.name.toLowerCase() === trimmed
  );
  return matched ? [matched.slug] : [];
}

function getServiceNames(slugs: string[]): string[] {
  return slugs.map(
    (slug) => SERVICES_DATA.find((item) => item.slug === slug)?.name ?? slug
  );
}

const INITIAL_PAYLOAD: EnquiryPayload = {
  fullName: '',
  email: '',
  phone: '',
  companyName: '',
  services: [],
  projectDescription: '',
  budgetRange: BUDGET_OPTIONS[0],
  timeline: TIMELINE_OPTIONS[0],
  consent: false,
  enquiryNoticeAcknowledged: false,
  processingConsent: false,
  marketingConsent: false,
};

type Errors = Partial<Record<keyof EnquiryPayload, string>>;

export function MultiStepEnquiryForm({
  preselectedService,
  entryPoint = 'start_project',
}: {
  preselectedService?: string;
  entryPoint?: 'start_project' | 'contact_page';
}) {
  const { showToast } = useToast();
  const remoteEnabled = suvraApi.isRemoteApiEnabled();
  const turnstileSiteKey = remoteEnabled ? suvraApi.getTurnstileSiteKey() : '';
  const privacyNoticeVersion = suvraApi.getPrivacyNoticeVersion();

  const [step, setStep] = useState(1);
  const [payload, setPayload] = useState<EnquiryPayload>(() => ({
    ...INITIAL_PAYLOAD,
    sourceChannel: entryPoint,
    privacyNoticeVersion,
    services: normalizePreselectedServiceSlug(preselectedService),
  }));
  const [idempotencyKey, setIdempotencyKey] = useState<string>(() => crypto.randomUUID());
  const [errors, setErrors] = useState<Errors>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submissionResult, setSubmissionResult] = useState<EnquirySubmissionResponse | null>(null);
  const [copiedRef, setCopiedRef] = useState(false);

  const turnstileContainerRef = useRef<HTMLDivElement | null>(null);
  const turnstileWidgetIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!remoteEnabled || !turnstileSiteKey || step !== 4) {
      return;
    }

    let cancelled = false;
    const expectedAction = entryPoint === 'contact_page' ? 'contact_submit' : 'enquiry_submit';

    const mountWidget = () => {
      if (cancelled || !turnstileContainerRef.current || !window.turnstile) {
        return;
      }
      if (turnstileWidgetIdRef.current) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {
          // Ignore unmount cleanup failure
        }
        turnstileWidgetIdRef.current = null;
      }
      turnstileWidgetIdRef.current = window.turnstile.render(turnstileContainerRef.current, {
        sitekey: turnstileSiteKey,
        action: expectedAction,
        theme: document.documentElement.classList.contains('dark') ? 'dark' : 'light',
        callback: (token: string) => {
          setPayload((prev) => ({ ...prev, turnstileToken: token }));
          setErrors((prev) => ({ ...prev, turnstileToken: undefined }));
        },
        'expired-callback': () => {
          setPayload((prev) => ({ ...prev, turnstileToken: undefined }));
        },
        'error-callback': () => {
          setPayload((prev) => ({ ...prev, turnstileToken: undefined }));
        },
      });
    };

    if (window.turnstile) {
      mountWidget();
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>(
        'script[data-suvra-turnstile="true"]'
      );
      if (existingScript) {
        existingScript.addEventListener('load', mountWidget, { once: true });
      } else {
        const script = document.createElement('script');
        script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
        script.async = true;
        script.defer = true;
        script.dataset.suvraTurnstile = 'true';
        script.addEventListener('load', mountWidget, { once: true });
        document.head.appendChild(script);
      }
    }

    return () => {
      cancelled = true;
      if (turnstileWidgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(turnstileWidgetIdRef.current);
        } catch {
          // Ignore cleanup errors
        }
        turnstileWidgetIdRef.current = null;
      }
    };
  }, [remoteEnabled, turnstileSiteKey, step, entryPoint]);

  const toggleService = (serviceSlug: string) => {
    setPayload((prev) => {
      const exists = prev.services.includes(serviceSlug);
      return {
        ...prev,
        services: exists
          ? prev.services.filter((s) => s !== serviceSlug)
          : [...prev.services, serviceSlug],
      };
    });
    setErrors((prev) => ({ ...prev, services: undefined }));
  };

  const validateStep = (targetStep: number): boolean => {
    const nextErrors: Errors = {};
    if (targetStep === 1 && entryPoint === 'start_project' && payload.services.length === 0) {
      nextErrors.services = 'Select at least one service area to continue.';
    }
    if (
      targetStep === 2 &&
      payload.projectDescription.trim().length > 0 &&
      payload.projectDescription.trim().length < 15
    ) {
      nextErrors.projectDescription =
        'If sharing project details, include at least 15 characters—or leave blank to discuss during discovery.';
    }
    if (targetStep === 4) {
      if (payload.fullName.trim().length < 2) {
        nextErrors.fullName = 'Enter your full name.';
      }
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email.trim())) {
        nextErrors.email = 'Enter a valid email address.';
      }
      if (
        payload.phone.trim().length > 0 &&
        payload.phone.trim().replace(/\D/g, '').length < 7
      ) {
        nextErrors.phone = 'Enter a valid phone or WhatsApp number (at least 7 digits), or leave blank.';
      }
      if (remoteEnabled) {
        if (!payload.enquiryNoticeAcknowledged || !payload.processingConsent) {
          nextErrors.processingConsent =
            'Acknowledge the privacy notice and confirm processing consent to submit.';
        }
        if (turnstileSiteKey && !payload.turnstileToken) {
          nextErrors.turnstileToken = 'Complete human verification before submitting.';
        }
      } else if (!payload.consent) {
        nextErrors.consent = 'Confirm consent to prepare this enquiry draft.';
      }
    }

    setErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const handleNext = () => {
    if (validateStep(step)) {
      setStep((s) => Math.min(4, s + 1));
    }
  };

  const applyServerFieldErrors = (fieldErrors: Record<string, string[]>) => {
    const mapped: Errors = {};
    let jumpStep: number | null = null;

    for (const [key, messages] of Object.entries(fieldErrors)) {
      const msg = messages[0];
      if (!msg) continue;
      if (key === 'services') {
        mapped.services = msg;
        jumpStep = jumpStep ?? 1;
      } else if (key === 'projectDescription') {
        mapped.projectDescription = msg;
        jumpStep = jumpStep ?? 2;
      } else if (key === 'budgetRange' || key === 'timeline') {
        mapped[key] = msg;
        jumpStep = jumpStep ?? 3;
      } else if (
        key === 'fullName' ||
        key === 'email' ||
        key === 'phone' ||
        key === 'companyName' ||
        key === 'processingConsent' ||
        key === 'enquiryNoticeAcknowledged' ||
        key === 'turnstileToken'
      ) {
        const targetKey = key === 'enquiryNoticeAcknowledged' ? 'processingConsent' : key;
        mapped[targetKey] = msg;
      }
    }

    if (Object.keys(mapped).length > 0) {
      setErrors((prev) => ({ ...prev, ...mapped }));
    }
    if (jumpStep !== null) {
      setStep(jumpStep);
    }
  };

  const handleSubmit = async () => {
    if (submitting || !validateStep(4)) return;
    setSubmitting(true);
    setSubmitError(null);

    try {
      const result = await suvraApi.submitEnquiry(
        {
          ...payload,
          sourceChannel: entryPoint,
          privacyNoticeVersion,
        },
        {
          endpoint: entryPoint === 'contact_page' ? 'contact' : 'enquiries',
          idempotencyKey,
        }
      );

      if (!result.ok) {
        if (result.fieldErrors) {
          applyServerFieldErrors(result.fieldErrors);
        }
        const retryMsg =
          result.retryAfterSeconds !== undefined
            ? `${result.message} (Retry available in about ${result.retryAfterSeconds}s.)`
            : result.message || 'Submission could not be completed.';
        setSubmitError(retryMsg);

        if (turnstileWidgetIdRef.current && window.turnstile) {
          try {
            window.turnstile.reset(turnstileWidgetIdRef.current);
            setPayload((prev) => ({ ...prev, turnstileToken: undefined }));
          } catch {
            // Ignore reset failures
          }
        }
        return;
      }

      setSubmissionResult(result.data);
      if (result.data.mode === 'submitted') {
        showToast('Enquiry submitted', `Reference ${result.data.referenceCode}`, 'success');
      } else {
        showToast('Project enquiry brief prepared', `Reference ${result.data.referenceCode}`, 'success');
      }
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unexpected submission error.');
    } finally {
      setSubmitting(false);
    }
  };

  const selectedServiceNames = getServiceNames(payload.services);

  const buildMessageBody = () =>
    [
      'Suvra Technologies — Project Enquiry',
      ...(submissionResult?.mode === 'submitted'
        ? [`Reference: ${submissionResult.referenceCode}`]
        : []),
      `Name: ${payload.fullName}`,
      `Email: ${payload.email}`,
      `Phone: ${payload.phone.trim() || 'Not provided'}`,
      `Company: ${payload.companyName.trim() || 'Not specified'}`,
      `Selected Services: ${
        selectedServiceNames.length > 0 ? selectedServiceNames.join(', ') : 'General Enquiry'
      }`,
      `Estimated Budget: ${payload.budgetRange}`,
      `Estimated Timeline: ${payload.timeline}`,
      '',
      'Project Requirements:',
      payload.projectDescription.trim() || 'Not provided — discuss during initial discovery.',
    ].join('\n');

  const mailtoHref = `mailto:${SITE_CONFIG.email}?subject=${encodeURIComponent(
    `Project Enquiry — ${payload.companyName || payload.fullName}`
  )}&body=${encodeURIComponent(buildMessageBody())}`;

  const whatsappHref = `${SITE_CONFIG.whatsappHref}?text=${encodeURIComponent(buildMessageBody())}`;

  const handleCopyReference = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedRef(true);
      globalThis.setTimeout(() => setCopiedRef(false), 2000);
    } catch {
      setCopiedRef(false);
    }
  };

  const handleReset = () => {
    setSubmissionResult(null);
    setSubmitError(null);
    setErrors({});
    setCopiedRef(false);
    setIdempotencyKey(crypto.randomUUID());
    setPayload({
      ...INITIAL_PAYLOAD,
      sourceChannel: entryPoint,
      privacyNoticeVersion,
    });
    setStep(1);
  };

  if (submitting) {
    return (
      <div className="min-h-[580px] flex items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 sm:p-8">
        <LoadingState
          label={
            remoteEnabled
              ? 'Submitting enquiry securely...'
              : 'Validating enquiry payload and preparing brief...'
          }
        />
      </div>
    );
  }

  if (submissionResult) {
    const isSubmitted = submissionResult.mode === 'submitted';
    return (
      <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 sm:p-8 space-y-6">
        <div className="flex items-start gap-3">
          <div className="w-9 h-9 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
            <Check className="w-5 h-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-mono text-xs text-[#2563EB] dark:text-[#06B6D4]">
                {isSubmitted
                  ? `Enquiry Submitted · Status: Received (${submissionResult.status ?? 'new'})`
                  : 'Preview Mode · Validated Brief'}{' '}
                · {submissionResult.referenceCode}
              </p>
              {isSubmitted && (
                <button
                  type="button"
                  onClick={() => handleCopyReference(submissionResult.referenceCode)}
                  className="inline-flex items-center gap-1 px-2 py-0.5 text-xs font-medium rounded border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <Copy className="w-3 h-3" aria-hidden="true" />
                  <span>{copiedRef ? 'Copied' : 'Copy Reference'}</span>
                </button>
              )}
            </div>
            <h3 className="mt-1 font-display text-xl font-semibold text-[var(--text-primary)]">
              {isSubmitted ? 'Enquiry successfully submitted' : 'Your enquiry draft is ready to send'}
            </h3>
            <p className="mt-2 text-sm text-[var(--text-secondary)] leading-relaxed">
              {submissionResult.notice}
            </p>
            {isSubmitted && (
              <p className="mt-2 text-xs text-[var(--text-muted)] leading-relaxed">
                Next step: Our engineering leadership reviews submitted scope notes before proposing architecture options and formal INR quotations. Keep your reference number ({submissionResult.referenceCode}) for follow-up correspondence.
              </p>
            )}
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-2 gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-5 text-sm">
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Contact</dt>
            <dd className="mt-1 font-medium text-[var(--text-primary)]">
              {payload.fullName} · {payload.email}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Phone &amp; Company</dt>
            <dd className="mt-1 font-medium text-[var(--text-primary)]">
              {payload.phone.trim() || 'Phone omitted'}
              {payload.companyName.trim() ? ` · ${payload.companyName.trim()}` : ''}
            </dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs text-[var(--text-muted)]">Selected Services</dt>
            <dd className="mt-1 text-[var(--text-primary)]">
              {selectedServiceNames.length > 0
                ? selectedServiceNames.join(', ')
                : 'General Enquiry'}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Budget Range</dt>
            <dd className="mt-1 text-[var(--text-primary)]">{payload.budgetRange}</dd>
          </div>
          <div>
            <dt className="text-xs text-[var(--text-muted)]">Timeline</dt>
            <dd className="mt-1 text-[var(--text-primary)]">{payload.timeline}</dd>
          </div>
        </dl>

        <div className="flex flex-wrap items-center gap-3">
          <a
            href={mailtoHref}
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap"
          >
            <Mail className="w-4 h-4" aria-hidden="true" />
            <span>Open Email Draft</span>
          </a>

          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-[var(--text-primary)] border border-[var(--border-strong)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] rounded-lg transition-colors whitespace-nowrap"
          >
            <MessageSquare className="w-4 h-4 text-[#06B6D4]" aria-hidden="true" />
            <span>Send via WhatsApp</span>
          </a>

          <button
            type="button"
            onClick={handleReset}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <RotateCcw className="w-4 h-4" aria-hidden="true" />
            <span>Start New Enquiry</span>
          </button>
        </div>
      </div>
    );
  }

  const inputClass =
    'w-full px-3.5 py-2.5 text-sm rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none focus:border-[#2563EB] focus:ring-1 focus:ring-[#2563EB]';

  return (
    <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6 sm:p-8">
      <div className="mb-8">
        <div className="flex items-center justify-between gap-2 mb-3">
          <span className="font-mono text-xs text-[#2563EB] dark:text-[#06B6D4]">
            Step {step} of {STEPS.length} — {STEPS[step - 1].title}
          </span>
          <span className="font-mono text-xs text-[var(--text-muted)]">
            {remoteEnabled ? 'Local Backend Testing Mode' : 'Frontend Preview Mode'}
          </span>
        </div>
        <div
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={STEPS.length}
          aria-valuenow={step}
          aria-label="Form progress"
          className="grid grid-cols-4 gap-2"
        >
          {STEPS.map((item) => (
            <div
              key={item.id}
              className={`h-1.5 rounded-full transition-colors ${
                item.id <= step ? 'bg-[#2563EB]' : 'bg-[var(--border-subtle)]'
              }`}
            />
          ))}
        </div>
      </div>

      {submitError && (
        <div className="mb-6">
          <ErrorState
            title={remoteEnabled ? 'Submission Notice' : 'Preview Delivery Error'}
            description={submitError}
            onRetry={handleSubmit}
          />
        </div>
      )}

      {step === 1 && (
        <div className="space-y-4">
          <div>
            <h2 className="font-display text-xl font-semibold text-[var(--text-primary)]">
              Select the services you need
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {entryPoint === 'contact_page'
                ? 'Choose relevant capabilities below, or click Continue to submit a general enquiry.'
                : 'Choose one or more capabilities relevant to your project scope.'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {SERVICES_DATA.map((service) => {
              const checked = payload.services.includes(service.slug);
              return (
                <button
                  key={service.slug}
                  type="button"
                  onClick={() => toggleService(service.slug)}
                  aria-pressed={checked}
                  className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#2563EB] ${
                    checked
                      ? 'border-[#2563EB] bg-[#2563EB]/8 text-[var(--text-primary)]'
                      : 'border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)] hover:border-[var(--border-strong)]'
                  }`}
                >
                  <span className="text-xs sm:text-sm font-medium">{service.name}</span>
                  <span
                    className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                      checked
                        ? 'bg-[#2563EB] border-[#2563EB] text-white'
                        : 'border-[var(--border-strong)]'
                    }`}
                  >
                    {checked && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                  </span>
                </button>
              );
            })}
          </div>
          {errors.services && (
            <p role="alert" className="text-xs text-red-700 dark:text-red-400">
              {errors.services}
            </p>
          )}
        </div>
      )}

      {step === 2 && (
        <div className="space-y-4">
          <div>
            <h2 className="font-display text-xl font-semibold text-[var(--text-primary)]">
              Describe your project requirements
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Share your goals, target users, existing tools, or technical constraints.
            </p>
          </div>

          <FormField
            id="enquiry-description"
            label="Project Details"
            error={errors.projectDescription}
            hint="Optional — outline your goals or constraints (at least 15 characters if entered). Do not share passwords, payment credentials, government IDs, or sensitive personal data."
          >
            <textarea
              id="enquiry-description"
              rows={6}
              value={payload.projectDescription}
              aria-invalid={Boolean(errors.projectDescription)}
              aria-describedby={
                errors.projectDescription
                  ? 'enquiry-description-error'
                  : 'enquiry-description-hint'
              }
              onChange={(e) => {
                setPayload({ ...payload, projectDescription: e.target.value });
                setErrors({ ...errors, projectDescription: undefined });
              }}
              placeholder="Outline what you want to build, integrate, or modernize (optional)..."
              className={inputClass}
            />
          </FormField>
        </div>
      )}

      {step === 3 && (
        <div className="space-y-6">
          <div>
            <h2 className="font-display text-xl font-semibold text-[var(--text-primary)]">
              Estimated budget &amp; timeline
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              Both selections are optional and help us prepare realistic architectural options.
            </p>
          </div>

          <FormField id="enquiry-budget" label="Estimated Budget Range" error={errors.budgetRange}>
            <select
              id="enquiry-budget"
              value={payload.budgetRange}
              onChange={(e) => setPayload({ ...payload, budgetRange: e.target.value })}
              className={inputClass}
            >
              {BUDGET_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </FormField>

          <FormField id="enquiry-timeline" label="Estimated Timeline" error={errors.timeline}>
            <select
              id="enquiry-timeline"
              value={payload.timeline}
              onChange={(e) => setPayload({ ...payload, timeline: e.target.value })}
              className={inputClass}
            >
              {TIMELINE_OPTIONS.map((opt) => (
                <option key={opt} value={opt}>
                  {opt}
                </option>
              ))}
            </select>
          </FormField>
        </div>
      )}

      {step === 4 && (
        <div className="space-y-5">
          <div>
            <h2 className="font-display text-xl font-semibold text-[var(--text-primary)]">
              Contact details &amp; review
            </h2>
            <p className="mt-1 text-sm text-[var(--text-secondary)]">
              {remoteEnabled
                ? 'Review your project details below. Form inputs stay strictly in component memory until submitted and are never written to browser storage.'
                : 'Personal details remain strictly in memory for preview drafting and are not stored in browser local storage.'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <FormField id="enquiry-name" label="Full Name" required error={errors.fullName}>
              <input
                id="enquiry-name"
                type="text"
                autoComplete="name"
                value={payload.fullName}
                aria-invalid={Boolean(errors.fullName)}
                aria-describedby={errors.fullName ? 'enquiry-name-error' : undefined}
                onChange={(e) => {
                  setPayload({ ...payload, fullName: e.target.value });
                  setErrors({ ...errors, fullName: undefined });
                }}
                placeholder="Your full name"
                className={inputClass}
              />
            </FormField>

            <FormField id="enquiry-email" label="Email Address" required error={errors.email}>
              <input
                id="enquiry-email"
                type="email"
                autoComplete="email"
                value={payload.email}
                aria-invalid={Boolean(errors.email)}
                aria-describedby={errors.email ? 'enquiry-email-error' : undefined}
                onChange={(e) => {
                  setPayload({ ...payload, email: e.target.value });
                  setErrors({ ...errors, email: undefined });
                }}
                placeholder="you@company.com"
                className={inputClass}
              />
            </FormField>

            <FormField id="enquiry-phone" label="Phone / WhatsApp" error={errors.phone}>
              <input
                id="enquiry-phone"
                type="tel"
                autoComplete="tel"
                value={payload.phone}
                aria-invalid={Boolean(errors.phone)}
                aria-describedby={errors.phone ? 'enquiry-phone-error' : undefined}
                onChange={(e) => {
                  setPayload({ ...payload, phone: e.target.value });
                  setErrors({ ...errors, phone: undefined });
                }}
                placeholder="+91 98765 43210 (optional)"
                className={inputClass}
              />
            </FormField>

            <FormField id="enquiry-company" label="Company Name" error={errors.companyName}>
              <input
                id="enquiry-company"
                type="text"
                autoComplete="organization"
                value={payload.companyName}
                onChange={(e) => setPayload({ ...payload, companyName: e.target.value })}
                placeholder="Organization or startup name"
                className={inputClass}
              />
            </FormField>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-elevated)] p-4 text-xs text-[var(--text-secondary)] space-y-1">
            <p className="font-medium text-[var(--text-primary)]">
              Selected Services ({selectedServiceNames.length}):{' '}
              {selectedServiceNames.length > 0
                ? selectedServiceNames.join(', ')
                : 'General Enquiry'}
            </p>
            <p>
              Budget: {payload.budgetRange} · Timeline: {payload.timeline}
            </p>
          </div>

          {remoteEnabled ? (
            <div className="space-y-4">
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4 text-xs text-[var(--text-secondary)] space-y-2 leading-relaxed">
                <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                  <ShieldCheck className="w-4 h-4 text-[#2563EB] dark:text-[#06B6D4]" aria-hidden="true" />
                  <span>
                    {privacyNoticeVersion
                      ? `Enquiry Privacy Notice (${privacyNoticeVersion})`
                      : 'Enquiry Privacy Notice'}
                  </span>
                </div>
                <p>
                  Suvra Technologies (Ramdyalu, Muzaffarpur, Bihar, India) collects your contact and project details solely to review your enquiry, evaluate technical feasibility, and respond to your request.
                </p>
                <p>
                  Entries are processed through Cloudflare Workers and Cloudflare D1 storage (and Cloudflare Turnstile human verification when enabled). Please do not include passwords, payment credentials, government IDs, or unnecessary sensitive data. For privacy requests, contact{' '}
                  <a
                    href={`mailto:${SITE_CONFIG.email}`}
                    className="underline text-[#2563EB] dark:text-[#06B6D4]"
                  >
                    {SITE_CONFIG.email}
                  </a>{' '}
                  or read our{' '}
                  <Link
                    to="/privacy-policy"
                    className="underline text-[#2563EB] dark:text-[#06B6D4]"
                  >
                    Privacy Policy
                  </Link>
                  .
                </p>
              </div>

              <div>
                <label className="flex items-start gap-3 text-xs sm:text-sm text-[var(--text-secondary)] cursor-pointer">
                  <input
                    id="enquiry-processing-consent"
                    type="checkbox"
                    checked={Boolean(payload.enquiryNoticeAcknowledged && payload.processingConsent)}
                    aria-invalid={Boolean(errors.processingConsent)}
                    aria-describedby={
                      errors.processingConsent ? 'enquiry-consent-error' : undefined
                    }
                    onChange={(e) => {
                      const checked = e.target.checked;
                      setPayload({
                        ...payload,
                        consent: checked,
                        enquiryNoticeAcknowledged: checked,
                        processingConsent: checked,
                      });
                      setErrors({ ...errors, processingConsent: undefined, consent: undefined });
                    }}
                    className="mt-1 h-4 w-4 rounded border-[var(--border-strong)] text-[#2563EB] focus:ring-[#2563EB]"
                  />
                  <span>
                    I acknowledge the Privacy Notice above and explicitly consent to Suvra Technologies processing my submitted enquiry information to review and respond to this request.
                  </span>
                </label>
                {errors.processingConsent && (
                  <p
                    id="enquiry-consent-error"
                    role="alert"
                    className="mt-1.5 text-xs text-red-700 dark:text-red-400"
                  >
                    {errors.processingConsent}
                  </p>
                )}
              </div>

              <div>
                <label className="flex items-start gap-3 text-xs sm:text-sm text-[var(--text-secondary)] cursor-pointer">
                  <input
                    id="enquiry-marketing-consent"
                    type="checkbox"
                    checked={Boolean(payload.marketingConsent)}
                    onChange={(e) =>
                      setPayload({ ...payload, marketingConsent: e.target.checked })
                    }
                    className="mt-1 h-4 w-4 rounded border-[var(--border-strong)] text-[#2563EB] focus:ring-[#2563EB]"
                  />
                  <span>
                    Optional: Send occasional Suvra Technologies product or engineering updates (unchecked by default).
                  </span>
                </label>
              </div>

              {turnstileSiteKey && (
                <div>
                  <div ref={turnstileContainerRef} className="min-h-[65px]" />
                  {errors.turnstileToken && (
                    <p role="alert" className="mt-1.5 text-xs text-red-700 dark:text-red-400">
                      {errors.turnstileToken}
                    </p>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div>
              <label className="flex items-start gap-3 text-xs sm:text-sm text-[var(--text-secondary)] cursor-pointer">
                <input
                  type="checkbox"
                  checked={payload.consent}
                  aria-invalid={Boolean(errors.consent)}
                  aria-describedby={errors.consent ? 'enquiry-consent-error' : undefined}
                  onChange={(e) => {
                    setPayload({ ...payload, consent: e.target.checked });
                    setErrors({ ...errors, consent: undefined });
                  }}
                  className="mt-1 h-4 w-4 rounded border-[var(--border-strong)] text-[#2563EB] focus:ring-[#2563EB]"
                />
                <span>
                  I understand this frontend preview prepares a local enquiry draft for email or WhatsApp handoff rather than transmitting data to a remote server yet.
                </span>
              </label>
              {errors.consent && (
                <p
                  id="enquiry-consent-error"
                  role="alert"
                  className="mt-1.5 text-xs text-red-700 dark:text-red-400"
                >
                  {errors.consent}
                </p>
              )}
            </div>
          )}
        </div>
      )}

      <div className="mt-8 pt-5 border-t border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-3">
        {step > 1 ? (
          <button
            type="button"
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-[var(--text-primary)] border border-[var(--border-strong)] rounded-lg hover:bg-[var(--bg-elevated)] transition-colors"
          >
            <ArrowLeft className="w-4 h-4" aria-hidden="true" />
            <span>Back</span>
          </button>
        ) : (
          <span className="text-xs text-[var(--text-muted)]">
            Direct WhatsApp: {SITE_CONFIG.phoneDisplay}
          </span>
        )}

        <div className="flex flex-wrap items-center gap-2.5">
          {step < 4 ? (
            <button
              type="button"
              onClick={handleNext}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] rounded-lg transition-colors whitespace-nowrap"
            >
              <span>Continue</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={handleSubmit}
              className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-[#2563EB] hover:bg-[#1D4ED8] disabled:opacity-60 rounded-lg transition-colors whitespace-nowrap"
            >
              <span>{remoteEnabled ? 'Submit Enquiry' : 'Prepare Enquiry Draft'}</span>
              <ArrowRight className="w-4 h-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
