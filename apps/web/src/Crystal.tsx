export function Crystal({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="cr-a" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#f2fbff" /><stop offset="1" stopColor="#5fe1ff" /></linearGradient>
        <linearGradient id="cr-b" x1="1" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#9fe9ff" /><stop offset="1" stopColor="#1b5f9e" /></linearGradient>
      </defs>
      <polygon points="32,5 43,23 32,59 21,23" fill="url(#cr-a)" />
      <polygon points="32,5 43,23 32,59" fill="url(#cr-b)" opacity=".75" />
    </svg>
  );
}
