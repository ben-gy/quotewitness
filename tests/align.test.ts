// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import { align, bandFor, charDistance, isOrthographic } from '../src/core/align.ts';
import { normalise } from '../src/core/normalise.ts';
import { tokenise, tokenStrings } from '../src/core/tokens.ts';

function prep(text: string) {
  const norm = normalise(text);
  const tokens = tokenise(norm.text);
  return { hashes: tokens.hashes, words: tokenStrings(norm.text, tokens) };
}

function run(quote: string, source: string) {
  const q = prep(quote);
  const s = prep(source);
  return align(q.hashes, q.words, s.hashes, s.words, 0, Math.max(bandFor(q.hashes.length), s.hashes.length));
}

describe('charDistance', () => {
  it('is zero for identical strings', () => expect(charDistance('abc', 'abc', 2)).toBe(0));
  it('counts a substitution', () => expect(charDistance('organise', 'organize', 2)).toBe(1));
  it('counts an insertion', () => expect(charDistance('colour', 'color', 2)).toBe(1));
  it('bails out past the cutoff', () => expect(charDistance('alpha', 'omegaomega', 2)).toBe(3));
  it('handles empty input', () => expect(charDistance('', 'abc', 2)).toBe(3));
});

describe('isOrthographic', () => {
  it('accepts a spelling variant', () => expect(isOrthographic('organise', 'organize')).toBe(true));
  it('accepts a name variant', () => expect(isOrthographic('smith', 'smyth')).toBe(true));

  it('REFUSES short words even when they are one edit apart', () => {
    // "must" -> "may" and "not" -> "now" are exactly the substitutions a reader
    // most needs to see. Forgiving them as spelling would be the worst possible
    // false negative.
    expect(isOrthographic('must', 'may')).toBe(false);
    expect(isOrthographic('not', 'now')).toBe(false);
    expect(isOrthographic('the', 'she')).toBe(false);
  });

  it('refuses genuinely different long words', () => {
    expect(isOrthographic('selection', 'variation')).toBe(false);
  });
});

describe('align', () => {
  const SOURCE =
    'It is interesting to contemplate an entangled bank clothed with many plants of many kinds ' +
    'with birds singing on the bushes with various insects flitting about and with worms crawling ' +
    'through the damp earth and to reflect that these elaborately constructed forms have all been ' +
    'produced by laws acting around us';

  it('finds an exact quotation inside a longer source with no edits', () => {
    const result = run('with birds singing on the bushes with various insects flitting about', SOURCE);
    expect(result.hardEdits).toBe(0);
    expect(result.orthoEdits).toBe(0);
  });

  it('charges exactly one edit for one changed word', () => {
    const result = run('with birds singing on the bushes with several insects flitting about', SOURCE);
    expect(result.hardEdits).toBe(1);
    const changed = result.diff.find((d) => d.kind === 'substitution');
    expect(changed?.source).toBe('various');
    expect(changed?.quote).toBe('several');
  });

  it('DOES NOT report a truncated match as exact — the semi-global property', () => {
    // A LOCAL aligner returns the first three words as a perfect hit and calls
    // it exact. That failure would turn this tool into a misquotation
    // launderer, so it is the single most important assertion in the suite.
    const quote = 'with birds singing on the bushes with various insects TOTALLY DIFFERENT WORDS ENTIRELY HERE NOW';
    const result = run(quote, SOURCE);
    expect(result.hardEdits).toBeGreaterThanOrEqual(5);
  });

  it('does not charge the surrounding page as edits', () => {
    const result = run('worms crawling through the damp earth', SOURCE);
    expect(result.hardEdits).toBe(0);
    expect(result.diff.every((d) => d.kind === 'same')).toBe(true);
  });

  it('labels a spelling-only difference as orthographic, not a substitution', () => {
    const source = 'these elaborately constructed forms were organised by laws acting around us today';
    const result = run('these elaborately constructed forms were organized by laws acting around us today', source);
    expect(result.hardEdits).toBe(0);
    expect(result.orthoEdits).toBe(1);
  });

  it('reports a word the quotation added', () => {
    const result = run('with birds singing loudly on the bushes with various insects', SOURCE);
    const inserted = result.diff.find((d) => d.kind === 'insertion');
    expect(inserted?.quote).toBe('loudly');
  });

  it('reports a word the quotation left out', () => {
    const result = run('with birds singing on bushes with various insects flitting about', SOURCE);
    const deleted = result.diff.find((d) => d.kind === 'deletion');
    expect(deleted?.source).toBe('the');
  });

  it('returns the span it matched', () => {
    const s = prep(SOURCE);
    const q = prep('worms crawling through the damp earth');
    const result = align(q.hashes, q.words, s.hashes, s.words, 0, s.hashes.length);
    expect(s.words.slice(result.from, result.to).join(' ')).toBe('worms crawling through the damp earth');
  });

  it('handles an empty quotation without throwing', () => {
    const s = prep(SOURCE);
    const result = align(new Uint32Array(0), [], s.hashes, s.words, 0, 8);
    expect(result.diff).toEqual([]);
  });

  it('scales the band with the quotation length', () => {
    expect(bandFor(4)).toBe(8);
    expect(bandFor(100)).toBe(25);
  });
});
