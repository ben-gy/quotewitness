// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Regressions for defects that made the tool accuse an innocent author.
 *
 * Every case here was reproduced end to end against the real extractor and the
 * real matcher before it was fixed, and the assertion is on what the USER is
 * told — "not found", a word-level edit, a "pinpoint differs" — not on an
 * internal shape. A false NOT FOUND says a person fabricated a quotation; a
 * false diff says they altered one; a false pinpoint says they cited the wrong
 * page. Each of the five defects below produced one of those three.
 */

import { describe, expect, it } from 'vitest';
import { buildCorpus, matchQuote, DEFAULT_MATCH_OPTIONS } from '../src/core/match.ts';
import { extractQuotes, findPinpoint, meetsFloor } from '../src/core/quotes.ts';
import { normalise } from '../src/core/normalise.ts';
import { tokenise, tokenStrings } from '../src/core/tokens.ts';
import type { ExtractedSource, SourcePage } from '../src/types.ts';

function source(id: number, name: string, pages: string[], printedFrom = 1): ExtractedSource {
  const text = pages.join('\n');
  const meta: SourcePage[] = [];
  let at = 0;
  pages.forEach((body, i) => {
    meta.push({
      sheet: i + 1,
      start: at,
      printed: String(printedFrom + i),
      from: 'folio',
      folio: String(printedFrom + i),
      labelled: null,
      chars: body.length,
      imageOnly: false,
    });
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

const PAGE_ONE =
  'It is interesting to contemplate an entangled bank clothed with many plants of many kinds, ' +
  'with birds singing on the bushes, with various insects flitting about, and with worms crawling ' +
  'through the damp earth, and to reflect that these elaborately constructed forms, so different ' +
  'from each other, have all been produced by laws acting around us.';

const PAGE_TWO =
  'Natural selection is a power incessantly ready for action, and is as immeasurably superior to ' +
  "man's feeble efforts, as the works of Nature are to those of Art. There is grandeur in this view " +
  'of life, with its several powers, having been originally breathed into a few forms or into one. ' +
  "But we don't know whether the struggle for existence is universal or merely common in nature.";

const origin = source(0, 'origin.pdf', [PAGE_ONE, PAGE_TWO], 14);

function check(draft: string, sources: ExtractedSource[] = [origin]) {
  const quotes = extractQuotes(draft);
  const corpus = buildCorpus(sources);
  return quotes.map((q) => ({ quote: q, result: matchQuote(corpus, q, DEFAULT_MATCH_OPTIONS) }));
}

// ── FINDING 1 — token arrays were sized at one token per two characters ──────
// but a spaceless script emits one token per character, so from the
// seventeenth character on the writes fell off the end of the typed array in
// silence.

const CJK_SOURCE =
  '生物在自然界中不斷地競爭，適者生存的道理隨處可見。' +
  '每一個微小的變異若對個體有利便會被保存下來，並且遺傳給牠的後代。' +
  '物種的變化並非突然發生，而是經由極其緩慢的累積過程完成。' +
  '家養動物的品種差異之大，往往超過野生物種之間的差異。' +
  '育種者的選擇能在短短數十年內造成顯著的改變。' +
  '自然選擇是一種無時無刻不在運作的力量，它遠遠超過人類微弱的努力。' +
  '正如自然的作品遠勝於人工的雕琢一般，這種差別是無法衡量的。' +
  '生命如此壯麗，其中蘊含著若干種力量，最初被賦予少數幾個形態之中。';

const cjkSource = source(0, 'origin-zh.pdf', [CJK_SOURCE], 3);

describe('finding 1 — spaceless scripts overran the token arrays', () => {
  it('emits one usable token per CJK character, however many there are', () => {
    // 200 distinct ideographs. Under the old half-length cap only 108 offsets
    // existed, so the tail tokens read back as empty strings all sharing the
    // bare FNV offset basis as their hash.
    let text = '';
    for (let i = 0; i < 200; i++) text += String.fromCodePoint(0x4e00 + i);
    const tokens = tokenise(normalise(text).text);
    expect(tokens.length).toBe(200);
    expect(tokens.starts.length).toBe(200);
    expect(tokens.ends.length).toBe(200);
    const strings = tokenStrings(text, tokens);
    expect(strings.filter((s) => s === '')).toEqual([]);
    expect(new Set(tokens.hashes).size).toBe(200);
  });

  it('reports a verbatim CJK quotation from the far end of a source as EXACT', () => {
    // The quoted sentence sits at roughly character 170 of a 227-character
    // source — past the point where the source's own tokens stopped existing.
    // The user was told "These words are not in the files you supplied."
    const passage = '正如自然的作品遠勝於人工的雕琢一般，這種差別是無法衡量的';
    expect(CJK_SOURCE.includes(passage)).toBe(true);
    const [{ quote, result }] = check(`他寫道「${passage}」。`, [cjkSource]);
    expect(quote.text).toBe(passage);
    expect(meetsFloor(quote.text)).toBe(true);
    expect(result.cls).toBe('exact');
    expect(result.wordEdits).toBe(0);
    expect(result.diff.every((d) => d.kind === 'same')).toBe(true);
  });

  it('still tells a genuinely altered CJK quotation apart from a verbatim one', () => {
    // The other error direction: with the tail tokens all hashing alike, an
    // altered quotation scored exactly what the verbatim one scored.
    const altered = '正如自然的作品遠勝於人工的雕琢一般，這種差別是無法計量的';
    const [{ result }] = check(`他寫道「${altered}」。`, [cjkSource]);
    expect(result.cls).not.toBe('exact');
    expect(result.wordEdits).toBeGreaterThan(0);
  });
});

// ── FINDING 2 — a word-internal U+2019 was taken as the closing delimiter ────

describe('finding 2 — British single quotes containing an apostrophe', () => {
  it('does not truncate at a possessive, and does not invent an inserted word', () => {
    const draft =
      'Darwin observes that ‘Natural selection is a power incessantly ready for action, and is as ' +
      'immeasurably superior to man’s feeble efforts, as the works of Nature are to those of Art’ (p. 15).';
    const [{ quote, result }] = check(draft);
    expect(quote.text.endsWith('those of Art')).toBe(true);
    expect(result.cls).toBe('exact');
    expect(result.wordEdits).toBe(0);
    expect(result.diff.some((d) => d.kind === 'insertion')).toBe(false);
  });

  it('does not truncate at a contraction, and so does not silently drop the quotation', () => {
    const draft =
      'He argued that ‘we don’t know whether the struggle for existence is universal or merely ' +
      'common in nature’ (p. 15).';
    const [{ quote, result }] = check(draft);
    expect(quote.text.endsWith('common in nature')).toBe(true);
    expect(meetsFloor(quote.text)).toBe(true);
    expect(result.skipped).toBeNull();
    expect(result.cls).toBe('exact');
  });

  it('treats a U+2019 that is not word-internal as a closer, as before', () => {
    const [quote] = extractQuotes('She called it ‘a power incessantly ready for action and superior’ throughout.');
    expect(quote.text).toBe('a power incessantly ready for action and superior');
  });
});

// ── FINDING 7 — a block quotation containing any quoted phrase was dropped ───

describe('finding 7 — block quotations with an inner quotation', () => {
  const BLOCK =
    'Mill puts it plainly.\n\n> The only purpose for which power can be rightfully exercised over any ' +
    'member of a civilised community, against his will, is to prevent harm to others. His own good, ' +
    'either "physical or moral", is not a sufficient warrant.\n\nThat is the harm principle.';

  it('reports the whole Markdown blockquote, not the three-word fragment inside it', () => {
    const found = extractQuotes(BLOCK);
    expect(found).toHaveLength(1);
    expect(found[0].via).toBe('blockquote');
    expect(found[0].text).toContain('The only purpose for which power');
    expect(found[0].text).toContain('is not a sufficient warrant');
    expect(meetsFloor(found[0].text)).toBe(true);
  });

  it('does the same for every delimiter that can appear inside a block', () => {
    for (const inner of ['“physical or moral”', '‘physical or moral’', '«physical or moral»', '「physical or moral」']) {
      const draft = BLOCK.replace('"physical or moral"', inner);
      const found = extractQuotes(draft);
      expect(found).toHaveLength(1);
      expect(found[0].via).toBe('blockquote');
      expect(meetsFloor(found[0].text)).toBe(true);
    }
  });

  it('reports the whole indented block quotation too', () => {
    const draft =
      'Mill puts it plainly.\n\n    The only purpose for which power can be rightfully exercised over ' +
      'any member of a civilised community, against his will, is to prevent harm to others. His own ' +
      'good, either "physical or moral", is not a sufficient warrant.\n\nThat is the harm principle.';
    const found = extractQuotes(draft);
    expect(found).toHaveLength(1);
    expect(found[0].via).toBe('marked');
    expect(found[0].text).toContain('The only purpose for which power');
  });
});

// ── FINDINGS 11 and 18 — the pinpoint was scraped from 160 characters of ─────
// whatever prose followed, so a page number belonging to the next sentence, or
// to no citation at all, was reported as the author's own cited page.

const QUOTED = '“with birds singing on the bushes, with various insects flitting about”';

describe('findings 11 and 18 — the pinpoint must belong to this quotation', () => {
  it('does not take the next sentence’s page number', () => {
    const [{ quote, result }] = check(
      `Darwin wrote ${QUOTED}. Malthus had already said much the same thing (Malthus 1798, p. 20).`,
    );
    expect(quote.pinpoint).toBeNull();
    expect(result.pinpointMismatch).toBe(false);
  });

  it('does not read an age, a count or any other bare "at N" in prose as a page', () => {
    const cases = [
      `Darwin wrote ${QUOTED}. He was writing in 1859, at 50, after two decades of delay.`,
      `Darwin wrote ${QUOTED} and the argument was developed at 3 later stages of the book.`,
    ];
    for (const draft of cases) {
      const [{ quote, result }] = check(draft);
      expect(quote.pinpoint).toBeNull();
      expect(result.pinpointMismatch).toBe(false);
    }
  });

  it('requires a separator after "p", so "p53" is not page 53', () => {
    const [{ quote, result }] = check(`Darwin wrote ${QUOTED} (on the p53 pathway, Smith 2020).`);
    expect(quote.pinpoint).toBeNull();
    expect(result.pinpointMismatch).toBe(false);
  });

  it('accepts any page of a cited range, rather than judging it by its first page', () => {
    // The quotation is on printed page 15 and the draft cites 14-15, which is
    // correct; reading the range as "14" called it a miscitation. This first
    // shipped as an abstention — pinpoint null, nothing checked — which was safe
    // but gave up the check on exactly the quotation the range exists for, the
    // one that crosses the page break. The range is now carried and checked.
    const [{ quote, result }] = check(
      'He wrote “Natural selection is a power incessantly ready for action” (Darwin 1859, pp. 14-15).',
    );
    expect(result.printedPage).toBe('15');
    expect(quote.pinpoint).toEqual({ raw: 'pp. 14-15', kind: 'page', value: 14, end: 15, roman: false });
    expect(result.pinpointMismatch).toBe(false);
  });

  it('still calls a range wrong when the page is outside it', () => {
    // The check has to survive being widened: a range must not become a way to
    // cite anything at all.
    const [{ quote, result }] = check(
      'He wrote “Natural selection is a power incessantly ready for action” (Darwin 1859, pp. 21-24).',
    );
    expect(result.printedPage).toBe('15');
    expect(quote.pinpoint?.end).toBe(24);
    expect(result.pinpointMismatch).toBe(true);
  });

  it('reads the elided closing page of "pp. 411-12" as 412, not as 12', () => {
    expect(findPinpoint('(Smith 2020, pp. 411-12)')).toEqual({
      raw: 'pp. 411-12', kind: 'page', value: 411, end: 412, roman: false,
    });
  });

  it('does not invent a range across a notation change or a descending pair', () => {
    // "pp. xi-14" is a typo or a hyphenated compound, not a span; a wrong `end`
    // would widen the accepted window and hide a genuinely wrong citation.
    expect(findPinpoint('(Smith 2020, pp. xi-14)')?.end).toBeUndefined();
    expect(findPinpoint('(Smith 2020, pp. 14-9)')?.end).toBeUndefined();
  });

  it('still reads a real pinpoint and still calls a real miscitation wrong', () => {
    const [right] = check(`Darwin wrote ${QUOTED} (Darwin, p. 14).`);
    expect(right.quote.pinpoint).toEqual({ raw: 'p. 14', kind: 'page', value: 14, roman: false });
    expect(right.result.pinpointMismatch).toBe(false);

    const [wrong] = check(`Darwin wrote ${QUOTED} (Darwin, p. 92).`);
    expect(wrong.quote.pinpoint?.value).toBe(92);
    expect(wrong.result.pinpointMismatch).toBe(true);
  });

  it('still reads the attribution line printed BELOW a block quotation', () => {
    // The demo sample is written this way, and so is every draft that sets its
    // long quotations as blocks: the citation is the next line, past a blank
    // one. Cutting the scan dead at the paragraph break lost it.
    const draft = `Malthus:\n\n> ${PAGE_ONE.slice(0, 180)}\n\n— Darwin 1859, p. 92.\n\nAnd so on.`;
    const [{ quote, result }] = check(draft);
    expect(quote.pinpoint?.value).toBe(92);
    expect(result.printedPage).toBe('14');
    expect(result.pinpointMismatch).toBe(true);
  });

  it('does not read the next PARAGRAPH of prose after a block quotation', () => {
    const draft = `Malthus:\n\n> ${PAGE_ONE.slice(0, 180)}\n\nThe next section develops this (see Smith 2001, p. 88).`;
    const [{ quote, result }] = check(draft);
    expect(quote.pinpoint).toBeNull();
    expect(result.pinpointMismatch).toBe(false);
  });

  it('still reads an unbracketed locator sitting directly after the quotation', () => {
    expect(extractQuotes(`Darwin wrote ${QUOTED}, p. 14.`)[0].pinpoint?.value).toBe(14);
    expect(extractQuotes(`The court held ${QUOTED} ¶ 32.`)[0].pinpoint?.value).toBe(32);
    expect(extractQuotes(`The court held ${QUOTED} at 1207.`)[0].pinpoint?.value).toBe(1207);
  });
});
