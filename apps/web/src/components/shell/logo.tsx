export function OrbitMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={className} aria-hidden>
      <defs>
        <linearGradient id="orbit-g" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--accent)" />
          <stop offset="1" stopColor="var(--accent-2)" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="var(--surface-3)" stroke="var(--border-strong)" />
      <ellipse cx="16" cy="16" rx="10.5" ry="5.2" fill="none" stroke="url(#orbit-g)" strokeWidth="1.6" transform="rotate(-28 16 16)" />
      <circle cx="16" cy="16" r="3.6" fill="url(#orbit-g)" />
      <circle cx="24.6" cy="11.2" r="1.7" fill="var(--accent)" />
    </svg>
  );
}
