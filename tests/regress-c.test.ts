// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Regressions for four confirmed extraction defects, three of which produced a
 * false NOT FOUND — the accusation this tool exists not to make.
 *
 * THIS FILE WAS RUN AGAINST THE PRE-FIX CODE and 25 of its 37 tests fail there,
 * with the pre-fix numbers recorded beside each assertion. That was checked by
 * stashing layout.ts, pdf.ts and docs.ts and running this file against HEAD,
 * because a test that passes on both sides of a fix proves nothing about it.
 *
 * The twelve that pass on BOTH sides are labelled `GUARD` and are here for the
 * opposite purpose: they pin behaviour the fixes had to leave alone — that a
 * single-column page is still read as one column, that a hyphen before a capital
 * is still not a broken word — so that a later loosening of these thresholds
 * fails loudly. The `MEASURED COST` tests record where a fix went further than
 * the defect required, with the number, rather than pretending it did not.
 *
 * The PDFs are built here with pdf-lib and read back through the real pdf.js
 * path, because two of these four defects are invisible to synthetic geometry:
 * the page-level image probe needs a real image XObject and a real content
 * stream, and the low-text floor needs the real character counts.
 */

import { describe, expect, it } from 'vitest';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { deflateSync } from 'node:zlib';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { findGutter, joinPages, pageLines } from '../src/core/layout.ts';
import type { Line, PositionedItem } from '../src/core/layout.ts';
import { readDocument } from '../src/core/pdf.ts';
import { extractText } from '../src/core/docs.ts';
import { extractQuotes } from '../src/core/quotes.ts';
import { buildCorpus, matchQuote, DEFAULT_MATCH_OPTIONS } from '../src/core/match.ts';
import type { ExtractedSource } from '../src/types.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// Same reason as tests/sample.test.ts: core/pdf.ts sets workerSrc to a
// Vite-resolved asset URL, which means nothing in Node.
pdfjs.GlobalWorkerOptions.workerSrc = join(ROOT, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs');

const item = (str: string, x: number, y: number, width: number, height = 10): PositionedItem => ({
  str,
  x,
  y,
  width,
  height,
});
const L = (text: string): Line => ({ text, y: 0, x: 0 });

/** getDocument DETACHES the buffer it is given, so every open gets a copy. */
async function readPdf(bytes: Uint8Array, name: string): Promise<ExtractedSource> {
  const task = pdfjs.getDocument({ data: bytes.slice(), disableFontFace: true });
  const doc = await task.promise;
  try {
    return await readDocument(0, name, bytes.byteLength, doc);
  } finally {
    await task.destroy();
  }
}

function verdict(source: ExtractedSource, quotation: string) {
  const corpus = buildCorpus([source]);
  const quote = extractQuotes(`One commentator wrote “${quotation}”.`)[0];
  return matchQuote(corpus, quote, DEFAULT_MATCH_OPTIONS);
}

// ---------------------------------------------------------------------------
// FINDING 3 — a full-width line must not collapse gutter detection
// ---------------------------------------------------------------------------

const COLUMN_LEFT = [
  'and this leads me to say a few words on',
  'what I call Unconscious Selection. It',
  'results from the preservation and',
  'accumulation of infinitesimally small',
  'inherited modifications, each profitable',
  'to the preserved being; and as modern',
  'geology has almost banished the view of',
  'one great deluge having swept the world',
  'so will natural selection banish the',
  'belief of the continued creation of new',
  'organic beings, or of any great and',
  'sudden modification in their structure',
  'It may metaphorically be said that',
  'natural selection is daily and hourly',
  'scrutinising, throughout the world',
  'the slightest variations rejecting',
  'those that are bad preserving and',
  'adding up all that are good silently',
  'and insensibly working whenever and',
  'wherever opportunity offers at the',
];
const COLUMN_RIGHT = [
  'improvement of each organic being in',
  'relation to its organic and inorganic',
  'conditions of life. We see nothing of',
  'these slow changes in progress until',
  'the hand of time has marked the long',
  'lapse of ages and then so imperfect is',
  'our view into long past geological ages',
  'that we only see that the forms of life',
  'are now different from what they',
  'formerly were. Although natural',
  'selection can act only through and for',
  'the good of each being yet characters',
  'and structures which we are apt to',
  'consider as of very trifling importance',
  'may thus be acted on. When we see leaf',
  'eating insects green and bark feeders',
  'mottled grey the alpine ptarmigan white',
  'in winter the red grouse the colour of',
  'heather we must believe that these tints',
  'are of service to these birds and insects',
];

/** A quotation that runs over four typeset lines of the LEFT column. */
const COLUMN_QUOTE =
  'results from the preservation and accumulation of infinitesimally small inherited modifications, each profitable to the preserved being';

/** The same two columns as synthetic items, so the geometry is exact. */
function twoColumnItems(extra: PositionedItem[] = [], rightOffset = 0): PositionedItem[] {
  const items: PositionedItem[] = [];
  for (let row = 0; row < 20; row++) {
    items.push(item('left column text here', 50, 100 + row * 12, 180));
    items.push(item('right column text here', 320, 100 + row * 12 + rightOffset, 180));
  }
  return [...items, ...extra];
}

/**
 * A real two-column A4 page, optionally carrying one full-width element.
 *
 * pdf-lib emits one text item per drawText call, which is exactly the shape a
 * spanning title has in a real journal PDF: a single item whose extent covers
 * the middle of the page.
 */
async function twoColumnPdf(opts: {
  title?: boolean;
  footnote?: boolean;
  runningHead?: boolean;
  rightOffset?: number;
}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  if (opts.title) {
    page.drawText('A Full Width Title Spanning The Whole Measure Of This Page Here', { x: 57, y: 795, size: 14, font });
  }
  if (opts.runningHead) {
    page.drawText('Journal of Measured Things, vol. 12', { x: 180, y: 810, size: 9, font });
  }
  for (let i = 0; i < COLUMN_LEFT.length; i++) {
    page.drawText(COLUMN_LEFT[i], { x: 57, y: 760 - i * 13, size: 10, font });
    page.drawText(COLUMN_RIGHT[i], { x: 318, y: 760 - i * 13 - (opts.rightOffset ?? 0), size: 10, font });
  }
  if (opts.footnote) {
    page.drawText('1. a footnote rule that spans both columns and sits beneath them at the foot', { x: 57, y: 60, size: 8, font });
  }
  return new Uint8Array(await doc.save());
}

describe('FINDING 3 regression — one full-width line used to destroy the gutter', () => {
  // PRE-FIX: every findGutter call in this block returned null, because a bin
  // was marked occupied by ANY overlapping item and the gutter had to be a run
  // of COMPLETELY empty bins. One spanning item saturated the middle.
  it('still finds the gutter under a full-width title block', () => {
    const withTitle = twoColumnItems([item('A Full Width Title Spanning The Whole Measure', 60, 60, 470, 16)]);
    const gutter = findGutter(withTitle, 595);
    expect(gutter).not.toBeNull(); // pre-fix: null
    expect(gutter!).toBeGreaterThan(230);
    expect(gutter!).toBeLessThan(320);
  });

  it('still finds the gutter under a full-width footnote rule at the foot', () => {
    const withFootnote = twoColumnItems([item('1. a footnote that spans both columns of the page', 50, 700, 470, 8)]);
    expect(findGutter(withFootnote, 595)).not.toBeNull(); // pre-fix: null
  });

  it('still finds the gutter under a centred running head', () => {
    // The interior-page case: this is not confined to page 1.
    const withHead = twoColumnItems([item('Journal of Measured Things, vol. 12', 150, 40, 300, 9)]);
    expect(findGutter(withHead, 595)).not.toBeNull(); // pre-fix: null
  });

  it('reads the title, then the whole left column, then the whole right column', () => {
    const lines = pageLines(
      twoColumnItems([item('A Full Width Title Spanning The Whole Measure', 60, 60, 470, 16)]),
      595,
    ).map((l) => l.text);
    // PRE-FIX this was ['A Full Width Title …', 'left column text here right column
    // text here', …] — the two columns merged into one line each.
    expect(lines[0]).toContain('A Full Width Title');
    expect(lines[1]).toBe('left column text here');
    expect(lines[20]).toBe('left column text here');
    expect(lines[21]).toBe('right column text here');
    expect(lines.filter((t) => t.includes('left') && t.includes('right'))).toHaveLength(0);
  });

  it('reads a page whose columns do NOT share a baseline grid in column order', () => {
    // The more common real case, and the one the original claim did not depend
    // on: off-grid columns do not merge into one line, they INTERLEAVE
    // L1/R1/L2/R2, which breaks a multi-line quotation just as completely.
    const lines = pageLines(
      twoColumnItems([item('A Full Width Title Spanning The Whole Measure', 60, 60, 470, 16)], 7),
      595,
    ).map((l) => l.text);
    expect(lines.slice(1, 21).every((t) => t === 'left column text here')).toBe(true); // pre-fix: interleaved
  });

  it('splits a page BLOCK-WISE around a full-width figure in the middle of it', () => {
    // Reading order on such a page is: the columns above the figure, the
    // figure, then the columns below it — not left-half-of-page then
    // right-half-of-page, which would put the figure's caption in the wrong
    // place and separate text that is continuous.
    const items: PositionedItem[] = [];
    for (let row = 0; row < 10; row++) {
      items.push(item(`above-left ${row}`, 50, 100 + row * 12, 180));
      items.push(item(`above-right ${row}`, 320, 100 + row * 12, 180));
    }
    items.push(item('Figure 2. A full width figure caption running across both columns', 50, 260, 470, 10));
    for (let row = 0; row < 10; row++) {
      items.push(item(`below-left ${row}`, 50, 300 + row * 12, 180));
      items.push(item(`below-right ${row}`, 320, 300 + row * 12, 180));
    }
    const lines = pageLines(items, 595).map((l) => l.text);
    const figure = lines.findIndex((t) => t.startsWith('Figure 2.'));
    expect(figure).toBeGreaterThan(0);
    expect(lines.slice(0, figure).every((t) => t.startsWith('above-'))).toBe(true);
    expect(lines.slice(figure + 1).every((t) => t.startsWith('below-'))).toBe(true);
    // Within each block, the left column is read whole before the right one.
    expect(lines[0]).toBe('above-left 0');
    expect(lines[10]).toBe('above-right 0');
  });

  it.each([
    ['a full-width title', { title: true }],
    ['a spanning footnote', { footnote: true }],
    ['a centred running head', { runningHead: true }],
    ['a title and off-grid columns', { title: true, rightOffset: 7 }],
  ])('keeps a four-line quotation contiguous on a REAL two-column PDF carrying %s', async (_label, opts) => {
    // Measured through the real pdf.js path: without the spanning element the
    // quotation classified `exact` either way; with it, PRE-FIX the assembled
    // text read "and this leads me to say a few words on improvement of each
    // organic being in" and the quotation classified `not-found`.
    const source = await readPdf(await twoColumnPdf(opts), 'column.pdf');
    expect(source.text.replace(/\n/g, ' ')).toContain(COLUMN_QUOTE); // pre-fix: absent
    expect(verdict(source, COLUMN_QUOTE).cls).toBe('exact'); // pre-fix: 'not-found'
  }, 60_000);
});

describe('FINDING 3 characterisation — the looser rule must not split ordinary pages', () => {
  /*
   * The risk the fix runs is the opposite error: calling a single-column page
   * two-column would scramble the reading order of an ordinary document. These
   * shapes all return null both before and after the fix, which is the point —
   * they are here to stop the 15% threshold being loosened further.
   */
  const shapes: [string, PositionedItem[]][] = [];

  const prose: PositionedItem[] = [];
  for (let r = 0; r < 44; r++) {
    prose.push(item('a full measure line of running prose that fills the page', 57, 100 + r * 13, 460 + (r % 5) * 4));
  }
  shapes.push(['single-column prose with a ragged right edge', prose]);

  const verse: PositionedItem[] = [];
  for (let r = 0; r < 40; r++) {
    const long = r % 8 === 0;
    verse.push(item(long ? 'a long line of verse that runs the whole measure here' : 'a short verse line', 57, 100 + r * 13, long ? 470 : 110));
  }
  shapes.push(['verse, where most lines stop short of the middle', verse]);

  const chapter: PositionedItem[] = [
    item('CHAPTER III', 240, 120, 110, 14),
    item('STRUGGLE FOR EXISTENCE', 190, 150, 210, 12),
  ];
  for (let r = 0; r < 40; r++) chapter.push(item('body prose of the chapter running the measure', 57, 200 + r * 13, 470));
  shapes.push(['a chapter opening with two centred headings', chapter]);

  const contents: PositionedItem[] = [];
  for (let r = 0; r < 40; r++) {
    contents.push(item('Chapter heading name here', 57, 100 + r * 13, 150));
    contents.push(item(String(10 + r), 520, 100 + r * 13, 12));
  }
  shapes.push(['a table of contents — heading left, folio hard right', contents]);

  const bibliography: PositionedItem[] = [];
  for (let r = 0; r < 40; r++) {
    bibliography.push(item('Author, A. (1899). A title of a work. Publisher.', r % 2 ? 75 : 57, 100 + r * 13, r % 2 ? 300 : 470));
  }
  shapes.push(['a bibliography set with hanging indents', bibliography]);

  const marginalia: PositionedItem[] = [];
  for (let r = 0; r < 40; r++) {
    marginalia.push(item('the main body of the page runs to here', 57, 100 + r * 13, 320));
    if (r % 3 === 0) marginalia.push(item('a note', 420, 100 + r * 13, 40));
  }
  shapes.push(['a wide column with marginal notes beside it', marginalia]);

  it.each(shapes)('GUARD: finds no gutter on %s', (_label, items) => {
    expect(findGutter(items, 595)).toBeNull();
  });

  it('MEASURED COST: a two-column table with a spanning caption is now read column-wise', () => {
    /*
     * Honest record of an over-correction, and of its limit.
     *
     * The same table WITHOUT a caption splits at 294.5 both before and after the
     * fix, so column-wise reading of a wide two-column table is behaviour this
     * file already had; what changed is that a spanning caption no longer
     * suppresses it. The cost is a quotation that runs ACROSS two cells of one
     * row, which is not a shape quotations take; the cells themselves stay
     * intact. Left as measured rather than special-cased, because a rule that
     * distinguished a table from a two-column page would have to be a table
     * detector, and a sibling tool measured one of those finding sixteen columns
     * on a table page.
     */
    const table: PositionedItem[] = [item('Table 4. A caption that spans the whole width of the page here', 57, 90, 470)];
    for (let r = 0; r < 20; r++) {
      table.push(item(`row label ${r}`, 57, 120 + r * 16, 200));
      table.push(item(`value ${r}`, 330, 120 + r * 16, 200));
    }
    const lines = pageLines(table, 595).map((l) => l.text);
    expect(lines[0]).toContain('Table 4.');
    expect(lines[1]).toBe('row label 0'); // pre-fix: 'row label 0 value 0'
    expect(findGutter(table.slice(1), 595)).toBeCloseTo(294.5, 0); // captionless: identical before and after
  });

  it('MEASURED LIMIT: a row justified into a gutter narrower than 3% of the page is read across it', () => {
    /*
     * `rowSpansGutter` calls a row spanning unless it has a horizontal break of
     * at least 3% of the page width (17.85pt on A4) at the gutter. A two-column
     * layout whose physical gutter is narrower than that, and whose left column
     * is justified, therefore has its FULL-MEASURE rows treated as spanning
     * lines and read across the gutter — here rows 0, 7, 14 and 21 of 28.
     *
     * This is still strictly better than pre-fix, which found no gutter at all
     * on this page and read every one of the 28 rows across it. It is recorded
     * rather than fixed because the honest repair is to derive the minimum break
     * from the gutter run findGutter actually measured, which changes that
     * function's return type — a bigger change than this defect earns.
     */
    const items: PositionedItem[] = [];
    for (let r = 0; r < 28; r++) {
      const justified = r % 7 === 0;
      items.push(item(`left line number ${r} of the column`, 57, 100 + r * 13, justified ? 240 : 190));
      items.push(item(`right line number ${r} of the column`, 311, 100 + r * 13, 240));
    }
    expect(findGutter(items, 595)).toBeCloseTo(303.45, 1); // pre-fix: null
    const lines = pageLines(items, 595).map((l) => l.text);
    const merged = lines.filter((t) => t.includes('left') && t.includes('right'));
    expect(merged).toHaveLength(4);
    // …and the other 24 rows are read correctly, in column order.
    expect(lines[1]).toBe('left line number 1 of the column');
  });
});

// ---------------------------------------------------------------------------
// FINDING 4 — a stamped scan is not a searched page
// ---------------------------------------------------------------------------

/**
 * A tiny valid greyscale PNG, so pdf-lib emits a real image XObject and
 * `pageHasImage` has something to find. A drawn rectangle would not do: that is
 * a path, and the probe looks for paint*Image* operators.
 */
function tinyPng(): Uint8Array {
  const w = 8;
  const h = 8;
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = 200;
  const table: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const byte of b) c = table[(c ^ byte) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  return new Uint8Array(
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk('IHDR', ihdr),
      chunk('IDAT', deflateSync(raw)),
      chunk('IEND', Buffer.alloc(0)),
    ]),
  );
}

const PROSE = [
  'It may be metaphorically said that natural selection is daily and hourly scrutinising,',
  'throughout the world, the slightest variations; rejecting those that are bad, preserving',
  'and adding up all that are good; silently and insensibly working, whenever and wherever',
  'opportunity offers, at the improvement of each organic being in relation to its organic',
  'and inorganic conditions of life. We see nothing of these slow changes in progress until',
  'the hand of time has marked the long lapse of ages, and then so imperfect is our view',
  'into long past geological ages that we see only that the forms of life are now different',
  'from what they formerly were. Although natural selection can act only through and for',
  'the good of each being, yet characters and structures which we are apt to consider as of',
  'very trifling importance may thus be acted on. When we see leaf eating insects green,',
  'and bark feeders mottled grey; the alpine ptarmigan white in winter, the red grouse the',
  'colour of heather, we must believe that these tints are of service to these birds and',
  'insects in preserving them from danger. Grouse, if not destroyed at some period of their',
  'lives, would increase in countless numbers; they are known to suffer largely from birds',
  'of prey; and hawks are guided by eyesight to their prey, so much so, that on parts of',
  'the Continent persons are warned not to keep white pigeons, as being the most liable to',
  'destruction. Hence I can see no reason to doubt that natural selection might be most',
  'effective in giving the proper colour to each kind of grouse, and in keeping that colour,',
];

/** 123 characters of repository furniture — a real JSTOR footer, near enough. */
const STAMP = 'This content downloaded from 128.114.34.22 on Tue, 12 Aug 2026 09:14:03 UTC All use subject to https://about.jstor.org/terms';

async function mixedScanPdf(digital: number, scans: number, stamp: string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.TimesRoman);
  const png = await doc.embedPng(tinyPng());
  for (let p = 0; p < digital; p++) {
    const page = doc.addPage([595, 842]);
    PROSE.forEach((line, i) => page.drawText(line, { x: 72, y: 760 - i * 16, size: 10, font }));
    page.drawText(String(p + 1), { x: 300, y: 40, size: 10, font });
  }
  for (let p = 0; p < scans; p++) {
    const page = doc.addPage([595, 842]);
    page.drawImage(png, { x: 40, y: 120, width: 515, height: 660 });
    if (stamp) page.drawText(stamp, { x: 40, y: 60, size: 6, font });
  }
  return new Uint8Array(await doc.save());
}

describe('FINDING 4 regression — a scan with a stamp on it is still a scan', () => {
  it('flags the stamped sheets of a mixed file as carrying no text layer', async () => {
    // PRE-FIX: chars [1560,1560,1560,124,124,124] and imageOnly false on all
    // six, because the probe only fired on chars === 0. The 124-character
    // stamp was enough to record a photograph as a fully searched page.
    const source = await readPdf(await mixedScanPdf(3, 3, STAMP), 'mixed.pdf');
    expect(source.pages.map((p) => p.imageOnly)).toEqual([false, false, false, true, true, true]);
    expect(source.unsearchable).toBe(false); // three real pages: still searchable, correctly
  }, 60_000);

  it('carries the blind pages onto the NOT FOUND itself, not just into the preflight', async () => {
    /*
     * The residual of this finding, found after the fix landed: flagging the
     * page made the PREFLIGHT honest, but the verdict path keyed only on
     * source-level `unsearchable`, so a quotation checked against a mostly-good
     * file with three photographed sheets still came back as a bare, confident
     * NOT FOUND — an accusation resting on pages nobody read.
     *
     * It is a qualification and NOT an abstention on purpose: a 400-page book
     * with one plate would otherwise lose the ability to answer anything.
     */
    const source = await readPdf(await mixedScanPdf(3, 3, STAMP), 'mixed.pdf');
    const [quote] = extractQuotes('He wrote “a sentence that is nowhere in any of these files at all”.');
    const result = matchQuote(buildCorpus([source]), quote, DEFAULT_MATCH_OPTIONS);
    expect(result.cls).toBe('not-found');
    expect(result.blindPages).toMatch(/^mixed\.pdf pages 4, 5, 6 — those pages have no text layer\./);
    expect(result.blindPages).toContain('not evidence that it is missing');
  }, 60_000);

  it('GUARD: a file with no scanned pages carries no such qualification', async () => {
    // The qualification has to stay rare, or it becomes noise that is scrolled
    // past on the one file where it matters.
    const source = await readPdf(await mixedScanPdf(3, 0, STAMP), 'clean.pdf');
    const [quote] = extractQuotes('He wrote “a sentence that is nowhere in any of these files at all”.');
    const result = matchQuote(buildCorpus([source]), quote, DEFAULT_MATCH_OPTIONS);
    expect(result.cls).toBe('not-found');
    expect(result.blindPages).toBeNull();
  }, 60_000);

  it('calls a wholly scanned book unsearchable instead of searching zero characters', async () => {
    /*
     * The worse half of the finding, and the one with a false NOT FOUND behind
     * it. PRE-FIX: every page scored 124 characters, the median cleared the
     * floor of 100, `unsearchable` came back FALSE — and then
     * stripRunningLines removed the repeating stamp as furniture, leaving a
     * "searchable" source whose text was LITERALLY EMPTY. Every quotation
     * checked against it was reported NOT FOUND rather than unreadable.
     */
    const source = await readPdf(await mixedScanPdf(0, 6, STAMP), 'scanned-book.pdf');
    expect(source.text.replace(/\s/g, '')).toBe('');
    expect(source.pages.map((p) => p.chars)).toEqual([0, 0, 0, 0, 0, 0]); // pre-fix: 124 each
    expect(source.unsearchable).toBe(true); // pre-fix: false
    expect(source.pages.every((p) => p.imageOnly)).toBe(true); // pre-fix: false on every page
  }, 60_000);

  it('counts what a quotation could be found in, not what pdf.js emitted', async () => {
    /*
     * The count is now taken off the ASSEMBLED, running-head-stripped lines. A
     * number in the "What I searched" panel that includes furniture about to be
     * deleted, and pdf.js's zero-height spacers, is not evidence of a search —
     * and it is what let a wholly stamped scan clear the floor above.
     *
     * Six pages under a repeating running head, so the two counts differ:
     * PRE-FIX 561 characters a page against 521 actually searched, twelve
     * furniture lines removed.
     */
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.TimesRoman);
    for (let p = 0; p < 6; p++) {
      const page = doc.addPage([595, 842]);
      page.drawText('CONFIDENTIAL — Board paper 14', { x: 72, y: 800, size: 9, font });
      PROSE.slice(0, 6).forEach((line, i) => page.drawText(line, { x: 72, y: 740 - i * 16, size: 10, font }));
      page.drawText(`Page ${p + 1} of 6`, { x: 260, y: 50, size: 9, font });
    }
    const source = await readPdf(new Uint8Array(await doc.save()), 'report.pdf');
    expect(source.runningLinesDropped).toBe(12);
    const counted = source.pages.reduce((n, p) => n + p.chars, 0);
    const assembled = source.text.replace(/\n/g, '').length;
    expect(counted).toBe(assembled); // pre-fix: 3366 counted against 3126 searched
    expect(source.pages[0].chars).toBe(521); // pre-fix: 561
  }, 60_000);

  it('GUARD: still catches the plain image-only sheet it always caught', async () => {
    // Unchanged by the fix, and here so the loosened gate cannot be blamed for
    // a regression on the case that already worked.
    const source = await readPdf(await mixedScanPdf(3, 3, ''), 'blank-scans.pdf');
    expect(source.pages.map((p) => p.imageOnly)).toEqual([false, false, false, true, true, true]);
  }, 60_000);
});

describe('FINDING 4 characterisation — what the low-text floor costs an ordinary book', () => {
  /**
   * A book with the sparse pages every book has: a title page carrying a
   * publisher's device, four pages of prose, a full-page plate with a caption, a
   * part-title, and a short closing page.
   */
  async function sparseBook(): Promise<Uint8Array> {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.TimesRoman);
    const png = await doc.embedPng(tinyPng());
    const title = doc.addPage([595, 842]);
    title.drawText('ON THE ORIGIN OF SPECIES', { x: 140, y: 600, size: 18, font });
    title.drawText('BY CHARLES DARWIN', { x: 190, y: 520, size: 12, font });
    title.drawImage(png, { x: 260, y: 380, width: 70, height: 70 });
    title.drawText('LONDON: JOHN MURRAY, 1859', { x: 160, y: 300, size: 10, font });
    for (let p = 0; p < 4; p++) {
      const page = doc.addPage([595, 842]);
      PROSE.forEach((line, i) => page.drawText(line, { x: 72, y: 760 - i * 16, size: 10, font }));
      page.drawText(`Origin of Species — page ${p + 4}`, { x: 72, y: 40, size: 8, font });
    }
    const plate = doc.addPage([595, 842]);
    plate.drawImage(png, { x: 60, y: 200, width: 475, height: 560 });
    plate.drawText('Fig. 4. The diagram of divergence of taxa across generations.', { x: 72, y: 150, size: 10, font });
    const part = doc.addPage([595, 842]);
    part.drawText('PART TWO', { x: 250, y: 500, size: 20, font });
    return new Uint8Array(await doc.save());
  }

  it('GUARD: leaves the file searchable and the prose pages unflagged', async () => {
    const source = await readPdf(await sparseBook(), 'book.pdf');
    expect(source.unsearchable).toBe(false);
    expect(source.pages.slice(1, 5).every((p) => !p.imageOnly)).toBe(true);
    expect(source.pages[6].imageOnly).toBe(false); // the part-title: sparse, but no image on it
  }, 60_000);

  it('MEASURED COST: a full-page plate is called image-only, and a small device is not decided', async () => {
    /*
     * Two low-text pages carry an image, and only ONE of them is stable.
     *
     * Sheet 6 is a full-page plate with a caption: 61 characters and a
     * 475x560 image. It is flagged, it should be, and that is the case the
     * fix exists for — a photographed page is exactly what must not be
     * reported as searched.
     *
     * Sheet 1 is a title page: 66 characters of perfectly readable text and a
     * 70x70 printer's device. WHETHER IT IS FLAGGED DEPENDS ON THE ENVIRONMENT,
     * which was found the hard way — this test originally asserted `true`, which
     * is what macOS/Node 22 produces, and it failed in CI on Linux/Node 20, where
     * the same bytes yield `false`. The per-page character counts are IDENTICAL
     * in both (66, 1585 x4, 61, 8), so the difference is purely that pdf.js's
     * operator list does not report the small image consistently across Node
     * versions; the large one it always reports.
     *
     * So this asserts the stable half and refuses to assert the unstable half.
     * The direction of the instability is benign: flagging the title page is the
     * OVER-correction the fix costs (a preflight line saying "no text layer"
     * about a page that has 66 characters of it), so the environment that does
     * not flag it is producing the better answer, and neither environment can
     * miss the plate. What would be serious is the reverse — a real scanned
     * sheet going undetected — and that is asserted here and in the stamped-scan
     * regressions above, in both environments.
     */
    const source = await readPdf(await sparseBook(), 'book.pdf');
    expect(source.pages[5].imageOnly).toBe(true); // the plate — pre-fix: false
    expect(source.pages[5].chars).toBeLessThan(100); // and it is genuinely low-text
    // Sheet 1 is deliberately not asserted either way; see above. What IS
    // guaranteed is that a disagreement here can only ever add a warning, never
    // remove one, so it cannot turn into a false NOT FOUND.
    expect(source.unsearchable).toBe(false);
  }, 60_000);

  it('MEASURED COST: a template-heavy deck now abstains where it used to answer', async () => {
    /*
     * THE ONE PLACE THIS FIX IS TOO STRONG, recorded in full because it is a
     * refusal to answer about a file that can be read.
     *
     * A slide deck whose every slide carries the same headline template and the
     * same footer: stripRunningLines correctly removes both as furniture,
     * leaving 471 characters of real body text — but the per-page count is now
     * taken AFTER that removal, so the median page scores 58 and
     * decideUnsearchable's floor of 100 declares the whole file unsearchable.
     * A quotation verbatim on slide 2 came back `exact` PRE-FIX and now comes
     * back NOT CHECKED, with the note "deck.pdf has no text layer", which is
     * false of it.
     *
     * Not repaired here, and deliberately: every available repair loosens
     * `unsearchable`, and that guard is what stops a thin scanned book being
     * given a confident NOT FOUND. An abstention is the safe error and an
     * accusation is not, so the assertion below is on the property that
     * matters — the tool does not accuse — and the integrator gets the number.
     */
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const bullets = [
      'The pipeline is thinner than we modelled in the autumn plan',
      'Two of the four enterprise customers churned during April',
      'Gross margin fell by four points against the same quarter',
      'Support load rose by a fifth without any matching headcount',
      'Churn is concentrated almost entirely in one small segment',
      'A single vendor holds the contract we depend on completely',
      'Their renewal lands in August and we have no second source',
      'We need a decision on the launch date before the month end',
    ];
    bullets.forEach((line, p) => {
      const page = doc.addPage([720, 540]);
      page.drawText(`Section ${p + 1}: the headline claim`, { x: 60, y: 430, size: 26, font });
      page.drawText(line, { x: 60, y: 350, size: 18, font });
      page.drawText('Board paper 14 — confidential', { x: 60, y: 60, size: 12, font });
    });
    const source = await readPdf(new Uint8Array(await doc.save()), 'deck.pdf');
    expect(source.text.length).toBeGreaterThan(400);
    expect(source.unsearchable).toBe(true); // pre-fix: false, and the quotation classified 'exact'
    const result = verdict(source, bullets[1]);
    // An abstention, never an accusation: the tool must not say NOT FOUND here.
    expect(result.cls).toBe('not-checked');
    expect(result.cls).not.toBe('not-found');
  }, 60_000);
});

// ---------------------------------------------------------------------------
// FINDING 8 — a word the typesetter broke across a line, in a plain-text source
// ---------------------------------------------------------------------------

describe('FINDING 8 regression — hyphenation repair on .txt/.md/.html sources', () => {
  const BROKEN =
    'It is scarcely possible to avoid comparing the eye to a telescope,\nand these elabo-\nrately constructed forms have all been pro-\nduced by laws still acting around us and it is difficult to avoid personifying nature.';
  const QUOTED = 'these elaborately constructed forms have all been produced by laws still acting';

  const textSource = (raw: string, name = 'book.txt'): ExtractedSource => ({
    ...extractText(0, name, raw, raw.length),
    // The fixtures are short, and MIN_DOC_CHARS would flag them; the defect
    // under test is in the text, not in the length gate.
    unsearchable: false,
  });

  it('classifies a verbatim quotation EXACT across two typesetter breaks', () => {
    // PRE-FIX: cls 'altered' with four word edits, rendered to the user as
    // "Substantially altered — Enough words differ that this reads as a
    // paraphrase inside quotation marks", against a correct transcription.
    const result = verdict(textSource(BROKEN), QUOTED);
    expect(result.cls).toBe('exact'); // pre-fix: 'altered'
    expect(result.wordEdits).toBe(0); // pre-fix: 4
  });

  it('classifies EXACT where the breaks are dense enough to have produced NOT FOUND', () => {
    /*
     * The ceiling of the defect: four breaks in a thirteen-word quotation
     * destroys every clean 5-gram anchor, so PRE-FIX this came back a bare
     * not-found with an empty diff — the tool's most severe output, against a
     * quotation copied correctly.
     */
    const dense =
      'It may be metaphorically said that natural selec-\ntion is daily and hour-\nly scrutinising through-\nout the world the slight-\nest variations rejecting those that are bad.';
    const result = verdict(textSource(dense, 'ocr.txt'), 'natural selection is daily and hourly scrutinising throughout the world the slightest variations');
    expect(result.cls).toBe('exact'); // pre-fix: 'not-found'
  });

  it('keeps the hyphen, so the reader still sees the characters that are in the file', () => {
    // Same rule as the PDF path in layout.ts: join with NO separator, hyphen
    // kept. The tokeniser treats "elabo-rately" and "elaborately" as one word.
    expect(extractText(0, 'b.txt', BROKEN, BROKEN.length).text).toContain('elabo-rately');
  });

  it('GUARD: does NOT join a hyphen before a capital', () => {
    // A dash or a compound proper noun, far more often than a broken word —
    // the same carve-out layout.ts makes, and it must survive on this path too.
    const raw = 'the terms of a Franco-\nGerman treaty signed that year';
    expect(extractText(0, 'b.txt', raw, raw.length).text).toBe(raw);
  });

  it('repairs a break written with CRLF, which is what a Windows dump has', () => {
    const raw = 'these elabo-\r\nrately constructed forms';
    expect(extractText(0, 'b.txt', raw, raw.length).text).toBe('these elabo-rately constructed forms');
  });

  it('repairs a break in an HTML source too', () => {
    // A .html source is very often a pdftotext dump wrapped in <pre>, whose
    // hard line breaks survive markupToText intact.
    const raw = '<html><body><pre>these elabo-\nrately constructed forms</pre></body></html>';
    expect(extractText(0, 'b.html', raw, raw.length).text).toContain('elabo-rately');
  });

  it('GUARD: leaves a hyphen that is not at a line end alone', () => {
    const raw = 'a well-known result, and a dash — set thus, survive intact';
    expect(extractText(0, 'b.txt', raw, raw.length).text).toBe(raw);
  });
});

// ---------------------------------------------------------------------------
// FINDING 12 — an empty sheet must not steal the previous sheet's text
// ---------------------------------------------------------------------------

describe('FINDING 12 regression — a blank verso between two text pages', () => {
  it('gives an empty page the start of the NEXT page, not the previous one', () => {
    // PRE-FIX: [0, 0, 6]. match.ts resolves an offset to the HIGHEST sheet whose
    // start is at or below it, so sheet 2 won every tie inside sheet 1's text
    // and swallowed the whole of it.
    const { pageStarts } = joinPages([[L('alpha')], [], [L('beta')]]);
    expect(pageStarts).toEqual([0, 6, 6]); // pre-fix: [0, 0, 6]
  });

  it('gives a trailing empty page the end of the text, so it is never selected', () => {
    const { text, pageStarts } = joinPages([[L('alpha')], []]);
    expect(pageStarts).toEqual([0, text.length]); // pre-fix: [0, 0]
  });

  it('GUARD: gives a leading empty page offset zero', () => {
    // Filling from the right is what makes this fall out: there is no earlier
    // page to inherit from and none is needed.
    expect(joinPages([[], [L('alpha')]]).pageStarts).toEqual([0, 0]);
  });

  it('GUARD: handles a document that is empty from end to end', () => {
    expect(joinPages([[], []]).pageStarts).toEqual([0, 0]);
  });

  it('reports a quotation on the sheet it is printed on, and does not call a correct pinpoint wrong', () => {
    /*
     * The end-to-end reproduction, on the shape that makes the accusation
     * reachable: a book whose page labels are front-matter style ('i','ii',
     * '1'…), which labelsUsable accepts, with a full-page plate at sheet 5.
     *
     * PRE-FIX, measured: pageStarts [0,23,46,117,117,201,273,340]; the
     * quotation, verbatim on sheet 4 and correctly cited "(p. 2)", came back
     * sheet 5, printed page 3, pinpointMismatch TRUE — the red "pinpoint
     * differs" chip and "Found on printed page 3 (PDF sheet 5)" against a
     * correct citation, pointing the author at a blank plate.
     */
    const QUOTE_ON_SHEET_4 = 'Natural selection is a power incessantly ready for action and immeasurably superior';
    const sheets: Line[][] = [
      [L('Title page of the book')],
      [L('Contents of the volume')],
      [L('Chapter one opens with a discussion of the general subject at hand and')],
      [L(QUOTE_ON_SHEET_4)],
      [], // the full-page plate
      [L('The chapter continues after the plate with further remarks on the topic')],
      [L('And carries on again with more remarks on the very same topic here')],
      [L('The last sheet of the extract closes the argument in the usual way')],
    ];
    const labels = ['i', 'ii', '1', '2', '3', '4', '5', '6'];
    const { text, pageStarts } = joinPages(sheets);
    const source: ExtractedSource = {
      id: 0,
      name: 'book.pdf',
      kind: 'pdf',
      bytes: 1000,
      text,
      pages: sheets.map((_, i) => ({
        sheet: i + 1,
        start: pageStarts[i],
        printed: labels[i],
        from: 'label' as const,
        folio: null,
        labelled: labels[i],
        chars: 50,
        imageOnly: false,
      })),
      provenance: 'labels',
      unsearchable: false,
      runningLinesDropped: 0,
      pageNote: '',
    };
    const corpus = buildCorpus([source]);
    const quote = extractQuotes(`Darwin wrote that “${QUOTE_ON_SHEET_4}” (p. 2).`)[0];
    const result = matchQuote(corpus, quote, DEFAULT_MATCH_OPTIONS);
    expect(result.cls).toBe('exact');
    expect(result.sheet).toBe(4); // pre-fix: 5
    expect(result.printedPage).toBe('2'); // pre-fix: '3'
    expect(result.pinpointMismatch).toBe(false); // pre-fix: true
  });
});
