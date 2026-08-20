// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import { normalise } from '../src/core/normalise.ts';
import { tokenise, tokenStrings } from '../src/core/tokens.ts';

const words = (raw: string): string[] => {
  const norm = normalise(raw);
  return tokenStrings(norm.text, tokenise(norm.text));
};

describe('tokenise', () => {
  it('splits ordinary prose on punctuation and space', () => {
    expect(words('The cat, the hat; and a mat.')).toEqual(['the', 'cat', 'the', 'hat', 'and', 'a', 'mat']);
  });

  it('treats a hyphen as an intra-word joiner and drops it', () => {
    expect(words('well-known')).toEqual(['wellknown']);
    expect(words('wellknown')).toEqual(['wellknown']);
  });

  it('makes a line-broken word match the word it was broken from', () => {
    // This is the single most common reason searching a PDF by hand fails: the
    // source says "sub-stantial" because the typesetter broke it, the quotation
    // says "substantial".
    expect(words('sub-stantial')).toEqual(words('substantial'));
  });

  it('treats an apostrophe as a joiner, straight or curly', () => {
    expect(words("don't")).toEqual(['dont']);
    expect(words('don’t')).toEqual(['dont']);
    expect(words('dont')).toEqual(['dont']);
  });

  it('ends a word at a trailing dash or a closing apostrophe', () => {
    expect(words('word- next')).toEqual(['word', 'next']);
    expect(words("dogs' bones")).toEqual(['dogs', 'bones']);
  });

  it('keeps digits and mixed alphanumerics whole', () => {
    expect(words('section 3a of RFC 4180')).toEqual(['section', '3a', 'of', 'rfc', '4180']);
  });

  it('gives every CJK character its own token', () => {
    expect(words('自然選択')).toEqual(['自', '然', '選', '択']);
  });

  it('records offsets that cover the joiners', () => {
    const norm = normalise('a well-known fact');
    const tokens = tokenise(norm.text);
    const index = 1;
    expect(norm.text.slice(tokens.starts[index], tokens.ends[index])).toBe('well-known');
  });

  it('hashes equal tokens equally and different tokens differently', () => {
    const a = tokenise(normalise('alpha beta').text);
    const b = tokenise(normalise('alpha gamma').text);
    expect(a.hashes[0]).toBe(b.hashes[0]);
    expect(a.hashes[1]).not.toBe(b.hashes[1]);
  });

  it('returns nothing for text with no word characters', () => {
    expect(words('--- ... ,,,')).toEqual([]);
  });

  it('handles an empty string', () => {
    expect(words('')).toEqual([]);
  });

  it('survives a long run without quadratic behaviour', () => {
    const text = 'lorem ipsum dolor sit amet '.repeat(20_000);
    const norm = normalise(text);
    const tokens = tokenise(norm.text);
    expect(tokens.length).toBe(100_000);
  });
});
