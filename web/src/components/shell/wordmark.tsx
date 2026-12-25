/** Callback's sign: a call going round and coming back to you. The app icon is the same drawing. */
export function Wordmark() {
  return (
    <span className="flex items-center gap-2 font-semibold text-ink">
      <svg aria-hidden viewBox="0 0 32 32" className="size-6">
        <rect width="32" height="32" rx="9" fill="var(--action)" />
        <path d="M20.6 11.1a7 7 0 1 0 0 9.8" fill="none" stroke="var(--action-ink)" strokeWidth="3" strokeLinecap="round" />
        <circle cx="22.6" cy="16" r="2" fill="var(--action-ink)" />
      </svg>
      Callback
    </span>
  );
}
