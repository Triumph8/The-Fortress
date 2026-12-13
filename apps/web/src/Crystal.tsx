/* The Fortress emblem: a cluster of three ice-crystal shards. Each shard is two facets, lit on the left. */
const SHARDS = [
  // base-left x, base-right x, shoulder y, tip [x, y]
  { l: 6, r: 22, sh: 30, tip: [10, 14], back: true },
  { l: 42, r: 58, sh: 28, tip: [54, 12], back: true },
  { l: 20, r: 44, sh: 18, tip: [32, 2], back: false },
];

export function Crystal({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 64 64" aria-hidden="true">
      <defs>
        <linearGradient id="cr-lit" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffffff" /><stop offset="1" stopColor="#b9defa" /></linearGradient>
        <linearGradient id="cr-shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8fcaf5" /><stop offset="1" stopColor="#2f7fc8" /></linearGradient>
      </defs>
      {SHARDS.map(({ l, r, sh, tip: [tx, ty], back }, i) => {
        const mid = (l + r) / 2;
        return (
          <g key={i} opacity={back ? 0.85 : 1}>
            <polygon points={`${l},60 ${mid},62 ${tx},${ty} ${l + 1},${sh}`} fill="url(#cr-lit)" stroke="#2f7fc8" strokeWidth="0.8" strokeLinejoin="round" />
            <polygon points={`${mid},62 ${r},60 ${r - 1},${sh} ${tx},${ty}`} fill="url(#cr-shade)" stroke="#2f7fc8" strokeWidth="0.8" strokeLinejoin="round" />
          </g>
        );
      })}
    </svg>
  );
}
