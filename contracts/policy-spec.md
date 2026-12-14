# Network policy and provider selection (normative)

Both implementations (TypeScript `packages/core`, Swift `FortressCore`) must behave
exactly as described here. Vectors in `conformance/policy/` and
`conformance/provider-selection/` are the tests.

## 1. Localities

| Locality | Rank | Meaning |
|---|---|---|
| `on-device` | 0 | Runs inside the app on this device. Never touches the network. |
| `local-network` | 1 | Another machine or process reached over the network, on a private address (e.g. LM Studio). |
| `internet` | 2 | Anything else (cloud APIs, public hosts). |

### 1.1 Classifying an endpoint URL

`classifyEndpoint(url)`:

1. If the URL cannot be parsed, or its scheme is not `http` or `https` → `internet`
   (the most restrictive; it will be blocked unless the user allowed the internet).
2. Lower-case the host and strip IPv6 brackets.
3. `local-network` if the host is any of:
   * `localhost`, or ends with `.localhost` or `.local`
   * IPv4 in `127.0.0.0/8`, `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16`, `169.254.0.0/16`
   * IPv6 `::1`, or starting with `fc`, `fd` (unique local) or `fe80:` (link local)
4. Otherwise → `internet`.

Providers whose kind runs in-process (`mock`, `apple-foundation`, `mlx`, `llama-cpp`)
are `on-device` regardless of endpoint. Locality is always **derived**, never stored.

## 2. Policy settings

| Key | Type | Default |
|---|---|---|
| `network.local_network.enabled` | boolean | `false` |
| `network.internet.enabled` | boolean | `false` |

A missing setting means its default. Any non-boolean value is treated as `false`.

## 3. `checkPolicy(locality, settings)`

* `on-device` → `{ allowed: true }`
* `local-network` → allowed iff `network.local_network.enabled === true`,
  otherwise `{ allowed: false, reason: "local-network-disabled" }`
* `internet` → allowed iff `network.internet.enabled === true`,
  otherwise `{ allowed: false, reason: "internet-disabled" }`

The internet switch does **not** imply the local-network switch, or the reverse.
The egress layer re-classifies the actual request URL and applies this check to
every request; a provider's claimed locality is never trusted.

### 3.1 Redirects and downloads

Requests never follow redirects, with one exception: a file download (`Egress.download`, used
for MLX model files) to an `internet` URL. There the gateway follows up to 5 redirects itself.
Each hop must be `https` and classify as `internet`; it is policy-checked and audited like a new
request (`outcome: "redirected"` with the target, without its query string). A hop to a
`local-network` address or to plain `http` is blocked and audited, even with Local network on:
a server on the internet must not be able to send the app into the home network. A download's
`timeoutMs` is how long the server may stay silent, not the whole transfer.

## 4. Provider selection

Input: the provider list (each `{ id, locality, enabled, status }`, where `status` is
`available | unavailable | preparing | needs-user-action` plus the model list), the
policy settings, an optional `preferredProviderId` (agent preference, later phases)
and an optional `defaultProviderId` (user setting).

1. **Intended provider:** the preferred provider if set and enabled; else the default
   provider if set and enabled; else the enabled provider with the lowest locality
   rank (ties broken by `id`, ascending, in code-point order). If no provider is
   enabled → result `{ provider: null, reason: "not-configured" }`.
2. **Origin rank** = the intended provider's locality rank.
3. **Candidates**, in order: the intended provider, then every other enabled provider
   with locality rank **≤ origin rank**, sorted by rank and then `id`.
   A provider of a *higher* rank is never a candidate. This rule is what forbids
   silently falling back from a local model to the cloud.
4. The first candidate that is policy-allowed **and** has status `available` **and**
   has at least one model is chosen → `{ provider: <id>, fallback: <bool> }`, where
   `fallback` is true if it is not the intended provider.
5. If none qualifies, the reason is derived from the **intended** provider:
   `policy-blocked` if the policy denies it, otherwise `unavailable`.

### 4.1 Model selection

Agent model preference (later phases) → the provider config's `default_model` → the first
model the provider reports. If a requested model is not in the provider's list, the
provider still receives it (servers may load models on demand).
