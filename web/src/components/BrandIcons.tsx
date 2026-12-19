import type { Provider } from '@shared/types';

export function AppLogoMark({ className = 'h-9 w-9' }: { className?: string }) {
  return (
    <div
      className={`relative flex shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-500 via-teal-500 to-indigo-600 text-white shadow-sm shadow-emerald-500/20 ${className}`}
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        className="h-[58%] w-[58%]"
        aria-hidden="true"
      >
        <path
          d="M5.5 7.5A2.5 2.5 0 0 1 8 5h8a2.5 2.5 0 0 1 2.5 2.5v2.2a2.5 2.5 0 0 1-2.5 2.5H8a2.5 2.5 0 0 1-2.5-2.5V7.5Z"
          fill="currentColor"
          fillOpacity="0.95"
        />
        <path
          d="M4.5 15.2A2.2 2.2 0 0 1 6.7 13h4.1a2.2 2.2 0 0 1 2.2 2.2v1.6A2.2 2.2 0 0 1 10.8 19H6.7a2.2 2.2 0 0 1-2.2-2.2v-1.6Z"
          fill="currentColor"
          fillOpacity="0.82"
        />
        <circle cx="17.25" cy="16" r="2.75" fill="currentColor" fillOpacity="0.92" />
      </svg>
    </div>
  );
}

export function ChatGptMark({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12 2.75c2.1 0 3.92 1.2 4.82 2.95a5.36 5.36 0 0 1 4.1 6.77 5.35 5.35 0 0 1-2.76 7.55 5.36 5.36 0 0 1-7.43 1.21 5.36 5.36 0 0 1-7.65-3.17 5.35 5.35 0 0 1 .95-7.4A5.36 5.36 0 0 1 7.18 5.7 5.37 5.37 0 0 1 12 2.75Z"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinejoin="round"
      />
      <path
        d="M12 6.8v5.2m0 0 4.5-2.6M12 12l4.5 2.6M12 12v5.2M12 12l-4.5 2.6M12 12 7.5 9.4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function GeminiMark({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" className={className} aria-hidden="true">
      <path
        d="M12 2.5C12.75 7.45 16.55 11.25 21.5 12c-4.95.75-8.75 4.55-9.5 9.5-.75-4.95-4.55-8.75-9.5-9.5 4.95-.75 8.75-4.55 9.5-9.5Z"
        fill="currentColor"
      />
    </svg>
  );
}

export function ProviderBadgeIcon({
  provider,
  size = 'md',
}: {
  provider: Provider;
  size?: 'sm' | 'md' | 'lg';
}) {
  const sizeClass =
    size === 'sm'
      ? 'h-7 w-7 rounded-lg'
      : size === 'lg'
        ? 'h-11 w-11 rounded-2xl'
        : 'h-9 w-9 rounded-xl';
  const iconClass = size === 'sm' ? 'h-3.5 w-3.5' : size === 'lg' ? 'h-5 w-5' : 'h-4 w-4';

  if (provider === 'chatgpt') {
    return (
      <div
        className={`flex shrink-0 items-center justify-center bg-emerald-500/12 text-emerald-600 ring-1 ring-emerald-500/20 dark:bg-emerald-500/15 dark:text-emerald-400 dark:ring-emerald-400/25 ${sizeClass}`}
      >
        <ChatGptMark className={iconClass} />
      </div>
    );
  }

  return (
    <div
      className={`flex shrink-0 items-center justify-center bg-gradient-to-br from-blue-500/15 to-violet-500/20 text-indigo-600 ring-1 ring-indigo-500/20 dark:from-blue-500/20 dark:to-violet-500/25 dark:text-indigo-300 dark:ring-indigo-400/25 ${sizeClass}`}
    >
      <GeminiMark className={iconClass} />
    </div>
  );
}
