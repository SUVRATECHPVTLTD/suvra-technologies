import type { AdminActor, ApiResponse, SecurityContextData } from '../types/admin';

export interface AuthSessionError {
  code: string;
  message: string;
  status: number;
}

export interface SessionSnapshot {
  actor: AdminActor | null;
  securityContext: SecurityContextData | null;
  loading: boolean;
  authError: AuthSessionError | null;
  sessionGeneration: number;
}

export type RefreshReason = 'init' | 'manual' | 'role_switch' | 'revalidate';

export interface SessionLifecycleDeps {
  fetchMe: (signal: AbortSignal) => Promise<ApiResponse<AdminActor>>;
  fetchSecurityContext: (signal: AbortSignal) => Promise<ApiResponse<SecurityContextData>>;
  abortRequests: (reason: string, nextGeneration?: number) => AbortController;
  clearLocalDevIdentity: () => void;
  now?: () => number;
  revalidateCooldownMs?: number;
  onStateChange?: (snapshot: SessionSnapshot) => void;
}

export const DEFAULT_REVALIDATE_COOLDOWN_MS = 30_000;

export function createSessionLifecycleManager(deps: SessionLifecycleDeps) {
  const nowFn = deps.now ?? (() => Date.now());
  const cooldownMs = deps.revalidateCooldownMs ?? DEFAULT_REVALIDATE_COOLDOWN_MS;

  let snapshot: SessionSnapshot = {
    actor: null,
    securityContext: null,
    loading: true,
    authError: null,
    sessionGeneration: 0,
  };

  let lastValidatedAt = 0;
  let activeRefreshPromise: Promise<void> | null = null;
  let activeRevalidateController: AbortController | null = null;

  const cancelRevalidation = (reason = 'SESSION_SUPERSEDED'): void => {
    if (activeRevalidateController) {
      activeRevalidateController.abort(reason);
      activeRevalidateController = null;
    }
  };

  const emit = (next: SessionSnapshot) => {
    snapshot = next;
    deps.onStateChange?.(snapshot);
  };

  const getSnapshot = (): SessionSnapshot => snapshot;

  const invalidateSession = (errorInfo: AuthSessionError): void => {
    cancelRevalidation(errorInfo.code);
    const nextGeneration = snapshot.sessionGeneration + 1;
    deps.abortRequests(errorInfo.code, nextGeneration);
    deps.clearLocalDevIdentity();
    lastValidatedAt = 0;
    activeRefreshPromise = null;
    emit({
      actor: null,
      securityContext: null,
      loading: false,
      authError: errorInfo,
      sessionGeneration: nextGeneration,
    });
  };

  const handleHttpError = (params: {
    status: number;
    code?: string;
    message?: string;
    source: 'me' | 'resource';
    generationAtRequest?: number;
  }): boolean => {
    if (
      params.generationAtRequest !== undefined &&
      params.generationAtRequest !== snapshot.sessionGeneration
    ) {
      return false;
    }

    if (params.status === 401) {
      invalidateSession({
        status: 401,
        code: params.code ?? 'SESSION_EXPIRED',
        message:
          params.message ??
          'Zero Trust authentication assertion missing or session expired.',
      });
      return true;
    }

    if (params.status === 403 && params.source === 'me') {
      invalidateSession({
        status: 403,
        code: params.code ?? 'FORBIDDEN',
        message:
          params.message ??
          'Administrative identity is inactive or lacks Zero Trust console permissions.',
      });
      return true;
    }

    // Resource-level 403 (e.g. Editor denied Owner-only action) does not wipe the session.
    return false;
  };

  const refreshSession = async (reason: RefreshReason = 'manual'): Promise<void> => {
    if (reason === 'revalidate') {
      if (!snapshot.actor) return;
      if (activeRefreshPromise) return activeRefreshPromise;
      if (lastValidatedAt > 0 && nowFn() - lastValidatedAt < cooldownMs) {
        return;
      }

      const revalController = new AbortController();
      activeRevalidateController = revalController;
      const generationAtStart = snapshot.sessionGeneration;

      const runRevalidate = async (): Promise<void> => {
        try {
          const meRes = await deps.fetchMe(revalController.signal);
          if (snapshot.sessionGeneration !== generationAtStart || revalController.signal.aborted) {
            return;
          }

          if (!meRes.ok || !meRes.data) {
            if (meRes.aborted) return;
            invalidateSession({
              status: meRes.status,
              code: meRes.error?.code ?? 'UNAUTHORIZED',
              message:
                meRes.error?.message ??
                'Authentication required. Ensure Cloudflare Access Zero Trust session is active.',
            });
            return;
          }

          let nextSecurityContext: SecurityContextData | null = snapshot.securityContext;
          if (meRes.data.permissions.includes('security:inspect')) {
            const ctxRes = await deps.fetchSecurityContext(revalController.signal);
            if (snapshot.sessionGeneration !== generationAtStart || revalController.signal.aborted) {
              return;
            }
            if (ctxRes.ok && ctxRes.data) {
              nextSecurityContext = ctxRes.data;
            } else if (ctxRes.status === 401) {
              invalidateSession({
                status: 401,
                code: ctxRes.error?.code ?? 'SESSION_EXPIRED',
                message:
                  ctxRes.error?.message ??
                  'Zero Trust authentication assertion missing or session expired.',
              });
              return;
            }
          } else {
            nextSecurityContext = null;
          }

          lastValidatedAt = nowFn();
          const actorUnchanged =
            snapshot.actor?.email === meRes.data.email &&
            snapshot.actor?.role === meRes.data.role &&
            snapshot.actor?.permissions.join(',') === meRes.data.permissions.join(',') &&
            snapshot.securityContext?.environment === nextSecurityContext?.environment &&
            snapshot.securityContext?.assistantAiEnabled === nextSecurityContext?.assistantAiEnabled;

          if (!actorUnchanged) {
            emit({
              actor: meRes.data,
              securityContext: nextSecurityContext,
              loading: false,
              authError: null,
              sessionGeneration: snapshot.sessionGeneration,
            });
          }
        } finally {
          if (activeRevalidateController === revalController) {
            activeRevalidateController = null;
          }
          if (activeRefreshPromise === attemptPromise) {
            activeRefreshPromise = null;
          }
        }
      };

      const attemptPromise = runRevalidate();
      activeRefreshPromise = attemptPromise;
      return attemptPromise;
    }

    if (reason === 'manual' && activeRefreshPromise) {
      return activeRefreshPromise;
    }

    cancelRevalidation(`REFRESH_${reason.toUpperCase()}`);

    // On role switch or fresh session initialization, supersede any prior in-flight checks.
    const nextGeneration = snapshot.sessionGeneration + 1;
    const controller =
      reason === 'role_switch' || reason === 'init'
        ? deps.abortRequests(`REFRESH_${reason.toUpperCase()}`, nextGeneration)
        : deps.abortRequests('REFRESH_ACTIVE', nextGeneration);

    emit({
      ...snapshot,
      ...(reason === 'role_switch' ? { actor: null, securityContext: null } : {}),
      loading: true,
      authError: null,
      sessionGeneration: nextGeneration,
    });

    const runAttempt = async (): Promise<void> => {
      try {
        const meRes = await deps.fetchMe(controller.signal);

        // Drop stale response if another generation superseded this attempt.
        if (snapshot.sessionGeneration !== nextGeneration || controller.signal.aborted) {
          return;
        }

        if (!meRes.ok || !meRes.data) {
          if (meRes.aborted) return;
          deps.abortRequests(meRes.error?.code ?? 'SESSION_LOAD_FAILED');
          if (meRes.status === 401 || meRes.status === 403) {
            deps.clearLocalDevIdentity();
          }
          lastValidatedAt = 0;
          emit({
            actor: null,
            securityContext: null,
            loading: false,
            authError: {
              status: meRes.status,
              code: meRes.error?.code ?? 'UNAUTHORIZED',
              message:
                meRes.error?.message ??
                'Authentication required. Ensure Cloudflare Access Zero Trust session is active.',
            },
            sessionGeneration: nextGeneration,
          });
          return;
        }

        let nextSecurityContext: SecurityContextData | null = null;
        if (meRes.data.permissions.includes('security:inspect')) {
          const ctxRes = await deps.fetchSecurityContext(controller.signal);
          if (snapshot.sessionGeneration !== nextGeneration || controller.signal.aborted) {
            return;
          }
          if (ctxRes.ok && ctxRes.data) {
            nextSecurityContext = ctxRes.data;
          } else if (ctxRes.status === 401) {
            deps.abortRequests('HTTP_401');
            deps.clearLocalDevIdentity();
            lastValidatedAt = 0;
            emit({
              actor: null,
              securityContext: null,
              loading: false,
              authError: {
                status: 401,
                code: ctxRes.error?.code ?? 'SESSION_EXPIRED',
                message:
                  ctxRes.error?.message ??
                  'Zero Trust authentication assertion missing or session expired.',
              },
              sessionGeneration: nextGeneration,
            });
            return;
          }
        }

        lastValidatedAt = nowFn();
        emit({
          actor: meRes.data,
          securityContext: nextSecurityContext,
          loading: false,
          authError: null,
          sessionGeneration: nextGeneration,
        });
      } finally {
        if (activeRefreshPromise === attemptPromise) {
          activeRefreshPromise = null;
        }
      }
    };

    const attemptPromise = runAttempt();
    activeRefreshPromise = attemptPromise;
    return attemptPromise;
  };

  const beginLogout = (): number => {
    cancelRevalidation('USER_LOGOUT');
    const nextGeneration = snapshot.sessionGeneration + 1;
    deps.abortRequests('USER_LOGOUT', nextGeneration);
    deps.clearLocalDevIdentity();
    lastValidatedAt = 0;
    activeRefreshPromise = null;
    emit({
      actor: null,
      securityContext: null,
      loading: false,
      authError: null,
      sessionGeneration: nextGeneration,
    });
    return nextGeneration;
  };

  return {
    getSnapshot,
    refreshSession,
    invalidateSession,
    handleHttpError,
    beginLogout,
  };
}
