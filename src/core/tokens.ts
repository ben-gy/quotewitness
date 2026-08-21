// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Word tokenisation.
 *
 * TWO DECISIONS HERE DO MOST OF THE WORK OF DEFEATING Ctrl+F.
 *
 * 1. HYPHENS AND APOSTROPHES ARE INTRA-WORD JOINERS AND ARE DROPPED FROM THE
 *    TOKEN. "well-known" and "wellknown" both tokenise to `wellknown`, and
 *    "don't" and "dont" both tokenise to `dont`.
 *
 *    This is the fix for the single most common reason searching a PDF fails.
 *    A word broken across a line break as "sub-\nstantial" is repaired by
 *    different extractors into "sub-stantial", "substantial" or "sub stantial",
 *    and nobody can tell from the bytes whether a surviving hyphen was in the
 *    author's compound or was put there by the typesetter. Dropping it makes
 *    all of those the same token, on BOTH sides, so the ambiguity stops
 *    mattering. It also disposes of straight-versus-curly apostrophes, which
 *    normalise.ts has already folded to one character by this point.
 *
 *    The cost is that "well-known" and "wellknown" become indistinguishable.
 *    That is the right trade: the diff shown to the user is built from the RAW
 *    text either side, so the real characters are still on screen.
 *
 * 2. EVERY CJK IDEOGRAPH, KANA AND HANGUL SYLLABLE IS ITS OWN TOKEN, so the
 *    same word-5-gram code path yields character 5-grams for scripts that do
 *    not put spaces between words. No CJK document was available during the
 *    build, so the QUALITY of that segmentation is still unmeasured; its
 *    ARITHMETIC is not, because one token per character is what the array
 *    sizing in tokenise() has to survive — see the note there.
 */

/** Characters that continue a word without appearing in the token. */
const JOINERS = new Set([0x2d, 0x27]); // '-' and "'" (normalise.ts folded the rest)

const ASCII_WORD = new Uint8Array(128);
for (let c = 48; c <= 57; c++) ASCII_WORD[c] = 1; // 0-9
for (let c = 97; c <= 122; c++) ASCII_WORD[c] = 1; // a-z (input is lower-cased)
for (let c = 65; c <= 90; c++) ASCII_WORD[c] = 1; // A-Z, for un-normalised callers

const NON_ASCII_WORD = new Map<number, boolean>();
const WORD_RE = /[\p{L}\p{N}]/u;

function isWordChar(cp: number): boolean {
  if (cp < 128) return ASCII_WORD[cp] === 1;
  const cached = NON_ASCII_WORD.get(cp);
  if (cached !== undefined) return cached;
  const result = WORD_RE.test(String.fromCodePoint(cp));
  NON_ASCII_WORD.set(cp, result);
  return result;
}

/** Scripts written without spaces, where one character is one token. */
function isStandalone(cp: number): boolean {
  return (
    (cp >= 0x3040 && cp <= 0x30ff) || // hiragana + katakana
    (cp >= 0x3400 && cp <= 0x4dbf) || // CJK ext A
    (cp >= 0x4e00 && cp <= 0x9fff) || // CJK unified
    (cp >= 0xf900 && cp <= 0xfaff) || // CJK compatibility
    (cp >= 0xac00 && cp <= 0xd7af) || // Hangul syllables
    (cp >= 0x20000 && cp <= 0x2ffff) // CJK ext B and beyond
  );
}

export interface Tokens {
  /** Number of tokens. */
  length: number;
  /** Start offset of each token in the normalised text. */
  starts: Int32Array;
  /** End offset (exclusive) of each token in the normalised text. */
  ends: Int32Array;
  /** 32-bit hash of each token's joiner-stripped text. */
  hashes: Uint32Array;
}

/** FNV-1a over the token's characters, skipping joiners. */
function hashToken(text: string, start: number, end: number): number {
  let h = 0x811c9dc5;
  for (let i = start; i < end; i++) {
    const cp = text.charCodeAt(i);
    if (JOINERS.has(cp)) continue;
    h ^= cp;
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The token's text with joiners removed — what a hash collision must be checked against. */
export function tokenText(text: string, tokens: Tokens, index: number): string {
  let out = '';
  for (let i = tokens.starts[index]; i < tokens.ends[index]; i++) {
    const cp = text.charCodeAt(i);
    if (JOINERS.has(cp)) continue;
    out += text[i];
  }
  return out;
}

export function tokenise(text: string): Tokens {
  // One token per two characters is a generous opening guess for spaced prose,
  // and it is not a ceiling at all: isStandalone() below emits one token per
  // CHARACTER, so a CJK passage reaches text.length tokens. Hence the growth
  // path.
  //
  // The arrays used to be fixed at the half-length guess with no growth, and a
  // write past the end of a typed array is a silent no-op, so from the
  // seventeenth character of any spaceless-script passage onwards every token
  // read back with start/end `undefined` and hashed to the bare FNV offset
  // basis. That made verbatim CJK quotations come back NOT FOUND — this tool's
  // accusation that a passage was fabricated — and gave the ones that did match
  // invented word-level edits, with each edit rendering the whole quotation as
  // its inserted word. Never size these without a growth path; the invariant
  // that matters is n <= starts.length at every write.
  let cap = Math.max(16, (text.length >> 1) + 8);
  let starts = new Int32Array(cap);
  let ends = new Int32Array(cap);
  let n = 0;

  const room = (): void => {
    if (n < cap) return;
    // A token is at least one character, so n <= text.length and text.length + 8
    // is a true ceiling; doubling keeps the copying amortised for prose.
    cap = Math.min(text.length + 8, cap * 2);
    const nextStarts = new Int32Array(cap);
    nextStarts.set(starts);
    starts = nextStarts;
    const nextEnds = new Int32Array(cap);
    nextEnds.set(ends);
    ends = nextEnds;
  };

  let i = 0;
  while (i < text.length) {
    const cp = text.codePointAt(i) as number;
    const width = cp > 0xffff ? 2 : 1;

    if (isStandalone(cp)) {
      room();
      starts[n] = i;
      ends[n] = i + width;
      n++;
      i += width;
      continue;
    }

    if (!isWordChar(cp)) {
      i += width;
      continue;
    }

    const start = i;
    let end = i + width;
    i += width;
    while (i < text.length) {
      const next = text.codePointAt(i) as number;
      const nextWidth = next > 0xffff ? 2 : 1;
      if (isStandalone(next)) break;
      if (isWordChar(next)) {
        end = i + nextWidth;
        i += nextWidth;
        continue;
      }
      if (JOINERS.has(next)) {
        // A joiner only continues the token when a word character follows it,
        // so a trailing dash or a closing apostrophe ends the word cleanly.
        const after = i + nextWidth < text.length ? (text.codePointAt(i + nextWidth) as number) : -1;
        if (after >= 0 && isWordChar(after) && !isStandalone(after)) {
          i += nextWidth;
          continue;
        }
      }
      break;
    }
    room();
    starts[n] = start;
    ends[n] = end;
    n++;
  }

  const hashes = new Uint32Array(n);
  for (let t = 0; t < n; t++) hashes[t] = hashToken(text, starts[t], ends[t]);

  return { length: n, starts: starts.subarray(0, n), ends: ends.subarray(0, n), hashes };
}

/** Every token's joiner-stripped text. Only built where a diff is actually rendered. */
export function tokenStrings(text: string, tokens: Tokens): string[] {
  const out: string[] = new Array(tokens.length);
  for (let i = 0; i < tokens.length; i++) out[i] = tokenText(text, tokens, i);
  return out;
}
