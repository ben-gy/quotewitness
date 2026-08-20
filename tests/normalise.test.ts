// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import { normalise } from '../src/core/normalise.ts';

describe('normalise', () => {
  it('lower-cases and collapses whitespace', () => {
    expect(normalise('The   Quick\n\tBrown').text).toBe('the quick brown');
  });

  it('produces a map with one entry per output character plus a terminator', () => {
    const raw = 'Hello world';
    const { text, map } = normalise(raw);
    expect(map.length).toBe(text.length + 1);
    expect(map[map.length - 1]).toBe(raw.length);
  });

  it('maps every character back to the exact code point that produced it', () => {
    const raw = 'The ﬁrst word';
    const { text, map } = normalise(raw);
    // NFKC turns U+FB01 into two characters, so lengths differ and a map
    // computed after the fact would be wrong from here on.
    expect(text).toBe('the first word');
    expect(raw.length).not.toBe(text.length);
    const at = text.indexOf('first');
    expect(map[at]).toBe(raw.indexOf('ﬁ'));
    expect(map[at + 1]).toBe(raw.indexOf('ﬁ')); // both halves of the ligature
    expect(map[at + 2]).toBe(raw.indexOf('ﬁ') + 1); // 'r'
  });

  it('keeps the map exact across a three-character expansion', () => {
    const raw = 'a…b';
    const { text, map } = normalise(raw);
    expect(text).toBe('a...b');
    expect(map[0]).toBe(0);
    expect(map[1]).toBe(1);
    expect(map[2]).toBe(1);
    expect(map[3]).toBe(1);
    expect(map[4]).toBe(2);
  });

  it('deletes soft hyphens, zero-width spaces and byte order marks', () => {
    expect(normalise('sub­stantial').text).toBe('substantial');
    expect(normalise('a​b﻿c').text).toBe('abc');
  });

  it('does not let an invisible character break a word', () => {
    const { text } = normalise('word‍word');
    expect(text).toBe('wordword');
  });

  it('folds every quote and dash variant to one form', () => {
    expect(normalise('‘a’ “b” «c»').text).toBe("'a' \"b\" \"c\"");
    expect(normalise('a–b—c−d').text).toBe('a-b-c-d');
  });

  it('collapses a whitespace run to a space pointing at its first character', () => {
    const raw = 'a   \n b';
    const { text, map } = normalise(raw);
    expect(text).toBe('a b');
    expect(map[1]).toBe(1);
  });

  it('drops leading whitespace rather than starting with a blank', () => {
    expect(normalise('   hello').text).toBe('hello');
  });

  it('handles an empty string', () => {
    const { text, map } = normalise('');
    expect(text).toBe('');
    expect(map.length).toBe(1);
    expect(map[0]).toBe(0);
  });

  it('never maps beyond the original string', () => {
    const raw = 'Ⅻ ﬄuent — “quoted”';
    const { text, map } = normalise(raw);
    for (let i = 0; i < text.length; i++) {
      expect(map[i]).toBeGreaterThanOrEqual(0);
      expect(map[i]).toBeLessThan(raw.length);
    }
  });

  it('maps a span back to the right substring on a real sentence', () => {
    const raw = 'It is a truth universally acknowledged, that a single man in possession';
    const { text, map } = normalise(raw);
    const at = text.indexOf('universally');
    const end = at + 'universally'.length;
    expect(raw.slice(map[at], map[end])).toBe('universally');
  });
});
