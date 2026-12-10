import { useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../auth';
import { LogoMark, Wordmark } from '../brand';
import { Icon, type IconName } from '../icons';
import { api } from '../lib/api';
import type { LinkedAccount } from '../lib/types';

interface NavItem {
  to: string;
  label: string;
  icon: IconName;
  end?: boolean;
}

const navClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
    isActive
      ? 'bg-white/10 text-white'
      : 'text-slate-300 hover:bg-white/5 hover:text-white active:bg-white/10'
  }`;

const initial = (name: string | undefined) => (name?.trim()[0] ?? '?').toUpperCase();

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
    <label className="block text-xs text-slate-400">
      <span className="sr-only">Switch company</span>
      <select
        className="mt-2 min-h-10 w-full rounded-lg border border-white/10 bg-slate-800 px-2 py-1.5 text-sm text-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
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

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const { user, logout } = useAuth();
  const isAdmin = user?.role === 'admin';
  const isPlatform = user?.role === 'superadmin';

  const sections: { heading: string; items: NavItem[] }[] = [
    {
      heading: 'Workspace',
      items: isPlatform
        ? []
        : [
            { to: '/', label: 'Diagrams', icon: 'diagrams', end: true },
            { to: '/sketches', label: 'Sketches', icon: 'sketches' },
            { to: '/knowledge', label: 'Knowledge map', icon: 'knowledge' },
          ],
    },
    {
      heading: 'Administration',
      items: [
        ...(isAdmin
          ? ([
              { to: '/users', label: 'Users', icon: 'users' },
              { to: '/audit', label: 'Audit log', icon: 'audit' },
              { to: '/settings/ai', label: 'AI providers', icon: 'ai' },
              { to: '/settings/integrations', label: 'Integrations', icon: 'plug' },
            ] satisfies NavItem[])
          : []),
        ...(isPlatform
          ? ([{ to: '/platform', label: 'Platform', icon: 'platform' }] satisfies NavItem[])
          : []),
      ],
    },
    {
      heading: 'You',
      items: [
        ...(isPlatform
          ? []
          : ([{ to: '/settings/tokens', label: 'API tokens', icon: 'key' }] satisfies NavItem[])),
        { to: '/account', label: 'Account', icon: 'account' },
      ],
    },
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="px-5 pb-4 pt-5">
        <Link
          to="/"
          onClick={onNavigate}
          className="inline-block rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
          aria-label="BigPicture home"
        >
          <Wordmark tone="light" />
        </Link>
      </div>
      <nav aria-label="Main" className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-2">
        {sections
          .filter((s) => s.items.length > 0)
          .map((s) => (
            <div key={s.heading}>
              <p className="px-3 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                {s.heading}
              </p>
              <ul className="space-y-0.5">
                {s.items.map((item) => (
                  <li key={item.to}>
                    <NavLink
                      to={item.to}
                      end={item.end ?? false}
                      className={navClass}
                      onClick={onNavigate}
                    >
                      <Icon name={item.icon} className="h-5 w-5 shrink-0" />
                      {item.label}
                    </NavLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
      </nav>
      <div className="border-t border-white/10 p-4">
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-indigo-500 text-sm font-semibold text-white"
          >
            {initial(user?.displayName)}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-white">{user?.displayName}</p>
            <p className="truncate text-xs text-slate-400">
              {user?.companyName ?? 'Platform administrator'}
            </p>
          </div>
        </div>
        {user?.companyId && <CompanySwitcher />}
        <button
          type="button"
          onClick={() => void logout()}
          className="mt-3 flex min-h-10 w-full items-center gap-2 rounded-lg px-3 text-sm font-medium text-slate-300 hover:bg-white/5 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
        >
          <Icon name="logout" className="h-4 w-4" />
          Sign out
        </button>
      </div>
    </div>
  );
}

export function Layout() {
  const { user } = useAuth();
  const location = useLocation();
  const [drawer, setDrawer] = useState(false);
  // Only the diagram editor itself needs the whole screen; the other diagram pages scroll.
  const fullBleed = /^\/diagrams\/[^/]+\/?$/.test(location.pathname);

  useEffect(() => {
    if (!drawer) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawer(false);
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawer]);

  return (
    <div className="flex h-dvh bg-slate-50 text-slate-900">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:left-2 focus:top-2 focus:z-50 focus:rounded focus:bg-white focus:p-2"
      >
        Skip to content
      </a>

      {!fullBleed && (
        <aside className="hidden w-64 shrink-0 bg-slate-900 lg:block" aria-label="Sidebar">
          <SidebarContent />
        </aside>
      )}

      {drawer && (
        <div className="fixed inset-0 z-40">
          <button
            type="button"
            tabIndex={-1}
            aria-label="Close menu"
            className="absolute inset-0 bg-slate-900/60"
            onClick={() => setDrawer(false)}
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Menu"
            className="absolute inset-y-0 left-0 w-72 max-w-[85vw] bg-slate-900 shadow-pop"
          >
            <button
              type="button"
              autoFocus
              aria-label="Close menu"
              onClick={() => setDrawer(false)}
              className="absolute right-3 top-4 grid h-9 w-9 place-items-center rounded-lg text-slate-300 hover:bg-white/10 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              <Icon name="close" />
            </button>
            <SidebarContent onNavigate={() => setDrawer(false)} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          className={`flex h-14 shrink-0 items-center gap-2 border-b border-slate-200 bg-white px-3 sm:px-4 ${fullBleed ? '' : 'lg:hidden'}`}
        >
          <button
            type="button"
            aria-label="Open menu"
            aria-expanded={drawer}
            onClick={() => setDrawer(true)}
            className="grid h-10 w-10 place-items-center rounded-lg text-slate-700 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          >
            <Icon name="menu" />
          </button>
          <Link
            to="/"
            className="flex items-center gap-2 rounded-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            aria-label="BigPicture home"
          >
            <LogoMark className="h-7 w-7" />
            <span className="hidden text-base font-semibold tracking-tight sm:inline">
              Big<span className="text-indigo-600">Picture</span>
            </span>
          </Link>
          {fullBleed && (
            <Link
              to="/"
              className="ml-2 flex items-center gap-1 rounded-lg px-2 py-1.5 text-sm font-medium text-slate-600 hover:bg-slate-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
            >
              <Icon name="back" className="h-4 w-4" />
              Diagrams
            </Link>
          )}
          <span className="ml-auto flex items-center gap-2 text-sm text-slate-600">
            <span className="hidden max-w-40 truncate sm:inline">{user?.companyName}</span>
            <span
              aria-hidden="true"
              className="grid h-8 w-8 place-items-center rounded-full bg-indigo-600 text-xs font-semibold text-white"
            >
              {initial(user?.displayName)}
            </span>
            <span className="sr-only">{user?.displayName}</span>
          </span>
        </header>
        <main id="main" className={`min-h-0 flex-1 ${fullBleed ? '' : 'overflow-auto'}`}>
          <Outlet />
        </main>
      </div>
    </div>
  );
}
