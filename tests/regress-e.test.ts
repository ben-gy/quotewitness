// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Regressions for the artefacts, the identifier check and the privacy copy.
 *
 * Every test here reproduces a defect that shipped. The theme they share is
 * that a sentence travelled further than the evidence behind it: a network
 * failure reported as a verdict about a DOI, a warning the screen showed and
 * the downloadable report dropped, and a privacy promise that claimed more
 * than the code did.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildCsv, buildReport } from '../src/core/exports.ts';
import { extractIdentifiers, resolveIdentifiers } from '../src/core/identifiers.ts';
import { PRIVACY } from '../src/content.ts';
import type { ExtractedSource, Identifier } from '../src/types.ts';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (file: string): string => readFileSync(join(ROOT, file), 'utf8');
// The copy is a wrapped template literal, so a sentence straddles a newline.
const privacy = PRIVACY.replace(/\s+/g, ' ');

function source(over: Partial<ExtractedSource> = {}): ExtractedSource {
  return {
    id: 0,
    name: 'origin.pdf',
    kind: 'pdf',
    bytes: 100,
    text: 'Natural selection is a power incessantly ready for action.',
    pages: [
      { sheet: 1, start: 0, printed: '1', from: 'folio', folio: '1', labelled: null, chars: 58, imageOnly: false },
      { sheet: 2, start: 58, printed: '2', from: 'folio', folio: '2', labelled: null, chars: 0, imageOnly: true },
    ],
    provenance: 'folio',
    unsearchable: false,
    runningLinesDropped: 0,
    pageNote: 'Printed page numbers recovered for 2 of 2 sheets.',
    ...over,
  };
}

function report(sources: ExtractedSource[], identifiers: Parameters<typeof buildReport>[0]['identifiers'] = []): string {
  return buildReport({
    draftName: 'chapter.md',
    draftText: 'He wrote “Natural selection is a power incessantly ready for action”.',
    quotes: [],
    results: [],
    sources,
    identifiers,
    generatedAt: '2026-08-22 10:00',
  });
}

// ── FINDING 16 ───────────────────────────────────────────────────────────────
describe('a registry that cannot be reached is not a verdict about the identifier', () => {
  const original = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = original;
    vi.restoreAllMocks();
  });

  const signal = (): AbortSignal => new AbortController().signal;
  const ident = (raw: string): Identifier[] => extractIdentifiers(raw);

  it('says NOT CHECKED, not "unresolvable", when the network is down', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('Failed to fetch');
    }) as typeof fetch;
    const results = await resolveIdentifiers(ident('See 10.1038/nature12373 for the details.'), signal());
    expect(results).toHaveLength(1);
    expect(results[0].verdict).toBe('not-checked');
    expect(results[0].registry).toBeNull();
  });

  it('still reaches the DataCite fallback when only Crossref is blocked', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('api.crossref.org')) throw new TypeError('Failed to fetch');
      if (url.includes('api.datacite.org')) {
        return new Response(
          JSON.stringify({
            data: { attributes: { titles: [{ title: 'Attention Is All You Need' }], publicationYear: 2017, creators: [{ familyName: 'Vaswani' }] } },
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    const results = await resolveIdentifiers(ident('arXiv:1706.03762 is the transformer paper.'), signal());
    expect(results[0].verdict).toBe('match');
    expect(results[0].registry).toBe('api.datacite.org');
    expect(results[0].resolvedTitle).toBe('Attention Is All You Need');
  });

  it('keeps "unresolvable" for the case every registry answered and none knew it', async () => {
    globalThis.fetch = (async () => new Response('{}', { status: 404 })) as typeof fetch;
    const results = await resolveIdentifiers(ident('See 10.1038/nature99999 for the details.'), signal());
    expect(results[0].verdict).toBe('unresolvable');
  });

  it('does not paint an unreachable registry into the report as a red verdict', () => {
    const html = report([source()], [
      {
        identifier: { raw: '10.1038/nature12373', kind: 'doi', value: '10.1038/nature12373', start: 0, assertedTitle: null },
        verdict: 'not-checked',
        resolvedTitle: null,
        resolvedYear: null,
        resolvedAuthor: null,
        registry: null,
      },
    ]);
    expect(html).not.toMatch(/<td>not-checked<\/td>/);
    expect(html).toContain('could not reach');
    // …and the table's own caveat must stop asserting that the check ran.
    expect(html).not.toContain('I checked that each identifier resolves');
    expect(html).toContain('Where I could reach a registry');
  });
});

// ── FINDING 21 ───────────────────────────────────────────────────────────────
describe('the exported report keeps the per-page "no text layer" warning', () => {
  it('names the sheets that were not searched', () => {
    const html = report([source()]);
    expect(html).toContain('no text layer');
    expect(html).toMatch(/Page 2 has no text layer/);
  });

  it('keeps the running-head note the screen shows', () => {
    const html = report([source({ runningLinesDropped: 4 })]);
    expect(html).toContain('4 repeating running-head or footer lines removed before matching.');
  });
});

// ── FINDING 22 ───────────────────────────────────────────────────────────────
describe('the exported report gives the real reason a file would not open', () => {
  it('prints the extraction error rather than blaming a missing text layer', () => {
    const html = report([
      source({ name: 'locked.pdf', pages: [], text: '', unsearchable: true, error: 'PasswordException: No password given', pageNote: '' }),
    ]);
    expect(html).toContain('PasswordException: No password given');
  });

  it('escapes that error rather than rendering it as markup', () => {
    const html = report([
      source({ name: 'x.pdf', pages: [], text: '', unsearchable: true, error: '<img src=x onerror=alert(1)>', pageNote: '' }),
    ]);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img src=x');
  });

  it('stays a self-contained document with no external reference', () => {
    const html = report([source({ error: 'nope' })]);
    expect(html).not.toMatch(/<link[^>]+href="http/);
    expect(html).not.toMatch(/<script/);
    expect(html).not.toMatch(/src="http/);
    expect(html).not.toMatch(/@import/);
    expect(html).not.toMatch(/url\(\s*['"]?http/);
  });
});

// ── FINDING 23 ───────────────────────────────────────────────────────────────
describe('quote-audit.csv opens in Excel without mojibake', () => {
  it('starts with a UTF-8 BOM', () => {
    expect(buildCsv([], [], []).startsWith('\uFEFF')).toBe(true);
  });

  it('still puts the header on the first line', () => {
    expect(buildCsv([], [], []).split('\r\n')[0]).toContain('quote_id,verdict');
  });
});

// ── FINDING 33 ───────────────────────────────────────────────────────────────
describe('the privacy copy admits the service worker cache', () => {
  it('does not claim nothing at all is written to disk', () => {
    expect(privacy).not.toContain('Nothing is written to disk');
  });

  it('says what the one thing on disk is, and why', () => {
    expect(privacy).toMatch(/service worker/i);
    expect(privacy).toMatch(/network off|offline/i);
  });

  it('still promises the user’s own text is never written anywhere', () => {
    expect(privacy).toContain('IndexedDB');
    expect(privacy).toContain('Origin Private File System');
    expect(privacy).toMatch(/not one byte of them is written anywhere/);
  });

  it('does not claim the storage gate scans code it does not scan', () => {
    // scripts/gate.mjs excludes the pdf.js chunks from the storage scan, so the
    // copy may only claim the code I wrote.
    expect(privacy).not.toContain('anywhere in the shipped code');
    expect(privacy).toContain('in the code I wrote');
  });
});

// ── FINDING 34 ───────────────────────────────────────────────────────────────
describe('no host is named that the tool never contacts', () => {
  it('is gone from the privacy copy', () => {
    expect(privacy).not.toContain('semanticscholar');
    expect(privacy).not.toContain('five public registries');
    expect(privacy).toContain('four public registries');
  });

  it('is gone from the CSP, the gate and the README', () => {
    expect(read('index.html')).not.toContain('semanticscholar');
    expect(read('scripts/gate.mjs')).not.toContain('semanticscholar');
    expect(read('README.md')).not.toContain('semanticscholar');
  });

  it('leaves the four registries the resolver really uses in the CSP', () => {
    const html = read('index.html');
    for (const host of ['api.crossref.org', 'api.datacite.org', 'api.openalex.org', 'eutils.ncbi.nlm.nih.gov']) {
      expect(html).toContain(host);
    }
  });
});
