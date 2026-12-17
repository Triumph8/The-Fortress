# Knowledge library (normative)

Reference knowledge is kept **apart from personal memory**: separate tables, separate
retrieval, separate prompt section. Importing a document never creates a memory.

## 1. Collections

Named groups of documents (`name` unique, case-insensitive). Initial collections, created
once on first run and then fully user-controlled (rename, edit, export, delete):
Fortress Identity · Scripture and Theology · Voltage Universe · Literature and Fiction ·
Fitness and Martial Arts · Technology and Development · Finance and Vanguard ·
Recipes and Household · Survival and Practical Skills · Language and History.
Deleting a collection deletes its documents, their chunks, index entries, notes and originals.

## 2. Import pipeline

```
file ─▶ detect format ─▶ extract (text blocks + metadata + problems + confidence)
     ─▶ duplicate check ─▶ chunk ─▶ store original + document + chunks (one transaction)
     ─▶ keyword index (automatic) ─▶ semantic index (only if an embedding provider is available)
```

**Formats and statuses**

| Format | Detected by | Extraction |
|---|---|---|
| `txt` | `.txt`, `.text`, or no extension, and valid text | UTF-8; if invalid, Latin-1 with a warning (confidence 0.8) |
| `markdown` | `.md`, `.markdown` | as text; title from front matter or first `#` heading; headings tracked |
| `html` | `.html`, `.htm`, `.xhtml`, or text starting `<html` / `<!doctype html` | tags removed, scripts/styles dropped; `<title>`, author meta |
| `docx` | zip with `word/document.xml` | paragraphs; Heading/Title styles; `docProps/core.xml` title, creator, modified |
| `epub` | zip with `mimetype` = `application/epub+zip` | spine order; OPF title, creator; chapter headings |
| `pdf` | `%PDF-` | text per page with page numbers; title/author from document info; pages with no text layer through OCR when the platform has it |
| `image` | PNG, JPEG, GIF, WebP, TIFF, HEIC signatures | OCR when the platform has it (each TIFF frame is a page); otherwise needs OCR |

**Text recognition (OCR)** is optional (`ExtractorOptions.ocr`, an `OcrReader`; the iPhone has
it through Vision, the browser does not). Recognised text is never passed off as the document's
own text layer:
* an image read by OCR gets a `warning` naming OCR and its mean confidence, and its extraction
  confidence is 0.9 × the OCR confidence;
* a PDF asks OCR only for the pages with no text layer; the pages it read get one `warning`
  listing them with their mean confidence; pages where it found nothing stay an `error`. The
  confidence is (0.85 × text-layer pages + 0.9 × Σ OCR confidence) ÷ pages;
* if OCR fails, the file is kept as `needs_ocr` with the failure as an `error`.

| Status | Meaning |
|---|---|
| `indexed` | all content extracted and indexed |
| `partial` | some content could not be extracted; problems list what |
| `needs_ocr` | no text layer (image or scanned PDF). The original is **kept** for OCR later |
| `failed` | extraction failed; original kept, problems explain why |
| (rejected) | unknown or unsupported format: **nothing is stored**, the user gets a clear error |

Problems are `{level: "warning" | "error", message}`. Nothing is dropped silently: skipped
content (e.g. an unreadable chapter) is listed as a problem.

**Metadata.** Title: detected → else file name without extension (`title_source`
`detected` / `filename`); the user can correct it (`user`), and re-indexing never overwrites
user-corrected title or author. Every document keeps: original file name, title, author,
origin, import date, source last-updated date (when known), collection, usage notes,
status, extraction confidence, page count, problems.

**Duplicates.** Same original bytes (SHA-256) or same normalised text (SHA-256 of the text
lower-cased with whitespace collapsed) in the **same** collection → not imported, reported
as a duplicate of the existing document. In another collection → imported with a warning.

## 3. Chunking: `chunkBlocks(blocks, {maxChars = 2000, overlapChars = 200})`

Input blocks: `{text, page: int|null, heading: string}`.

1. **Paragraph units.** Each block's text is split on blank lines (`\n` + optional
   whitespace + `\n`). Each paragraph: whitespace runs collapsed to one space, trimmed;
   empty ones dropped. A unit carries the block's page and heading and `sep = "\n\n"`.
2. **Long units.** A unit longer than `maxChars` is split into sentences at whitespace
   that follows `.`, `!` or `?`. A sentence still longer than `maxChars` is split at the
   last space at or before position `maxChars` (piece = text before the space, rest =
   text after it); with no such space (or a space at 0), at `maxChars` exactly. The first
   piece keeps the unit's `sep`; later pieces have `sep = " "`, or `""` after a split
   with no space.
3. **Packing.** Units are added in order to the current chunk, whose text is the first
   unit's text followed by each later unit's `sep + text`.
   * A unit whose heading differs from the current chunk's heading first **closes** the
     current chunk (no overlap is carried).
   * If adding a unit would make the chunk longer than `maxChars`, the chunk is closed.
     The next chunk starts with the **overlap**: the longest run of units at the end of the
     closed chunk whose joined text is at most `overlapChars`, and which has fewer units
     than the closed chunk. If overlap + the new unit would exceed `maxChars`, the overlap is dropped.
   * The first unit of a chunk contributes no `sep`.
4. Each chunk records `ordinal` (0-based), `text`, `heading`, `page_start` / `page_end`
   (smallest and largest non-null page of its units, else null).

## 4. Retrieval

* **Keyword (always available, offline):** SQLite FTS5 with BM25 ranking.
  `ftsQuery(text)`:
  1. Double-quoted phrases in the input are taken first, in order: their words (letter or
     digit sequences, lower-cased, none dropped) joined by one space form a phrase term.
  2. Words: the remaining text lower-cased, sequences of Unicode letters or digits. Single
     letters are dropped (single digits kept).
  3. Stop words (list below) are dropped, unless every word is a stop word.
  4. Terms (phrases first) are de-duplicated in order, at most 16, each wrapped in double
     quotes and joined by `" OR "`. No terms → no query.
  Stop words: a an and are as at be but by can could did do does down for from he her his
  how i if in into is it its me my no not of on or our out she should so than that the
  their them then there they this to up was we what when where which who why will with
  would you your about
* **Passage references (exact first):** keyword search splits "John 3:16" into words found on
  almost every page ("3", "16"), so references are looked up exactly.
  * `passageReferences(text)`: each match, left to right, of an optional book number `1`–`3`
    and spaces, then a word of letters (not preceded by a letter or digit), spaces, a chapter
    (1–3 digits), optional spaces, `:`, optional spaces, a verse (1–3 digits, not followed by a
    digit). The word is lower-cased; chapter and verse lose leading zeros. A word that is a stop
    word is skipped ("at 3:15" is a time). Duplicates are dropped; at most 4.
  * `referenceQuery(refs)`: for each reference the phrase `[number] word chapter verse`
    (space-separated), each in double quotes, joined by `" OR "`. No references → no query.
  * `containsReference(ref, text)`, case-insensitive: the text contains the word (not preceded by
    a letter or digit), spaces, the chapter, optional spaces, `:`, optional spaces, the verse, not
    followed by a digit (leading zeros allowed). With a book number, the number and spaces come
    just before the word. Without one, the word must not follow a digit and spaces, so
    "1 John 3:16" does not count as "John 3:16".
  * In search: the reference query's first 20 keyword results (BM25 order) that contain one of
    the references, at most 3, come first, in that order, each with its fused score (or
    `1/61` when it is in neither list); then the fused results without them.
* **Semantic (only with an embedding provider):** cosine similarity of the query vector
  against chunk vectors stored for the same `model_key`. Providers: an OpenAI-compatible
  `/v1/embeddings` server on the device or local network (`model_key` from the server and
  model), or on the iPhone the system's built-in sentence embedding (setting
  `embedding_provider_id` = `on-device:<language>`, `model_key` =
  `apple-nl-sentence:<language>:r<revision>:d<dimension>`, so a new system revision gets a new
  index). A zero vector (text the embedding cannot place) matches nothing. Without a provider the response says
  `semantic: {available: false, reason}` and keyword results are still returned.
* **Hybrid:** reciprocal-rank fusion, `score(id) = Σ 1/(60 + rank)` over the lists the id
  appears in (rank from 1). Sort by score descending, then best rank, then id.
* **Filters:** collection IDs (isolation: results only from those collections), format, author.
* **Citations:** `citationLabel` = title; then `" — " + author` if known; then `", p. N"` or
  `", pp. N–M"` (en dash) when pages are known, else `", § " + heading` when a heading is known.
* **Relevance tracking:** every retrieval is recorded with its query, mode, collections and
  ranked results; results used in a reply are linked to the user message that asked.

## 5. Source integrity in answers

Retrieved passages are given to the model as quoted, numbered reference material (prompt-spec).
The editable safety rules ask the model to quote with quotation marks and the citation number,
to say when it summarises, and to label its own inferences. In the interface, retrieved passages
are shown verbatim as quotations with their source, apart from the AI-generated reply. Source
notes are labelled `quotation`, `summary`, `interpretation` or `inference`, and `user` or `ai`.
