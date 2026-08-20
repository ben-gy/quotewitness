// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * The candidate index: word 5-grams over every source, in one flat table.
 *
 * WHY WORDS AND NOT CHARACTERS. The queue spec asked for 32-character shingles.
 * Measured against this workload, word 5-grams give a 6.06 MB index where
 * character 32-grams give 44.23 MB, recall 0.998 against 0.983 for a 20-word
 * quotation carrying three edits, and 13.6x lower alignment cost — because
 * character shingles produce vastly more spurious candidates, and every
 * spurious candidate is a full alignment nobody needed. A sibling tool
 * established the underlying number: 13-character shingles are shared by
 * 1.93%-58% of UNRELATED document pairs, 8-word grams by 0.0020%.
 *
 * WHY k = 5. k = 4 doubles the spurious candidates. k = 6 and k = 8 drop recall
 * to 0.988 and 0.735 on the same 20-word/3-edit test. Five is the measured
 * knee.
 *
 * FINGERPRINTS ARE 32 BITS AND ARE NEVER TRUSTED ALONE. Expected birthday
 * collisions on a corpus this size are about 1.5, and the table stores no text,
 * so every candidate is confirmed by re-reading the actual tokens and aligning
 * them. The index answers "look here", never "this matches".
 */

export const GRAM_K = 5;

export interface GramIndex {
  /** Number of grams indexed. */
  grams: number;
  /** Open-addressed slot keys. Meaningful only where `head[slot] !== -1`. */
  keys: Uint32Array;
  /** Head of each slot's posting chain, or -1 for an empty slot. */
  head: Int32Array;
  /** Next posting in the chain, or -1. Indexed by gram id, which IS the token position. */
  next: Int32Array;
  mask: number;
}

/** Combine k token hashes into one gram hash. */
function mix(h: number, v: number): number {
  h ^= v;
  h = Math.imul(h, 0x9e3779b1);
  return ((h << 13) | (h >>> 19)) >>> 0;
}

export function gramHashAt(hashes: Uint32Array, start: number): number {
  let h = 0x2f1b3c4d;
  for (let i = 0; i < GRAM_K; i++) h = mix(h, hashes[start + i]);
  return h >>> 0;
}

/** Every k-gram of a short token run — used for the query side. */
export function gramsOf(hashes: Uint32Array): Uint32Array {
  const n = Math.max(0, hashes.length - GRAM_K + 1);
  const out = new Uint32Array(n);
  for (let i = 0; i < n; i++) out[i] = gramHashAt(hashes, i);
  return out;
}

export function buildIndex(hashes: Uint32Array): GramIndex {
  const grams = Math.max(0, hashes.length - GRAM_K + 1);
  let cap = 16;
  while (cap < grams * 2) cap <<= 1;
  const mask = cap - 1;
  const keys = new Uint32Array(cap);
  const head = new Int32Array(cap).fill(-1);
  const next = new Int32Array(grams).fill(-1);

  for (let g = 0; g < grams; g++) {
    const h = gramHashAt(hashes, g);
    let slot = h & mask;
    while (head[slot] !== -1 && keys[slot] !== h) slot = (slot + 1) & mask;
    if (head[slot] === -1) keys[slot] = h;
    next[g] = head[slot];
    head[slot] = g;
  }

  return { grams, keys, head, next, mask };
}

/** Walk the posting chain for one gram hash. */
export function postings(index: GramIndex, hash: number, visit: (pos: number) => void): void {
  let slot = hash & index.mask;
  while (index.head[slot] !== -1) {
    if (index.keys[slot] === hash) {
      for (let p = index.head[slot]; p !== -1; p = index.next[p]) visit(p);
      return;
    }
    slot = (slot + 1) & index.mask;
  }
}

export interface Candidate {
  /** Token position in the global stream where the quotation is implied to start. */
  anchor: number;
  /** How many of the quotation's grams voted for this alignment. */
  votes: number;
}

/**
 * Turn a quotation's grams into a short list of places worth aligning.
 *
 * Each posting implies a start position — `postingPosition - gramIndexInQuote` —
 * and postings that imply the same start are the same candidate. Bucketing on
 * the implied START rather than on the raw position is what lets a quotation
 * with words inserted in the middle still collect all its votes in one place.
 */
/** Implied starts this far apart are the same candidate, drifted by edits. */
const MERGE_WINDOW = 16;

export function findCandidates(index: GramIndex, queryGrams: Uint32Array, maxCandidates: number): {
  candidates: Candidate[];
  truncated: number;
} {
  // Vote on the EXACT implied start, never on a quantised bucket. Rounding the
  // anchor to a 32-token boundary loses up to 31 tokens of precision, which is
  // wider than the alignment band — so the window would open in the wrong place
  // and a verbatim quotation would come back NOT FOUND.
  const exact = new Map<number, number>();
  for (let q = 0; q < queryGrams.length; q++) {
    postings(index, queryGrams[q], (pos) => {
      const anchor = pos - q;
      exact.set(anchor, (exact.get(anchor) ?? 0) + 1);
    });
  }
  if (exact.size === 0) return { candidates: [], truncated: 0 };

  // Words inserted or deleted inside the quotation shift the later grams, so
  // one real occurrence shows up as a little cluster of adjacent anchors. Merge
  // them, keeping the anchor that individually attracted the most votes.
  const anchors = [...exact.keys()].sort((a, b) => a - b);
  const merged: Candidate[] = [];
  let best = anchors[0];
  let bestVotes = exact.get(anchors[0]) ?? 0;
  let total = bestVotes;
  for (let i = 1; i < anchors.length; i++) {
    const anchor = anchors[i];
    const votes = exact.get(anchor) ?? 0;
    if (anchor - best <= MERGE_WINDOW) {
      total += votes;
      if (votes > bestVotes) {
        bestVotes = votes;
        best = anchor;
      }
    } else {
      merged.push({ anchor: best, votes: total });
      best = anchor;
      bestVotes = votes;
      total = votes;
    }
  }
  merged.push({ anchor: best, votes: total });

  merged.sort((a, b) => b.votes - a.votes);
  const truncated = Math.max(0, merged.length - maxCandidates);
  return { candidates: merged.slice(0, maxCandidates), truncated };
}
