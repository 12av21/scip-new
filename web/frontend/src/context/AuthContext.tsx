import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest, registerUnauthorizedHandler, setAuthToken } from '../lib/api';
import type { User } from '../types';

interface AuthContextValue {
  user: User | null;
  needsAdminClaim: boolean;
  allowCitizenRegistration: boolean;
  loading: boolean;
  refreshBootstrap: () => Promise<void>;
  login: (email: string, password: string) => Promise<User>;
  loginWithFirebase: (idToken: string) => Promise<User>;
  register: (payload: {
    name: string;
    email: string;
    password: string;
    confirmPassword: string;
    phone?: string;
  }) => Promise<void>;
  claimAdmin: (password: string) => Promise<User>;
  updateProfile: (payload: { name?: string; phone?: string | null; preferredLanguage?: 'EN' | 'HI' }) => Promise<User>;
  refreshUser: () => Promise<void>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [needsAdminClaim, setNeedsAdminClaim] = useState(false);
  const [allowCitizenRegistration, setAllowCitizenRegistration] = useState(true);
  const [loading, setLoading] = useState(true);

  const refreshBootstrap = useCallback(async () => {
    try {
      const data = await apiRequest<{ needsAdminClaim: boolean; allowCitizenRegistration: boolean }>(
        '/auth/bootstrap-status'
      );
      setNeedsAdminClaim(data.needsAdminClaim);
      setAllowCitizenRegistration(data.allowCitizenRegistration);
    } catch {
      // ignore if backend temporarily unreachable
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    registerUnauthorizedHandler(() => {
      setAuthToken(null);
      setUser(null);
    });
    void refreshBootstrap();
  }, [refreshBootstrap]);

  const login = async (email: string, password: string): Promise<User> => {
    const res = await apiRequest<{ token: string; user: User }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
    setAuthToken(res.token);
    setUser(res.user);
    return res.user;
  };

  const loginWithFirebase = useCallback(async (idToken: string): Promise<User> => {
    const res = await apiRequest<{ token: string; user: User }>('/auth/firebase/session', {
      method: 'POST',
      headers: { Authorization: `Bearer ${idToken}` },
    });
    setAuthToken(res.token);
    setUser(res.user);
    return res.user;
  }, []);

  const register = async (payload: {
    name: string;
    email: string;
    password: string;
    confirmPassword: string;
    phone?: string;
  }): Promise<void> => {
    await apiRequest<{ message: string }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  };

  const claimAdmin = async (password: string): Promise<User> => {
    const res = await apiRequest<{ token: string; user: User }>('/auth/bootstrap-admin', {
      method: 'POST',
      body: JSON.stringify({ password }),
    });
    setAuthToken(res.token);
    setUser(res.user);
    setNeedsAdminClaim(false);
    return res.user;
  };

  const updateProfile = async (payload: { name?: string; phone?: string | null; preferredLanguage?: 'EN' | 'HI' }): Promise<User> => {
    const res = await apiRequest<{ user: User }>('/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
    setUser(res.user);
    return res.user;
  };

  const refreshUser = async (): Promise<void> => {
    const res = await apiRequest<{ user: User }>('/auth/me');
    setUser(res.user);
  };

  const logout = async (): Promise<void> => {
    try {
      await apiRequest('/auth/logout', { method: 'POST' });
    } catch {
      // ignore
    }
    setAuthToken(null);
    setUser(null);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        needsAdminClaim,
        allowCitizenRegistration,
        loading,
        refreshBootstrap,
        login,
        loginWithFirebase,
        register,
        claimAdmin,
        updateProfile,
        refreshUser,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
