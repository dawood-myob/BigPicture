import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { api, ApiError, setUnauthorizedHandler } from './lib/api';
import type { User } from './lib/types';

interface AuthState {
  user: User | null;
  loading: boolean;
  login(company: string, username: string, password: string): Promise<User>;
  logout(): Promise<void>;
  refresh(): Promise<void>;
  setUser(user: User | null): void;
}

const Ctx = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    try {
      setUser((await api.get<{ user: User }>('/api/auth/me')).user);
    } catch (e) {
      if (!(e instanceof ApiError) || e.status !== 401) console.error(e);
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => setUser(null));
    let cancelled = false;
    api
      .get<{ user: User }>('/api/auth/me')
      .then(
        (r) => {
          if (!cancelled) setUser(r.user);
        },
        (e: unknown) => {
          if (!cancelled && (!(e instanceof ApiError) || e.status !== 401)) console.error(e);
        },
      )
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      setUnauthorizedHandler(undefined);
    };
  }, []);

  const value = useMemo<AuthState>(
    () => ({
      user,
      loading,
      refresh,
      setUser,
      async login(company, username, password) {
        const res = await api.post<{ user: User }>('/api/auth/login', {
          ...(company.trim() ? { company: company.trim() } : {}),
          username,
          password,
        });
        setUser(res.user);
        return res.user;
      },
      async logout() {
        await api.post('/api/auth/logout').catch(() => undefined);
        setUser(null);
      },
    }),
    [user, loading, refresh],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth(): AuthState {
  const v = useContext(Ctx);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
