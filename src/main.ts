// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Wiring. This file owns no analysis: it moves bytes from a drop zone to the
 * right extractor, hands the results to the worker, and renders what comes back.
 */

import './styles/main.css';
import { ABOUT, HOW_IT_WORKS, PRIVACY } from './content.ts';
import { EventLog } from './eventlog.ts';
import { initGlossary } from './glossary.ts';
import { createModal } from './modal.ts';
import { renderPreflight, renderResults, SHELL, formatBytes } from './ui.ts';
import { extractPdf } from './core/pdf.ts';
import { extractQuotes } from './core/quotes.ts';
import { extractIdentifiers, resolveIdentifiers } from './core/identifiers.ts';
import { buildCsv, buildReport } from './core/exports.ts';
import { markupToText } from './core/markup.ts';
import type { DraftQuote, ExtractedSource, IdentifierResult, QuoteResult } from './types.ts';
import type { FromWorker, ToWorker } from './worker.ts';

const app = document.getElementById('app') as HTMLElement;
app.innerHTML = SHELL;
initGlossary();

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });

const modals = {
  how: createModal('modal-how', 'How it works', HOW_IT_WORKS),
  privacy: createModal('modal-privacy', 'Privacy', PRIVACY),
  about: createModal('modal-about', 'About', ABOUT),
};

const log = new EventLog(
  app,
  document.getElementById('log-toggle') as HTMLButtonElement,
  document.getElementById('log-badge') as HTMLElement,
);

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const runButton = el<HTMLButtonElement>('run');
const sampleButton = el<HTMLButtonElement>('sample');
const onlineToggle = el<HTMLInputElement>('online');
const progress = el<HTMLElement>('progress');
const progressFill = el<HTMLElement>('progress-fill');
const progressLabel = el<HTMLElement>('progress-label');
const errorBox = el<HTMLElement>('error');
const resultsBox = el<HTMLElement>('results');

interface DraftFile {
  name: string;
  text: string;
}

const state: {
  draft: DraftFile | null;
  sourceFiles: File[];
  sources: ExtractedSource[];
  quotes: DraftQuote[];
  results: QuoteResult[];
  identifiers: IdentifierResult[];
  nearCeiling: number;
  busy: boolean;
} = {
  draft: null,
  sourceFiles: [],
  sources: [],
  quotes: [],
  results: [],
  identifiers: [],
  nearCeiling: 0.1,
  busy: false,
};

// ── modal + shell wiring ─────────────────────────────────────────────────────
document.addEventListener('pointerdown', (event) => {
  const button = (event.target as HTMLElement).closest<HTMLElement>('[data-modal]');
  if (!button) return;
  event.preventDefault();
  const key = button.dataset.modal as keyof typeof modals;
  modals[key]?.open();
});

function showError(message: string): void {
  errorBox.textContent = message;
  errorBox.hidden = false;
  log.add('bad', message);
}

function clearError(): void {
  errorBox.hidden = true;
  errorBox.textContent = '';
}

function setProgress(label: string, done: number, total: number): void {
  progress.hidden = false;
  progressLabel.textContent = label;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  progressFill.style.width = `${pct}%`;
}

function endProgress(): void {
  progress.hidden = true;
  progressFill.style.width = '0%';
}

function renderLists(): void {
  const draftList = el<HTMLElement>('draft-list');
  draftList.innerHTML = state.draft
    ? `<li><span class="tick">✓</span>${escape(state.draft.name)}<span class="quiet"> · ${state.draft.text.length.toLocaleString()} characters</span></li>`
    : '';
  const sourceList = el<HTMLElement>('source-list');
  sourceList.innerHTML = state.sourceFiles
    .map((f) => `<li><span class="tick">✓</span>${escape(f.name)}<span class="quiet"> · ${formatBytes(f.size)}</span></li>`)
    .join('');
  runButton.disabled = state.busy || !state.draft || state.sourceFiles.length === 0;
}

function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

// ── file intake ──────────────────────────────────────────────────────────────
const DRAFT_EXT = /\.(md|markdown|txt|text|docx)$/i;
const SOURCE_EXT = /\.(pdf|docx|epub|txt|text|md|markdown|html|htm)$/i;

async function setDraft(file: File): Promise<void> {
  if (/\.docx$/i.test(file.name)) {
    const source = await parseInWorker({
      type: 'parse-docx',
      id: -1,
      name: file.name,
      data: await file.arrayBuffer(),
    });
    state.draft = { name: file.name, text: source.text };
  } else {
    state.draft = { name: file.name, text: await file.text() };
  }
  log.add('good', `Draft loaded: ${file.name} (${state.draft.text.length.toLocaleString()} characters).`);
  renderLists();
}

function addSources(files: File[]): void {
  const accepted = files.filter((f) => SOURCE_EXT.test(f.name));
  const rejected = files.length - accepted.length;
  const existing = new Set(state.sourceFiles.map((f) => `${f.name}:${f.size}`));
  for (const file of accepted) {
    const key = `${file.name}:${file.size}`;
    if (existing.has(key)) continue;
    existing.add(key);
    state.sourceFiles.push(file);
  }
  log.add('good', `${accepted.length} source file${accepted.length === 1 ? '' : 's'} added.`);
  if (rejected > 0) log.add('warn', `${rejected} file${rejected === 1 ? '' : 's'} ignored — unsupported format.`);
  renderLists();
}

function wireDrop(zoneId: string, inputId: string, onFiles: (files: File[]) => void): void {
  const zone = el<HTMLElement>(zoneId);
  const input = el<HTMLInputElement>(inputId);

  zone.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('.file-list')) return;
    input.click();
  });
  zone.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      input.click();
    }
  });
  input.addEventListener('change', () => {
    if (input.files) onFiles([...input.files]);
    input.value = '';
  });

  for (const type of ['dragenter', 'dragover'] as const) {
    zone.addEventListener(type, (event) => {
      event.preventDefault();
      zone.classList.add('over');
    });
  }
  for (const type of ['dragleave', 'drop'] as const) {
    zone.addEventListener(type, (event) => {
      event.preventDefault();
      zone.classList.remove('over');
    });
  }
  zone.addEventListener('drop', (event) => {
    const files = [...(event.dataTransfer?.files ?? [])];
    if (files.length > 0) onFiles(files);
  });
}

wireDrop('drop-draft', 'draft-input', (files) => {
  const draft = files.find((f) => DRAFT_EXT.test(f.name));
  if (!draft) {
    showError('That is not a draft I can read. Give me a .md, .txt or .docx file.');
    return;
  }
  clearError();
  void setDraft(draft).catch((e) => showError(`Could not read the draft: ${(e as Error).message}`));
});

wireDrop('drop-sources', 'source-input', (files) => {
  clearError();
  addSources(files);
});

// Paste a draft straight in — the fastest path when the draft is in another tab.
document.addEventListener('paste', (event) => {
  if ((event.target as HTMLElement)?.tagName === 'INPUT') return;
  const text = event.clipboardData?.getData('text/plain');
  if (!text || text.trim().length < 40) return;
  event.preventDefault();
  state.draft = { name: 'pasted draft', text };
  log.add('good', `Draft pasted (${text.length.toLocaleString()} characters).`);
  renderLists();
});

// ── worker plumbing ──────────────────────────────────────────────────────────
let nextTicket = 0;
const pending = new Map<number, { resolve: (s: ExtractedSource) => void; reject: (e: Error) => void }>();
let analyseResolve: ((r: QuoteResult[]) => void) | null = null;
let analyseReject: ((e: Error) => void) | null = null;

worker.onmessage = (event: MessageEvent<FromWorker>) => {
  const message = event.data;
  if (message.type === 'parsed') {
    const ticket = pending.get(message.source.id);
    pending.delete(message.source.id);
    ticket?.resolve(message.source);
  } else if (message.type === 'parse-failed') {
    const ticket = pending.get(message.id);
    pending.delete(message.id);
    ticket?.reject(new Error(message.message));
  } else if (message.type === 'indexed') {
    log.add('info', `Indexed ${message.tokens.toLocaleString()} words across ${message.sources} sources.`);
  } else if (message.type === 'progress') {
    setProgress(`Checking quotation ${message.done} of ${message.total}…`, message.done, message.total);
  } else if (message.type === 'analysed') {
    analyseResolve?.(message.results);
    analyseResolve = null;
  } else if (message.type === 'failed') {
    analyseReject?.(new Error(message.message));
    analyseReject = null;
  }
};

function parseInWorker(message: ToWorker & { id: number; name: string }): Promise<ExtractedSource> {
  const id = message.id >= 0 ? message.id : -(++nextTicket);
  const payload = { ...message, id } as ToWorker;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage(payload, 'data' in payload && payload.data ? [payload.data as ArrayBuffer] : []);
  });
}

function analyse(sources: ExtractedSource[], quotes: DraftQuote[]): Promise<QuoteResult[]> {
  return new Promise((resolve, reject) => {
    analyseResolve = resolve;
    analyseReject = reject;
    worker.postMessage({ type: 'analyse', sources, quotes, options: { nearCeiling: state.nearCeiling } } as ToWorker);
  });
}

// ── the run ──────────────────────────────────────────────────────────────────
async function extractSource(file: File, id: number): Promise<ExtractedSource> {
  const name = file.name;
  if (/\.pdf$/i.test(name)) {
    // pdf.js stays on the main thread: it already owns a worker, and nesting
    // two was measured 2.3-3.4x slower.
    return extractPdf(id, name, await file.arrayBuffer(), (done, total) => {
      setProgress(`Reading ${name} — page ${done} of ${total}`, done, total);
    });
  }
  if (/\.docx$/i.test(name)) {
    return parseInWorker({ type: 'parse-docx', id, name, data: await file.arrayBuffer() });
  }
  if (/\.epub$/i.test(name)) {
    return parseInWorker({ type: 'parse-epub', id, name, data: await file.arrayBuffer() });
  }
  const raw = await file.text();
  return parseInWorker({ type: 'parse-text', id, name, text: raw, bytes: file.size } as ToWorker & { id: number; name: string });
}

async function run(): Promise<void> {
  if (!state.draft || state.sourceFiles.length === 0 || state.busy) return;
  state.busy = true;
  runButton.disabled = true;
  clearError();
  resultsBox.hidden = true;

  try {
    const started = performance.now();
    state.sources = [];
    for (let i = 0; i < state.sourceFiles.length; i++) {
      const file = state.sourceFiles[i];
      setProgress(`Reading ${file.name} (${i + 1} of ${state.sourceFiles.length})…`, i, state.sourceFiles.length);
      try {
        const source = await extractSource(file, i);
        state.sources.push(source);
        log.add(
          source.unsearchable ? 'warn' : 'good',
          source.unsearchable
            ? `${file.name}: no text layer — it will never be blamed for a missing quotation.`
            : `${file.name}: ${source.text.length.toLocaleString()} characters from ${source.pages.length} page${source.pages.length === 1 ? '' : 's'}.`,
        );
      } catch (error) {
        const message = (error as Error).message;
        state.sources.push({
          id: i,
          name: file.name,
          kind: 'text',
          bytes: file.size,
          text: '',
          pages: [],
          provenance: 'sheet',
          unsearchable: true,
          runningLinesDropped: 0,
          error: message,
          pageNote: '',
        });
        log.add('bad', `${file.name}: could not be read — ${message}`);
      }
    }

    state.quotes = extractQuotes(state.draft.text);
    log.add('info', `Found ${state.quotes.length} quotation${state.quotes.length === 1 ? '' : 's'} in the draft.`);
    if (state.quotes.length === 0) {
      showError(
        'I could not find any quotations in that draft. I look for text inside quotation marks, block quotes and indented quoted passages — an apostrophe on its own is never treated as a quotation mark.',
      );
      return;
    }

    setProgress('Indexing the sources…', 0, 1);
    state.results = await analyse(state.sources, state.quotes);

    state.identifiers = [];
    if (onlineToggle.checked) {
      const identifiers = extractIdentifiers(state.draft.text);
      if (identifiers.length > 0) {
        log.add('warn', `Sending ${identifiers.length} identifier${identifiers.length === 1 ? '' : 's'} to public registries — no other part of your draft or sources is sent.`);
        const controller = new AbortController();
        state.identifiers = await resolveIdentifiers(identifiers, controller.signal, (done, total) => {
          setProgress(`Checking identifier ${done} of ${total}…`, done, total);
        });
      } else {
        log.add('info', 'No DOIs, PMIDs or arXiv ids found in the draft.');
      }
    }

    renderAll();
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    log.add('good', `Done in ${seconds}s. Nothing was uploaded.`);
  } catch (error) {
    showError(`Something failed while checking: ${(error as Error).message}`);
  } finally {
    endProgress();
    state.busy = false;
    renderLists();
  }
}

function renderAll(): void {
  resultsBox.innerHTML = renderPreflight(state.sources) + renderResults(state.quotes, state.results, state.sources, state.identifiers);
  resultsBox.hidden = false;
  wireResultActions();
  resultsBox.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function download(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.click();
  // Revoked on the next frame: revoking synchronously races the download in
  // Safari and silently produces a zero-byte file.
  requestAnimationFrame(() => URL.revokeObjectURL(url));
  log.add('good', `${filename} saved.`);
}

function summaryText(): string {
  const verified = state.results.filter((r) => r.cls === 'exact' || r.cls === 'exact-ellipsis').length;
  const attention = state.results.filter((r) => ['near', 'altered', 'elsewhere', 'not-found'].includes(r.cls)).length;
  const unchecked = state.results.filter((r) => r.cls === 'not-checked' || r.cls === 'unreadable').length;
  return `${state.results.length} quotations checked · ${verified} verified · ${attention} need attention · ${unchecked} not checked (quotewitness, run locally)`;
}

function wireResultActions(): void {
  el<HTMLButtonElement>('dl-csv').addEventListener('click', () => {
    download('quote-audit.csv', buildCsv(state.quotes, state.results, state.sources), 'text/csv;charset=utf-8');
  });

  el<HTMLButtonElement>('dl-report').addEventListener('click', () => {
    download(
      'draft-annotated.html',
      buildReport({
        draftName: state.draft?.name ?? 'draft',
        draftText: state.draft?.text ?? '',
        quotes: state.quotes,
        results: state.results,
        sources: state.sources,
        identifiers: state.identifiers,
        generatedAt: new Date().toLocaleString(),
      }),
      'text/html;charset=utf-8',
    );
  });

  el<HTMLButtonElement>('copy-summary').addEventListener('click', () => {
    void navigator.clipboard
      .writeText(summaryText())
      .then(() => log.add('good', 'Summary copied.'))
      .catch(() => log.add('warn', 'The browser refused clipboard access.'));
  });

  const share = el<HTMLButtonElement>('share');
  if (typeof navigator.share === 'function') {
    share.hidden = false;
    share.addEventListener('click', () => {
      const file = new File(
        [
          buildReport({
            draftName: state.draft?.name ?? 'draft',
            draftText: state.draft?.text ?? '',
            quotes: state.quotes,
            results: state.results,
            sources: state.sources,
            identifiers: state.identifiers,
            generatedAt: new Date().toLocaleString(),
          }),
        ],
        'draft-annotated.html',
        { type: 'text/html' },
      );
      const payload: ShareData = navigator.canShare?.({ files: [file] })
        ? { files: [file], title: 'Quotation audit' }
        : { title: 'Quotation audit', text: summaryText() };
      void navigator.share(payload).catch(() => undefined);
    });
  }

  const near = el<HTMLInputElement>('near');
  const nearOut = el<HTMLOutputElement>('near-out');
  near.value = String(Math.round(state.nearCeiling * 100));
  nearOut.textContent = `${near.value}%`;
  near.addEventListener('input', () => {
    nearOut.textContent = `${near.value}%`;
  });
  near.addEventListener('change', () => {
    state.nearCeiling = Number(near.value) / 100;
    // Re-classification is cheap; the sources are already indexed in the
    // worker's memory only for the duration of a run, so this re-runs matching.
    void reclassify();
  });
}

async function reclassify(): Promise<void> {
  if (state.busy || state.sources.length === 0) return;
  state.busy = true;
  try {
    setProgress('Re-reading with the new boundary…', 0, 1);
    state.results = await analyse(state.sources, state.quotes);
    renderAll();
  } catch (error) {
    showError(`Could not re-check: ${(error as Error).message}`);
  } finally {
    endProgress();
    state.busy = false;
    renderLists();
  }
}

runButton.addEventListener('click', () => void run());

document.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey) && !runButton.disabled) {
    event.preventDefault();
    void run();
  }
});

// ── the sample ───────────────────────────────────────────────────────────────
sampleButton.addEventListener('click', () => void loadSample());

async function loadSample(): Promise<void> {
  if (state.busy) return;
  sampleButton.disabled = true;
  try {
    clearError();
    setProgress('Fetching the sample…', 0, 2);
    const base = import.meta.env.BASE_URL;
    const [draftResponse, zipResponse] = await Promise.all([
      fetch(`${base}samples/draft-with-quotes.md`),
      fetch(`${base}samples/sources.zip`),
    ]);
    if (!draftResponse.ok || !zipResponse.ok) throw new Error('the sample files could not be fetched');

    state.draft = { name: 'draft-with-quotes.md', text: await draftResponse.text() };
    const { unzipSync } = await import('fflate');
    const archive = unzipSync(new Uint8Array(await zipResponse.arrayBuffer()));

    // The sample goes through EXACTLY the ingestion path a dropped file takes:
    // it becomes a File and joins the same list. There is no second code path
    // for it to work in while the real one is broken.
    state.sourceFiles = Object.entries(archive)
      .filter(([name]) => SOURCE_EXT.test(name))
      .map(([name, bytes]) => new File([bytes as BlobPart], name.split('/').pop() ?? name, { type: 'application/pdf' }));

    log.add('good', `Sample loaded: a draft with quotations and ${state.sourceFiles.length} source files.`);
    renderLists();
    endProgress();
    await run();
  } catch (error) {
    endProgress();
    showError(`Could not load the sample: ${(error as Error).message}`);
  } finally {
    sampleButton.disabled = false;
  }
}

// Exposed for the deployment dry-run, which cannot type into a file picker.
// It calls the same functions the interface does, so a pass here is a pass for
// the real path and not for a parallel one.
interface TestHook {
  loadSample: () => Promise<void>;
  state: typeof state;
  extractQuotes: typeof extractQuotes;
  markupToText: typeof markupToText;
}
(window as unknown as { __quotewitness: TestHook }).__quotewitness = {
  loadSample,
  state,
  extractQuotes,
  markupToText,
};

log.add('info', 'Ready. Nothing you drop here is uploaded.');
renderLists();
