// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Regressions for the five confirmed matcher defects of 2026-08-22.
 *
 * Every test here reproduces a WRONG SENTENCE the tool said to a user, not an
 * internal invariant. They are grouped by the sentence, because that is what
 * must never come back:
 *
 *   - "Not found"  about a file that never opened          (findings 5 and 13)
 *   - "Exact"      over a fragment that was never checked  (finding 6)
 *   - "Near match" over a segment found in no source       (finding 9)
 *   - "Not found"  about a quotation never looked up       (finding 10)
 */

import { describe, expect, it } from 'vitest';
import { buildCorpus, matchQuote, DEFAULT_MATCH_OPTIONS } from '../src/core/match.ts';
import { extractQuotes } from '../src/core/quotes.ts';
import { buildCsv } from '../src/core/exports.ts';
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
  return { sheet, start, printed, from: printed ? 'folio' : 'none', folio: printed, labelled: null, chars, imageOnly: false };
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
    id, name, kind: 'pdf', bytes: text.length, text, pages: meta, provenance: 'folio',
    unsearchable: false, runningLinesDropped: 0, pageNote: 'test',
  };
}

const origin = source(0, 'origin.pdf', [PAGE_ONE, PAGE_TWO], 14);
const malthus = source(1, 'malthus.pdf', [OTHER], 7);

/** Exactly what src/main.ts pushes when extraction throws. */
const locked: ExtractedSource = {
  id: 2, name: 'locked.pdf', kind: 'pdf', bytes: 903_112, text: '', pages: [],
  provenance: 'sheet', unsearchable: true, runningLinesDropped: 0,
  error: 'PasswordException: No password given', pageNote: '',
};

/** A file that opened cleanly and simply has no text in it. */
const scan: ExtractedSource = {
  id: 3, name: 'scan.pdf', kind: 'pdf', bytes: 400_000, text: '', pages: [page(1, 0, null, 0)],
  provenance: 'sheet', unsearchable: true, runningLinesDropped: 0, pageNote: '',
};

function check(draft: string, sources: ExtractedSource[] = [origin, malthus]) {
  const quotes = extractQuotes(draft);
  const corpus = buildCorpus(sources);
  return quotes.map((q) => ({ quote: q, result: matchQuote(corpus, q, DEFAULT_MATCH_OPTIONS) }));
}

// ── Findings 5 and 13 — the file that never opened ──────────────────────────
describe('a source that could not be opened', () => {
  const ABSENT = 'He wrote “the moon is made of a soft and unusually fragrant green cheese”.';

  it('stays in the corpus instead of being deleted from it', () => {
    const corpus = buildCorpus([origin, locked]);
    expect(corpus.entries.map((e) => e.source.name)).toEqual(['origin.pdf', 'locked.pdf']);
    // It contributes nothing to the index — it is present to be disclosed, not searched.
    expect(corpus.searchable).toBe(1);
  });

  it('NEVER produces a NOT FOUND — the abstention fires instead', () => {
    const [{ result }] = check(ABSENT, [origin, locked]);
    expect(result.cls).not.toBe('not-found');
    expect(result.cls).toBe('unreadable');
  });

  it('says the file could not be OPENED, not that it has no text layer', () => {
    const [{ result }] = check(ABSENT, [origin, locked]);
    expect(result.skipped).toContain('locked.pdf');
    expect(result.skipped).toContain('could not be opened');
    expect(result.skipped).not.toContain('no text layer');
  });

  it('names the file in "what I searched"', () => {
    const [{ result }] = check(ABSENT, [origin, locked]);
    expect(result.searched.map((s) => s.name)).toContain('locked.pdf');
  });

  it('puts the file into the CSV artefact', () => {
    const quotes = extractQuotes(ABSENT);
    const corpus = buildCorpus([origin, locked]);
    const results = quotes.map((q) => matchQuote(corpus, q, DEFAULT_MATCH_OPTIONS));
    const csv = buildCsv(quotes, results, [origin, locked]);
    expect(csv).toContain('locked.pdf could not be opened');
    // The verdict cell — not the boilerplate caveat at the foot of the file.
    const row = csv.split('\r\n')[1];
    expect(row).not.toContain('Not found');
  });

  it('still distinguishes a file with no text layer from one that never opened', () => {
    const [{ result }] = check(ABSENT, [origin, scan]);
    expect(result.cls).toBe('unreadable');
    expect(result.skipped).toContain('no text layer');
    expect(result.skipped).not.toContain('could not be opened');
  });

  it('describes both kinds when both are in the pile', () => {
    const [{ result }] = check(ABSENT, [origin, locked, scan]);
    expect(result.skipped).toContain('locked.pdf could not be opened');
    expect(result.skipped).toContain('scan.pdf has no text layer');
  });

  it('does not claim "no sources were loaded" when the only source failed to open', () => {
    const [{ result }] = check(ABSENT, [locked]);
    expect(result.cls).toBe('not-checked');
    expect(result.skipped).toContain('locked.pdf could not be opened');
  });

  it('does not let a quotation it DID find be affected', () => {
    const [{ result }] = check('He wrote “with birds singing on the bushes, with various insects flitting about”.', [origin, locked]);
    expect(result.cls).toBe('exact');
    expect(result.printedPage).toBe('14');
  });
});

// ── Finding 6 — the short ellipsis segment that was silently deleted ────────
describe('an ellipsis segment under five words', () => {
  it('is not silently dropped, leaving a fabricated fragment badged "Exact"', () => {
    const [{ result }] = check(
      'He wrote “I am the walrus … There is grandeur in this view of life, with its several powers”.',
    );
    expect(result.cls).not.toBe('exact');
    expect(result.cls).not.toBe('exact-ellipsis');
    expect(result.cls).toBe('not-checked');
    expect(result.skipped).toContain('I am the walrus');
  });

  it('counts toward quoteWords rather than vanishing from the census', () => {
    const [{ result }] = check(
      'He wrote “I am the walrus … There is grandeur in this view of life, with its several powers”.',
    );
    // 4 + 12 words. The old code reported 12 and called the whole thing Exact.
    expect(result.quoteWords).toBe(16);
  });

  it('does not become a "near match" when the elision removed nothing', () => {
    // Segment one ends exactly where segment two begins. The words are verbatim
    // and in order; a gap of zero is a stylistic ellipsis, not disorder, and
    // demoting it printed "A small number of words differ" over a diff in which
    // nothing differs.
    const [{ result }] = check(
      'He wrote “It is interesting … to contemplate an entangled bank clothed with many plants of many kinds”.',
    );
    expect(result.cls).toBe('exact-ellipsis');
    expect(result.wordEdits).toBe(0);
  });

  it('is not dragged in from an unrelated file to manufacture a "near match"', () => {
    // "Population, when unchecked" is verbatim in malthus.pdf; the rest of the
    // quotation is in origin.pdf. Taking the fragment from the other file would
    // scatter the segments across two sources, which reads downstream as "these
    // are not one quotation" and lands on Near match with an empty diff.
    const [{ result }] = check(
      'He wrote “Population, when unchecked … There is grandeur in this view of life, with its several powers”.',
    );
    expect(result.cls).toBe('not-checked');
    expect(result.skipped).toContain('origin.pdf');
  });

  it('is not taken from the wrong end of the right file either', () => {
    // "There is grandeur" is real, but it is AFTER the other segment, not
    // before it. An occurrence outside the window is a coincidence, and taking
    // it would demote a zero-edit quotation to "Near match".
    const [{ result }] = check(
      'He wrote “There is grandeur … It is interesting to contemplate an entangled bank clothed”.',
    );
    expect(result.cls).toBe('not-checked');
    expect(result.wordEdits).toBe(0);
  });

  it('is still CHECKED when it really is in the source, and the ellipsis is reported', () => {
    const [{ result }] = check(
      "He wrote “Natural selection … is as immeasurably superior to man's feeble efforts”.",
    );
    // Previously 'exact': the two-word segment was dropped, leaving one segment,
    // so the user was never told an ellipsis was involved at all.
    expect(result.cls).toBe('exact-ellipsis');
    expect(result.wordEdits).toBe(0);
    expect(result.quoteWords).toBe(10);
  });
});

// ── Finding 9 — the flat two-edit charge for a segment found nowhere ────────
describe('an ellipsis segment found in no source', () => {
  const draft =
    'He wrote “with birds singing on the bushes … and thereupon the committee resolved that every ' +
    'citizen of the moon shall receive a pension of green cheese payable quarterly in arrears”.';

  it('is charged its own length, not a flat two edits', () => {
    const [{ result }] = check(draft);
    expect(result.wordEdits).toBeGreaterThan(20);
    expect(result.cls).toBe('altered');
  });

  it('shows the words that were not located', () => {
    const [{ result }] = check(draft);
    const inserted = result.diff.filter((d) => d.kind === 'insertion').map((d) => d.quote).join(' ');
    expect(inserted).toContain('committee');
    expect(inserted).toContain('quarterly');
    // The diff is no longer entirely 'same', so the UI renders it at all.
    expect(result.diff.some((d) => d.kind !== 'same')).toBe(true);
  });

  it('abstains instead, when a file in the pile could not be read', () => {
    const [{ result }] = check(draft, [origin, malthus, scan]);
    expect(result.cls).toBe('unreadable');
  });
});

// ── Finding 10 — the quotation too short to index ──────────────────────────
describe('a quotation of fewer than five words that clears the character floor', () => {
  const phrase = 'The report calls for “extraordinary institutional accountability mechanisms” at every level.';
  const committee = source(
    5,
    'committee.pdf',
    ['The committee demanded extraordinary institutional accountability mechanisms before any further disbursement was approved.'],
  );

  it('is actually looked up, and found when it is there', () => {
    const [{ result }] = check(phrase, [committee]);
    expect(result.cls).toBe('exact');
    expect(result.sourceId).toBe(5);
    expect(result.wordEdits).toBe(0);
  });

  it('is NOT FOUND-proof when it is absent: not checked, with a reason', () => {
    const [{ result }] = check(phrase, [malthus]);
    expect(result.cls).not.toBe('not-found');
    expect(result.cls).toBe('not-checked');
    expect(result.skipped).toContain('five words');
  });

  it('is found across a German compound too', () => {
    const german = source(6, 'urteil.pdf', ['Eine unverhältnismäßige Beschränkung der Meinungsfreiheit liegt hier nicht vor.']);
    const [{ result }] = check('Das Gericht nannte es „unverhältnismäßige Beschränkung der Meinungsfreiheit“ im Urteil.', [german]);
    expect(result.cls).toBe('exact');
  });
});
