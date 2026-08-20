// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Normalisation, and the offset map that makes it reversible.
 *
 * THE RULE THAT DECIDES WHETHER THIS TOOL IS HONEST: the map is a BY-PRODUCT of
 * normalisation, never derived from it afterwards. NFKC is not length
 * preserving — U+2026 becomes three characters, U+FB04 becomes three, U+216B
 * becomes three — so a map computed after the fact by walking two finished
 * strings is guesswork. Here each output character pushes the input index that
 * produced it, one code point at a time, and the map is exact by construction.
 *
 * Everything downstream depends on that: the page a quotation was found on, the
 * span highlighted in the source context, and the offsets in the exported CSV.
 *
 * NFKC is applied PER CODE POINT rather than to the whole string. That means a
 * base letter followed by a combining accent is left as two characters instead
 * of composing. This is deliberate. Composing would silently change lengths in
 * a way the map cannot see, and both the quotation and the source pass through
 * this same function, so the two sides stay consistent with each other — which
 * is what matching actually requires. An accent difference between the two is
 * caught one layer up, as an ORTHOGRAPHIC edit.
 */

/** Characters that are invisible and must not participate in matching. */
const INVISIBLE = new Set([
  0x00ad, // soft hyphen — survives NFKC, and pdf.js does not strip it
  0x200b, // zero-width space
  0x200c, // zero-width non-joiner
  0x200d, // zero-width joiner
  0x2060, // word joiner
  0xfeff, // byte order mark / zero-width no-break space
]);

/** Every whitespace code point we fold to a single U+0020. */
function isSpace(cp: number): boolean {
  return (
    cp === 0x20 ||
    (cp >= 0x09 && cp <= 0x0d) ||
    cp === 0x85 ||
    cp === 0xa0 ||
    (cp >= 0x2000 && cp <= 0x200a) ||
    cp === 0x2028 ||
    cp === 0x2029 ||
    cp === 0x202f ||
    cp === 0x205f ||
    cp === 0x3000
  );
}

/** Single-quote-like code points, folded to U+0027. */
const SINGLE_QUOTES = new Set([0x2018, 0x2019, 0x201a, 0x201b, 0x2032, 0x00b4, 0x0060]);
/** Double-quote-like code points, folded to U+0022. */
const DOUBLE_QUOTES = new Set([0x201c, 0x201d, 0x201e, 0x201f, 0x2033, 0x00ab, 0x00bb, 0x300c, 0x300d, 0x300e, 0x300f]);
/** Dash-like code points, folded to U+002D. */
const DASHES = new Set([0x2010, 0x2011, 0x2012, 0x2013, 0x2014, 0x2015, 0x2212, 0xfe58, 0xfe63, 0xff0d]);

export interface Normalised {
  /** Lower-cased, whitespace-collapsed text used for all matching. */
  text: string;
  /**
   * `map[i]` is the index into the ORIGINAL string of the code point that
   * produced `text[i]`. Length is `text.length + 1`; the final entry is the
   * original string's length, so a span `[a, b)` maps to `[map[a], map[b])`.
   */
  map: Int32Array;
}

/**
 * Normalise for matching, recording where every output character came from.
 *
 * Runs of whitespace collapse to one space whose map entry points at the FIRST
 * whitespace character of the run — so a highlight that ends at a space ends
 * exactly where the matched words end.
 */
export function normalise(raw: string): Normalised {
  const out: string[] = [];
  const map: number[] = [];
  let pendingSpace = false;
  let pendingSpaceAt = 0;

  for (let i = 0; i < raw.length; ) {
    const cp = raw.codePointAt(i) as number;
    const width = cp > 0xffff ? 2 : 1;
    const at = i;
    i += width;

    if (INVISIBLE.has(cp)) continue;

    if (isSpace(cp)) {
      if (!pendingSpace) {
        pendingSpace = true;
        pendingSpaceAt = at;
      }
      continue;
    }

    // Other format characters (Cf) are invisible by definition: bidi controls,
    // interlinear annotation marks, and anything else that renders as nothing.
    // They must not break a token or count as an edit.
    if (isFormat(cp)) continue;

    if (pendingSpace) {
      // A leading space is dropped, so the normalised text never starts blank.
      if (out.length > 0) {
        out.push(' ');
        map.push(pendingSpaceAt);
      }
      pendingSpace = false;
    }

    let piece: string;
    if (SINGLE_QUOTES.has(cp)) piece = "'";
    else if (DOUBLE_QUOTES.has(cp)) piece = '"';
    else if (DASHES.has(cp)) piece = '-';
    else piece = String.fromCodePoint(cp).normalize('NFKC').toLowerCase();

    for (const ch of piece) {
      out.push(ch);
      map.push(at);
    }
  }

  const text = out.join('');
  const finalMap = new Int32Array(text.length + 1);
  for (let i = 0; i < map.length; i++) finalMap[i] = map[i];
  finalMap[text.length] = pendingSpace ? pendingSpaceAt : raw.length;
  return { text, map: finalMap };
}

/**
 * Format characters, tested without a `\p{Cf}` regex per code point (which is
 * two orders of magnitude slower over a multi-megabyte corpus).
 */
function isFormat(cp: number): boolean {
  if (cp < 0x00ad) return false;
  return (
    cp === 0x00ad ||
    (cp >= 0x0600 && cp <= 0x0605) ||
    cp === 0x061c ||
    cp === 0x06dd ||
    cp === 0x070f ||
    cp === 0x08e2 ||
    cp === 0x180e ||
    (cp >= 0x200b && cp <= 0x200f) ||
    (cp >= 0x202a && cp <= 0x202e) ||
    (cp >= 0x2060 && cp <= 0x2064) ||
    (cp >= 0x2066 && cp <= 0x206f) ||
    cp === 0xfeff ||
    (cp >= 0xfff9 && cp <= 0xfffb) ||
    (cp >= 0x110bd && cp <= 0x110cd) ||
    (cp >= 0x13430 && cp <= 0x1343f) ||
    (cp >= 0x1bca0 && cp <= 0x1bca3) ||
    (cp >= 0x1d173 && cp <= 0x1d17a) ||
    (cp >= 0xe0001 && cp <= 0xe007f)
  );
}
