// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * The shell: everything the page is before a file arrives, plus the renderers
 * for what appears after one does.
 *
 * The layout is deliberately a reading interface rather than a dashboard. The
 * primary object on screen is a paragraph of source text with a span highlighted
 * in it, because that — not a percentage — is what lets somebody decide whether
 * their quotation is right.
 */

import { CLASS_BLURBS, CLASS_LABELS, EXACTNESS_CAVEAT, HEADLINE_NOTE, IMAGE_PAGE_NOTE, NOT_FOUND_CAVEAT, ORTHOGRAPHIC_NOTE, PREFLIGHT_HEADING, SHEET_ONLY_NOTE, TAGLINE, TRUST_BANNER, UNSEARCHABLE_NOTE } from './content.ts';
import { term } from './glossary.ts';
import type { DraftQuote, ExtractedSource, IdentifierResult, QuoteResult } from './types.ts';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export const SHELL = `
<header class="site-header">
  <div class="header-inner">
    <div class="brand">
      <svg class="brand-mark" viewBox="0 0 32 32" aria-hidden="true" focusable="false">
        <rect x="1" y="1" width="30" height="30" rx="8" fill="currentColor" opacity="0.08"/>
        <path d="M9.5 9.5h5.2v5.2c0 2.9-1.8 4.9-4.6 5.6v-2.3c1.4-.5 2.1-1.5 2.2-2.8H9.5V9.5Zm8.3 0H23v5.2c0 2.9-1.8 4.9-4.6 5.6v-2.3c1.4-.5 2.1-1.5 2.2-2.8h-2.8V9.5Z" fill="currentColor"/>
        <path d="M8 24.2h16" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
      </svg>
      <div>
        <h1>quotewitness</h1>
        <p>${TAGLINE}</p>
      </div>
    </div>
    <nav class="header-nav">
      <button type="button" class="ghost-button" data-modal="how">How it works</button>
      <button type="button" class="ghost-button" data-modal="privacy">Privacy</button>
      <button type="button" class="ghost-button" data-modal="about">About</button>
      <button type="button" class="ghost-button drawer-toggle" id="log-toggle" aria-expanded="false" aria-controls="event-drawer">
        Log <span class="badge" id="log-badge" hidden></span>
      </button>
    </nav>
  </div>
</header>

<main class="main-content">
  <p class="trust-banner">
    <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3l7 3v6c0 4.2-2.9 7.6-7 9-4.1-1.4-7-4.8-7-9V6l7-3Z"/></svg>
    ${TRUST_BANNER}
    <button type="button" class="link-button" data-modal="privacy">What that does and does not cover</button>
  </p>

  <section class="intake" id="intake">
    <div class="drop" id="drop-draft" tabindex="0" role="button" aria-label="Add your draft">
      <span class="drop-step">1</span>
      <h2>Your draft</h2>
      <p class="drop-hint">Drag it here, tap to choose, or paste it with <kbd>⌘V</kbd></p>
      <p class="drop-formats">.md · .txt · .docx</p>
      <ul class="file-list" id="draft-list"></ul>
      <input type="file" id="draft-input" accept=".md,.markdown,.txt,.text,.docx" hidden>
    </div>

    <div class="drop" id="drop-sources" tabindex="0" role="button" aria-label="Add your sources">
      <span class="drop-step">2</span>
      <h2>The sources you hold</h2>
      <p class="drop-hint">Drag the whole folder of them here, or tap to choose</p>
      <p class="drop-formats">.pdf · .docx · .epub · .txt · .md · .html</p>
      <ul class="file-list" id="source-list"></ul>
      <input type="file" id="source-input" accept=".pdf,.docx,.epub,.txt,.text,.md,.markdown,.html,.htm" multiple hidden>
    </div>
  </section>

  <div class="actions">
    <button type="button" class="primary-button" id="run" disabled>Check the quotations</button>
    <button type="button" class="sample-button" id="sample">Try a sample</button>
    <label class="online-toggle">
      <input type="checkbox" id="online">
      <span>
        <strong>Check identifiers online</strong>
        <small>Off. Quote checking is entirely offline. Turning this on sends <em>only</em> the DOIs, PMIDs and arXiv ids from your draft — never the quotations, never the draft text, never any part of your source files — to five public registries, so I can check that each identifier points at the work you say it does.</small>
      </span>
    </label>
  </div>

  <div class="progress" id="progress" hidden>
    <div class="progress-bar"><div class="progress-fill" id="progress-fill"></div></div>
    <p class="progress-label" id="progress-label">Reading…</p>
  </div>

  <p class="error" id="error" hidden></p>

  <section id="results" hidden></section>
</main>

<footer class="site-footer">
  <div class="footer-inner">
    Built by <a href="https://benrichardson.dev/" target="_blank" rel="noopener">benrichardson.dev</a>
    · <a href="https://lab.benrichardson.dev" target="_blank" rel="noopener">more tools &amp; sites</a>
  </div>
</footer>`;

export function renderPreflight(sources: ExtractedSource[]): string {
  const rows = sources
    .map((source) => {
      const imagePages = source.pages.filter((p) => p.imageOnly).map((p) => p.sheet);
      const notes: string[] = [];
      if (source.error) notes.push(`<span class="bad">${escapeHtml(source.error)}</span>`);
      else if (source.unsearchable) notes.push(`<span class="bad">${UNSEARCHABLE_NOTE}</span>`);
      else {
        notes.push(escapeHtml(source.pageNote));
        if (imagePages.length > 0) {
          notes.push(
            `<span class="warn">${escapeHtml(
              imagePages.length === 1
                ? IMAGE_PAGE_NOTE(imagePages[0])
                : `Pages ${imagePages.slice(0, 6).join(', ')}${imagePages.length > 6 ? '…' : ''} have no text layer. If your quotation is on one of them, I would not find it.`,
            )}</span>`,
          );
        }
        if (source.runningLinesDropped > 0) {
          notes.push(
            `<span class="quiet">${source.runningLinesDropped} repeating running-head or footer line${
              source.runningLinesDropped === 1 ? '' : 's'
            } removed before matching.</span>`,
          );
        }
      }
      return `<tr>
        <td class="file">${escapeHtml(source.name)}<span class="quiet"> · ${formatBytes(source.bytes)}</span></td>
        <td class="num">${source.pages.length}</td>
        <td class="num">${source.text.length.toLocaleString()}</td>
        <td class="note">${notes.join('<br>')}</td>
      </tr>`;
    })
    .join('');

  return `<div class="panel">
    <h2>${PREFLIGHT_HEADING}</h2>
    <div class="table-wrap"><table class="preflight">
      <thead><tr><th>File</th><th class="num">Pages</th><th class="num">Characters</th><th>What I can tell you about it</th></tr></thead>
      <tbody>${rows}</tbody>
    </table></div>
  </div>`;
}

function renderDiff(result: QuoteResult): string {
  const parts = result.diff.map((edit) => {
    if (edit.kind === 'same') return escapeHtml(edit.source ?? '');
    if (edit.kind === 'orthographic') {
      return `<span class="d-ortho" title="spelling only">${escapeHtml(edit.source ?? '')}</span>`;
    }
    if (edit.kind === 'insertion') return `<ins>${escapeHtml(edit.quote ?? '')}</ins>`;
    if (edit.kind === 'deletion') return `<del>${escapeHtml(edit.source ?? '')}</del>`;
    return `<del>${escapeHtml(edit.source ?? '')}</del> <ins>${escapeHtml(edit.quote ?? '')}</ins>`;
  });
  return parts.join(' ');
}

function renderWhere(result: QuoteResult, source: ExtractedSource | null): string {
  if (!source) return '';
  const page = source.pages.find((p) => p.sheet === result.sheet);
  const bits: string[] = [`<strong>${escapeHtml(source.name)}</strong>`];
  if (result.printedPage) {
    bits.push(`printed p.&nbsp;${escapeHtml(result.printedPage)}`);
    if (page?.from === 'conflict') {
      bits.push(
        `<span class="warn">the file's own labels say ${escapeHtml(page.labelled ?? '?')} here, so I will not judge your pinpoint</span>`,
      );
    }
  } else if (result.sheet !== null && source.kind === 'pdf') {
    bits.push(`PDF sheet&nbsp;${result.sheet}`);
    bits.push(`<span class="quiet">${SHEET_ONLY_NOTE}</span>`);
  } else if (source.kind === 'epub') {
    bits.push(`chapter&nbsp;${result.sheet}`);
  }
  return bits.join(' · ');
}

export function renderResults(
  quotes: DraftQuote[],
  results: QuoteResult[],
  sources: ExtractedSource[],
  identifiers: IdentifierResult[],
): string {
  const byId = new Map(sources.map((s) => [s.id, s]));
  const verified = results.filter((r) => r.cls === 'exact' || r.cls === 'exact-ellipsis').length;
  const attention = results.filter((r) => ['near', 'altered', 'elsewhere', 'not-found'].includes(r.cls)).length;
  const unchecked = results.filter((r) => r.cls === 'not-checked' || r.cls === 'unreadable').length;

  const order: Record<string, number> = {
    'not-found': 0, altered: 1, elsewhere: 2, near: 3, unreadable: 4, 'exact-ellipsis': 5, exact: 6, 'not-checked': 7,
  };
  const sorted = [...results].sort(
    (a, b) => (order[a.cls] - order[b.cls]) || (Number(b.pinpointMismatch) - Number(a.pinpointMismatch)) || a.quoteId - b.quoteId,
  );

  const cards = sorted
    .map((result) => {
      const quote = quotes[result.quoteId];
      const source = result.sourceId != null ? byId.get(result.sourceId) ?? null : null;
      const context = result.context;
      return `<article class="result r-${result.cls}">
        <div class="result-head">
          <span class="verdict v-${result.cls}">${CLASS_LABELS[result.cls]}</span>
          ${result.orthographic ? `<span class="chip" title="${escapeHtml(ORTHOGRAPHIC_NOTE)}">spelling only</span>` : ''}
          ${result.pinpointMismatch ? '<span class="chip chip-warn">pinpoint differs</span>' : ''}
          <span class="result-index">#${result.quoteId + 1}</span>
        </div>
        <blockquote class="quoted">${escapeHtml(quote?.text ?? '')}</blockquote>
        <p class="result-where">${renderWhere(result, source)}</p>
        ${
          result.pinpointMismatch && quote?.pinpoint
            ? `<p class="pinpoint">Cited ${escapeHtml(quote.pinpoint.raw)}. Found on printed page ${escapeHtml(
                result.printedPage ?? '',
              )}${result.sheet ? ` (PDF sheet ${result.sheet})` : ''}.</p>`
            : ''
        }
        ${
          context
            ? `<div class="context"><span class="ctx-side">${escapeHtml(context.before)}</span> <mark>${escapeHtml(
                context.matched,
              )}</mark> <span class="ctx-side">${escapeHtml(context.after)}</span></div>`
            : ''
        }
        ${result.diff.some((d) => d.kind !== 'same') ? `<div class="diff">${renderDiff(result)}</div>` : ''}
        ${
          result.cls === 'unreadable'
            ? `<p class="caveat">${escapeHtml(result.skipped ?? '')}. Give me a text version of that file, or run it through OCR, and I can answer.</p>`
            : ''
        }
        ${
          result.cls === 'not-found'
            ? `<p class="caveat">${escapeHtml(NOT_FOUND_CAVEAT)}</p>
               <details><summary>What I searched</summary><ul class="searched">${result.searched
                 .map(
                   (s) =>
                     `<li>${escapeHtml(s.name)} — ${s.unsearchable ? 'no text layer, not searched' : `${s.chars.toLocaleString()} characters`}</li>`,
                 )
                 .join('')}</ul></details>`
            : ''
        }
        ${result.cls === 'not-checked' && result.skipped ? `<p class="caveat">Not checked: ${escapeHtml(result.skipped)}.</p>` : ''}
        <p class="blurb">${CLASS_BLURBS[result.cls]}</p>
      </article>`;
    })
    .join('');

  const identifierBlock =
    identifiers.length === 0
      ? ''
      : `<div class="panel">
          <h2>Identifiers</h2>
          <p class="caveat">I checked that each identifier resolves to a work with this title, author and year. I did not check whether the work says what you say it says.</p>
          <div class="table-wrap"><table class="preflight"><thead><tr><th>Identifier</th><th>Verdict</th><th>Resolves to</th></tr></thead><tbody>
          ${identifiers
            .map(
              (r) => `<tr><td class="file">${escapeHtml(r.identifier.raw)}</td>
                <td><span class="verdict v-${r.verdict === 'match' ? 'exact' : r.verdict === 'unresolvable' ? 'not-found' : 'near'}">${escapeHtml(
                  r.verdict.replace(/-/g, ' '),
                )}</span></td>
                <td class="note">${escapeHtml(r.resolvedTitle ?? '—')}${
                  r.registry ? `<span class="quiet"> · ${escapeHtml(r.registry)}</span>` : ''
                }</td></tr>`,
            )
            .join('')}
          </tbody></table></div>
        </div>`;

  return `
    <div class="tally">
      <div><b>${results.length}</b><span>quotations checked</span></div>
      <div><b class="good">${verified}</b><span>verified</span></div>
      <div><b class="bad">${attention}</b><span>need attention</span></div>
      <div><b class="quiet">${unchecked}</b><span>not checked</span></div>
    </div>
    <p class="headline-note">${HEADLINE_NOTE}</p>
    <p class="caveat">${escapeHtml(EXACTNESS_CAVEAT)}</p>

    <div class="downloads">
      <button type="button" class="primary-button" id="dl-report">Download the report</button>
      <button type="button" class="ghost-button" id="dl-csv">Download the CSV</button>
      <button type="button" class="ghost-button" id="share" hidden>Share</button>
      <button type="button" class="ghost-button" id="copy-summary">Copy summary</button>
    </div>

    <div class="tune">
      <label for="near">Where a near match becomes “substantially altered”</label>
      <input type="range" id="near" min="5" max="30" step="1" value="10">
      <output id="near-out">10%</output>
      <p class="quiet">There is no ground truth for this boundary, so it is yours to set. The differences are always shown either way — read them rather than trusting the label. ${term(
        'n-gram',
      )} matching and ${term('semi-global alignment')} do not change; only where the line is drawn does.</p>
    </div>

    ${identifierBlock}
    <div class="results-list">${cards}</div>`;
}
