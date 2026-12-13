# Model-provider interface (normative)

## 1. Interface

```ts
interface ModelProvider {
  readonly id: string;
  readonly kind: string;               // 'mock' | 'openai-compatible' | 'apple-foundation' | …
  readonly locality: 'on-device' | 'local-network' | 'internet';   // derived, see policy-spec
  discover(): Promise<ProviderStatus>;
  generate(request: GenerateRequest, signal: AbortSignal): AsyncIterable<GenerateEvent>;
}

interface ProviderStatus {
  availability: 'available' | 'unavailable' | 'preparing' | 'needs-user-action';
  reason?: string;                     // machine-readable, e.g. 'policy-blocked', 'server-unreachable',
                                       //   'device-not-eligible', 'apple-intelligence-off', 'model-downloading'
  message?: string;                    // human-readable
  models: ModelInfo[];
}

interface ModelInfo {
  id: string;
  contextWindow: number;               // tokens
  maxOutputTokens?: number;
  capabilities: {
    streaming: boolean;
    structuredOutput: 'none' | 'json-mode' | 'json-schema' | 'guided';
    toolCalling: boolean;
    imageInput: boolean;
  };
}

interface GenerateRequest {
  model: string;
  messages: { role: 'system' | 'user' | 'assistant'; content: string }[];
  temperature?: number;
  maxOutputTokens?: number;
}

type GenerateEvent =
  | { type: 'text'; delta: string }
  | { type: 'done'; finishReason: 'stop' | 'length' | 'cancelled'; model: string }
  | { type: 'error'; error: ProviderError };
// Phase 5 adds { type: 'tool-call' } and Phase 3+ { type: 'structured' }.

interface ProviderError {
  code: 'unavailable' | 'context-overflow' | 'guardrail' | 'cancelled'
      | 'network' | 'policy-blocked' | 'unsupported' | 'internal';
  retryable: boolean;
  message: string;
}
```

Swift mirror: a protocol with `func discover() async -> ProviderStatus` and
`func generate(_:) -> AsyncThrowingStream<GenerateEvent, Error>`. Cancellation is
Swift task cancellation.

## 2. Rules every provider follows

1. `discover()` never throws. Failures become `availability: 'unavailable'` with a reason.
2. `discover()` of a provider whose locality is blocked by policy returns
   `{ availability: 'unavailable', reason: 'policy-blocked', models: [] }` **without
   making any network request**.
3. `generate()` yields zero or more `text` events, then exactly one terminal event
   (`done` or `error`), then ends. It does not throw for provider failures.
4. If the signal is aborted, the provider stops as soon as possible, releases any
   connection, and ends with `done` (`finishReason: 'cancelled'`) or simply stops. The caller
   treats either as cancellation.
5. A provider without native streaming yields its whole reply as one `text` event.
6. Providers never fall back to other providers. Fallback is decided only by
   `core` (see policy-spec §4).

## 3. Kinds in Phase 1

| Kind | Locality | Notes |
|---|---|---|
| `mock` | on-device | Deterministic test provider. Its single model is `fortress-mock`, contextWindow 4096, streaming only. Its replies say they come from the test provider. **It is not AI.** |
| `openai-compatible` | from endpoint | LM Studio, llama.cpp server, Ollama `/v1`. `GET {endpoint}/models`, `POST {endpoint}/chat/completions` with `stream: true`. Options: `default_model`, `context_window` (default 4096). Capabilities reported conservatively: streaming true, structuredOutput 'none', toolCalling false. |

## 4. Mock provider script

Given the last user message `m`, the reply is exactly:

```
Test provider (not AI). You said: "<m>"
```

split into pieces at every space (each piece keeps its trailing space), one `text`
event per piece, then `done` with `finishReason: 'stop'` and `model: 'fortress-mock'`.
If `m` is exactly `/fail`, it yields `error` with code `internal` after the first piece.
