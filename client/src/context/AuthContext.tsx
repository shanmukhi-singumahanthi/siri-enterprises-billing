import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, invalidateApiCache } from '@/lib/api';
import type { OwnerUser } from '@shared/types';

interface AuthState {
  loading: boolean;
  error: string | null;
  ownerConfigured: boolean;
  authenticated: boolean;
  user: OwnerUser | null;
  companyName: string;
  tagline: string;
  logoUrl: string | null;
  recoveryKeyEnabled: boolean;
}

interface AuthContextValue extends AuthState {
  refreshStatus: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  setupOwner: (fullName: string, email: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthStatusPayload {
  ownerConfigured: boolean;
  authenticated: boolean;
  user: OwnerUser | null;
  companyName: string;
  tagline: string;
  logoUrl: string | null;
  recoveryKeyEnabled: boolean;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [state, setState] = useState<AuthState>({
    loading: true,
    error: null,
    ownerConfigured: true,
    authenticated: false,
    user: null,
    companyName: 'SIRI ENTERPRISES',
    tagline: 'House of Ortho Tools',
    logoUrl: null,
    recoveryKeyEnabled: false,
  });

  const refreshStatus = useCallback(async () => {
    try {
      const data = await apiRequest<AuthStatusPayload>('/api/auth/status');
      setState({
        loading: false,
        error: null,
        ownerConfigured: data.ownerConfigured,
        authenticated: Boolean(data.authenticated && data.user),
        user: data.authenticated ? data.user : null,
        companyName: data.companyName,
        tagline: data.tagline,
        logoUrl: data.logoUrl,
        recoveryKeyEnabled: data.recoveryKeyEnabled,
      });
    } catch (err) {
      setState((prev) => ({
        ...prev,
        loading: false,
        authenticated: false,
        user: null,
        error:
          err instanceof Error
            ? err.message
            : 'Unable to reach the server. Check backend and database connection.',
      }));
    }
  }, []);

  useEffect(() => {
    void refreshStatus();
  }, [refreshStatus]);

  // Immediately clear session and bounce to /login whenever any protected API returns 401
  useEffect(() => {
    const handleUnauthorized = () => {
      invalidateApiCache();
      setState((prev) => ({
        ...prev,
        loading: false,
        authenticated: false,
        user: null,
      }));
    };
    window.addEventListener('siri:unauthorized', handleUnauthorized);
    return () => {
      window.removeEventListener('siri:unauthorized', handleUnauthorized);
    };
  }, []);

  const login = useCallback(
    async (email: string, password: string) => {
      invalidateApiCache();
      const res = await apiRequest<{ user: OwnerUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setState((prev) => ({
        ...prev,
        loading: false,
        authenticated: true,
        ownerConfigured: true,
        user: res.user,
        error: null,
      }));
    },
    []
  );

  const setupOwner = useCallback(
    async (fullName: string, email: string, password: string) => {
      invalidateApiCache();
      const res = await apiRequest<{ user: OwnerUser }>('/api/auth/setup', {
        method: 'POST',
        body: JSON.stringify({ fullName, email, password }),
      });
      setState((prev) => ({
        ...prev,
        loading: false,
        authenticated: true,
        ownerConfigured: true,
        user: res.user,
        error: null,
      }));
    },
    []
  );

  const logout = useCallback(async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      invalidateApiCache();
      setState((prev) => ({
        ...prev,
        loading: false,
        authenticated: false,
        user: null,
      }));
    }
  }, []);

  return (
    <AuthContext.Provider value={{ ...state, refreshStatus, login, setupOwner, logout }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
