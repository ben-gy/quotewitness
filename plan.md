# Tool Plan: quotewitness

## Overview
- **Name:** quotewitness
- **Repo name:** quotewitness
- **Tagline:** Check every quotation in your draft against the source files on your own disk — which are exact, which were altered, which cite the wrong page, and which appear nowhere.

Queued in `IDEAS.md` as **veracite**. The name was killed during vetting and is recorded below;
everything else in this plan is the queued spec as corrected by measurement.

## Problem It Solves

You let an assistant draft over sources you already hold. Or you wrote the draft yourself six months
ago and pasted the quotations out of a reading pile you no longer remember the shape of. Either way
there are forty sentences in quotation marks and a folder of PDFs, and the only way to check them is
to open each PDF and Ctrl+F each quote — which fails silently whenever the quotation runs across a
line break (the source has a hyphen the quote does not), whenever the PDF uses an `ﬁ` ligature,
whenever the quote spans two pages, and always when a single word has been changed.

The query is "check if a quote is real in a pdf" — also "verify ai citations against sources",
"did chatgpt make up this quote".

## Why This Must Be Client-Side

1. **The two files are the two you cannot upload.** An unpublished draft and a pile of
   licensed/confidential source PDFs. Every product that does anything like this takes an upload.
2. **Volume.** A reading pile is hundreds of megabytes. Uploading it to check forty sentences is
   absurd; extracting it locally takes seconds.
3. **No account friction.** The moment of need is ten minutes before a supervisor sees the draft.

## Browser APIs / Libraries Used

| API / Library | What it does for us | Fallback if unsupported |
|---|---|---|
| `pdfjs-dist@6.2.108` **legacy** build | PDF text layer with per-item geometry (`transform`, `width`, `hasEOL`) | none — PDF is the primary source format |
| `mammoth@1.12.1` (`convertToHtml`) | .docx → HTML including footnotes/endnotes | none |
| `fflate@0.8.3` | EPUB (and the demo `sources.zip`) unzip | none |
| Web Workers (`type: 'module'`) | index build, alignment, DOCX/EPUB parse | none — the matcher is worker-only |
| `Intl.Segmenter` | word segmentation for CJK sources | whitespace tokeniser |
| Cache API (via `vite-plugin-pwa` precache) | full offline operation | online-only |
| `navigator.clipboard`, `navigator.share`, Blob download | artefact delivery | download always available |
| `fetch` (default OFF) | DOI/PMID/arXiv resolution against five CORS-open registries | the whole layer is off by default |

`pdf.js` runs on the **main thread**. It already parses inside its own worker, and nesting it was
measured at 2.3–3.4× slower (525 ms vs 1215 ms for a 15-page paper). Everything else — index,
alignment, DOCX, EPUB — runs in one dedicated worker.

## Workflow (input → process → output)

1. Drop a draft (`.md` / `.txt` / `.docx`) and the sources you hold (`.pdf` / `.docx` / `.epub` /
   `.txt` / `.md` / `.html`). Or press **Try a sample**.
2. Each source is extracted into one continuous character stream with a per-character origin map
   back to (file, page, offset); a **preflight table** reports how many characters came out of each
   file before any matching happens. Quotations are pulled out of the draft by delimiter. A word
   5-gram index over the sources finds candidates; a banded semi-global aligner confirms each one
   and produces a word-level diff.
3. You get `quote-audit.csv`, a self-contained `draft-annotated.html`, and on screen a table you can
   read: every quotation with its class, its file, its printed page, and the source context around
   the match.

## Non-Goals

- **No verdict about honesty.** It reports whether these words are in these files. Nothing else.
- **No OCR.** A file with no text layer is `UNSEARCHABLE` and is structurally excluded from the
  NOT FOUND census, not quietly failed.
- **No semantic/paraphrase tier, ever.** The premise is that a paraphrase is not a quotation; a
  semantic layer would blur the one distinction the product exists to draw.
- **No case-law.** No CORS-open case-law API exists, and the legal segment already has six products.
- **No plagiarism framing**, no similarity score, no percentage headline.
- **No rewriting of any input file.** Strictly read-only.

## Target Audience

A postgraduate researcher at 11pm with a chapter draft and a folder of PDFs, who has just read that
someone in their department was caught with a quotation that was not in the paper it was attributed
to. Also: journalists checking a piece against interview transcripts and reports, editors checking a
submission, and anyone who drafted over their own reading pile with an assistant's help.

Deliberately **not** aimed at litigators. See "Vetting record" below — that segment is served.

## Style Direction

**Tone:** careful, plain-spoken, first-person about its own limits. The interface says "I can only
check what I can read", not "Analysis complete."
**Colour palette:** warm paper white, ink-black text, a single indigo accent for interactive
chrome, and a separate semantic triple (green / amber / red) reserved exclusively for match classes
so the accent never competes with a verdict.
**UI density:** spacious. This is a reading interface — the primary object on screen is a paragraph
of source text with a span highlighted in it.
**Dark/light theme:** light. The audience is academic/professional, the content is prose, and the
comparison is to a page of a book.
**Reference tools for feel:** the readable end of Squoosh's restraint; a well-set journal page.

## Technical Architecture

- **Stack:** Vanilla TypeScript + Vite 7. No React — this is one workflow, not interacting panes.
- **Key libraries:** `pdfjs-dist` (legacy), `mammoth`, `fflate`. Nothing else at runtime.
  The tokeniser, rolling-hash index, aligner, word differ, folio harvester, CSV writer and HTML
  report writer are all first-party.
- **Worker strategy:** pdf.js on the main thread (it owns its own worker); one dedicated module
  worker for index + alignment + DOCX + EPUB.
- **Storage:** none. No IndexedDB, no OPFS, no localStorage for content. A build gate asserts the
  storage APIs never appear in `dist/**/*.js`, so "nothing is written to disk" stays literally true.

## The matching engine (as measured, not as originally specified)

**Index unit: word 5-grams**, not the 32-character shingles the queue spec asked for. Measured:
44.23 MB vs 6.06 MB index for a 6-PDF/40-page workload, recall 0.998 vs 0.983 at a 20-word quote
under 3 edits, and 13.6× lower alignment cost. Every CJK ideograph, kana and Hangul syllable is its
own token, so the same code path yields character 5-grams for space-free scripts.

**Confirmation: banded semi-global (free-end-gap) Needleman–Wunsch at word level**, first-party.
Row 0 is zeroed across the window so leading gaps are free *on the source side only* — the whole
quote must align, which is what stops a local alignment truncating a quote at its first mismatch and
reporting the truncated span as exact. Match +1, mismatch −1, gap −1; band `max(8, ceil(0.25·Q))`.
Measured 3.13 µs per confirmation. `fastest-levenshtein` was dropped: its API is `distance(a,b)` and
`closest(s,arr)` with no alignment and no cutoff, so it cannot produce the diff the product promises.

**Classification.** Q = quote words after ellipsis splitting; W = word edits.

| Class | Threshold |
|---|---|
| EXACT (as extracted) | W = 0 |
| EXACT WITH ELLIPSIS | every segment W = 0, ≥2 segments, gaps positive, increasing and < 400 words |
| NEAR MATCH | 0 < W ≤ max(1, ceil(0.10·Q)); sub-labelled ORTHOGRAPHIC when every edit is spelling-only |
| SUBSTANTIALLY ALTERED | above that, up to ceil(0.35·Q) |
| PINPOINT MISMATCH | orthogonal flag; only when a printed page number was actually recovered |
| FOUND IN A DIFFERENT SOURCE | matched in a file other than the cited one |
| NOT FOUND | nothing survived, Q ≥ floor, and no source is UNSEARCHABLE |
| NOT CHECKED | below the floor, or the only sources are UNSEARCHABLE |

Floor: **8 words or 40 normalised characters**, 16 characters for CJK runs. The 10%/35% boundaries
have no ground truth and ship as a slider with the diff always visible.

**Headline:** `X quotations checked · Y verified · Z need attention · W not checked`. Never a single
percentage, never a score.

## Printed page numbers — the measured design

The pinpoint check is a headline feature, but **only** with the architecture inverted from the
obvious one. Measured across 22 PDFs / 2,207 pages / 20+ distinct producers (pdfTeX, xdvipdfmx,
Distiller 4.05→11.0, Adobe PDF Library 9.9→17.0, InDesign CS5.5→18.1, Arbortext, 3B2, QuarkXPress,
Acrobat PDFMaker for Word, iText):

- **Tier 2 — harvesting the printed folio off the page — is PRIMARY.** 2,054/2,207 pages = 93.1%
  coverage, **177/177 correct** against external ground truth (PMC OA citation strings, the Federal
  Register API), 17/17 correct against folios read by eye, **zero wrong labels**.
- **`getPageLabels()` is corroboration only, never a source and never a fallback.** The natural
  "trust /PageLabels, harvest as backup" policy is **wrong on 75 of 181** ground-truth pages and
  invents 16/16 labels on a document that has no page numbers at all. The UN *Sustainable
  Development Goals Report 2023* carries non-identity labels silently off by +2 across 75
  consecutive pages.
- **Identity labels (1,2,3…) are treated as ABSENT.** Five of 22 documents carry them; in four the
  true printed first pages are 287, 818, 87 and 407.
- **Band is 22% of page height, not 8%.** The 8% the spec asked for costs 18 points of coverage —
  it misses every running-head folio (one 417-page book's folio sits at 13.5% of page height, a
  Senate document's at 78.8%).
- **The geometric guard is load-bearing.** A real folio sits at the same y, in at most two x
  columns, on every page of its run. Without the guard the harvester turns bibliography years into
  a folio series on a paper with no page numbers (9 of 16 pages labelled, all wrong). With it,
  those documents correctly yield nothing.
- Roman numerals are capped at 200 so the word "mix" (= 1009) is not a folio.

Where no folio is recovered the tool says "found on PDF sheet N" and **never uses the word wrong**.
DOCX pinpoint is disabled outright (OOXML stores no pagination). EPUB pinpoint requires an EPUB 3
`page-list` nav.

## Privacy & Trust Model

**Protected**
- Your draft and every source file. They are read with `FileReader`/`arrayBuffer()` and parsed in
  this tab. No upload, at any point, in any mode.
- Every artefact is generated in the tab and handed to you as a Blob.
- Nothing is written to disk — no IndexedDB, no Origin Private File System, no localStorage of
  content. Enforced by a build gate.

**Not protected**
- If you switch **Check identifiers online** on, the DOIs, PMIDs and arXiv ids *from your draft*
  are sent to five public registries. Those registries learn which papers you are citing. Nothing
  else is sent — not the quotations, not the draft text, not one byte of a source file. Off by
  default.
- The page load itself: GitHub Pages serves the bundle and sees your IP, as any web page does.
- A quotation that is genuinely in a source but whose extraction was mangled can be misreported.
  The guard list is long and every guard is tested, but this is the honest residual risk and the
  interface says so on every NOT FOUND row.

**Trust surface**
- The static bundle served from GitHub Pages, and the TLS chain to it.
- A Cloudflare Web Analytics beacon records anonymous page views — no cookies, no fingerprinting,
  no cross-site tracking; your files and data are never sent to it.
- Feedback you choose to send is sent to feedback.benrichardson.dev. Nothing is sent unless you open
  the feedback form and press Send; your files and data never are.
- `api.crossref.org`, `api.datacite.org`, `api.openalex.org`, `eutils.ncbi.nlm.nih.gov` and
  `api.semanticscholar.org` — **only** when you turn the identifier check on.

## UX Required Surfaces

Drop zone with a two-bucket layout (draft / sources) and paste-ingest for a pasted draft ·
"Try a sample" pill loading the bundled corpus through the real ingestion path · determinate
per-file progress with a page counter · preflight table before any result renders · event log
drawer with in-drawer ✕ and Escape · How it works modal · **Privacy** modal (protected / not
protected / trust surface) · About modal with benrichardson.dev and lab.benrichardson.dev ·
glossary tooltips for folio, pinpoint, text layer, n-gram, semi-global alignment · CSV +
annotated-HTML download, copy-to-clipboard, Web Share · Escape / Enter / Cmd-V shortcuts · sticky
footer.

Every overlay ships all four exits: ✕ control, backdrop `pointerdown`, Escape, and a real touch
sequence — with the global `[hidden] { display: none !important }` guard.

## Vetting record — what changed from the queued spec, and why

Eleven agents (five research dimensions, five refuters, one synthesiser) plus a second two-dimension
run. Corrections that bind this build:

1. **`veracite` is dead as a name.** PyPI `veracite` 0.2.1 (MIT, a BibTeX auditor resolving against
   Crossref/arXiv/OpenAlex/INSPIRE) and `tingrui-huang/veracite` ("Verify BibTeX citations…
   Detects AI-hallucinated references") are both direct functional competitors. `quoteproof`, the
   first replacement, was also killed: quoteproof.com is a live Oracle-quote-review business and
   quoteproof.app is a live invoice app marketing on the *identical* local-storage, no-account
   privacy pitch. `quotewitness` clears .com/.app/.dev/.io/.ai (all NXDOMAIN), npm, PyPI, and GitHub
   name *and* full-text search (0 results). Trademark status is UNVERIFIED — the USPTO endpoints
   returned 404/405/401 to every documented form.
2. **Do not re-aim at law.** A first pass recommended it on the strength of the AI-hallucination
   case database; the refuter established that Lexis+ Brief Analysis Quote Check already ships the
   exact verdict set *including the explicit pinpoint-page verdict*, that Clearbrief does quote
   verification against the user's own uploaded records inside Word at $300/month, and that the
   LawNext directory lists 23 products in the category. Academia is the under-served segment: every
   tool there stops at "does this reference exist".
3. **The competitive claim is narrow and must stay narrow.** Free, client-side, no upload, and
   against *your own arbitrary files* rather than a vendor corpus. Not "nobody does this".
4. **The real competitor is Ctrl+F**, and it is free and already open. The build is only justified
   because it defeats the documented failure modes Ctrl+F cannot: end-of-line hyphenation
   (mozilla/pdf.js#11752), ligature corruption (py-pdf/pypdf#1351), column and page spanning, and
   the single changed word. An exact-string matcher would lose to a keyboard shortcut.
5. **Forbidden strings.** No "byte-for-byte" or "verbatim against the file" (extraction is a
   reconstruction). No chance-coincidence percentage — the same statistic reads 0.00% at 6 documents
   and 3.17% at 81, so it is a property of corpus size, not of English. No "hallucination" or
   "fabricated" in any verdict. No audience number: the "~4M US graduate students" figure is
   UNVERIFIED (NCES postbaccalaureate ≈ 3.2M, fall 2021).
6. **`mammoth.extractRawText` silently drops all footnote and endnote text** (`lib/raw-text.js`
   walks only body children). A citation auditor that cannot see footnotes is broken by
   construction, so `convertToHtml` is mandatory.
7. **The pdf.js modern build is unusable**: 6.2.108 evaluates `typeof Iterator.prototype.join` at
   module top level in both `pdf.mjs` and `pdf.worker.mjs`, and uses `Map.prototype.getOrInsertComputed`
   and `Uint8Array.prototype.toHex`. Legacy costs +35,719 B gzip and is pinned with a comment saying
   why, so nobody "optimises" it back into a blank page.
8. **No fixed separator joins text items correctly across producers.** Measured, mutually exclusive:
   `join('')` fuses line ends on pdf-lib output; on Quartz output pdf.js emits one item per *word*
   and splits "the" into `"t"` / `""(hasEOL)` / `"he"`, so `join(' ')` and hasEOL-joining both
   produce "of t he same species". Assembly is geometry-derived.
9. **The demo corpus had a self-refuting bug.** `indexOf('CHAPTER II.', 200)` in the staged sample
   recipe hits Mill's *table of contents*, so the shipped PDF asserted a chapter title it contained
   none of — with two planted quotes hanging off it. Fixed, plus a build assertion that each
   excerpt's opening text matches its own title.

## Prior art inside this catalogue (standing-note rule 2)

Rule 2 does not block this build — `evalspill` (2026-08-18) shares only its word n-gram index,
609 of its 3,972 lines, and has zero document parsing, zero fuzzy matching and zero network; this
tool's centre of mass is a four-format document layer with page attribution. But the debt is
declared rather than hidden:

- The n-gram index primitive comes from `evalspill` (`core/text.ts`, `core/ngramindex.ts`).
- The pdf.js reading-order / hyphenation / page-span layer is the same problem `chunkforge`
  (`src/extract.ts`) already solved, and its `hasTextLayer` flag *is* the UNSEARCHABLE preflight.
- The modal dismissal contract, event-log drawer and build-gate script are `topicgap`'s.
