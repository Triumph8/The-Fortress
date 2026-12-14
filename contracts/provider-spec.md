# Model-provider interface (normative)

## 1. Interface

```ts
interface ModelProvider {
  readonly id: string;
  readonly kind: string;               // 'mock' | 'openai-compatible' | 'apple-foundation' | 'mlx' | …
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
  responseSchema?: ResponseSchema;     // structured output, §5 (added in M3)
  tools?: ToolChannel;                 // tool calling, tools-spec.md §6 (added in M5)
}

type GenerateEvent =
  | { type: 'text'; delta: string }
  | { type: 'structured'; value: unknown }   // §5 (added in M3)
  | { type: 'tool-call'; id: string; name: string; arguments: unknown }   // tools-spec §6 (M5)
  | { type: 'tool-result'; id: string; ok: boolean }                      // tools-spec §6 (M5)
  | { type: 'done'; finishReason: 'stop' | 'length' | 'cancelled'; model: string }
  | { type: 'error'; error: ProviderError };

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

## 3. Kinds

| Kind | Locality | Notes |
|---|---|---|
| `mock` | on-device | Deterministic test provider. Its single model is `fortress-mock`, contextWindow 4096, streaming, tool calling only through `/tool` (§4). Its replies say they come from the test provider. **It is not AI.** |
| `openai-compatible` | from endpoint | LM Studio, llama.cpp server, Ollama `/v1`. `GET {endpoint}/models`, `POST {endpoint}/chat/completions` with `stream: true`. Options: `default_model`, `context_window` (default 4096), `tool_calling` (default false; the user's word that the loaded model can call tools). Capabilities reported conservatively: streaming true, structuredOutput 'none', toolCalling = the `tool_calling` option. Answers a structured request with `unsupported`. Tool calling: tools-spec §6. |
| `apple-foundation` | on-device | Apple's on-device model (FoundationModels, iOS 26+), only in the iPhone app (elsewhere `buildProvider` gives null). One model, `apple-on-device`, context from iOS (`contextSize`, iOS 26.4+) or 4096. Capabilities: streaming true, structuredOutput 'guided', toolCalling true (tools-spec §6), imageInput false. Unavailable reasons: `device-not-eligible` → unavailable, `apple-intelligence-off` → needs-user-action, `model-not-ready` → preparing, `ios-too-old` → unavailable. System messages become the session's instructions; earlier turns its transcript. Errors: context window → `context-overflow`; guardrail or refusal → `guardrail`; assets not ready or rate limited → `unavailable` (retryable); unsupported language or guide → `unsupported`; anything else → `internal`. Stop cancels the Swift task. |
| `mlx` | on-device | Open models run with MLX (mlx-swift-lm), only in the iPhone app. Option `model`: an id from the app's catalog (`MLX_CATALOG`: each model pinned to a Hugging Face commit, every file with its size and hash). Available only once that model's files are on the phone and were checked; otherwise needs-user-action ("Download it in Settings → On-device models"), or unavailable with the reason (`simulator`, `no-metal`, `ios-too-old`, `not-in-build`) or for an id the catalog lacks. One model per provider, with the catalog's context window (8192). Capabilities: streaming true, structuredOutput 'none' (a structured request → `unsupported`), toolCalling false, imageInput false. Qwen3 is asked not to think aloud, and any `<think>…</think>` is dropped. The prompt plus room for the reply must fit the context window, otherwise `context-overflow`. Stop cancels the Swift task. The model runs in the app; it never touches the network. |

## 4. Mock provider script

The mock answers a structured request (§5) with `unsupported`.

Given the last user message `m`, the reply is exactly:

```
Test provider (not AI). You said: "<m>"
```

split into pieces at every space (each piece keeps its trailing space), one `text`
event per piece, then `done` with `finishReason: 'stop'` and `model: 'fortress-mock'`.
If `m` is exactly `/fail`, it yields `error` with code `internal` after the first piece.

If `m` is `/tool <name> <JSON arguments?>` and the request has tools, it first yields
`tool-call` (id `call-1`), awaits the orchestrator's answer, yields `tool-result`, and the reply is
`Test provider (not AI). <name> returned: "<result>"` (or `failed:`), the result cut to 200
characters. Arguments that are not JSON are passed as a string (and then refused as not matching).

## 5. Structured output (M3)

A caller that needs data rather than prose sets `responseSchema`. A provider whose models report
`structuredOutput: 'none'` yields one `error` with code `unsupported`. Otherwise it yields exactly
one `structured` event, whose `value` matches the schema, then `done`; or an `error`. No `text`
events. The provider checks the value against the schema before yielding it (a mismatch is an
`internal`, retryable error), so callers can trust its shape.

`ResponseSchema` is a JSON Schema subset, the part Apple's guided generation can express, checked by
`checkResponseSchema` in core:

| type | keywords |
|---|---|
| `object` | `properties` (at least one; names `[A-Za-z_][A-Za-z0-9_]*`), `required`, `description` |
| `string` | `enum` (non-empty, unique), `description` |
| `integer`, `number` | `minimum`, `maximum`, `description` |
| `boolean` | `description` |
| `array` | `items`, `minItems`, `maxItems`, `description` |

The top level is an object; nesting is at most 6 levels; any other keyword is refused. Objects never
allow extra properties. An optional property may come back absent or `null`; `null` is removed
before the value is returned. Property order is kept (the model writes properties in that order):
the Apple provider sends it to Swift as `x-order` on each object.
