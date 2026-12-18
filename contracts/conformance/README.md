# Conformance vectors

Language-neutral test cases. **Every implementation of the Fortress core (TypeScript
now, Swift later) must pass all of them.** When behaviour changes, change the spec
and the vectors first, then both implementations.

| Folder | Spec | Runner (TypeScript) |
|---|---|---|
| `policy/` | `policy-spec.md` §1–3 | `packages/core/test/conformance.test.ts` |
| `provider-selection/` | `policy-spec.md` §4 | same |
| `memory-rules/` | `memory-spec.md` | same |
| `prompt-assembly/` | `prompt-spec.md` | same |
| `export-import/` | `bundle-spec.md` | same |
| `web/` | `web-spec.md` §2–§5 | same |

## File format

Each file is a JSON array of cases: `{ "name": string, "input": …, "expected": … }`.
Cases are independent.

### String expansion

To keep long test strings readable, any JSON value of the form
`{ "$pad": [prefix, fill, length] }` must be replaced, before the case runs, by
`prefix` followed by `fill` repeated until the string is exactly `length` UTF-16
code units long. Example: `{ "$pad": ["h0-", "x", 6] }` → `"h0-xxx"`.

In bundle vectors, a file whose name starts with `originals/` is given as `{ "$bytes": [..] }`:
an array of byte values that must be turned into the file's bytes before the case runs.

### Clocks and IDs

Where a case needs the current time it gives `"now"`; where it needs new IDs it gives
`"ids"` (a list, consumed in order). Implementations inject these instead of using
the real clock or random IDs.

### `.jsonl` files in export vectors

Bundle files are given as `"data/x.jsonl": [ {row}, {row} ]`. The runner serialises each
row with a JSON encoder and joins lines with `\n`, so the vector describes the
content, not the byte formatting. A plain string value is used verbatim as the file's text
(used to test unparseable lines).
