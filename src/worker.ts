// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Everything CPU-bound except pdf.js.
 *
 * pdf.js stays on the main thread because it already owns a worker of its own,
 * and nesting the two was measured at 2.3-3.4x slower. Everything else — DOCX,
 * EPUB, the five-gram index, and every alignment — runs here, so a 900-page
 * reading pile never freezes the drop zone.
 */

import type { DraftQuote, ExtractedSource, QuoteResult } from './types.ts';
import { extractDocx, extractEpub, extractText } from './core/docs.ts';
import { buildCorpus, matchQuote, DEFAULT_MATCH_OPTIONS } from './core/match.ts';
import type { MatchOptions } from './core/match.ts';

export type ToWorker =
  | { type: 'parse-docx'; id: number; name: string; data: ArrayBuffer }
  | { type: 'parse-epub'; id: number; name: string; data: ArrayBuffer }
  | { type: 'parse-text'; id: number; name: string; text: string; bytes: number }
  | { type: 'analyse'; sources: ExtractedSource[]; quotes: DraftQuote[]; options: MatchOptions };

export type FromWorker =
  | { type: 'parsed'; source: ExtractedSource }
  | { type: 'parse-failed'; id: number; name: string; message: string }
  | { type: 'indexed'; tokens: number; sources: number }
  | { type: 'progress'; done: number; total: number }
  | { type: 'analysed'; results: QuoteResult[] }
  | { type: 'failed'; message: string };

const post = (message: FromWorker) => (self as unknown as Worker).postMessage(message);

self.onmessage = async (event: MessageEvent<ToWorker>) => {
  const message = event.data;
  try {
    switch (message.type) {
      case 'parse-docx':
        post({ type: 'parsed', source: await extractDocx(message.id, message.name, message.data) });
        return;
      case 'parse-epub':
        post({ type: 'parsed', source: extractEpub(message.id, message.name, message.data) });
        return;
      case 'parse-text':
        post({ type: 'parsed', source: extractText(message.id, message.name, message.text, message.bytes) });
        return;
      case 'analyse': {
        const corpus = buildCorpus(message.sources);
        // Files that failed to open are kept in the corpus so they can be
        // disclosed and can trigger the abstention, but nothing of them was
        // indexed — counting them here would report a file as searched when it
        // never was.
        post({
          type: 'indexed',
          tokens: corpus.totalTokens,
          sources: corpus.entries.filter((e) => !e.source.error).length,
        });
        const options = message.options ?? DEFAULT_MATCH_OPTIONS;
        const results: QuoteResult[] = [];
        for (let i = 0; i < message.quotes.length; i++) {
          results.push(matchQuote(corpus, message.quotes[i], options));
          // Reported every few quotations rather than every one: posting a
          // message per quotation costs more than the alignment it reports.
          if (i % 5 === 0 || i === message.quotes.length - 1) {
            post({ type: 'progress', done: i + 1, total: message.quotes.length });
          }
        }
        post({ type: 'analysed', results });
        return;
      }
    }
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    if (message.type === 'parse-docx' || message.type === 'parse-epub' || message.type === 'parse-text') {
      post({ type: 'parse-failed', id: message.id, name: message.name, message: text });
      return;
    }
    post({ type: 'failed', message: text });
  }
};
