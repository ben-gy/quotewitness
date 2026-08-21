// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Putting a quotation in its place — or honestly failing to.
 *
 * THE ASYMMETRY THAT SHAPES THIS FILE: a false EXACT is embarrassing, but a
 * false NOT FOUND is an accusation. Somebody deletes a correct quotation, or
 * emails a colleague to ask why they invented one. So every path that could
 * produce NOT FOUND is gated, and the gates are listed where they are applied:
 *
 *   - a source with no text layer NEVER produces NOT FOUND; it is excluded from
 *     the census entirely (see `searchable`)
 *   - nor does a source that could not be OPENED. It stays in the corpus with
 *     nothing indexed, precisely so that it reaches the abstention below and the
 *     "what I searched" list (see `buildCorpus`)
 *   - a quotation below the length floor is NOT CHECKED, not NOT FOUND
 *   - a segment too short to index is searched EXHAUSTIVELY rather than skipped,
 *     and where that cannot settle it the whole quotation is NOT CHECKED — never
 *     EXACT over a fragment nobody looked at (see `shortMatch`)
 *   - a segment found in no source is charged every word it contains, and its
 *     words are shown as insertions, so half an invented quotation cannot pass
 *     as a "near match"
 *   - grams are confirmed against the real tokens, never trusted as fingerprints
 *   - running heads are stripped before assembly so a cross-page quotation is
 *     not cut in half by "48 Chapter 3"
 *   - hyphens and apostrophes are joiners, so line-broken words still match
 *   - every NOT FOUND carries the list of files searched and their character
 *     counts, so the user can see what was actually looked at
 */

import type { DraftQuote, ExtractedSource, QuoteResult, MatchClass, WordEdit } from '../types.ts';
import { normalise } from './normalise.ts';
import type { Normalised } from './normalise.ts';
import { tokenise, tokenStrings } from './tokens.ts';
import type { Tokens } from './tokens.ts';
import { buildIndex, findCandidates, gramsOf, GRAM_K } from './ngram.ts';
import type { GramIndex } from './ngram.ts';
import { align, bandFor } from './align.ts';
import { meetsFloor } from './quotes.ts';

/** A gram must never span two sources, so four dead tokens sit between them. */
const SENTINEL = 0xdeadbeef;
const SENTINEL_RUN = GRAM_K - 1;

/** Candidate alignments examined per segment. Truncation is reported, never silent. */
const MAX_CANDIDATES = 64;

/** Words of source text shown either side of a match. */
const CONTEXT_WORDS = 25;

/** The largest edit ratio at which we still call something a match at all. */
export const ALTERED_CEILING = 0.35;

interface SourceIndexEntry {
  source: ExtractedSource;
  norm: Normalised;
  tokens: Tokens;
  words: string[];
  /** Where this source's tokens begin in the global stream. */
  base: number;
}

export interface Corpus {
  entries: SourceIndexEntry[];
  hashes: Uint32Array;
  index: GramIndex;
  /** Global token index -> position in `entries`, or -1 for a sentinel. */
  owner: Int32Array;
  searchable: number;
  totalTokens: number;
}

export function buildCorpus(sources: ExtractedSource[]): Corpus {
  const entries: SourceIndexEntry[] = [];
  let total = 0;
  for (const source of sources) {
    // A SOURCE THAT FAILED TO OPEN IS KEPT, WITH NOTHING INDEXED.
    //
    // It used to be dropped here (`if (source.error) continue`), which removed
    // it from `entries` — and `entries` is the only thing the abstention guard
    // in matchQuote and the "what I searched" disclosure can see. A pile of one
    // readable file plus one password-protected PDF therefore returned NOT
    // FOUND: the strongest verdict this tool has, an accusation of fabrication,
    // issued about a file it had never opened, with a disclosure that did not
    // even name the file. The sole difference between abstaining and accusing
    // was whether extraction threw — which is the strictly worse case.
    //
    // Its text is deliberately NOT indexed. Whatever partial text survived a
    // failed parse is not a reading of the file, and a `pages` array that
    // extraction never populated cannot locate a match. The entry exists to be
    // disclosed and to count toward the abstention, not to be searched.
    const readable = source.error ? '' : source.text;
    const norm = normalise(readable);
    const tokens = tokenise(norm.text);
    entries.push({ source, norm, tokens, words: tokenStrings(norm.text, tokens), base: 0 });
    total += tokens.length + SENTINEL_RUN;
  }

  const hashes = new Uint32Array(total);
  const owner = new Int32Array(total).fill(-1);
  let at = 0;
  entries.forEach((entry, i) => {
    entry.base = at;
    hashes.set(entry.tokens.hashes, at);
    owner.fill(i, at, at + entry.tokens.length);
    at += entry.tokens.length;
    for (let s = 0; s < SENTINEL_RUN; s++) hashes[at + s] = SENTINEL;
    at += SENTINEL_RUN;
  });

  return {
    entries,
    hashes,
    index: buildIndex(hashes),
    owner,
    // A file that never opened is not searchable either, whatever flags the
    // producer happened to set on it.
    searchable: entries.filter((e) => !e.source.unsearchable && !e.source.error).length,
    totalTokens: total,
  };
}

/**
 * The files in the pile that cannot answer the question, and why.
 *
 * The two reasons need different words, and conflating them is a lie about a
 * file the user can still act on. `unsearchable` means the file opened and
 * there is no text in it — a scan; the fix is OCR. `error` means the file never
 * opened at all — a password, a corrupt archive, a mislabelled format; OCR
 * would not help and telling the user it would sends them down the wrong road.
 */
function unreadableNote(corpus: Corpus): string | null {
  const unopened = corpus.entries.filter((e) => e.source.error).map((e) => e.source.name);
  const blank = corpus.entries.filter((e) => !e.source.error && e.source.unsearchable).map((e) => e.source.name);
  const parts: string[] = [];
  if (unopened.length > 0) parts.push(`${nameList(unopened)} could not be opened`);
  if (blank.length > 0) parts.push(`${nameList(blank)} ${blank.length === 1 ? 'has' : 'have'} no text layer`);
  return parts.length > 0 ? parts.join(', and ') : null;
}

function nameList(names: string[]): string {
  return names.length <= 3 ? names.join(', ') : `${names.slice(0, 3).join(', ')} and ${names.length - 3} more`;
}

/**
 * The pages inside otherwise-readable files that this search was blind to.
 *
 * A file with NO text layer takes the whole question off the table — that is
 * `unreadableNote` above, and the quotation is never called missing. A file with
 * SOME scanned pages is the awkward middle: the rest of it searched perfectly
 * well, so the search is worth reporting, but a confident NOT FOUND over a book
 * with a photographed plate at page 112 is still an accusation resting on pages
 * nobody read. The preflight table warns about those pages before the run; this
 * carries the same warning onto the verdict itself, where the accusation is
 * actually made. It is deliberately NOT an abstention: a 400-page book with one
 * plate would otherwise never be able to answer anything.
 */
function blindPagesNote(corpus: Corpus): string | null {
  const parts: string[] = [];
  // Counted across every file, not per file: three blind sheets in one document
  // are still "those pages", and pluralising on the number of FILES produced
  // "mixed.pdf pages 4, 5, 6 — that page has no text layer".
  let blind = 0;
  for (const entry of corpus.entries) {
    if (entry.source.unsearchable || entry.source.error) continue;
    const sheets = entry.source.pages.filter((p) => p.imageOnly).map((p) => p.sheet);
    if (sheets.length === 0) continue;
    blind += sheets.length;
    const shown = sheets.length <= 6 ? sheets.join(', ') : `${sheets.slice(0, 6).join(', ')} and ${sheets.length - 6} more`;
    parts.push(`${entry.source.name} ${sheets.length === 1 ? 'page' : 'pages'} ${shown}`);
  }
  if (parts.length === 0) return null;
  return `${parts.join('; ')} — ${
    blind === 1 ? 'that page has' : 'those pages have'
  } no text layer. If this passage is on ${
    blind === 1 ? 'it' : 'one of them'
  }, I could not have found it, and this is not evidence that it is missing.`;
}

interface SegmentMatch {
  entryIndex: number;
  /** Token position, global. */
  start: number;
  end: number;
  hardEdits: number;
  orthoEdits: number;
  quoteWords: number;
  diff: QuoteResult['diff'];
  score: number;
  truncatedCandidates: number;
}

/**
 * The tokens of `[lo, hi)` as they are actually written in the source file,
 * rather than as normalised for matching.
 *
 * Built only for the window that is about to be aligned — a display copy of
 * every token in the whole corpus would double its memory for the sake of a few
 * dozen words that end up on screen.
 */
function displayWords(entry: SourceIndexEntry, lo: number, hi: number): string[] {
  const out: string[] = [];
  for (let t = lo - entry.base; t < hi - entry.base; t++) {
    const start = entry.norm.map[entry.tokens.starts[t]];
    const end = entry.norm.map[entry.tokens.ends[t]];
    out.push(entry.source.text.slice(start, end).trim() || entry.words[t]);
  }
  return out;
}

/** The same, for one side of a quotation. */
function displayFor(raw: string, norm: Normalised, tokens: Tokens, fallback: string[]): string[] {
  const out: string[] = [];
  for (let t = 0; t < tokens.length; t++) {
    const start = norm.map[tokens.starts[t]];
    const end = norm.map[tokens.ends[t]];
    out.push(raw.slice(start, end).trim() || fallback[t]);
  }
  return out;
}

/**
 * One stretch of a quotation between its ellipses, tokenised once.
 *
 * Every stage — the length test, the index lookup, the word census and the diff
 * — needs the same tokens, and they used to be recomputed three times per
 * segment from three different call sites, which is how the length test and the
 * census managed to disagree about which segments existed.
 */
interface Segment {
  text: string;
  norm: Normalised;
  tokens: Tokens;
  words: string[];
  /** The same words as they are written in the draft, for the diff. */
  display: string[];
}

function prepareSegment(text: string): Segment {
  const norm = normalise(text);
  const tokens = tokenise(norm.text);
  const words = tokenStrings(norm.text, tokens);
  return { text, norm, tokens, words, display: displayFor(text, norm, tokens, words) };
}

function bestMatch(corpus: Corpus, seg: Segment): SegmentMatch | null {
  const tokens = seg.tokens;
  const Q = tokens.length;
  if (Q < GRAM_K) return null;

  const words = seg.words;
  const quoteDisplay = seg.display;
  const grams = gramsOf(tokens.hashes);
  const { candidates, truncated } = findCandidates(corpus.index, grams, MAX_CANDIDATES);
  if (candidates.length === 0) return null;

  const band = bandFor(Q);
  const pad = band + 4;
  let best: SegmentMatch | null = null;

  for (const candidate of candidates) {
    const owner = corpus.owner[Math.max(0, Math.min(corpus.totalTokens - 1, candidate.anchor))];
    if (owner < 0) continue;
    const entry = corpus.entries[owner];
    // A window must never cross a source boundary: an alignment that ran off
    // the end of one file and into the next would report a match that is in
    // neither of them.
    const lo = Math.max(entry.base, candidate.anchor - pad);
    const hi = Math.min(entry.base + entry.tokens.length, candidate.anchor + Q + pad);
    if (hi - lo < GRAM_K) continue;

    const windowHashes = corpus.hashes.subarray(lo, hi);
    const windowWords = entry.words.slice(lo - entry.base, hi - entry.base);
    const offset = candidate.anchor - lo;
    const result = align(
      tokens.hashes, words, windowHashes, windowWords, offset, band,
      quoteDisplay, displayWords(entry, lo, hi),
    );

    if (!best || result.score > best.score) {
      best = {
        entryIndex: owner,
        start: lo + result.from,
        end: lo + result.to,
        hardEdits: result.hardEdits,
        orthoEdits: result.orthoEdits,
        quoteWords: Q,
        diff: result.diff,
        score: result.score,
        truncatedCandidates: truncated,
      };
    }
  }

  if (!best) return null;
  const edits = best.hardEdits + best.orthoEdits;
  if (edits > Math.ceil(ALTERED_CEILING * Q)) return null;
  return best;
}

/**
 * Where a short segment must sit, given the segments already placed. Outside
 * this window an occurrence is a coincidence, not a finding.
 */
interface Fit {
  entryIndex: number;
  /** Earliest acceptable start: the end of the previous placed segment. */
  after: number;
  /** Latest acceptable end: the start of the next placed segment. */
  before: number;
}

/**
 * Find a segment too short to have a 5-gram, by exhaustive verbatim scan.
 *
 * WHY THIS EXISTS. A segment of one to four tokens produces no 5-gram, so
 * `bestMatch` returns null before it touches the index. That null used to be
 * handled two different wrong ways: a short ELLIPSIS segment was filtered out of
 * the quotation entirely — never matched, never counted, never shown in the
 * diff, so `"I am the walrus … There is grandeur in this view of life"` came
 * back EXACT with a diff containing only the second half — and a whole short
 * QUOTATION (four words over the forty-character floor, which ordinary academic
 * and legal English produces constantly, and German produces in one word) came
 * back NOT FOUND without ever being looked up.
 *
 * Neither is necessary. Below five tokens the corpus can simply be READ: a
 * linear pass over the token hashes, confirmed against the real token text, is
 * complete where the index is merely fast. It is the same promise the index
 * makes and keeps — a 32-bit fingerprint says "look here", never "this matches".
 *
 * Only a verbatim occurrence counts. Four words carry too little signal to
 * align: at that length a one-word difference is a quarter of the passage, and
 * "the second amendment" would happily align to "the second appendix". So this
 * answers "yes, here" or "no, not verbatim", and the caller turns the second
 * answer into NOT CHECKED rather than into a verdict.
 */
function shortMatch(corpus: Corpus, seg: Segment, fit: Fit | null): SegmentMatch | null {
  const q = seg.tokens.length;
  if (q === 0) return null;
  const first = seg.tokens.hashes[0];
  const limit = corpus.totalTokens - q;

  // Scanning forwards, the FIRST acceptable occurrence is the right one: the
  // window below already excludes everything before the preceding segment and
  // after the following one, so of what remains the earliest is the one that
  // reads as a continuation of the passage.
  for (let pos = 0; pos <= limit; pos++) {
    if (corpus.hashes[pos] !== first) continue;
    const owner = corpus.owner[pos];
    if (owner < 0) continue;
    // Once the rest of the quotation has been placed, a fragment this short is
    // only evidence if it sits WHERE THE REST OF IT SITS — same file, between
    // the segments either side of it. Four common words turn up everywhere, and
    // an occurrence from an unrelated file, or from the wrong end of the same
    // one, would scatter the segments; `sameSource`/`ordered` below then read
    // that as "these are not one quotation" and demote a quotation with zero
    // edits to "Near match — a small number of words differ", over a diff in
    // which nothing differs. A coincidence is not evidence. Finding nothing
    // here is the honest answer and the caller reports it as NOT CHECKED.
    if (fit && (owner !== fit.entryIndex || pos < fit.after || pos + q > fit.before)) continue;
    const entry = corpus.entries[owner];
    const local = pos - entry.base;
    // A match must never run off the end of one file and into the next.
    if (local + q > entry.tokens.length) continue;

    let ok = true;
    for (let t = 0; t < q; t++) {
      if (corpus.hashes[pos + t] !== seg.tokens.hashes[t] || entry.words[local + t] !== seg.words[t]) {
        ok = false;
        break;
      }
    }
    if (!ok) continue;

    const sourceDisplay = displayWords(entry, pos, pos + q);
    return {
      entryIndex: owner,
      start: pos,
      end: pos + q,
      hardEdits: 0,
      orthoEdits: 0,
      quoteWords: q,
      diff: seg.display.map((word, i) => ({ kind: 'same', quote: word, source: sourceDisplay[i] })),
      score: q,
      truncatedCandidates: 0,
    };
  }
  return null;
}

/** Locate a token span in its source: raw offsets, sheet, printed page. */
function locate(entry: SourceIndexEntry, startToken: number, endToken: number) {
  const local = startToken - entry.base;
  const localEnd = Math.max(local + 1, endToken - entry.base);
  const tokenCount = entry.tokens.length;
  const first = Math.max(0, Math.min(tokenCount - 1, local));
  const last = Math.max(0, Math.min(tokenCount - 1, localEnd - 1));

  const normStart = entry.tokens.starts[first];
  const normEnd = entry.tokens.ends[last];
  const rawStart = entry.norm.map[normStart];
  const rawEnd = entry.norm.map[Math.min(normEnd, entry.norm.map.length - 1)];

  const pages = entry.source.pages;
  let lo = 0;
  let hi = pages.length - 1;
  let sheetIndex = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (pages[mid].start <= rawStart) {
      sheetIndex = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  const page = pages[sheetIndex];

  const before = sliceWords(entry.source.text, Math.max(0, rawStart - 400), rawStart, CONTEXT_WORDS, 'end');
  const after = sliceWords(entry.source.text, rawEnd, Math.min(entry.source.text.length, rawEnd + 400), CONTEXT_WORDS, 'start');

  return {
    sheet: page.sheet,
    printed: page.printed,
    from: page.from,
    matched: entry.source.text.slice(rawStart, rawEnd).replace(/\s+/g, ' ').trim(),
    before,
    after,
  };
}

function sliceWords(text: string, from: number, to: number, words: number, keep: 'start' | 'end'): string {
  const piece = text.slice(from, to).replace(/\s+/g, ' ');
  const parts = piece.split(' ').filter(Boolean);
  const kept = keep === 'end' ? parts.slice(-words) : parts.slice(0, words);
  return kept.join(' ');
}

function classify(hardEdits: number, orthoEdits: number, q: number, segments: number): MatchClass {
  const total = hardEdits + orthoEdits;
  if (total === 0) return segments > 1 ? 'exact-ellipsis' : 'exact';
  if (total <= Math.max(1, Math.ceil(0.1 * q))) return 'near';
  return 'altered';
}

export interface MatchOptions {
  /** Ratio above which a match is SUBSTANTIALLY ALTERED rather than NEAR. */
  nearCeiling: number;
}

export const DEFAULT_MATCH_OPTIONS: MatchOptions = { nearCeiling: 0.1 };

export function matchQuote(corpus: Corpus, quote: DraftQuote, options: MatchOptions = DEFAULT_MATCH_OPTIONS): QuoteResult {
  const searched = corpus.entries.map((e) => ({
    name: e.source.name,
    // What was actually indexed, not what the file claims to hold: a file that
    // failed to open contributed nothing, whatever partial text survived.
    chars: e.source.error ? 0 : e.source.text.length,
    unsearchable: e.source.unsearchable || Boolean(e.source.error),
    // Carried so the screen and the report can say which kind of unsearchable
    // this is — see the note on QuoteResult['searched'] in types.ts.
    ...(e.source.error ? { error: e.source.error } : {}),
  }));

  const base: QuoteResult = {
    quoteId: quote.id,
    cls: 'not-checked',
    orthographic: false,
    sourceId: null,
    sheet: null,
    printedPage: null,
    provenance: null,
    wordEdits: 0,
    quoteWords: 0,
    context: null,
    diff: [],
    pinpointMismatch: false,
    skipped: null,
    blindPages: null,
    searched,
  };

  if (!meetsFloor(quote.text)) {
    return { ...base, skipped: 'too short to adjudicate — under eight words' };
  }
  if (corpus.entries.length === 0) {
    return { ...base, skipped: 'no sources were loaded' };
  }
  if (corpus.searchable === 0) {
    // Which is it — no text in the files, or no files that opened? The user
    // acts on the answer, so it has to be the true one.
    const note = unreadableNote(corpus);
    return {
      ...base,
      skipped: note
        ? `${note}, so there is nothing here I can search`
        : 'every source you supplied has no text layer',
    };
  }

  const segments = (quote.segments.length > 0 ? quote.segments : [quote.text])
    .map(prepareSegment)
    .filter((s) => s.tokens.length > 0);
  if (segments.length === 0) {
    return { ...base, skipped: 'there are no words in it to look up' };
  }

  // EVERY segment is counted, including the ones too short to index. The census
  // used to be taken over the surviving segments only, so a fragment that had
  // been filtered out was neither adjudicated nor counted, and the remainder was
  // then measured — and badged EXACT — as though it were the whole quotation.
  const quoteWords = segments.reduce((n, s) => n + s.tokens.length, 0);

  // Pass one: the segments long enough for the index to answer for.
  const placed: (SegmentMatch | null)[] = segments.map((s) =>
    s.tokens.length >= GRAM_K ? bestMatch(corpus, s) : null,
  );

  // Pass two: the short ones, read out of the corpus directly, each one steered
  // toward the gap between the segments already placed.
  const anchor = placed.find((m): m is SegmentMatch => m !== null) ?? null;
  for (let i = 0; i < segments.length; i++) {
    if (segments[i].tokens.length >= GRAM_K) continue;
    let fit: Fit | null = null;
    if (anchor) {
      const entry = corpus.entries[anchor.entryIndex];
      let after = entry.base;
      for (let j = i - 1; j >= 0; j--) {
        const m = placed[j];
        if (m && m.entryIndex === anchor.entryIndex) {
          after = m.end;
          break;
        }
      }
      let before = entry.base + entry.tokens.length;
      for (let j = i + 1; j < segments.length; j++) {
        const m = placed[j];
        if (m && m.entryIndex === anchor.entryIndex) {
          before = m.start;
          break;
        }
      }
      fit = { entryIndex: anchor.entryIndex, after, before };
    }
    placed[i] = shortMatch(corpus, segments[i], fit);
  }

  const found = placed.filter((m): m is SegmentMatch => m !== null);
  const missing = segments.filter((_, i) => placed[i] === null);

  // THE GUARD THAT MAKES "NOT FOUND" MEAN SOMETHING.
  //
  // If any file in the pile could not be read — no text layer, or it never
  // opened at all — then "I did not find these words" and "these words are in
  // the file I could not read" are the same observation, and the tool cannot
  // tell them apart. Asserting NOT FOUND there is how somebody deletes a correct
  // quotation, or accuses a colleague of inventing one. So it abstains, and says
  // which file is in the way.
  //
  // It fires on ANY unplaced segment, not only on a quotation that was missed
  // outright: half a quotation missing is the same ambiguity as all of it.
  if (missing.length > 0) {
    const note = unreadableNote(corpus);
    if (note !== null) {
      return {
        ...base,
        cls: 'unreadable',
        quoteWords,
        skipped: `${note}, so I cannot tell you whether this passage is in there`,
      };
    }
  }

  // A short segment that is not verbatim anywhere is UNDECIDED, not wrong. Four
  // words cannot be aligned — a single changed word is a quarter of them — so
  // "altered", "absent" and "extraction mangled it" are indistinguishable here.
  // The honest answer is that this quotation was not adjudicated, and to say
  // which stretch of it stopped the adjudication.
  const undecided = segments.filter((s, i) => placed[i] === null && s.tokens.length < GRAM_K);
  if (undecided.length > 0) {
    const quoted = undecided.map((s) => `“${s.text}”`).join(' and ');
    const one = undecided.length === 1;
    // Where the rest of the quotation landed, the fragment was looked for THERE
    // and nowhere else, so that is what the sentence has to say.
    const where = anchor
      ? `in ${corpus.entries[anchor.entryIndex].source.name}, where the rest of this quotation sits`
      : 'in any file you supplied';
    return {
      ...base,
      quoteWords,
      skipped:
        `${quoted} ${one ? 'is' : 'are'} under five words and ${one ? 'does' : 'do'} not appear ` +
        `word for word ${where}. That is too little to adjudicate either way, so I have not ` +
        'judged this quotation',
    };
  }

  if (found.length === 0) {
    return { ...base, cls: 'not-found', quoteWords, blindPages: blindPagesNote(corpus) };
  }

  // Every segment must land in the same source, in order, and not absurdly far
  // apart — otherwise the pieces were found in unrelated places and this is not
  // one quotation.
  //
  // A gap of exactly ZERO is fine, and used to be treated as disorder. Two
  // segments that sit flush against each other in the source mean the author
  // marked an elision that removed nothing — a stylistic ellipsis, or a comma
  // and a line break that the extractor dropped. The words are verbatim and in
  // order, so demoting that to "Near match. A small number of words differ" —
  // over a diff in which nothing differs — accused somebody of altering a
  // passage they had copied correctly. Only a NEGATIVE gap is disorder: that is
  // the later segment overlapping or preceding the earlier one.
  const sameSource = found.every((m) => m.entryIndex === found[0].entryIndex);
  let ordered = true;
  for (let i = 1; i < found.length; i++) {
    const gap = found[i].start - found[i - 1].end;
    if (gap < 0 || gap > 400) ordered = false;
  }

  const primary = found[0];
  const entry = corpus.entries[primary.entryIndex];

  // A SEGMENT FOUND IN NO SOURCE IS CHARGED EVERY WORD IT CONTAINS.
  //
  // It used to be charged a FLAT 2, whatever its length, while `quoteWords`
  // counted all of its words — so a quotation of six real words followed by
  // thirty-two words that are in no file scored 2 edits against 38 words and
  // came back "Near match. A small number of words differ. The differences are
  // shown." Nothing was shown: the diff held only the six words that existed,
  // so every entry in it was 'same' and the interface omitted the diff block
  // altogether. Charging the real length puts it where it belongs, and the
  // insertions below put the missing words on screen.
  const missingWords = missing.reduce((n, s) => n + s.tokens.length, 0);
  const hardEdits = found.reduce((n, m) => n + m.hardEdits, 0) + missingWords;
  const orthoEdits = found.reduce((n, m) => n + m.orthoEdits, 0);
  const diff = segments.flatMap((s, i): WordEdit[] => {
    const match = placed[i];
    if (match) return match.diff;
    return s.display.map((word) => ({ kind: 'insertion', quote: word, source: null }));
  });

  let cls = classify(hardEdits, orthoEdits, quoteWords, segments.length);
  if (segments.length > 1 && (!sameSource || !ordered) && cls === 'exact-ellipsis') cls = 'near';
  if (cls === 'near' && hardEdits + orthoEdits > Math.max(1, Math.ceil(options.nearCeiling * quoteWords))) {
    cls = 'altered';
  }

  const where = locate(entry, primary.start, found[found.length - 1].end);

  // "Found in a different source" only fires when the draft actually named a
  // file next to the quotation. Guessing at attribution would turn ordinary
  // citation styles into accusations.
  const citedEntry = quote.attributedTo ? findCitedSource(corpus, quote.attributedTo) : null;
  if (citedEntry !== null && citedEntry !== primary.entryIndex) cls = 'elsewhere';

  // A pinpoint is only ever called wrong when a printed page number was really
  // recovered FOR THIS PAGE and the two independent sources of it did not
  // contradict each other. `conflict` and `none` both abstain — a confidently
  // wrong "you cited the wrong page" is the worst output this tool has.
  const trustworthy = where.from === 'both' || where.from === 'folio' || where.from === 'label';
  const pinpointMismatch =
    quote.pinpoint !== null &&
    quote.pinpoint.kind === 'page' &&
    where.printed !== null &&
    trustworthy &&
    !citesPage(quote.pinpoint, where.printed);

  return {
    quoteId: quote.id,
    cls,
    // The quotation was located, so a blind page cannot be hiding it.
    blindPages: null,
    orthographic: hardEdits === 0 && orthoEdits > 0,
    sourceId: entry.source.id,
    sheet: where.sheet,
    printedPage: where.printed,
    provenance: entry.source.provenance,
    wordEdits: hardEdits + orthoEdits,
    quoteWords,
    context: { before: where.before, matched: where.matched, after: where.after },
    diff,
    pinpointMismatch,
    skipped: null,
    searched,
  };
}

/**
 * Does the printed page recovered off the page fall inside what was cited?
 *
 * A single pinpoint accepts one page; a range accepts every page it spans,
 * because a quotation cited `pp. 411-412` is precisely the one that crosses the
 * break and may land on either sheet. The span is capped: past a hundred pages
 * the citation is no longer a pinpoint, and accepting anything inside it would
 * quietly disable the check rather than perform it, so an implausible range is
 * judged on its first page alone.
 */
function citesPage(pinpoint: NonNullable<DraftQuote['pinpoint']>, printed: string): boolean {
  const from = pinpoint.value;
  const to = pinpoint.end !== undefined && pinpoint.end - from <= 100 ? pinpoint.end : from;
  for (let page = from; page <= to; page++) {
    if (String(page) === printed) return true;
    if (pinpoint.roman && printed === romanised(page)) return true;
  }
  return false;
}

function romanised(value: number): string {
  const table: [number, string][] = [
    [1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'],
    [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i'],
  ];
  let out = '';
  let rest = value;
  for (const [n, numeral] of table) {
    while (rest >= n) {
      out += numeral;
      rest -= n;
    }
  }
  return out;
}

function findCitedSource(corpus: Corpus, attribution: string): number | null {
  const haystack = attribution.toLowerCase();
  for (let i = 0; i < corpus.entries.length; i++) {
    const name = corpus.entries[i].source.name.replace(/\.[a-z0-9]+$/i, '').toLowerCase();
    if (name.length >= 4 && haystack.includes(name)) return i;
  }
  return null;
}
