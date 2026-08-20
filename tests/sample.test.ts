// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * The end-to-end test, run against real PDF files rather than synthetic
 * geometry.
 *
 * This is the check that makes a NOT FOUND believable. A tool that reports "this
 * quotation is not in your sources" has to be able to prove, on demand, that it
 * can find the ones that ARE there — so the sample ships with ten deliberately
 * planted quotations whose classifications are known, measured off the built
 * layout rather than written by hand, and every one of them is asserted here.
 *
 * It also covers the two producer families whose text streams behave in
 * mutually exclusive ways (see core/layout.ts), because a remedy that is right
 * on our own generated PDFs can be exactly wrong on the user's.
 */

import { describe, expect, it, beforeAll } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync } from 'fflate';
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import { readDocument } from '../src/core/pdf.ts';
import { extractQuotes } from '../src/core/quotes.ts';
import { extractIdentifiers } from '../src/core/identifiers.ts';
import { buildCorpus, matchQuote, DEFAULT_MATCH_OPTIONS } from '../src/core/match.ts';
import type { ExtractedSource, QuoteResult } from '../src/types.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SAMPLES = join(ROOT, 'public', 'samples');
const MANIFEST = join(ROOT, 'tests', 'fixtures', 'sample-manifest.json');

interface Planted {
  id: string;
  kind: string;
  source: string | null;
  truePage: number | null;
  citedPage: number;
  quote: string;
}

let sources: ExtractedSource[];
let results: QuoteResult[];
let planted: Planted[];
let draft: string;

const resultFor = (id: string): QuoteResult => {
  const p = planted.find((x) => x.id === id);
  if (!p) throw new Error(`no planted quotation ${id}`);
  // The draft renders each planted quotation as its own blockquote, so matching
  // on the first sixty characters is unambiguous.
  const needle = p.quote.slice(0, 60);
  const index = results.findIndex((_, i) => quotes[i]?.text.startsWith(needle));
  if (index < 0) throw new Error(`planted quotation ${id} was not extracted from the draft`);
  return results[index];
};

let quotes: ReturnType<typeof extractQuotes>;

beforeAll(async () => {
  // src/core/pdf.ts sets workerSrc to a Vite-resolved asset URL, which is
  // meaningless in Node. Both modules import the same pdf.mjs instance, so
  // pointing it at the real file on disk is enough.
  pdfjs.GlobalWorkerOptions.workerSrc = join(ROOT, 'node_modules/pdfjs-dist/legacy/build/pdf.worker.min.mjs');

  if (!existsSync(MANIFEST)) throw new Error('run `npm run sample` first');
  planted = JSON.parse(readFileSync(MANIFEST, 'utf8')).planted;
  draft = readFileSync(join(SAMPLES, 'draft-with-quotes.md'), 'utf8');

  const archive = unzipSync(new Uint8Array(readFileSync(join(SAMPLES, 'sources.zip'))));
  sources = [];
  let id = 0;
  for (const [name, bytes] of Object.entries(archive)) {
    const task = pdfjs.getDocument({ data: new Uint8Array(bytes), disableFontFace: true });
    const doc = await task.promise;
    try {
      sources.push(await readDocument(id++, name, bytes.byteLength, doc));
    } finally {
      await task.destroy();
    }
  }
  sources.sort((a, b) => a.name.localeCompare(b.name));

  quotes = extractQuotes(draft);
  const corpus = buildCorpus(sources);
  results = quotes.map((q) => matchQuote(corpus, q, DEFAULT_MATCH_OPTIONS));
}, 120_000);

describe('the demo sample, end to end', () => {
  it('reads a text layer out of every PDF except the scan', () => {
    const searchable = sources.filter((s) => !s.unsearchable);
    expect(searchable).toHaveLength(3);
    for (const source of searchable) expect(source.text.length).toBeGreaterThan(5000);
  });

  it('marks the image-only PDF unsearchable and finds no characters in it', () => {
    const scan = sources.find((s) => s.name.includes('scan'));
    expect(scan?.unsearchable).toBe(true);
    expect(scan?.text.replace(/\s/g, '')).toBe('');
    expect(scan?.pages[0].imageOnly).toBe(true);
  });

  it('recovers the printed page number off every typeset page', () => {
    for (const source of sources.filter((s) => !s.unsearchable)) {
      expect(source.pages.every((p) => p.printed !== null)).toBe(true);
      expect(source.pages[0].printed).toBe('1');
    }
  });

  it('strips the running head so it never lands inside the text', () => {
    for (const source of sources.filter((s) => !s.unsearchable)) {
      expect(source.runningLinesDropped).toBeGreaterThan(0);
      expect(source.text).not.toContain('John Murray, 1859\n');
    }
  });

  it('extracts every planted quotation from the draft', () => {
    expect(quotes.length).toBeGreaterThanOrEqual(planted.length);
  });

  it('finds all three verbatim quotations, on the right page', () => {
    for (const id of ['V1', 'V2', 'V3']) {
      const p = planted.find((x) => x.id === id)!;
      const result = resultFor(id);
      expect({ id, cls: result.cls }).toEqual({ id, cls: 'exact' });
      expect({ id, page: result.printedPage }).toEqual({ id, page: String(p.truePage) });
      const source = sources.find((s) => s.id === result.sourceId);
      expect({ id, file: source?.name }).toEqual({ id, file: p.source });
    }
  });

  it('catches both single-word alterations and names the word', () => {
    for (const [id, from, to] of [['N1', 'must', 'may'], ['N2', 'the', 'this']] as const) {
      const result = resultFor(id);
      expect({ id, cls: result.cls }).toEqual({ id, cls: 'near' });
      expect({ id, edits: result.wordEdits }).toEqual({ id, edits: 1 });
      const change = result.diff.find((d) => d.kind === 'substitution');
      expect({ id, ...change }).toMatchObject({ id, source: from, quote: to });
    }
  });

  it('catches both wrong pinpoints', () => {
    for (const id of ['P1', 'P2']) {
      const p = planted.find((x) => x.id === id)!;
      const result = resultFor(id);
      expect({ id, cls: result.cls }).toEqual({ id, cls: 'exact' });
      expect({ id, mismatch: result.pinpointMismatch }).toEqual({ id, mismatch: true });
      expect({ id, found: result.printedPage }).toEqual({ id, found: String(p.truePage) });
      expect(Math.abs(p.truePage! - p.citedPage)).toBeGreaterThanOrEqual(2);
    }
  });

  it('abstains on both invented quotations too, while the scan is in the pile', () => {
    // Correct and deliberately conservative: with an unreadable file loaded,
    // the tool has no way to distinguish "invented" from "in the scan".
    for (const id of ['F1', 'F2']) {
      expect({ id, cls: resultFor(id).cls }).toEqual({ id, cls: 'unreadable' });
      expect(resultFor(id).skipped).toContain('no text layer');
    }
  });

  it('ABSTAINS on the quotation that exists only inside the unreadable scan', () => {
    // It is genuinely in the corpus, but only inside the image-only PDF. The
    // tool cannot distinguish "absent" from "in the file I could not read", so
    // calling it missing would be the exact false accusation the whole design
    // guards against.
    const result = resultFor('U1');
    expect(result.cls).toBe('unreadable');
    expect(result.skipped).toContain('no text layer');
    expect(result.skipped).toContain('reading-notes-scan.pdf');
  });

  it('produces no NOT FOUND at all while an unreadable file is in the pile', () => {
    expect(results.filter((r) => r.cls === 'not-found')).toHaveLength(0);
  });

  it('DOES report the absent quotations as not found once the scan is removed', () => {
    // The abstention above must not be the tool quietly refusing to ever
    // conclude anything: with every file readable, the two invented quotations
    // are named.
    const readable = sources.filter((s) => !s.unsearchable);
    const corpus = buildCorpus(readable);
    const verdicts = quotes.map((q) => matchQuote(corpus, q, DEFAULT_MATCH_OPTIONS));
    const notFound = verdicts.filter((r) => r.cls === 'not-found');
    // The two invented ones, plus the one that lived only in the scan.
    expect(notFound).toHaveLength(planted.filter((p) => p.kind === 'absent').length + 1);
  });

  it('finds all four identifiers in the reference list', () => {
    const identifiers = extractIdentifiers(draft);
    expect(identifiers.map((i) => i.kind).sort()).toEqual(['arxiv', 'doi', 'doi', 'pmid']);
    expect(identifiers.find((i) => i.kind === 'arxiv')?.value).toBe('1706.03762');
    expect(identifiers.some((i) => i.value === '10.1371/journal.pbio.0020449')).toBe(true);
  });

  it('reads the asserted title next to an identifier', () => {
    const identifiers = extractIdentifiers(draft);
    const wrong = identifiers.find((i) => i.value === '10.1371/journal.pbio.0020449');
    expect(wrong?.assertedTitle).toContain('Natural selection and the origin of adaptive complexity');
  });
});
