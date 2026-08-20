// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import { buildCsv, buildReport } from '../src/core/exports.ts';
import { extractQuotes } from '../src/core/quotes.ts';
import { buildCorpus, matchQuote, DEFAULT_MATCH_OPTIONS } from '../src/core/match.ts';
import type { ExtractedSource } from '../src/types.ts';

const SOURCE_TEXT =
  'Natural selection is a power incessantly ready for action, and is as immeasurably superior to feeble efforts.';

const source: ExtractedSource = {
  id: 0,
  name: 'origin.pdf',
  kind: 'pdf',
  bytes: SOURCE_TEXT.length,
  text: SOURCE_TEXT,
  pages: [
    { sheet: 1, start: 0, printed: '14', from: 'folio', folio: '14', labelled: null, chars: SOURCE_TEXT.length, imageOnly: false },
  ],
  provenance: 'folio',
  unsearchable: false,
  runningLinesDropped: 0,
  pageNote: 'Printed page numbers recovered for 1 of 1 sheets.',
};

const DRAFT =
  'As he put it, “Natural selection is a power incessantly ready for action” (p. 14). ' +
  'He also claimed “the moon is made of a soft and unusually fragrant green cheese” elsewhere.';

function analyse() {
  const quotes = extractQuotes(DRAFT);
  const corpus = buildCorpus([source]);
  const results = quotes.map((q) => matchQuote(corpus, q, DEFAULT_MATCH_OPTIONS));
  return { quotes, results };
}

describe('buildCsv', () => {
  it('writes a header and one row per quotation', () => {
    const { quotes, results } = analyse();
    const lines = buildCsv(quotes, results, [source]).split('\r\n');
    expect(lines[0]).toContain('quote_id,verdict');
    expect(lines[1]).toContain('origin.pdf');
    expect(lines[2]).toContain('Not found');
  });

  it('wraps a cell containing a comma and doubles an embedded quote', () => {
    const quotes = extractQuotes('He wrote “Natural selection is a power, incessantly "ready" for action here”.');
    const corpus = buildCorpus([source]);
    const results = quotes.map((q) => matchQuote(corpus, q, DEFAULT_MATCH_OPTIONS));
    const csv = buildCsv(quotes, results, [source]);
    expect(csv).toContain('"Natural selection is a power, incessantly ""ready"" for action here"');
  });

  it('NEUTRALISES a formula-injection cell', () => {
    // Every cell here is user text, and a spreadsheet executes a leading = or +.
    const quotes = extractQuotes('He wrote “=HYPERLINK(\'http://evil\',\'click\') and more words besides here”.');
    const corpus = buildCorpus([source]);
    const results = quotes.map((q) => matchQuote(corpus, q, DEFAULT_MATCH_OPTIONS));
    const csv = buildCsv(quotes, results, [source]);
    expect(csv).not.toMatch(/,=HYPERLINK/);
    expect(csv).toContain("'=HYPERLINK");
  });

  it('carries its caveats inside the file', () => {
    const { quotes, results } = analyse();
    const csv = buildCsv(quotes, results, [source]);
    expect(csv).toContain('does not mean the quotation is wrong');
    expect(csv).toContain('not against the file');
  });

  it('handles no results at all', () => {
    expect(buildCsv([], [], []).split('\r\n')[0]).toContain('quote_id');
  });
});

describe('buildReport', () => {
  const report = () => {
    const { quotes, results } = analyse();
    return buildReport({
      draftName: 'chapter.md',
      draftText: DRAFT,
      quotes,
      results,
      sources: [source],
      identifiers: [],
      generatedAt: '2026-08-21 10:00',
    });
  };

  it('is a self-contained document with no external references', () => {
    const html = report();
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true);
    expect(html).not.toMatch(/<link[^>]+href="http/);
    expect(html).not.toMatch(/<script/);
    expect(html).not.toMatch(/src="http/);
  });

  it('annotates each quotation in the draft with its verdict class', () => {
    const html = report();
    expect(html).toContain('<mark class="exact"');
    expect(html).toContain('<mark class="not-found"');
  });

  it('escapes HTML in the draft rather than rendering it', () => {
    // The draft is somebody else's file and is rendered into the report
    // verbatim, so a draft containing markup must never become markup.
    const hostile = 'Before <img src=x onerror=alert(1)> after. He wrote “Natural selection is a power incessantly ready for action”.';
    const quotes = extractQuotes(hostile);
    const corpus = buildCorpus([source]);
    const results = quotes.map((q) => matchQuote(corpus, q, DEFAULT_MATCH_OPTIONS));
    const html = buildReport({
      draftName: 'x',
      draftText: hostile,
      quotes,
      results,
      sources: [source],
      identifiers: [],
      generatedAt: 'now',
    });
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
  });

  it('carries both caveats and the preflight table', () => {
    const html = report();
    expect(html).toContain('does not mean the quotation is wrong');
    expect(html).toContain('What was read out of each file');
    expect(html).toContain('origin.pdf');
  });

  it('states the counts', () => {
    expect(report()).toContain('quotations checked');
  });
});
