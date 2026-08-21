# quotewitness

**Check every quotation in your draft against the source files on your own disk — which are exact,
which were altered, which cite the wrong page, and which appear nowhere.**

Live: https://quotewitness.benrichardson.dev

---

## what it is

You have a draft with forty sentences in quotation marks, and a folder of PDFs. The only way to check
them is to open each PDF and Ctrl+F each quotation — which fails silently whenever the quotation runs
across a line break (the source has a hyphen the quotation does not), whenever the file uses an `ﬁ`
ligature, whenever the passage spans a page break or two columns, and always when a single word has
been changed.

quotewitness reads the files, puts their text back into reading order, and tells you for every
quotation: **exact** (with the file and the printed page), **near match** (with the word-level diff),
**substantially altered**, **pinpoint mismatch** (you cited page 14, it is on printed page 20),
**found in a different source**, or **not found**. Nothing is uploaded — the draft and the sources
are read and parsed in the tab.

Other citation checkers verify that a reference *exists*. This one verifies that the sentence you put
in quotation marks is actually on the page you cited. That is a narrower claim than it sounds, and it
is the honest one: tools that do this well already exist for lawyers, against proprietary case-law
databases, at enterprise prices. None of them can open the folder of papers on your laptop.

It is aimed at researchers, journalists, editors and anyone who drafted over their own reading pile
with an assistant's help.

## what it will not tell you

It observes whether words appear in files. It does not know why they differ, and it says so:

- **"Exact" means exact against the text extracted from the file**, not against the file's bytes.
  Extraction repairs words broken across lines, joins lines with a space and decomposes ligatures, so
  a match can be genuine even where the characters differ.
- **A file with no text layer is `unsearchable`** and is structurally incapable of producing a
  *not found*. If any file in the pile cannot be read, no quotation is reported missing at all — the
  tool cannot distinguish "absent" from "inside the file I could not read", so it abstains and says
  which file is in the way.
- **A pinpoint is never called wrong** unless a printed page number was genuinely recovered for that
  page and the two independent sources of it agreed.
- The words *fabricated*, *hallucination* and *plagiarism* appear in no verdict. A build gate fails
  the release if they get into the bundle.

## how it works

```
draft (.md/.txt/.docx) ─┐
                        ├─► quotation extraction (delimiters, blockquotes, ellipsis splitting)
sources ────────────────┘
  .pdf  → pdf.js text layer → geometry-derived line assembly → column split → running-head
          removal → hyphenation repair → one continuous stream + a page map
  .docx → mammoth convertToHtml (footnotes included) → text
  .epub → fflate unzip → spine order → text
                        │
                        ▼
          NFKC normalisation with an exact per-character origin map
                        │
                        ▼
          word tokenisation (hyphens and apostrophes are joiners)
                        │
                        ▼
          word 5-gram index over every source  ──►  candidate positions
                        │
                        ▼
          banded semi-global alignment  ──►  verdict + word-level diff
                        │
                        ▼
          quote-audit.csv  +  draft-annotated.html
```

### the decisions that took measurement

**Word 5-grams, not character shingles.** The index is 6.06 MB where 32-character shingles are
44.23 MB, recall is 0.998 against 0.983 for a 20-word quotation carrying three edits, and alignment
costs 13.6× less — character shingles produce vastly more spurious candidates and every one is a full
alignment nobody needed.

**Semi-global alignment, never local.** Free end gaps on the *source* side only. A local aligner
given a twenty-word quotation with a changed fourth word returns the first three words as a perfect
hit and reports EXACT against a three-word span. That failure would turn a misquotation checker into
a misquotation launderer, and there is a test named after it.

**Hyphens and apostrophes are intra-word joiners and are dropped from the token.** "well-known" and
"wellknown" become the same token, and so do "sub-stantial" and "substantial". Nobody can tell from
the bytes whether a surviving hyphen was the author's or the typesetter's — this makes the ambiguity
stop mattering, on both sides, and it disposes of straight-versus-curly apostrophes at the same time.

**No fixed separator joins PDF text items correctly.** Measured, on two producers, mutually
exclusive: `join('')` fuses line ends on one, and on the other pdf.js emits one item per *word* and
splits "the" into `"t"` / `""` / `"he"`, so joining on a space produces "of t he same species". The
separator is derived from the actual horizontal gap instead.

**The printed page number is harvested off the page, and `getPageLabels()` only corroborates it.**
Measured over 24 documents and 3,429 pages spanning 17 distinct PDF producer strings and around eight
layout engines: harvesting the folio covers roughly 88–90% of pages on its own and about 96% once the
file's own labels are used as a cross-check, with **no wrong label observed** on any page whose true
number could be established independently. Believing `getPageLabels()` first is wrong on 41% of the
pages it labels in that corpus — four journal articles carry `1, 2, 3…` while their true printed
first pages are 287, 818, 87 and 407, and one UN flagship report is silently off by two across 75
consecutive pages. Labels are used only after a degeneracy filter (the share of non-blank labels that
merely restate the sheet index must be under 0.6), and where the two sources disagree the tool
abstains rather than accusing.

**The band is 22% of page height and the geometric guard is load-bearing.** An 8% band costs 18
points of coverage — it misses every running-head folio. Without the guard (a real folio sits at the
same height, in at most two columns, on every page of its run) the harvester turns bibliography years
into a folio series on a paper that has no page numbers at all.

**pdf.js legacy build, on the main thread.** The modern 6.2.108 build evaluates
`Iterator.prototype.join` at module top level and uses `Map.prototype.getOrInsertComputed` and
`Uint8Array.prototype.toHex`; on an engine missing any of them it blanks with no error and extracts
nothing. Legacy costs +35,719 bytes gzipped and a build gate byte-compares the shipped worker against
it. Main thread because pdf.js already owns a worker, and nesting two was measured 2.3–3.4× slower.

**`mammoth.convertToHtml`, never `extractRawText`.** `extractRawText` walks only the body children of
the document part, so it silently returns nothing for footnotes and endnotes — and in academic prose
that is where the quotations mostly live.

## browser APIs used

- **pdf.js (`pdfjs-dist` legacy)** — the PDF text layer, with per-item geometry
- **Web Workers** — the index, every alignment, and DOCX/EPUB parsing
- **`Intl.Segmenter`-class tokenisation** — CJK characters as individual tokens
- **Cache API** via `vite-plugin-pwa` — full offline operation, installable
- **`navigator.clipboard`, `navigator.share`, Blob download** — artefact delivery
- **`fetch`** — the identifier check, and only when you switch it on

## security / privacy model

**Protected**
- Every file you drop in. Read with the browser's file reader, parsed in the page. No upload, in any
  mode, at any point. There is no server behind this page to upload to.
- Every quotation, every result, and both artefacts — assembled locally and handed to you as a Blob.
- None of your text written to disk: no IndexedDB, no Origin Private File System, no localStorage of
  content. A build gate refuses to publish if those APIs appear in first-party code (the pdf.js
  chunks are excluded — they feature-detect storage APIs they never reach here).
- The one thing written to disk is the app itself: about 2.5 MB of bundle, icons and bundled samples
  precached by the service worker, which is what makes the offline claim below true. That cache holds
  the tool, never your files.
- It works fully offline once installed.

**Not protected**
- With **Check identifiers online** switched on (off by default), the DOIs, PMIDs and arXiv ids *from
  your draft* go to four public registries: `api.crossref.org`, `api.datacite.org`,
  `api.openalex.org` and `eutils.ncbi.nlm.nih.gov`. Those registries learn which papers you
  cite. Nothing else is sent — not the quotations, not the draft, not one byte of a source file.
  Requests are serialised at three per second. A registry that cannot be reached is reported as
  *not checked*, never as a finding about the identifier.
- Loading the page: GitHub Pages serves the bundle and sees your IP, as any website does.
- The limits of extraction. A quotation genuinely present in a source can be misreported if the text
  came out of the file mangled. Every guard is in place and tested; this is the honest residual risk,
  and it is why every *not found* row shows what was actually read.

**Trust model**
- The static bundle served from GitHub Pages, and the TLS chain to it.
- A Cloudflare Web Analytics beacon records anonymous page views — no cookies, no fingerprinting, no
  cross-site tracking; your files and data are never sent to it.
- Feedback you choose to send goes to `feedback.benrichardson.dev`. Nothing is sent unless you open
  the feedback form and press Send; your files and data never are.

## what is not measured

- **Un-OCR'd scans, right-to-left scripts and CJK documents.** The page-numbering corpus was 24
  born-digital, professionally typeset academic and government PDFs plus two Internet Archive scans.
  Coverage on messier files should be assumed lower.
- **CJK tokenisation.** Each ideograph, kana and Hangul syllable is its own token, which yields
  character 5-grams through the same code path. The arithmetic is now covered by regression tests —
  it shipped with a typed array sized at one token per two characters, which silently corrupted every
  passage past its seventeenth character and reported verbatim Chinese quotations as NOT FOUND — but
  segmentation *quality* is still unmeasured: no real CJK document was available to test against, and
  a per-character 5-gram is a cruder unit than a word 5-gram.
- **Mobile throughput.** Text extraction measured 3.5 ms/page on desktop Node; assume several times
  that on a phone.

## stack

- Vite 7 + vanilla TypeScript
- `pdfjs-dist` 6.2.108 (legacy), `mammoth` 1.12.1, `fflate` 0.8.3 — and nothing else at runtime
- Vitest, 176 tests
- GitHub Pages, deployed by GitHub Actions

The normaliser, tokeniser, five-gram index, semi-global aligner, word differ, quotation extractor,
folio harvester, markup reader, CSV writer and HTML report writer are all first-party. No cookies, no
fingerprinting, no third-party fonts.

## local development

```bash
npm install
npm run dev      # vite dev server on :5173
npm test         # 176 tests, including the end-to-end run over the demo corpus
npm run build    # typecheck, build, and run the release gates
npm run preview  # serve dist/ locally on :5199
npm run sample   # rebuild the demo corpus (needs poppler and imagemagick)
```

`npm run sample` typesets public-domain excerpts of Darwin, Malthus and Mill into PDFs, **measures**
which page every sentence landed on, and only then writes the draft that quotes them — so the demo's
answer key can never drift out of step with the files it describes. `tests/sample.test.ts` asserts
every one of its ten planted quotations.

## deploying

A push to `main` runs `.github/workflows/deploy.yml`: tests, build, gates, then Pages. The custom
domain is pinned by `public/CNAME`.

## license

[GNU Affero General Public License v3.0 or later](./LICENSE), with an attribution requirement added
under section 7(b) — see [ADDITIONAL-TERMS.md](./ADDITIONAL-TERMS.md).

In short: you may run, modify, redistribute and even sell this, but if you distribute it — or run a
modified version where other people can reach it — you have to publish your source under the same
licence and keep the attribution. A separate commercial licence without those obligations is
available on request: <hi@ben.gy>.

Third-party components keep their own licences — see
[THIRD-PARTY-NOTICES.md](./THIRD-PARTY-NOTICES.md).
