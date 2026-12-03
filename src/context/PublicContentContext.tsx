import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  resolvePublicServicePricing,
  resolveServiceDeliverables,
} from '../config/pricing';
import { BLOG_ARTICLES, CONCEPT_PROJECTS } from '../data/company';
import { suvraApi } from '../services/apiClient';
import type {
  AuthoritativeContentStatus,
  PublicArticleSummary,
  PublicCaseStudySummary,
} from '../types/cms';
import type { PublicPricingApiItem, ServicePublicPricing } from '../types/pricing';

interface PublicListSlice<T> {
  status: Exclude<AuthoritativeContentStatus, 'not_found'>;
  items: T[];
  errorMessage?: string;
}

interface PublicContentContextValue {
  pricingStatus: Exclude<AuthoritativeContentStatus, 'not_found'>;
  pricingPublicationEnabled: boolean;
  pricingByService: Readonly<Record<string, PublicPricingApiItem>>;
  isCmsEnabled: boolean;
  isPricingEnabled: boolean;
  articlesState: PublicListSlice<PublicArticleSummary>;
  caseStudiesState: PublicListSlice<PublicCaseStudySummary>;
  ensureArticlesLoaded: () => void;
  retryArticles: () => void;
  ensureCaseStudiesLoaded: () => void;
  retryCaseStudies: () => void;
}

const STATIC_ARTICLE_SUMMARIES: PublicArticleSummary[] = BLOG_ARTICLES.map((a) => ({
  slug: a.slug,
  title: a.title,
  category: a.category,
  readTime: a.readTime,
  summary: a.summary,
  sectionsPreview: a.sections.map((s) => s.heading),
  publishedAt: null,
  updatedAt: '',
}));

const STATIC_CASE_STUDY_SUMMARIES: PublicCaseStudySummary[] = CONCEPT_PROJECTS.map((p) => ({
  slug: p.slug,
  title: p.title,
  category: p.category,
  projectClassification:
    p.label === 'Architecture Blueprint' ? 'architecture_blueprint' : 'concept_demonstration',
  label: p.label,
  isConcept: true,
  summary: p.summary,
  stack: p.stack,
  publishedAt: null,
  updatedAt: '',
}));

const PublicContentContext = createContext<PublicContentContextValue | null>(null);

export function PublicContentProvider({ children }: { children: ReactNode }) {
  const isPricingEnabled = suvraApi.isPricingApiEnabled();
  const isCmsEnabled = suvraApi.isCmsApiEnabled();

  const [pricingStatus, setPricingStatus] = useState<
    Exclude<AuthoritativeContentStatus, 'not_found'>
  >(isPricingEnabled ? 'loading' : 'disabled');
  const [pricingPublicationEnabled, setPricingPublicationEnabled] = useState(false);
  const [pricingByService, setPricingByService] = useState<
    Record<string, PublicPricingApiItem>
  >({});

  const [articlesState, setArticlesState] = useState<PublicListSlice<PublicArticleSummary>>(() =>
    isCmsEnabled
      ? { status: 'loading', items: [] }
      : { status: 'disabled', items: STATIC_ARTICLE_SUMMARIES }
  );

  const [caseStudiesState, setCaseStudiesState] = useState<
    PublicListSlice<PublicCaseStudySummary>
  >(() =>
    isCmsEnabled
      ? { status: 'loading', items: [] }
      : { status: 'disabled', items: STATIC_CASE_STUDY_SUMMARIES }
  );

  const articlesRequestedRef = useRef(false);
  const caseStudiesRequestedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!isPricingEnabled) {
      return;
    }

    let cancelled = false;
    setPricingStatus('loading');

    void suvraApi.fetchPublicPricing().then((res) => {
      if (cancelled || !mountedRef.current) return;
      if (!res.ok) {
        setPricingPublicationEnabled(false);
        setPricingByService({});
        setPricingStatus('error');
        return;
      }

      const map: Record<string, PublicPricingApiItem> = {};
      if (res.data.publicationEnabled) {
        for (const item of res.data.services) {
          map[item.serviceId] = item;
        }
      }
      setPricingPublicationEnabled(res.data.publicationEnabled);
      setPricingByService(map);
      setPricingStatus('ready');
    });

    return () => {
      cancelled = true;
    };
  }, [isPricingEnabled]);

  const loadArticles = useCallback(async () => {
    if (!isCmsEnabled) return;
    setArticlesState((prev) => ({ ...prev, status: 'loading', errorMessage: undefined }));

    const res = await suvraApi.fetchPublicArticles();
    if (!mountedRef.current) return;

    if (!res.ok) {
      setArticlesState({
        status: 'error',
        items: [],
        errorMessage: res.message || 'Unable to load published articles.',
      });
      return;
    }

    setArticlesState({
      status: 'ready',
      items: res.data.items,
    });
  }, [isCmsEnabled]);

  const loadCaseStudies = useCallback(async () => {
    if (!isCmsEnabled) return;
    setCaseStudiesState((prev) => ({ ...prev, status: 'loading', errorMessage: undefined }));

    const res = await suvraApi.fetchPublicCaseStudies();
    if (!mountedRef.current) return;

    if (!res.ok) {
      setCaseStudiesState({
        status: 'error',
        items: [],
        errorMessage: res.message || 'Unable to load published case studies.',
      });
      return;
    }

    setCaseStudiesState({
      status: 'ready',
      items: res.data.items,
    });
  }, [isCmsEnabled]);

  const ensureArticlesLoaded = useCallback(() => {
    if (!isCmsEnabled || articlesRequestedRef.current) return;
    articlesRequestedRef.current = true;
    void loadArticles();
  }, [isCmsEnabled, loadArticles]);

  const retryArticles = useCallback(() => {
    if (!isCmsEnabled) return;
    articlesRequestedRef.current = true;
    void loadArticles();
  }, [isCmsEnabled, loadArticles]);

  const ensureCaseStudiesLoaded = useCallback(() => {
    if (!isCmsEnabled || caseStudiesRequestedRef.current) return;
    caseStudiesRequestedRef.current = true;
    void loadCaseStudies();
  }, [isCmsEnabled, loadCaseStudies]);

  const retryCaseStudies = useCallback(() => {
    if (!isCmsEnabled) return;
    caseStudiesRequestedRef.current = true;
    void loadCaseStudies();
  }, [isCmsEnabled, loadCaseStudies]);

  const value = useMemo<PublicContentContextValue>(
    () => ({
      pricingStatus,
      pricingPublicationEnabled,
      pricingByService,
      isCmsEnabled,
      isPricingEnabled,
      articlesState,
      caseStudiesState,
      ensureArticlesLoaded,
      retryArticles,
      ensureCaseStudiesLoaded,
      retryCaseStudies,
    }),
    [
      pricingStatus,
      pricingPublicationEnabled,
      pricingByService,
      isCmsEnabled,
      isPricingEnabled,
      articlesState,
      caseStudiesState,
      ensureArticlesLoaded,
      retryArticles,
      ensureCaseStudiesLoaded,
      retryCaseStudies,
    ]
  );

  return <PublicContentContext.Provider value={value}>{children}</PublicContentContext.Provider>;
}

export function usePublicServicePricing(serviceId: string): {
  pricing: ServicePublicPricing;
  deliverables: string[];
  isLoading: boolean;
} {
  const ctx = useContext(PublicContentContext);
  const dynamicItem =
    ctx && ctx.pricingStatus === 'ready' && ctx.pricingPublicationEnabled
      ? ctx.pricingByService[serviceId] ?? null
      : null;

  return useMemo(
    () => ({
      pricing: resolvePublicServicePricing(serviceId, dynamicItem),
      deliverables: resolveServiceDeliverables(serviceId, dynamicItem),
      isLoading: ctx?.pricingStatus === 'loading',
    }),
    [serviceId, dynamicItem, ctx?.pricingStatus]
  );
}

export function usePublicArticles() {
  const ctx = useContext(PublicContentContext);

  useEffect(() => {
    ctx?.ensureArticlesLoaded();
  }, [ctx]);

  if (!ctx) {
    return {
      status: 'disabled' as const,
      items: STATIC_ARTICLE_SUMMARIES,
      errorMessage: undefined,
      isCmsEnabled: false,
      retry: () => {},
    };
  }

  return {
    status: ctx.articlesState.status,
    items: ctx.articlesState.items,
    errorMessage: ctx.articlesState.errorMessage,
    isCmsEnabled: ctx.isCmsEnabled,
    retry: ctx.retryArticles,
  };
}

export function usePublicCaseStudies() {
  const ctx = useContext(PublicContentContext);

  useEffect(() => {
    ctx?.ensureCaseStudiesLoaded();
  }, [ctx]);

  if (!ctx) {
    return {
      status: 'disabled' as const,
      items: STATIC_CASE_STUDY_SUMMARIES,
      errorMessage: undefined,
      isCmsEnabled: false,
      retry: () => {},
    };
  }

  return {
    status: ctx.caseStudiesState.status,
    items: ctx.caseStudiesState.items,
    errorMessage: ctx.caseStudiesState.errorMessage,
    isCmsEnabled: ctx.isCmsEnabled,
    retry: ctx.retryCaseStudies,
  };
}
