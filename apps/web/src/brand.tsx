import { useId } from 'react';

/** The BigPicture mark: three connected nodes, the "big picture" of a diagram. */
export function LogoMark({ className = 'h-8 w-8' }: { className?: string }) {
  const gradient = useId();
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id={gradient} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#6366f1" />
          <stop offset="1" stopColor="#7c3aed" />
        </linearGradient>
      </defs>
      <rect width="32" height="32" rx="8" fill={`url(#${gradient})`} />
      <path
        d="M10 21.5 16 10.5l6 11"
        fill="none"
        stroke="#fff"
        strokeOpacity=".8"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="16" cy="10.5" r="3.2" fill="#fff" />
      <circle cx="10" cy="21.5" r="3.2" fill="#fff" />
      <circle cx="22" cy="21.5" r="3.2" fill="#fff" />
    </svg>
  );
}

export function Wordmark({
  tone = 'dark',
  className = '',
}: {
  tone?: 'dark' | 'light';
  className?: string;
}) {
  return (
    <span className={`flex items-center gap-2.5 ${className}`}>
      <LogoMark />
      <span
        aria-hidden="true"
        className={`text-lg font-semibold tracking-tight ${tone === 'light' ? 'text-white' : 'text-slate-900'}`}
      >
        Big<span className={tone === 'light' ? 'text-indigo-300' : 'text-indigo-600'}>Picture</span>
      </span>
      <span className="sr-only">BigPicture</span>
    </span>
  );
}
