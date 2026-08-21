// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Regression tests for the shell: intake rules, the rendered markup, and the
 * palette.
 *
 * The suite runs in Node with no DOM (vite.config.ts sets environment: 'node'),
 * so none of these can drive an event. What they CAN hold still is everything
 * the defects below were made of: a predicate that decided what to accept, a
 * string of markup that decided what a screen reader could see, and a hex value
 * that decided whether the verdict could be read at all. Each test names the
 * behaviour that shipped, so a revert reads as a failure rather than as a
 * stylistic difference.
 *
 * What is NOT covered here and must be checked in a browser is listed in the
 * handover: pointer/keyboard activation, the folder walk, and focus retention
 * on the near-match slider.
 */

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ONLINE_STATE_OFF,
  ONLINE_STATE_ON,
  SHELL,
  archiveEntriesToKeep,
  isArchiveName,
  isDraftName,
  isEditableTarget,
  isJunkPath,
  isSourceName,
  renderCards,
  renderPreflight,
  renderResults,
  renderTally,
} from '../src/ui.ts';
import type { DraftQuote, ExtractedSource, IdentifierResult, QuoteResult, SourcePage } from '../src/types.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CSS = readFileSync(join(ROOT, 'src', 'styles', 'main.css'), 'utf8');

// ── fixtures ────────────────────────────────────────────────────────────────
const page = (over: Partial<SourcePage> = {}): SourcePage => ({
  sheet: 1, start: 0, printed: '1', from: 'folio', folio: '1', labelled: null, chars: 900, imageOnly: false, ...over,
});

const source = (over: Partial<ExtractedSource> = {}): ExtractedSource => ({
  id: 0,
  name: 'paper.pdf',
  kind: 'pdf',
  bytes: 1024,
  text: 'the text of the paper',
  pages: [page()],
  provenance: 'folio',
  unsearchable: false,
  runningLinesDropped: 0,
  pageNote: 'Printed page numbers were read off the pages.',
  ...over,
});

const quote = (over: Partial<DraftQuote> = {}): DraftQuote => ({
  id: 0, text: 'the text of the paper', start: 0, end: 21, via: 'double', segments: ['the text of the paper'],
  pinpoint: null, attributedTo: null, ...over,
});

const result = (over: Partial<QuoteResult> = {}): QuoteResult => ({
  quoteId: 0, cls: 'exact', orthographic: false, sourceId: 0, sheet: 1, printedPage: '1', provenance: 'folio',
  wordEdits: 0, quoteWords: 5, context: null, diff: [], pinpointMismatch: false, skipped: null,
  blindPages: null, searched: [], ...over,
});

const identifier = (verdict: IdentifierResult['verdict']): IdentifierResult => ({
  identifier: { raw: '10.1371/journal.pbio.0020449', kind: 'doi', value: '10.1371/journal.pbio.0020449', start: 0, assertedTitle: null },
  verdict,
  resolvedTitle: null,
  resolvedYear: null,
  resolvedAuthor: null,
  registry: null,
});

/** WCAG 2.1 relative luminance and contrast, recomputed rather than trusted. */
function luminance(hex: string): number {
  const channels = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Read a custom property's value straight out of the shipped stylesheet. */
function cssVar(name: string): string {
  const match = new RegExp(`--${name}:\\s*(#[0-9a-f]{6});`, 'i').exec(CSS);
  if (!match) throw new Error(`--${name} is not declared in main.css`);
  return match[1];
}

// ── intake ──────────────────────────────────────────────────────────────────
describe('intake predicates', () => {
  it('accepts the formats each zone advertises', () => {
    expect(isDraftName('chapter-3.md')).toBe(true);
    expect(isDraftName('chapter-3.DOCX')).toBe(true);
    expect(isDraftName('scan.pdf')).toBe(false);
    expect(isSourceName('Smith 2019.pdf')).toBe(true);
    expect(isSourceName('notes.epub')).toBe(true);
    expect(isArchiveName('sources.zip')).toBe(true);
    expect(isArchiveName('sources.zipper')).toBe(false);
  });

  it('rejects a bare folder name, which is what a directory drop used to yield', () => {
    // A directory dropped without the entries API arrives as one extension-less
    // File. It must not be mistaken for a source; it is why the drop handler
    // now walks webkitGetAsEntry() instead of reading dataTransfer.files alone.
    for (const name of ['Sources', 'my-papers', 'refs.v2']) {
      expect(isSourceName(name)).toBe(false);
    }
  });
});

describe('isJunkPath', () => {
  it('drops the AppleDouble tree a Finder-made zip carries', () => {
    // __MACOSX/._paper.pdf ends in .pdf, so an extension test alone admitted a
    // 4 KB blob of resource-fork metadata to the corpus, where it was read as
    // an unreadable PDF and counted against the user.
    expect(isJunkPath('__MACOSX/._paper.pdf')).toBe(true);
    expect(isJunkPath('sources/__MACOSX/._paper.pdf')).toBe(true);
    expect(isJunkPath('._paper.pdf')).toBe(true);
    expect(isJunkPath('.DS_Store')).toBe(true);
  });

  it('drops zip directory entries, which carry a trailing slash and no bytes', () => {
    expect(isJunkPath('sources/')).toBe(true);
    expect(isJunkPath('sources/chapter/')).toBe(true);
  });

  it('keeps an ordinary nested path', () => {
    expect(isJunkPath('sources/Smith 2019.pdf')).toBe(false);
    expect(isJunkPath('Smith 2019.pdf')).toBe(false);
  });
});

describe('archiveEntriesToKeep', () => {
  it('is the single filter for both a dropped zip and the bundled sample', () => {
    expect(
      archiveEntriesToKeep([
        'sources/',
        'sources/Smith 2019.pdf',
        'sources/notes.txt',
        '__MACOSX/sources/._Smith 2019.pdf',
        'sources/cover.jpg',
        '.DS_Store',
      ]),
    ).toEqual(['sources/Smith 2019.pdf', 'sources/notes.txt']);
  });
});

describe('isEditableTarget', () => {
  // The paste handler used to test `tagName === 'INPUT'`, which meant a paste
  // into any textarea on the page — including the feedback widget's, which
  // mounts a real <dialog> into THIS document — was preventDefault()ed and
  // silently replaced the loaded draft with the pasted text.
  const fake = (matches: string[]) => ({
    closest: (selector: string) => (matches.some((m) => selector.includes(m)) ? {} : null),
  });

  it('exempts a textarea, not only an input', () => {
    expect(isEditableTarget(fake(['textarea']))).toBe(true);
    expect(isEditableTarget(fake(['input']))).toBe(true);
    expect(isEditableTarget(fake(['contenteditable']))).toBe(true);
    expect(isEditableTarget(fake(['dialog']))).toBe(true);
  });

  it('lets a paste onto ordinary page furniture through', () => {
    expect(isEditableTarget({ closest: () => null })).toBe(false);
  });

  it('never throws on a target that is not an element', () => {
    expect(isEditableTarget(null)).toBe(false);
    expect(isEditableTarget(undefined)).toBe(false);
    expect(isEditableTarget({})).toBe(false);
  });
});

// ── the shell's markup ──────────────────────────────────────────────────────
describe('SHELL', () => {
  it('does not put role="button" on the drop zones', () => {
    // role="button" is children-presentational: WebKit pruned the whole zone,
    // so the heading, the format hints and the ✓ list of accepted files did
    // not exist for VoiceOver, and the static aria-label meant the zone
    // announced identically before and after a file was added.
    expect(SHELL).not.toMatch(/class="drop"[^>]*role="button"/);
    expect(SHELL).not.toMatch(/class="drop"[^>]*tabindex/);
    expect(SHELL).not.toContain('aria-label="Add your draft"');
    expect(SHELL).not.toContain('aria-label="Add your sources"');
  });

  it('gives each zone a real focusable control instead', () => {
    expect(SHELL).toContain('id="pick-draft"');
    expect(SHELL).toContain('id="pick-sources"');
    expect(SHELL).toContain('id="pick-source-folder"');
    expect(SHELL).toContain('id="source-folder-input"');
  });

  it('advertises zip and folder intake, which the code now implements', () => {
    expect(SHELL).toContain('Drag the whole folder of them here');
    expect(SHELL).toMatch(/accept="[^"]*\.zip"/);
    expect(SHELL).toMatch(/drop-formats">[^<]*\.zip/);
  });

  it('carries a live region that is not inside a hidden subtree', () => {
    // The only aria-live used to be the event drawer's, which is created
    // hidden — and a display:none subtree is not in the accessibility tree, so
    // errors, progress and completion were announced nowhere.
    expect(SHELL).toMatch(/id="status"[^>]*role="status"/);
    expect(SHELL).toMatch(/id="status"[^>]*aria-live="polite"/);
    expect(SHELL).not.toMatch(/id="status"[^>]*hidden/);
    expect(SHELL).toMatch(/id="error"[^>]*role="alert"/);
    expect(SHELL).toMatch(/id="progress-bar"[^>]*role="progressbar"/);
    expect(SHELL).toMatch(/id="progress-bar"[^>]*aria-valuenow/);
  });

  it('states the online switch as a readout rather than a fixed "Off."', () => {
    expect(SHELL).toContain('id="online-state"');
    expect(SHELL).toContain(ONLINE_STATE_OFF);
    expect(SHELL).not.toContain('Off. Quote checking is entirely offline');
    expect(ONLINE_STATE_ON).not.toEqual(ONLINE_STATE_OFF);
  });

  it('names four registries, the number the code actually contacts', () => {
    expect(SHELL).toContain('four public registries');
    expect(SHELL).not.toContain('five public registries');
  });
});

// ── the results panel ───────────────────────────────────────────────────────
describe('renderResults / renderCards', () => {
  const quotes = [quote()];
  const results = [result()];
  const sources = [source()];

  it('keeps the slider out of the block a boundary change replaces', () => {
    // The whole panel used to be rebuilt with one innerHTML assignment, which
    // destroyed the live <input type="range"> mid-drag: focus fell to <body>
    // after one arrow key and the following scrollIntoView threw the control
    // 358px below the fold. Only #tally and #results-list are replaced now, so
    // the slider must not live inside either.
    const full = renderResults(quotes, results, sources, []);
    expect(full).toContain('id="near"');
    expect(full).toContain('id="tally"');
    expect(full).toContain('id="results-list"');

    const tuned = renderTally(results) + renderCards(quotes, results, sources);
    expect(tuned).not.toContain('id="near"');
    expect(tuned).not.toContain('id="dl-report"');
    expect(tuned).not.toContain('class="tune"');
  });

  it('counts the tally the same way whether it is rendered whole or alone', () => {
    const many = [result({ quoteId: 0, cls: 'exact' }), result({ quoteId: 1, cls: 'not-found' }), result({ quoteId: 2, cls: 'not-checked' })];
    const tally = renderTally(many);
    expect(tally).toContain('<b>3</b>');
    expect(tally).toContain('<b class="good">1</b>');
    expect(tally).toContain('<b class="bad">1</b>');
    expect(tally).toContain('<b class="quiet">1</b>');
    expect(renderResults([quote(), quote({ id: 1 }), quote({ id: 2 })], many, sources, [])).toContain('<b>3</b>');
  });
});

describe('the identifier table', () => {
  const quotes = [quote()];
  const results = [result()];
  const sources = [source()];

  it('paints an unreachable registry as neutral, not as a verdict', () => {
    // 'not-checked' and 'rate-limited' used to fall through to v-near (amber),
    // putting "I could not reach a registry" in the same register as a finding
    // about the citation; 'unresolvable' is red, the register of a quotation
    // that is nowhere in the sources.
    const html = renderResults(quotes, results, sources, [identifier('not-checked')]);
    expect(html).toContain('v-not-checked');
    expect(html).not.toContain('v-near');
    expect(html).not.toContain('v-not-found');
    expect(html).toContain('never checked');
    expect(html).toContain('not about your identifier');
  });

  it('keeps unresolvable red and a match green', () => {
    expect(renderResults(quotes, results, sources, [identifier('unresolvable')])).toContain('v-not-found');
    expect(renderResults(quotes, results, sources, [identifier('match')])).toContain('v-exact');
    expect(renderResults(quotes, results, sources, [identifier('title-mismatch')])).toContain('v-near');
  });

  it('prints the sentence form of a verdict, not the raw enum member', () => {
    const html = renderResults(quotes, results, sources, [identifier('unresolvable')]);
    expect(html).toContain('No registry has it');
    expect(html).not.toContain('>unresolvable<');
  });
});

describe('renderPreflight', () => {
  it('warns about a partially scanned PDF rather than reporting it as fine', () => {
    // A file with a text layer on most sheets and none on a few is exactly the
    // case where a NOT FOUND can be wrong, so the sheets must be named.
    const html = renderPreflight([
      source({ pages: [page({ sheet: 1 }), page({ sheet: 2, chars: 0, imageOnly: true }), page({ sheet: 3 })] }),
    ]);
    expect(html).toContain('class="warn"');
    expect(html).toContain('Page 2 has no text layer');
  });

  it('leads with the real error when a file would not open at all', () => {
    const html = renderPreflight([source({ error: 'the file is encrypted', unsearchable: true, pages: [] })]);
    expect(html).toContain('the file is encrypted');
    // ...and not the generic "this is pictures of pages" remedy, which sends
    // the reader to OCR for a file that OCR cannot help with.
    expect(html).not.toContain('it is pictures of pages');
  });
});

// ── the palette ─────────────────────────────────────────────────────────────
describe('main.css contrast', () => {
  const surfaces = {
    '--bg-panel': cssVar('bg-panel'),
    '--bg-base': cssVar('bg-base'),
    '--bg-surface': cssVar('bg-surface'),
    '--accent-wash': cssVar('accent-wash'),
  };

  it('has a --text-tertiary that clears AA on every surface it is painted on', () => {
    // .ctx-side, .blurb, .result-index, .drop-formats and .log-time all moved
    // here from --text-muted, which measured 2.45:1 to 2.84:1 — roughly 60% of
    // the required ratio — at sizes where the large-text allowance never
    // applies. .drop-formats sits on --accent-wash once the zone is hovered,
    // which is the worst of the four.
    const tertiary = cssVar('text-tertiary');
    for (const [name, background] of Object.entries(surfaces)) {
      expect(contrast(tertiary, background), `--text-tertiary on ${name}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps --text-muted out of every content rule', () => {
    // It survives only where WCAG does not apply: the disabled primary button
    // (SC 1.4.3 exempts an inactive component) and a dotted border.
    const consumers = [...CSS.matchAll(/^([^{@\n][^{\n]*)\{([^}]*)\}/gm)]
      .filter(([, , body]) => body.includes('color: var(--text-muted)'))
      .map(([, selector]) => selector.trim());
    expect(consumers).toEqual(['.primary-button:disabled']);
  });

  it('has verdict colours readable on their own washes', () => {
    // The verdict labels are the tool's headline output and they are painted
    // ON the wash, which is the demanding case: the shipped green and amber
    // measured 3.57:1 and 3.73:1 there.
    expect(contrast(cssVar('good'), cssVar('good-wash'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(cssVar('warn'), cssVar('warn-wash'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(cssVar('bad'), cssVar('bad-wash'))).toBeGreaterThanOrEqual(4.5);
    // And on the panel, where .good / .warn / .bad are used as plain text.
    expect(contrast(cssVar('good'), cssVar('bg-panel'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(cssVar('warn'), cssVar('bg-panel'))).toBeGreaterThanOrEqual(4.5);
    expect(contrast(cssVar('bad'), cssVar('bg-panel'))).toBeGreaterThanOrEqual(4.5);
  });
});

describe('main.css layout guards', () => {
  it('gives every button a 44px touch target', () => {
    // The header nav — the row that leads to the threat model — measured 38px
    // high at a 375px viewport.
    const shared = /\.ghost-button, \.primary-button, \.sample-button[^{]*\{[^}]*min-height: 44px/;
    expect(CSS).toMatch(shared);
    expect(CSS).not.toMatch(/min-height: 38px/);
  });

  it('wraps every element that renders a filename or verbatim source text', () => {
    // A 62-character academic download name is one unbreakable token: measured
    // at 375px it painted 441px wide inside a 347px card and gave the whole
    // document a horizontal scrollbar.
    for (const selector of ['.result-where', '.searched', '.quoted', '.context', '.diff', '.file-list li', '.log-text']) {
      const rule = new RegExp(`^${selector.replace(/\./g, '\\.')}\\s*\\{[^}]*overflow-wrap: anywhere`, 'm');
      expect(CSS, `${selector} needs overflow-wrap: anywhere`).toMatch(rule);
    }
  });

  it('keeps the [hidden] guard, which the overlays' + ' depend on', () => {
    expect(CSS).toContain('[hidden] { display: none !important; }');
  });

  it('hides the status region without removing it from the accessibility tree', () => {
    const rule = /\.sr-only \{[^}]*\}/.exec(CSS)?.[0] ?? '';
    expect(rule).toContain('clip-path: inset(50%)');
    expect(rule).not.toContain('display: none');
  });
});
