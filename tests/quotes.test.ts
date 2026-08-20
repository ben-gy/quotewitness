// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import {
  extractQuotes,
  findPinpoint,
  meetsFloor,
  romanToInt,
  splitOnEllipsis,
  stripEditorial,
} from '../src/core/quotes.ts';

const texts = (raw: string): string[] => extractQuotes(raw).map((q) => q.text);

describe('extractQuotes — delimiters', () => {
  it('finds a typographic double-quoted passage', () => {
    expect(texts('He wrote “the whole of the argument turns on this single point of fact” in 1859.')).toEqual([
      'the whole of the argument turns on this single point of fact',
    ]);
  });

  it('finds a straight double-quoted passage', () => {
    expect(texts('He wrote "the whole of the argument turns on this point" in 1859.')).toEqual([
      'the whole of the argument turns on this point',
    ]);
  });

  it('finds guillemets and CJK brackets', () => {
    expect(texts('Il a écrit «la nature ne fait jamais de sauts dans ses productions» ici.')).toEqual([
      'la nature ne fait jamais de sauts dans ses productions',
    ]);
    expect(texts('彼は「自然選択は絶えず働いている力である」と書いた。')).toEqual([
      '自然選択は絶えず働いている力である',
    ]);
  });

  it('NEVER treats an apostrophe as an opening delimiter', () => {
    // Counted on the real text of Darwin's Origin: 147 right single quotes, of
    // which 128 are word-internal and only 9 open a quotation. Treating them as
    // delimiters would invent a dozen quotations per chapter out of
    // possessives.
    const draft = "The author's argument, the reader's patience, and Darwin's own view of the '90s.";
    expect(extractQuotes(draft)).toEqual([]);
  });

  it('accepts a genuine curly single-quoted passage', () => {
    expect(texts('She called it ‘a power incessantly ready for action and as immeasurably superior’ throughout.')).toEqual([
      'a power incessantly ready for action and as immeasurably superior',
    ]);
  });

  it('reports only the outermost span of a nested quotation', () => {
    const found = texts('He said “she replied ‘not at all’ and left the room without another word” afterwards.');
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('not at all');
  });

  it('finds a Markdown blockquote spanning several lines', () => {
    const draft = 'Consider:\n\n> Natural selection is a power incessantly ready for action\n> and is as immeasurably superior to feeble efforts.\n\nThat is the claim.';
    expect(texts(draft)).toEqual([
      'Natural selection is a power incessantly ready for action and is as immeasurably superior to feeble efforts.',
    ]);
  });

  it('finds an indented block quotation but not an indented code sample', () => {
    const prose = 'Consider:\n\n    Natural selection is a power incessantly ready for action and superior to feeble efforts.\n\nEnd.';
    expect(texts(prose)).toHaveLength(1);
    const code = 'Consider:\n\n    const x = `template` + more + words + here + to + pass + the + twelve + word + floor;\n\nEnd.';
    expect(texts(code)).toEqual([]);
  });

  it('ignores an unterminated quotation rather than swallowing the document', () => {
    expect(extractQuotes('He said "and then nothing ever closed it')).toEqual([]);
  });

  it('assigns sequential ids in document order', () => {
    const found = extractQuotes('First “alpha beta gamma delta epsilon zeta eta theta” then “iota kappa lambda mu nu xi omicron pi”.');
    expect(found.map((q) => q.id)).toEqual([0, 1]);
    expect(found[0].start).toBeLessThan(found[1].start);
  });
});

describe('extractQuotes — pinpoints and attribution', () => {
  it('reads a page pinpoint after the quotation', () => {
    const [quote] = extractQuotes('He wrote “the struggle for existence amongst all organic beings” (Darwin, p. 14).');
    expect(quote.pinpoint).toEqual({ raw: 'p. 14', kind: 'page', value: 14, roman: false });
  });

  it('reads a paragraph pinpoint', () => {
    const [quote] = extractQuotes('The court held “the appeal must therefore be dismissed in its entirety” ¶ 32.');
    expect(quote.pinpoint?.kind).toBe('paragraph');
    expect(quote.pinpoint?.value).toBe(32);
  });

  it('captures the parenthetical attribution', () => {
    const [quote] = extractQuotes('He wrote “the struggle for existence amongst all organic beings” (origin-of-species.pdf, p. 14).');
    expect(quote.attributedTo).toContain('origin-of-species.pdf');
  });

  it('leaves the pinpoint null when there is none', () => {
    const [quote] = extractQuotes('He wrote “the struggle for existence amongst all organic beings” and moved on.');
    expect(quote.pinpoint).toBeNull();
  });
});

describe('splitOnEllipsis', () => {
  it('splits on a three-dot ellipsis', () => {
    expect(splitOnEllipsis('the first part ... the second part')).toEqual(['the first part', 'the second part']);
  });
  it('splits on a bracketed ellipsis', () => {
    expect(splitOnEllipsis('the first part […] the second part')).toEqual(['the first part', 'the second part']);
  });
  it('splits on spaced periods', () => {
    expect(splitOnEllipsis('alpha . . . beta')).toEqual(['alpha', 'beta']);
  });
  it('leaves an unbroken quotation as one segment', () => {
    expect(splitOnEllipsis('one whole sentence.')).toEqual(['one whole sentence.']);
  });
});

describe('stripEditorial', () => {
  it('removes a short editorial insertion', () => {
    expect(stripEditorial('the argument [sic] turns on this')).toBe('the argument turns on this');
  });
  it('removes an emphasis note', () => {
    expect(stripEditorial('the argument [emphasis added] turns')).toBe('the argument turns');
  });
  it('KEEPS a long interpolation, which is substantive', () => {
    expect(stripEditorial('the argument [and here the author inserts six whole words] turns')).toContain('inserts six whole words');
  });
});

describe('meetsFloor', () => {
  it('rejects a short scare-quoted term', () => {
    expect(meetsFloor('replication crisis')).toBe(false);
  });
  it('rejects a title in quotes', () => {
    expect(meetsFloor('On the Origin of Species')).toBe(false);
  });
  it('accepts an eight-word quotation', () => {
    expect(meetsFloor('one two three four five six seven eight')).toBe(true);
  });
  it('accepts a short word count carrying forty non-space characters', () => {
    // The character floor counts letters, not layout, so a three-word phrase
    // only clears it when the words are genuinely long and distinctive.
    expect(meetsFloor('notwithstanding aforementioned considerations')).toBe(true);
    expect(meetsFloor('supercalifragilistic expialidocious extra')).toBe(false);
  });
  it('uses a character floor for CJK', () => {
    expect(meetsFloor('自然選択')).toBe(false);
    expect(meetsFloor('自然選択は絶えず働いている力である力です')).toBe(true);
  });
});

describe('romanToInt and findPinpoint', () => {
  it('parses roman numerals', () => {
    expect(romanToInt('xiv')).toBe(14);
    expect(romanToInt('iii')).toBe(3);
    expect(romanToInt('MCMXCIV')).toBe(1994);
  });
  it('rejects a non-numeral', () => {
    expect(romanToInt('hello')).toBeNull();
  });
  it('reads a roman pinpoint of at least two numerals', () => {
    expect(findPinpoint('(p. xiv)')?.value).toBe(14);
  });
  it('does not read a bare single letter as a roman pinpoint', () => {
    expect(findPinpoint('(p. i)')).toBeNull();
  });
});
