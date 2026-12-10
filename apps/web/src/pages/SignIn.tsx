import { useState, type FormEvent } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth';
import { LogoMark, Wordmark } from '../brand';
import { Icon } from '../icons';
import { errorMessage } from '../lib/api';
import { Button, ErrorText, Field, Input } from '../ui';

const POINTS = [
  'Turn a sketch or whiteboard photo into an editable diagram',
  'Review what the AI was unsure about before anything is created',
  'Generate documentation and export to Mermaid, draw.io, PDF and more',
];

export function LoginPage() {
  const { user, login } = useAuth();
  const [company, setCompany] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (user) return <Navigate to={user.mustChangePassword ? '/change-password' : '/'} replace />;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(company, username, password);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-dvh flex-col bg-white lg:flex-row">
      <aside className="relative overflow-hidden bg-slate-900 px-6 py-8 text-white sm:px-10 lg:flex lg:w-[46%] lg:flex-col lg:justify-between lg:px-14 lg:py-14">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-indigo-600/30 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 -left-16 h-80 w-80 rounded-full bg-violet-600/20 blur-3xl"
        />
        <Wordmark tone="light" />
        <div className="relative hidden lg:block">
          <h2 className="max-w-md text-4xl font-bold leading-tight tracking-tight">
            See the big picture.
            <span className="block text-indigo-300">Draw it once.</span>
          </h2>
          <ul className="mt-8 max-w-md space-y-4">
            {POINTS.map((p) => (
              <li key={p} className="flex gap-3 text-slate-300">
                <span className="mt-1 grid h-5 w-5 shrink-0 place-items-center rounded-full bg-indigo-500/20 text-indigo-300">
                  <svg
                    viewBox="0 0 20 20"
                    className="h-3 w-3"
                    fill="currentColor"
                    aria-hidden="true"
                  >
                    <path d="M8.1 14.2 4.4 10.5l1.2-1.2 2.5 2.5 6-6 1.2 1.2z" />
                  </svg>
                </span>
                {p}
              </li>
            ))}
          </ul>
        </div>
        <p className="relative hidden text-xs text-slate-500 lg:block">bigpicture.appitome.au</p>
      </aside>

      <main className="flex flex-1 items-center justify-center px-5 py-10 sm:px-8">
        <div className="w-full max-w-sm">
          <LogoMark className="mb-5 h-11 w-11 lg:hidden" />
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Welcome back</h1>
          <p className="mt-1 text-sm text-slate-600">Sign in to your company workspace.</p>

          <form onSubmit={submit} className="mt-7 space-y-4">
            <ErrorText>{error}</ErrorText>
            <Field label="Company" hint="Leave empty for the platform administrator.">
              <Input
                value={company}
                onChange={(e) => setCompany(e.target.value)}
                autoComplete="organization"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                placeholder="e.g. acme"
              />
            </Field>
            <Field label="Username or email">
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoComplete="username"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                inputMode="email"
                required
              />
            </Field>
            <Field label="Password">
              <div className="relative">
                <Input
                  type={show ? 'text' : 'password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  className="pr-11"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShow((s) => !s)}
                  aria-label={show ? 'Hide password' : 'Show password'}
                  aria-pressed={show}
                  className="absolute right-1 top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
                >
                  <Icon name={show ? 'eyeOff' : 'eye'} className="h-4 w-4" />
                </button>
              </div>
            </Field>
            <Button type="submit" disabled={busy} className="w-full">
              {busy ? 'Signing in…' : 'Sign in'}
            </Button>
          </form>
        </div>
      </main>
    </div>
  );
}
