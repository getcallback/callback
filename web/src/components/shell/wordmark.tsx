/** Callback's sign: a CV between two arcs that ring. The small drawing of the app icon, in colours that hold on a light and a dark page. */
export function Wordmark() {
  return (
    <span className="flex items-center gap-2 font-semibold text-ink">
      <svg aria-hidden viewBox="0 0 1024 1024" className="size-6">
        <rect width="1024" height="1024" rx="230" fill="#1f6b50" />
        <path fill="#8fd3b6" d="M852 275A336 336 0 0 1 852 749A42 42 0 0 1 784 698A521 521 0 0 0 784 326A42 42 0 0 1 852 275ZM172 275A336 336 0 0 0 172 749A42 42 0 0 0 240 698A521 521 0 0 1 240 326A42 42 0 0 0 172 275Z" />
        <path fill="#fff" fillRule="evenodd" transform="rotate(-8 512 512)" d="M386 258H560a40 40 0 0 1 28 12L686 368a40 40 0 0 1 12 28V706a60 60 0 0 1 -60 60H386a60 60 0 0 1 -60 -60V318a60 60 0 0 1 60 -60ZM436 530a44 44 0 0 0 0 88H588a44 44 0 0 0 0 -88Z" />
      </svg>
      <span>Callback</span>
    </span>
  );
}
