import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth';
import { api } from '../lib/api';
import type { LinkedAccount } from '../lib/types';
import { Button } from '../ui';

const navClass = ({ isActive }: { isActive: boolean }) =>
  `rounded-md px-3 py-1.5 text-sm font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 ${isActive ? 'bg-indigo-100 text-indigo-800' : 'text-slate-700 hover:bg-slate-100'}`;

function CompanySwitcher() {
  const { setUser } = useAuth();
  const [accounts, setAccounts] = useState<LinkedAccount[]>([]);
  useEffect(() => {
    api.get<{ accounts: LinkedAccount[] }>('/api/auth/linked').then(
      (r) => setAccounts(r.accounts),
      () => undefined,
    );
  }, []);
  if (accounts.length < 2) return null;
  const current = accounts.find((a) => a.current);
  return (
    <label className="flex items-center gap-1 text-sm">
      <span className="sr-only">Switch company</span>
      <select
        className="rounded-md border border-slate-300 bg-white px-2 py-1 text-sm"
        value={current?.userId ?? ''}
        onChange={async (e) => {
          const res = await api.post<{ user: Parameters<typeof setUser>[0] }>('/api/auth/switch', {
            userId: e.target.value,
          });
          setUser(res.user);
          window.location.assign('/');
        }}
      >
        {accounts.map((a) => (
          <option key={a.userId} value={a.userId}>
            {a.companyName}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Layout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const fullBleed = location.pathname.startsWith('/diagrams/');
  const isAdmin = user?.role === 'admin';
  const isPlatform = user?.role === 'superadmin';

  return (
    <div className="flex h-screen flex-col bg-slate-50 text-slate-900">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:p-2"
      >
        Skip to content
      </a>
      <header className="flex items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-2">
        <div className="flex items-center gap-4">
          <Link to="/" className="text-lg font-bold text-indigo-700">
            BigPicture
          </Link>
          <nav aria-label="Main" className="flex gap-1">
            {!isPlatform && (
              <NavLink to="/" end className={navClass}>
                Diagrams
              </NavLink>
            )}
            {!isPlatform && (
              <NavLink to="/sketches" className={navClass}>
                Sketches
              </NavLink>
            )}
            {isAdmin && (
              <NavLink to="/users" className={navClass}>
                Users
              </NavLink>
            )}
            {isAdmin && (
              <NavLink to="/audit" className={navClass}>
                Audit
              </NavLink>
            )}
            {isAdmin && (
              <NavLink to="/settings/ai" className={navClass}>
                AI
              </NavLink>
            )}
            {isPlatform && (
              <NavLink to="/platform" className={navClass}>
                Platform
              </NavLink>
            )}
            <NavLink to="/account" className={navClass}>
              Account
            </NavLink>
          </nav>
        </div>
        <div className="flex items-center gap-3 text-sm">
          {user?.companyName && <span className="text-slate-500">{user.companyName}</span>}
          {user?.companyId && <CompanySwitcher />}
          <span>{user?.displayName}</span>
          <Button variant="secondary" onClick={() => void logout()}>
            Sign out
          </Button>
        </div>
      </header>
      <main id="main" className={`min-h-0 flex-1 ${fullBleed ? '' : 'overflow-auto'}`}>
        <Outlet />
      </main>
    </div>
  );
}
