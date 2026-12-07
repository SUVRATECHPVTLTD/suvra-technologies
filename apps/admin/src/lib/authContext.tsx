import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  adminApi,
  LOCAL_DEV_AUTH_UI_ENABLED,
} from './apiClient';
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
  authError: { code: string; message: string; status: number } | null;
  theme: ThemeMode;
  toggleTheme: () => void;
  can: (permission: string) => boolean;
  isOwner: boolean;
  localDevModeActive: boolean;
  refreshSession: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [actor, setActor] = useState<AdminActor | null>(null);
  const [securityContext, setSecurityContext] = useState<SecurityContextData | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState<{ code: string; message: string; status: number } | null>(
    null
  );
  const [theme, setTheme] = useState<ThemeMode>(() => {
    const initial = readInitialTheme();
    applyThemeToDom(initial);
    return initial;
  });

  const loadSession = useCallback(async () => {
    setLoading(true);
    setAuthError(null);

    const meRes = await adminApi.getMe();
    if (!meRes.ok || !meRes.data) {
      setActor(null);
      setSecurityContext(null);
      setAuthError({
        status: meRes.status,
        code: meRes.error?.code ?? 'UNAUTHORIZED',
        message:
          meRes.error?.message ??
          'Authentication required. Ensure Cloudflare Access Zero Trust session is active.',
      });
      setLoading(false);
      return;
    }

    setActor(meRes.data);

    if (meRes.data.permissions.includes('security:inspect')) {
      const ctxRes = await adminApi.getSecurityContext();
      if (ctxRes.ok && ctxRes.data) {
        setSecurityContext(ctxRes.data);
      } else {
        setSecurityContext(null);
      }
    } else {
      setSecurityContext(null);
    }

    setLoading(false);
  }, []);

  useEffect(() => {
    void loadSession();
  }, [loadSession]);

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
      if (!actor) return false;
      return actor.permissions.includes(permission);
    },
    [actor]
  );

  const localDevModeActive = Boolean(
    LOCAL_DEV_AUTH_UI_ENABLED && actor?.authMethod === 'local_dev_bypass'
  );

  return (
    <AuthContext.Provider
      value={{
        actor,
        securityContext,
        loading,
        authError,
        theme,
        toggleTheme,
        can,
        isOwner: actor?.role === 'owner',
        localDevModeActive,
        refreshSession: loadSession,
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
