/* The Fortress emblem: a cluster of three ice-crystal shards (same geometry as apps/web/src/Crystal.tsx). */
import Svg, { Defs, G, LinearGradient, Polygon, Stop } from "react-native-svg";

const SHARDS = [
  { l: 6, r: 22, sh: 30, tip: [10, 14] as const, back: true },
  { l: 42, r: 58, sh: 28, tip: [54, 12] as const, back: true },
  { l: 20, r: 44, sh: 18, tip: [32, 2] as const, back: false },
];

export function Crystal({ size = 40 }: { size?: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64" accessible={false}>
      <Defs>
        <LinearGradient id="cr-lit" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#ffffff" /><Stop offset="1" stopColor="#b9defa" /></LinearGradient>
        <LinearGradient id="cr-shade" x1="0" y1="0" x2="0" y2="1"><Stop offset="0" stopColor="#8fcaf5" /><Stop offset="1" stopColor="#2f7fc8" /></LinearGradient>
      </Defs>
      {SHARDS.map(({ l, r, sh, tip: [tx, ty], back }, i) => {
        const mid = (l + r) / 2;
        return (
          <G key={i} opacity={back ? 0.85 : 1}>
            <Polygon points={`${l},60 ${mid},62 ${tx},${ty} ${l + 1},${sh}`} fill="url(#cr-lit)" stroke="#2f7fc8" strokeWidth={0.8} strokeLinejoin="round" />
            <Polygon points={`${mid},62 ${r},60 ${r - 1},${sh} ${tx},${ty}`} fill="url(#cr-shade)" stroke="#2f7fc8" strokeWidth={0.8} strokeLinejoin="round" />
          </G>
        );
      })}
    </Svg>
  );
}
