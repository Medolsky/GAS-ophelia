'use client';

import React, { createContext, useContext, useEffect, useState } from 'react';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import { API_BASE_URL, apiFetch } from '@/lib/api';

export interface CurrentUser {
  id: string;
  username: string;
  email: string;
  displayName: string;
  linkedPlayerId: string | null;
  totpEnabled: boolean;
  roles: Array<{ code: string; name: string; gangId: string | null }>;
  permissions: string[];
  scope: { type: 'GLOBAL' | 'GANGS' | 'SELF'; gangIds?: string[]; playerId?: string | null };
  discordAccount: { discordUserId: string; discordUsername: string; linkedAt: string } | null;
}

interface ThemeContextValue {
  theme: 'dark' | 'light';
  toggleTheme: () => void;
}

const ThemeContext = createContext<ThemeContextValue>({
  theme: 'dark',
  toggleTheme: () => {},
});

export function useTheme() {
  return useContext(ThemeContext);
}

interface AuthContextValue {
  user: CurrentUser | null;
  isLoading: boolean;
  hasPermission: (code: string) => boolean;
  setUser: (user: CurrentUser | null) => void;
  refetchUser: () => Promise<CurrentUser | null>;
  logout: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue>({
  user: null,
  isLoading: true,
  hasPermission: () => false,
  setUser: () => {},
  refetchUser: async () => null,
  logout: async () => {},
});

export function useAuth() {
  return useContext(AuthContext);
}

function AuthAndLiveProvider({ children }: { children: React.ReactNode }) {
  const qc = useQueryClient();
  const { data, isLoading, refetch } = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: async () => {
      try {
        const res = await apiFetch<CurrentUser>('/auth/me');
        return res.data;
      } catch {
        return null;
      }
    },
    retry: false,
    staleTime: 60_000,
  });

  const user = data ?? null;

  // Live SSE updates invalidate operational caches automatically
  useEffect(() => {
    if (!user) return;
    let source: EventSource | null = null;
    try {
      source = new EventSource(`${API_BASE_URL}/dashboard/live`, { withCredentials: true });
      const invalidateLive = () => {
        qc.invalidateQueries({ queryKey: ['dashboard'] });
        qc.invalidateQueries({ queryKey: ['sessions'] });
        qc.invalidateQueries({ queryKey: ['players'] });
        qc.invalidateQueries({ queryKey: ['gangs'] });
      };
      source.addEventListener('session.started', invalidateLive);
      source.addEventListener('session.closed', invalidateLive);
      source.addEventListener('gang.switched', invalidateLive);
      source.addEventListener('gangs.synced', invalidateLive);
      source.addEventListener('playtime.reset', () => {
        invalidateLive();
        qc.invalidateQueries({ queryKey: ['public', 'playtime'] });
        qc.invalidateQueries({ queryKey: ['playtime'] });
      });
      source.addEventListener('bridge.status', () => {
        qc.invalidateQueries({ queryKey: ['dashboard'] });
        qc.invalidateQueries({ queryKey: ['servers'] });
      });
    } catch {
      // SSE optional fallback to standard polling
    }
    return () => {
      source?.close();
    };
  }, [user, qc]);

  const logout = async () => {
    await apiFetch('/auth/logout', { method: 'POST' }).catch(() => {});
    qc.clear();
    window.location.href = '/';
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        isLoading,
        hasPermission: (code) => Boolean(user?.permissions.includes(code)),
        setUser: (nextUser) => {
          qc.setQueryData(['auth', 'me'], nextUser);
        },
        refetchUser: async () => {
          const result = await refetch();
          return result.data ?? null;
        },
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function AppProviders({ children }: { children: React.ReactNode }) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            staleTime: 20_000,
            refetchOnWindowFocus: false,
          },
        },
      })
  );

  const [theme, setTheme] = useState<'dark' | 'light'>('dark');

  useEffect(() => {
    const stored = window.localStorage.getItem('gas-theme-v3');
    if (stored === 'light' || stored === 'dark') {
      setTheme(stored);
      document.documentElement.dataset.theme = stored;
    } else {
      setTheme('dark');
      document.documentElement.dataset.theme = 'dark';
    }
  }, []);

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    document.documentElement.dataset.theme = next;
    window.localStorage.setItem('gas-theme-v3', next);
  };

  return (
    <QueryClientProvider client={queryClient}>
      <ThemeContext.Provider value={{ theme, toggleTheme }}>
        <AuthAndLiveProvider>{children}</AuthAndLiveProvider>
      </ThemeContext.Provider>
    </QueryClientProvider>
  );
}
