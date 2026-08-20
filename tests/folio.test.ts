// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import {
  candidatesForPage,
  formatFolio,
  harvest,
  intToRoman,
  labelsUsable,
  romanToInt,
} from '../src/core/folio.ts';
import type { BandItem } from '../src/core/folio.ts';

const H = 792;
const W = 612;

/** Parse each page's band items exactly as the PDF reader does before harvesting. */
const parse = (pages: BandItem[][]) => pages.map((items) => candidatesForPage(items, H, W));

/** A document whose folio sits bottom-centre and counts up from `first`. */
function foliated(sheets: number, first: number, extra: (sheet: number) => BandItem[] = () => []): BandItem[][] {
  return Array.from({ length: sheets }, (_, i) => [
    { str: String(first + i), x: 300, y: 750 },
    ...extra(i + 1),
  ]);
}

describe('romanToInt / intToRoman', () => {
  it('round-trips', () => {
    for (const n of [1, 4, 9, 14, 40, 90, 199]) expect(romanToInt(intToRoman(n))).toBe(n);
  });
  it('rejects a non-numeral', () => expect(romanToInt('hello')).toBeNull());
  it('formats a folio', () => {
    expect(formatFolio({ value: 14, kind: 'arabic' })).toBe('14');
    expect(formatFolio({ value: 14, kind: 'roman' })).toBe('xiv');
  });
});

describe('candidatesForPage', () => {
  it('finds a bare folio in the bottom band', () => {
    const found = candidatesForPage([{ str: '47', x: 300, y: 750 }], H, W);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ value: 47, kind: 'arabic', bare: true });
  });

  it('finds a folio inside a running head', () => {
    const found = candidatesForPage([{ str: '14 | Introduction and Motivation', x: 60, y: 107 }], H, W);
    expect(found.some((c) => c.value === 14)).toBe(true);
  });

  it('ignores body text in the middle of the page', () => {
    expect(candidatesForPage([{ str: '47', x: 300, y: 400 }], H, W)).toEqual([]);
  });

  it('CAPS roman numerals at 200 so ordinary words are not folios', () => {
    // "mix" parses as 1009 and "mid" as 1499. Without the cap they become
    // candidates on every page they appear in a header.
    expect(candidatesForPage([{ str: 'mix', x: 300, y: 750 }], H, W)).toEqual([]);
    expect(candidatesForPage([{ str: 'xiv', x: 300, y: 750 }], H, W)[0]?.value).toBe(14);
  });

  it('refuses a mixed-case roman numeral', () => {
    expect(candidatesForPage([{ str: 'Xiv', x: 300, y: 750 }], H, W)).toEqual([]);
  });

  it('marks a folio embedded in other text as not bare', () => {
    const found = candidatesForPage([{ str: 'Chapter 3 47', x: 60, y: 750 }], H, W);
    expect(found.every((c) => !c.bare || c.value === 0)).toBe(true);
  });
});

describe('harvest', () => {
  it('recovers a journal article whose printed pages start at 818', () => {
    const result = harvest(parse(foliated(11, 818)));
    expect(result.assign.size).toBe(11);
    expect(result.assign.get(1)?.value).toBe(818);
    expect(result.assign.get(11)?.value).toBe(828);
    expect(result.runs[0].offset).toBe(817);
  });

  it('recovers roman front matter and arabic body as separate runs', () => {
    const pages: BandItem[][] = [
      ...Array.from({ length: 6 }, (_, i) => [{ str: intToRoman(i + 1), x: 300, y: 750 }]),
      ...Array.from({ length: 8 }, (_, i) => [{ str: String(i + 1), x: 300, y: 750 }]),
    ];
    const result = harvest(parse(pages));
    expect(result.assign.get(2)).toMatchObject({ kind: 'roman', value: 2 });
    expect(result.assign.get(10)).toMatchObject({ kind: 'arabic', value: 4 });
  });

  it('THE GEOMETRIC GUARD: refuses to build a folio series out of bibliography years', () => {
    // A real paper with no page numbers whose reference list puts "2018." and
    // "2019." at scattered heights. Without the guard this produced nine
    // confident, wrong labels out of sixteen pages.
    const pages: BandItem[][] = Array.from({ length: 16 }, (_, i) => {
      if (i < 8) return [];
      return [{ str: String(2011 + i), x: 60 + i * 17, y: 700 + (i % 5) * 19 }];
    });
    expect(harvest(parse(pages)).assign.size).toBe(0);
  });

  it('still accepts a real folio that alternates between two x columns', () => {
    const pages: BandItem[][] = Array.from({ length: 10 }, (_, i) => [
      { str: String(i + 1), x: i % 2 === 0 ? 80 : 520, y: 750 },
    ]);
    expect(harvest(parse(pages)).assign.size).toBe(10);
  });

  it('refuses a run shorter than the minimum', () => {
    expect(harvest(parse(foliated(2, 5))).assign.size).toBe(0);
  });

  it('tolerates a gap where a folio is missing', () => {
    const pages = foliated(10, 1);
    pages[4] = [];
    const result = harvest(parse(pages));
    expect(result.assign.size).toBeGreaterThanOrEqual(9);
    expect(result.assign.get(10)?.value).toBe(10);
  });

  it('prefers a bare bottom folio over a number buried in a header', () => {
    const pages = foliated(8, 100, () => [{ str: 'Journal of Things Volume 12', x: 60, y: 40 }]);
    const result = harvest(parse(pages));
    expect(result.assign.get(1)?.value).toBe(100);
  });

  it('returns nothing for a document with no candidates', () => {
    expect(harvest(parse([[], [], []])).assign.size).toBe(0);
  });
});

describe('labelsUsable — the degeneracy filter', () => {
  it('rejects labels that merely restate the sheet index', () => {
    // Four journal articles in the measured corpus carry 1,2,3... while their
    // true printed first pages are 287, 818, 87 and 407. Believing them is the
    // most damaging output the tool has, because it looks authoritative.
    expect(labelsUsable(['1', '2', '3', '4', '5'])).toBe(false);
  });

  it('rejects identity labels padded with blanks at the ends', () => {
    // The UN SDG Report case: ['','','3','4',…,'78','','']. A binary
    // every()-based test promotes this to useful and then reports every page
    // two out.
    const labels = ['', '', ...Array.from({ length: 76 }, (_, i) => String(i + 3)), '', ''];
    expect(labelsUsable(labels)).toBe(false);
  });

  it('rejects a restarting series on a document that prints no folio', () => {
    // arXiv paper: labels run 1-11 then restart 1-5. 11 of 16 are
    // self-describing, which is 0.688 — above the limit.
    const labels = [...Array.from({ length: 11 }, (_, i) => String(i + 1)), '1', '2', '3', '4', '5'];
    expect(labelsUsable(labels)).toBe(false);
  });

  it('accepts a genuine offset series', () => {
    expect(labelsUsable(['818', '819', '820', '821'])).toBe(true);
  });

  it('accepts roman front matter followed by arabic body', () => {
    const labels = ['i', 'ii', 'iii', 'iv', '1', '2', '3', '4'];
    expect(labelsUsable(labels)).toBe(true);
  });

  it('treats an all-blank array as absent', () => {
    expect(labelsUsable(['', '', ''])).toBe(false);
  });

  it('treats null and empty as absent', () => {
    expect(labelsUsable(null)).toBe(false);
    expect(labelsUsable([])).toBe(false);
  });
});
