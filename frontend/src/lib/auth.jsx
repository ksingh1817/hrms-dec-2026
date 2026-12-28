import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { api, apiRequest, clearTokens, getAccessToken, getRefreshToken, setTokens } from './api.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [policy, setPolicy] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadPolicy = useCallback(async () => {
    try {
      const res = await api.get('/policies/active');
      setPolicy(res.data);
    } catch {
      // Non-fatal if user lacks policy read permission
    }
  }, []);

  const refreshMe = useCallback(async () => {
    if (!getAccessToken() && !getRefreshToken()) {
      setUser(null);
      setLoading(false);
      return null;
    }
    try {
      const res = await api.get('/auth/me');
      setUser(res.data);
      await loadPolicy();
      return res.data;
    } catch {
      clearTokens();
      setUser(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, [loadPolicy]);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  const login = useCallback(
    async (email, password) => {
      const res = await apiRequest('/auth/login', {
        method: 'POST',
        body: { email, password },
        skipAuth: true,
      });
      setTokens(res.data.accessToken, res.data.refreshToken);
      setUser(res.data.user);
      await loadPolicy();
      return res.data.user;
    },
    [loadPolicy]
  );

  const logout = useCallback(async () => {
    const refreshToken = getRefreshToken();
    try {
      if (refreshToken) {
        await apiRequest('/auth/logout', { method: 'POST', body: { refreshToken }, skipAuth: true });
      }
    } catch {
      // Ignore network error on logout
    }
    clearTokens();
    setUser(null);
    setPolicy(null);
  }, []);

  const hasPermission = useCallback(
    (code) => {
      if (!user) return false;
      if (user.isSuperAdmin) return true;
      return Array.isArray(user.permissions) && user.permissions.includes(code);
    },
    [user]
  );

  const hasAnyPermission = useCallback(
    (...codes) => codes.some((c) => hasPermission(c)),
    [hasPermission]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        policy,
        loading,
        login,
        logout,
        refreshMe,
        refreshPolicy: loadPolicy,
        hasPermission,
        hasAnyPermission,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
