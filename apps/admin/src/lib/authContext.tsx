import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import {
  abortAllAdminRequests,
  adminApi,
  LOCAL_DEV_AUTH_UI_ENABLED,
  registerSessionInvalidationHandler,
  setInMemoryDevAuthEmail,
} from './apiClient';
import {
  createSessionLifecycleManager,
  type AuthSessionError,
  type RefreshReason,
  type SessionSnapshot,
} from './sessionLifecycle';
import type { AdminActor, SecurityContextData } from '../types/admin';

export type ThemeMode = 'light' | 'dark';

const THEME_STORAGE_KEY = 'suvra-admin-theme';

function readInitialTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'light';
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'dark' || saved === 'light') return saved;
    if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark';
  } catch {
    // ignore storage restriction
  }
  return 'light';
}

export function applyThemeToDom(theme: ThemeMode): void {
  if (typeof document === 'undefined') return;
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.documentElement.style.colorScheme = theme;
}

interface AuthContextValue {
  actor: AdminActor | null;
  securityContext: SecurityContextData | null;
  loading: boolean;
  authError: AuthSessionError | null;
  sessionGeneration: number;
  theme: ThemeMode;
  toggleTheme: () => void;
  can: (permission: string) => boolean;
  isOwner: boolean;
  localDevModeActive: boolean;
  refreshSession: (reason?: RefreshReason) => Promise<void>;
  logout: (logoutUrl?: string) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [snapshot, setSnapshot] = useState<SessionSnapshot>({
    actor: null,
    securityContext: null,
    loading: true,
    authError: null,
    sessionGeneration: 0,
  });

  const [theme, setTheme] = useState<ThemeMode>(() => {
    const initial = readInitialTheme();
    applyThemeToDom(initial);
    return initial;
  });

  const managerRef = useRef<ReturnType<typeof createSessionLifecycleManager> | null>(null);
  if (!managerRef.current) {
    managerRef.current = createSessionLifecycleManager({
      fetchMe: (signal) => adminApi.getMe(signal),
      fetchSecurityContext: (signal) => adminApi.getSecurityContext(signal),
      abortRequests: (reason, nextGeneration) => abortAllAdminRequests(reason, nextGeneration),
      clearLocalDevIdentity: () => setInMemoryDevAuthEmail(undefined),
      onStateChange: (next) => {
        setSnapshot(next);
      },
    });
  }

  useEffect(() => {
    const manager = managerRef.current!;
    registerSessionInvalidationHandler((info) => {
      manager.handleHttpError({
        status: info.status,
        code: info.code,
        message: info.message,
        source: 'resource',
        generationAtRequest: info.generationAtRequest,
      });
    });

    void manager.refreshSession('init');

    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        channel = new BroadcastChannel('suvra-admin-session-sync');
        channel.onmessage = (event: MessageEvent<{ type?: string }>) => {
          if (event?.data?.type === 'logout') {
            manager.beginLogout();
          } else if (event?.data?.type === 'revalidate') {
            void manager.refreshSession('revalidate');
          }
        };
      } catch {
        channel = null;
      }
    }

    const handleVisibilityOrFocus = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      void manager.refreshSession('revalidate');
    };

    const handleOnline = () => {
      void manager.refreshSession('revalidate');
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('focus', handleVisibilityOrFocus);
      window.addEventListener('online', handleOnline);
    }

    return () => {
      registerSessionInvalidationHandler(null);
      if (channel) {
        try {
          channel.close();
        } catch {
          // ignore cleanup error
        }
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('focus', handleVisibilityOrFocus);
        window.removeEventListener('online', handleOnline);
      }
    };
  }, []);

  const refreshSession = useCallback(async (reason: RefreshReason = 'manual') => {
    await managerRef.current!.refreshSession(reason);
  }, []);

  const logout = useCallback((logoutUrl = '/cdn-cgi/access/logout') => {
    managerRef.current!.beginLogout();
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        const ch = new BroadcastChannel('suvra-admin-session-sync');
        ch.postMessage({ type: 'logout' });
        ch.close();
      } catch {
        // ignore channel error
      }
    }
    if (typeof window !== 'undefined' && logoutUrl) {
      window.location.assign(logoutUrl);
    }
  }, []);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'dark' ? 'light' : 'dark';
      applyThemeToDom(next);
      try {
        window.localStorage.setItem(THEME_STORAGE_KEY, next);
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const can = useCallback(
    (permission: string): boolean => {
      if (!snapshot.actor) return false;
      return snapshot.actor.permissions.includes(permission);
    },
    [snapshot.actor]
  );

  const localDevModeActive = Boolean(
    LOCAL_DEV_AUTH_UI_ENABLED && snapshot.actor?.authMethod === 'local_dev_bypass'
  );

  return (
    <AuthContext.Provider
      value={{
        actor: snapshot.actor,
        securityContext: snapshot.securityContext,
        loading: snapshot.loading,
        authError: snapshot.authError,
        sessionGeneration: snapshot.sessionGeneration,
        theme,
        toggleTheme,
        can,
        isOwner: snapshot.actor?.role === 'owner',
        localDevModeActive,
        refreshSession,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
