// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import { buildCorpus, matchQuote, DEFAULT_MATCH_OPTIONS } from '../src/core/match.ts';
import { extractQuotes } from '../src/core/quotes.ts';
import type { ExtractedSource, SourcePage } from '../src/types.ts';

const PAGE_ONE =
  'It is interesting to contemplate an entangled bank clothed with many plants of many kinds, ' +
  'with birds singing on the bushes, with various insects flitting about, and with worms crawling ' +
  'through the damp earth, and to reflect that these elaborately constructed forms, so different ' +
  'from each other, have all been produced by laws acting around us.';

const PAGE_TWO =
  'Natural selection is a power incessantly ready for action, and is as immeasurably superior to ' +
  "man's feeble efforts, as the works of Nature are to those of Art. There is grandeur in this view " +
  'of life, with its several powers, having been originally breathed into a few forms or into one.';

const OTHER =
  'The power of population is indefinitely greater than the power in the earth to produce ' +
  'subsistence for man. Population, when unchecked, increases in a geometrical ratio. ' +
  'Subsistence increases only in an arithmetical ratio.';

function page(sheet: number, start: number, printed: string | null, chars: number): SourcePage {
  return {
    sheet,
    start,
    printed,
    from: printed ? 'folio' : 'none',
    folio: printed,
    labelled: null,
    chars,
    imageOnly: false,
  };
}

function source(id: number, name: string, pages: string[], printedFrom = 1): ExtractedSource {
  const text = pages.join('\n');
  const meta: SourcePage[] = [];
  let at = 0;
  pages.forEach((body, i) => {
    meta.push(page(i + 1, at, String(printedFrom + i), body.length));
    at += body.length + 1;
  });
  return {
    id,
    name,
    kind: 'pdf',
    bytes: text.length,
    text,
    pages: meta,
    provenance: 'folio',
    unsearchable: false,
    runningLinesDropped: 0,
    pageNote: 'test',
  };
}

const origin = source(0, 'origin.pdf', [PAGE_ONE, PAGE_TWO], 14);
const malthus = source(1, 'malthus.pdf', [OTHER], 7);

function check(draft: string, sources: ExtractedSource[] = [origin, malthus]) {
  const quotes = extractQuotes(draft);
  const corpus = buildCorpus(sources);
  return quotes.map((q) => ({ quote: q, result: matchQuote(corpus, q, DEFAULT_MATCH_OPTIONS) }));
}

describe('matchQuote', () => {
  it('finds a verbatim quotation and reports its printed page', () => {
    const [{ result }] = check('He wrote “with birds singing on the bushes, with various insects flitting about”.');
    expect(result.cls).toBe('exact');
    expect(result.sourceId).toBe(0);
    expect(result.printedPage).toBe('14');
    expect(result.wordEdits).toBe(0);
  });

  it('finds a quotation on the second page and reports that page', () => {
    const [{ result }] = check('He wrote “Natural selection is a power incessantly ready for action”.');
    expect(result.cls).toBe('exact');
    expect(result.printedPage).toBe('15');
  });

  it('reports a single changed word as a near match with the diff', () => {
    const [{ result }] = check('He wrote “with birds singing on the bushes, with several insects flitting about”.');
    expect(result.cls).toBe('near');
    expect(result.wordEdits).toBe(1);
    const changed = result.diff.find((d) => d.kind === 'substitution');
    expect(changed).toMatchObject({ source: 'various', quote: 'several' });
  });

  it('finds a quotation whose words are hyphenated in the draft but not the source', () => {
    const [{ result }] = check('He wrote “with worms craw-ling through the damp earth, and to reflect”.');
    expect(result.cls).toBe('exact');
  });

  it('matches a quotation that runs across a page break', () => {
    // Pages are joined into one stream precisely so this works.
    const [{ result }] = check('He wrote “produced by laws acting around us. Natural selection is a power”.');
    expect(['exact', 'near']).toContain(result.cls);
  });

  it('handles a quotation with a marked elision', () => {
    const [{ result }] = check(
      'He wrote “It is interesting to contemplate an entangled bank … and to reflect that these elaborately constructed forms”.',
    );
    expect(['exact-ellipsis', 'exact']).toContain(result.cls);
    expect(result.wordEdits).toBe(0);
  });

  it('reports a quotation that is in no source as not found', () => {
    const [{ result }] = check('He wrote “the moon is made of a soft and unusually fragrant green cheese”.');
    expect(result.cls).toBe('not-found');
    expect(result.searched).toHaveLength(2);
  });

  it('flags a pinpoint that does not match the page it was found on', () => {
    const [{ result }] = check('He wrote “with birds singing on the bushes, with various insects flitting about” (p. 20).');
    expect(result.cls).toBe('exact');
    expect(result.pinpointMismatch).toBe(true);
  });

  it('does NOT flag a pinpoint that matches', () => {
    const [{ result }] = check('He wrote “with birds singing on the bushes, with various insects flitting about” (p. 14).');
    expect(result.pinpointMismatch).toBe(false);
  });

  it('NEVER flags a pinpoint when the page number could not be recovered', () => {
    const noPages: ExtractedSource = {
      ...origin,
      pages: origin.pages.map((p) => ({ ...p, printed: null, from: 'none' as const, folio: null })),
      provenance: 'sheet',
    };
    const [{ result }] = check(
      'He wrote “with birds singing on the bushes, with various insects flitting about” (p. 20).',
      [noPages],
    );
    expect(result.pinpointMismatch).toBe(false);
  });

  it('NEVER flags a pinpoint when the folio and the labels contradict each other', () => {
    const contested: ExtractedSource = {
      ...origin,
      pages: origin.pages.map((p) => ({ ...p, from: 'conflict' as const, labelled: '99' })),
      provenance: 'folio-contested',
    };
    const [{ result }] = check(
      'He wrote “with birds singing on the bushes, with various insects flitting about” (p. 20).',
      [contested],
    );
    expect(result.pinpointMismatch).toBe(false);
  });

  it('reports a quotation found in a file other than the one cited', () => {
    const [{ result }] = check(
      'He wrote “Population, when unchecked, increases in a geometrical ratio” (origin.pdf, p. 14).',
    );
    expect(result.cls).toBe('elsewhere');
    expect(result.sourceId).toBe(1);
  });

  it('never blames an unsearchable source for a missing quotation', () => {
    const scan: ExtractedSource = {
      id: 2, name: 'scan.pdf', kind: 'pdf', bytes: 100, text: '', pages: [page(1, 0, null, 0)],
      provenance: 'sheet', unsearchable: true, runningLinesDropped: 0, pageNote: '',
    };
    const [{ result }] = check('He wrote “the moon is made of a soft and unusually fragrant green cheese”.', [scan]);
    expect(result.cls).toBe('not-checked');
    expect(result.skipped).toContain('no text layer');
  });

  it('marks a short quotation as not checked rather than not found', () => {
    const [{ result }] = check('He called it “green cheese” once.');
    expect(result.cls).toBe('not-checked');
    expect(result.skipped).toContain('too short');
  });

  it('does not match across a source boundary', () => {
    // A window that ran off the end of one file and into the next would report
    // a match that exists in neither of them.
    const [{ result }] = check(
      'He wrote “laws acting around us. The power of population is indefinitely greater”.',
    );
    expect(result.cls).not.toBe('exact');
  });

  it('moves the near/altered boundary when the option changes', () => {
    const draft = 'He wrote “with birds singing on the trees, with several insects flitting about”.';
    const quotes = extractQuotes(draft);
    const corpus = buildCorpus([origin, malthus]);
    const strict = matchQuote(corpus, quotes[0], { nearCeiling: 0.05 });
    const loose = matchQuote(corpus, quotes[0], { nearCeiling: 0.3 });
    expect(strict.cls).toBe('altered');
    expect(loose.cls).toBe('near');
  });

  it('handles a draft with no quotations and a corpus with no sources', () => {
    const corpus = buildCorpus([]);
    const [quote] = extractQuotes('He wrote “with birds singing on the bushes with various insects flitting”.');
    expect(matchQuote(corpus, quote, DEFAULT_MATCH_OPTIONS).skipped).toContain('no sources');
  });

  it('shows the diff in the ORIGINAL casing, not the normalised form', () => {
    // Matching is done on lower-cased, folded text. Showing somebody their own
    // sentence back in lower case, as evidence about their own sentence, reads
    // like a fault in the tool rather than a difference in the text.
    const [{ result }] = check('He wrote “Natural selection is a Power incessantly ready for action, and is as”.');
    expect(result.cls).toBe('exact');
    // Each side of the diff carries the casing of the file it came from.
    expect(result.diff.map((d) => d.source).join(' ')).toContain('Natural selection is a power');
    expect(result.diff.map((d) => d.quote).join(' ')).toContain('Natural selection is a Power');
    // And a case difference is not charged as an edit — normalisation folds it.
    expect(result.wordEdits).toBe(0);
  });

  it('reports where in the source the match sits, with context either side', () => {
    const [{ result }] = check('He wrote “with worms crawling through the damp earth, and to reflect”.');
    expect(result.cls).toBe('exact');
    expect(result.context?.matched).toContain('worms crawling through the damp earth');
    expect(result.context?.before).toContain('flitting about');
    expect(result.context?.after).toContain('elaborately');
  });
});
