// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import {
  dropPhantoms,
  findGutter,
  groupLines,
  joinPages,
  maskLine,
  pageLines,
  stripRunningLines,
} from '../src/core/layout.ts';
import type { Line, PositionedItem } from '../src/core/layout.ts';

const item = (str: string, x: number, y: number, width: number, height = 10): PositionedItem => ({
  str,
  x,
  y,
  width,
  height,
});

describe('dropPhantoms', () => {
  it('removes the zero-height blank spacers pdf.js synthesises', () => {
    // On a real arXiv paper 930 of 2,696 items (34%) are these.
    const items = [item('word', 0, 100, 30), item(' ', 30, 100, 0, 0), item('next', 40, 100, 30)];
    expect(dropPhantoms(items).map((i) => i.str)).toEqual(['word', 'next']);
  });

  it('keeps a zero-height item that carries real characters', () => {
    const items = [item('real', 0, 100, 20, 0)];
    expect(dropPhantoms(items)).toHaveLength(1);
  });
});

describe('groupLines — geometry-derived separators', () => {
  it('rejoins a word split across items with NO gap between them', () => {
    // The Quartz/cupsfilter case: pdf.js emits "t", a zero-height spacer, and
    // "he". Joining on a space, or on hasEOL, gives "of t he same species".
    const items = [
      item('of', 10, 100, 12),
      item('t', 26, 100, 4),
      item('', 30, 100, 0, 0),
      item('he', 30, 100, 9),
      item('same', 44, 100, 22),
    ];
    expect(groupLines(dropPhantoms(items))[0].text).toBe('of the same');
  });

  it('inserts a space where the horizontal gap is wide enough to be one', () => {
    // The pdf-lib case: join('') fuses these into "widestsense".
    const items = [item('widest', 10, 100, 30), item('sense', 44, 100, 26)];
    expect(groupLines(items)[0].text).toBe('widest sense');
  });

  it('separates lines by baseline and orders each left to right', () => {
    const items = [item('second', 10, 120, 30), item('first', 10, 100, 25), item('line', 44, 100, 20)];
    expect(groupLines(items).map((l) => l.text)).toEqual(['first line', 'second']);
  });

  it('returns nothing for no items', () => {
    expect(groupLines([])).toEqual([]);
  });
});

describe('findGutter', () => {
  const twoColumn = (): PositionedItem[] => {
    const items: PositionedItem[] = [];
    for (let row = 0; row < 20; row++) {
      items.push(item('left column text here', 50, 100 + row * 12, 180));
      items.push(item('right column text here', 320, 100 + row * 12, 180));
    }
    return items;
  };

  it('finds the gutter of a genuine two-column page', () => {
    const gutter = findGutter(twoColumn(), 595);
    expect(gutter).not.toBeNull();
    expect(gutter!).toBeGreaterThan(230);
    expect(gutter!).toBeLessThan(320);
  });

  it('finds no gutter on a single-column page', () => {
    const items: PositionedItem[] = [];
    for (let row = 0; row < 40; row++) items.push(item('a full measure line of running prose', 50, 100 + row * 12, 480));
    expect(findGutter(items, 595)).toBeNull();
  });

  it('refuses to split a page too sparse to judge', () => {
    expect(findGutter([item('a', 10, 10, 5), item('b', 400, 10, 5)], 595)).toBeNull();
  });

  it('refuses to split when one side holds almost nothing', () => {
    const items: PositionedItem[] = [];
    for (let row = 0; row < 40; row++) items.push(item('the body of the page runs here', 50, 100 + row * 12, 180));
    items.push(item('x', 400, 100, 5));
    expect(findGutter(items, 595)).toBeNull();
  });

  it('reads a two-column page in column order, not across the gutter', () => {
    const lines = pageLines(twoColumn(), 595).map((l) => l.text);
    expect(lines[0]).toBe('left column text here');
    expect(lines[19]).toBe('left column text here');
    expect(lines[20]).toBe('right column text here');
  });
});

describe('stripRunningLines', () => {
  const page = (head: string, body: string, foot: string): Line[] => [
    { text: head, y: 40, x: 50 },
    { text: body, y: 200, x: 50 },
    { text: foot, y: 780, x: 50 },
  ];

  it('removes a running head whose only variation is the folio', () => {
    const pages = [
      page('Chapter 3 · 47', 'first body line', '47'),
      page('Chapter 3 · 48', 'second body line', '48'),
      page('Chapter 3 · 49', 'third body line', '49'),
      page('Chapter 3 · 50', 'fourth body line', '50'),
    ];
    const result = stripRunningLines(pages);
    expect(result.pages.map((p) => p.map((l) => l.text))).toEqual([
      ['first body line'],
      ['second body line'],
      ['third body line'],
      ['fourth body line'],
    ]);
    expect(result.dropped).toBe(8);
  });

  it('leaves a line that does not repeat often enough', () => {
    const pages = [
      page('Chapter 3', 'body one', 'foot one'),
      page('Something else', 'body two', 'foot two'),
      page('A third thing', 'body three', 'foot three'),
      page('A fourth thing', 'body four', 'foot four'),
    ];
    expect(stripRunningLines(pages).dropped).toBe(0);
  });

  it('does nothing on a document too short to establish a pattern', () => {
    expect(stripRunningLines([page('a', 'b', 'c'), page('a', 'd', 'c')]).dropped).toBe(0);
  });

  it('masks digits so a changing folio still counts as the same furniture', () => {
    expect(maskLine('Chapter 3 · 47')).toBe(maskLine('Chapter 3 · 48'));
    expect(maskLine('Chapter 3')).not.toBe(maskLine('Chapter 4 different'));
  });
});

describe('joinPages', () => {
  const L = (text: string): Line => ({ text, y: 0, x: 0 });

  it('joins a word broken across a line break with the hyphen kept and no space', () => {
    const { text } = joinPages([[L('this argument is sub-'), L('stantial and clear')]]);
    expect(text).toBe('this argument is sub-stantial and clear');
  });

  it('does NOT join a hyphen before a capital', () => {
    const { text } = joinPages([[L('a Franco-'), L('German treaty')]]);
    expect(text).toBe('a Franco-\nGerman treaty');
  });

  it('makes a quotation spanning a page break into one contiguous span', () => {
    const { text, pageStarts } = joinPages([[L('the end of page one')], [L('and the start of page two')]]);
    expect(text).toBe('the end of page one\nand the start of page two');
    expect(pageStarts).toEqual([0, 20]);
  });

  it('records a page start for a page that produced no lines', () => {
    const { pageStarts } = joinPages([[L('alpha')], [], [L('beta')]]);
    expect(pageStarts).toHaveLength(3);
    expect(pageStarts[1]).toBeLessThanOrEqual(pageStarts[2]);
  });

  it('handles a document with no lines at all', () => {
    expect(joinPages([[]]).text).toBe('');
  });
});
