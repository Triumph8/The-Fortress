/* What the gateway needs from its platform, and nothing more. Browsers and React Native (Hermes)
   both provide these globals; declaring only this subset (instead of the DOM library) keeps the
   shared package from growing a dependency on either platform without anyone noticing. */

interface AbortSignal {
  readonly aborted: boolean;
}
declare class AbortController {
  readonly signal: AbortSignal;
  abort(): void;
}
declare function setTimeout(callback: () => void, ms: number): unknown;
declare function clearTimeout(id: unknown): void;
declare class URL {
  constructor(url: string);
  readonly protocol: string;
  readonly host: string;
  readonly pathname: string;
}
declare class TextDecoder {
  decode(input?: Uint8Array, options?: { stream?: boolean }): string;
}
