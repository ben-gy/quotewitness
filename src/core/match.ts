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
 *   - a quotation below the length floor is NOT CHECKED, not NOT FOUND
 *   - grams are confirmed against the real tokens, never trusted as fingerprints
 *   - running heads are stripped before assembly so a cross-page quotation is
 *     not cut in half by "48 Chapter 3"
 *   - hyphens and apostrophes are joiners, so line-broken words still match
 *   - every NOT FOUND carries the list of files searched and their character
 *     counts, so the user can see what was actually looked at
 */

import type { DraftQuote, ExtractedSource, QuoteResult, MatchClass } from '../types.ts';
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
    if (source.error) continue;
    const norm = normalise(source.text);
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
    searchable: entries.filter((e) => !e.source.unsearchable).length,
    totalTokens: total,
  };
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

function bestMatch(corpus: Corpus, segment: string): SegmentMatch | null {
  const norm = normalise(segment);
  const tokens = tokenise(norm.text);
  const Q = tokens.length;
  if (Q < GRAM_K) return null;

  const words = tokenStrings(norm.text, tokens);
  const quoteDisplay = displayFor(segment, norm, tokens, words);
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
    chars: e.source.text.length,
    unsearchable: e.source.unsearchable,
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
    searched,
  };

  if (!meetsFloor(quote.text)) {
    return { ...base, skipped: 'too short to adjudicate — under eight words' };
  }
  if (corpus.entries.length === 0) {
    return { ...base, skipped: 'no sources were loaded' };
  }
  if (corpus.searchable === 0) {
    return { ...base, skipped: 'every source you supplied has no text layer' };
  }

  const usable = quote.segments.filter((s) => tokenise(normalise(s).text).length >= GRAM_K);
  const segments = usable.length > 0 ? usable : [quote.text];
  const matches = segments.map((s) => bestMatch(corpus, s));
  const found = matches.filter((m): m is SegmentMatch => m !== null);

  const quoteWords = segments.reduce((n, s) => n + tokenise(normalise(s).text).length, 0);

  if (found.length === 0) {
    // THE GUARD THAT MAKES "NOT FOUND" MEAN SOMETHING.
    //
    // If any file in the pile has no text layer, then "I did not find these
    // words" and "these words are in the file I could not read" are the same
    // observation, and the tool cannot tell them apart. Asserting NOT FOUND
    // there is how somebody deletes a correct quotation, or accuses a colleague
    // of inventing one. So it abstains, and says which file is in the way.
    const unreadable = corpus.entries.filter((e) => e.source.unsearchable).map((e) => e.source.name);
    if (unreadable.length > 0) {
      const list = unreadable.length <= 3 ? unreadable.join(', ') : `${unreadable.slice(0, 3).join(', ')} and ${unreadable.length - 3} more`;
      return {
        ...base,
        cls: 'unreadable',
        quoteWords,
        skipped:
          `${list} ${unreadable.length === 1 ? 'has' : 'have'} no text layer, ` +
          'so I cannot tell you whether this passage is in there',
      };
    }
    return { ...base, cls: 'not-found', quoteWords };
  }

  // Every segment must land in the same source, in order, with the omitted
  // stretches positive and not absurdly long — otherwise the pieces were found
  // in unrelated places and this is not one quotation.
  const sameSource = found.every((m) => m.entryIndex === found[0].entryIndex);
  let ordered = true;
  for (let i = 1; i < found.length; i++) {
    const gap = found[i].start - found[i - 1].end;
    if (gap <= 0 || gap > 400) ordered = false;
  }

  const primary = found[0];
  const entry = corpus.entries[primary.entryIndex];
  const hardEdits = found.reduce((n, m) => n + m.hardEdits, 0) + (segments.length - found.length) * 2;
  const orthoEdits = found.reduce((n, m) => n + m.orthoEdits, 0);
  const diff = found.flatMap((m) => m.diff);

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
    String(quote.pinpoint.value) !== where.printed &&
    !(quote.pinpoint.roman && where.printed === romanised(quote.pinpoint.value));

  return {
    quoteId: quote.id,
    cls,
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
