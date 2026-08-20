// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Confirmation: banded, word-level, semi-global alignment.
 *
 * THE ONE DESIGN DECISION THAT MATTERS. This is SEMI-GLOBAL — free end gaps on
 * the SOURCE side only — and not local (Smith-Waterman). The whole quotation
 * must align; only the surrounding page is free.
 *
 * A local aligner asked to match a quotation against a page returns the best
 * SUBSTRING alignment. Given a twenty-word quotation whose fourth word was
 * changed, it happily returns the first three words as a perfect local hit, and
 * everything downstream then reports EXACT against a three-word span. That is
 * the failure that turns a misquotation checker into a misquotation launderer.
 * Here row 0 is zeroed across the window (the source may start anywhere) and the
 * answer is the maximum over the LAST row (the source may end anywhere), but
 * column 0 charges a gap per unmatched quotation word, so a truncated quotation
 * can never score well.
 *
 * `fastest-levenshtein` was evaluated and rejected: its entire API is
 * `distance(a, b)` and `closest(str, arr)`. No alignment, no cutoff, no
 * semi-global mode — it cannot produce the word diff this product promises, so
 * it would have been a dependency that computes a number we do not use.
 *
 * Substitutions are scored on hash equality inside the DP and only classified as
 * spelling-versus-real in the traceback. Running a character Levenshtein at
 * every cell would cost far more than it can change: in the rare case where a
 * spelling variant sits exactly on an alignment boundary, the path shifts by one
 * word and the diff still shows the truth.
 */

import type { WordEdit } from '../types.ts';

const MATCH = 1;
const MISMATCH = -1;
const GAP = -1;
const NEG = -1e9;

const OP_DIAG = 0;
const OP_UP = 1; // a quotation word with no source word beneath it
const OP_LEFT = 2; // a source word the quotation skipped

export interface Alignment {
  score: number;
  /** Index into the source window where the aligned span starts. */
  from: number;
  /** Index into the source window where the aligned span ends (exclusive). */
  to: number;
  /** Insertions + deletions + substitutions that are not merely spelling. */
  hardEdits: number;
  /** Substitutions where the two words differ only in spelling. */
  orthoEdits: number;
  diff: WordEdit[];
}

/**
 * A bounded character Levenshtein. Returns the true distance, or `cutoff + 1`
 * as soon as it is certain the distance exceeds `cutoff`.
 */
export function charDistance(a: string, b: string, cutoff: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > cutoff) return cutoff + 1;
  const n = a.length;
  const m = b.length;
  let prev = new Int32Array(m + 1);
  let cur = new Int32Array(m + 1);
  for (let j = 0; j <= m; j++) prev[j] = j;
  for (let i = 1; i <= n; i++) {
    cur[0] = i;
    let best = cur[0];
    const lo = Math.max(1, i - cutoff);
    const hi = Math.min(m, i + cutoff);
    for (let j = 1; j <= m; j++) {
      if (j < lo || j > hi) {
        cur[j] = cutoff + 1;
        continue;
      }
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < best) best = cur[j];
    }
    if (best > cutoff) return cutoff + 1;
    const swap = prev;
    prev = cur;
    cur = swap;
  }
  return Math.min(prev[m], cutoff + 1);
}

/**
 * Two words differ only in spelling.
 *
 * Both must be at least five characters — otherwise "may"/"can", "the"/"she"
 * and "not"/"now" all land inside an edit distance of two, and the tool would
 * quietly forgive exactly the substitutions a reader most needs to see. At five
 * characters and up, a distance of two catches Smith/Smyth, organise/organize,
 * colour/color and labelled/labeled without reaching a different word.
 */
export function isOrthographic(a: string, b: string): boolean {
  if (a.length < 5 || b.length < 5) return false;
  return charDistance(a, b, 2) <= 2;
}

/**
 * Align a quotation's tokens against a window of source tokens.
 *
 * `offset` is where the quotation is expected to begin inside the window; the
 * band is measured from that diagonal.
 */
/**
 * `quoteWords` and `windowWords` are NORMALISED — lower-cased, folded — because
 * that is what comparison needs. The optional display arrays carry the same
 * words as they are actually written in the draft and in the source, and are
 * used only for the diff the reader sees. Showing somebody their own sentence
 * back in lower case, as evidence about their own sentence, reads like a
 * transcription error in the tool rather than a difference in the text.
 */
export function align(
  quoteHashes: Uint32Array,
  quoteWords: string[],
  windowHashes: Uint32Array,
  windowWords: string[],
  offset: number,
  band: number,
  quoteDisplay?: string[],
  windowDisplay?: string[],
): Alignment {
  const Q = quoteHashes.length;
  const W = windowHashes.length;
  if (Q === 0 || W === 0) {
    return { score: NEG, from: 0, to: 0, hardEdits: Q, orthoEdits: 0, diff: [] };
  }

  const width = W + 1;
  const score = new Float64Array((Q + 1) * width).fill(NEG);
  const trace = new Uint8Array((Q + 1) * width);

  // Row 0 is free across the whole window: the source may begin anywhere.
  for (let j = 0; j <= W; j++) {
    score[j] = 0;
    trace[j] = OP_LEFT;
  }
  // Column 0 is NOT free: every unmatched quotation word costs a gap, which is
  // what stops a truncated quotation from scoring as a whole one.
  for (let i = 1; i <= Q; i++) {
    score[i * width] = i * GAP;
    trace[i * width] = OP_UP;
  }

  for (let i = 1; i <= Q; i++) {
    const centre = i + offset;
    const lo = Math.max(1, centre - band);
    const hi = Math.min(W, centre + band);
    const row = i * width;
    const prevRow = (i - 1) * width;
    for (let j = lo; j <= hi; j++) {
      const diag = score[prevRow + j - 1] + (quoteHashes[i - 1] === windowHashes[j - 1] ? MATCH : MISMATCH);
      const up = score[prevRow + j] + GAP;
      const left = score[row + j - 1] + GAP;
      let best = diag;
      let op = OP_DIAG;
      if (up > best) {
        best = up;
        op = OP_UP;
      }
      if (left > best) {
        best = left;
        op = OP_LEFT;
      }
      score[row + j] = best;
      trace[row + j] = op;
    }
  }

  // The source may end anywhere: take the best cell on the last row.
  let bestJ = 0;
  let bestScore = NEG;
  const lastRow = Q * width;
  for (let j = 0; j <= W; j++) {
    if (score[lastRow + j] > bestScore) {
      bestScore = score[lastRow + j];
      bestJ = j;
    }
  }

  // Traceback.
  const diff: WordEdit[] = [];
  const showQuote = (n: number) => quoteDisplay?.[n] ?? quoteWords[n];
  const showSource = (n: number) => windowDisplay?.[n] ?? windowWords[n];
  let i = Q;
  let j = bestJ;
  let hardEdits = 0;
  let orthoEdits = 0;
  let from = bestJ;
  while (i > 0) {
    const op = trace[i * width + j];
    if (op === OP_DIAG && j > 0) {
      // Comparison on the normalised forms, display from the originals.
      const qw = quoteWords[i - 1];
      const sw = windowWords[j - 1];
      const entry = { quote: showQuote(i - 1), source: showSource(j - 1) };
      if (quoteHashes[i - 1] === windowHashes[j - 1]) {
        diff.push({ kind: 'same', ...entry });
      } else if (isOrthographic(qw, sw)) {
        diff.push({ kind: 'orthographic', ...entry });
        orthoEdits++;
      } else {
        diff.push({ kind: 'substitution', ...entry });
        hardEdits++;
      }
      i--;
      j--;
      from = j;
    } else if (op === OP_UP || j === 0) {
      // A word in the quotation with nothing under it in the source.
      diff.push({ kind: 'insertion', quote: showQuote(i - 1), source: null });
      hardEdits++;
      i--;
    } else {
      // A source word the quotation left out.
      diff.push({ kind: 'deletion', quote: null, source: showSource(j - 1) });
      hardEdits++;
      j--;
      from = j;
    }
  }
  diff.reverse();

  // Leading and trailing source-only words are free end gaps, not omissions.
  while (diff.length > 0 && diff[0].kind === 'deletion') {
    diff.shift();
    hardEdits--;
  }
  while (diff.length > 0 && diff[diff.length - 1].kind === 'deletion') {
    diff.pop();
    hardEdits--;
  }

  return { score: bestScore, from, to: bestJ, hardEdits, orthoEdits, diff };
}

/** The band to use for a quotation of `q` words. */
export function bandFor(q: number): number {
  return Math.max(8, Math.ceil(0.25 * q));
}
