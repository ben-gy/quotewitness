// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * DOCX, EPUB and plain-text sources. All of these run inside the worker.
 *
 * mammoth.convertToHtml, NEVER mammoth.extractRawText. This is not a
 * preference. `extractRawText` walks only the body children of the document
 * part (lib/raw-text.js), so it silently returns NOTHING for footnotes and
 * endnotes — and in academic prose the footnotes are where the quotations
 * mostly live. A quotation checker that cannot see a footnote would report
 * "not found in the files you supplied" against a document that contains the
 * passage twice.
 */

import mammoth from 'mammoth/mammoth.browser.js';
import { unzipSync, strFromU8 } from 'fflate';
import type { ExtractedSource, SourcePage } from '../types.ts';
import { elementsWithAttributes, firstAttribute, markupToText } from './markup.ts';

const MIN_DOC_CHARS = 200;

function singlePage(text: string): SourcePage[] {
  return [
    { sheet: 1, start: 0, printed: null, from: 'none', folio: null, labelled: null, chars: text.length, imageOnly: false },
  ];
}

export async function extractDocx(id: number, name: string, data: ArrayBuffer): Promise<ExtractedSource> {
  const result = await mammoth.convertToHtml({ arrayBuffer: data });
  const text = markupToText(result.value);
  return {
    id,
    name,
    kind: 'docx',
    bytes: data.byteLength,
    text,
    pages: singlePage(text),
    provenance: 'sheet',
    unsearchable: text.replace(/\s+/g, '').length < MIN_DOC_CHARS,
    runningLinesDropped: 0,
    // OOXML stores no pagination at all. w:lastRenderedPageBreak is a stale
    // cache Word writes for its own layout and is absent from files produced
    // anywhere else, so there is nothing here to check a pinpoint against.
    pageNote:
      'Word files do not store page numbers — pagination is decided by whatever opens the file — so pinpoint references are not checked against this source.',
  };
}

export function extractEpub(id: number, name: string, data: ArrayBuffer): ExtractedSource {
  const files = unzipSync(new Uint8Array(data));
  const read = (path: string): string | null => {
    const entry = files[path];
    return entry ? strFromU8(entry) : null;
  };

  const container = read('META-INF/container.xml');
  if (!container) throw new Error('not an EPUB: META-INF/container.xml is missing');
  const opfPath = firstAttribute(container, 'rootfile', 'full-path');
  if (!opfPath) throw new Error('not an EPUB: the container names no package document');
  const opf = read(opfPath);
  if (!opf) throw new Error(`the package document ${opfPath} is missing from the archive`);

  const opfDir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const manifest = new Map<string, string>();
  for (const item of elementsWithAttributes(opf, 'item')) {
    if (item.id && item.href) manifest.set(item.id, resolve(opfDir, item.href));
  }

  // The SPINE is reading order; the manifest is merely an inventory, and using
  // it would put the cover, the notes and every stylesheet in whatever order
  // the file happened to list them.
  const spine = elementsWithAttributes(opf, 'itemref')
    .map((ref) => manifest.get(ref.idref ?? ''))
    .filter((href): href is string => typeof href === 'string');

  const parts: string[] = [];
  const pages: SourcePage[] = [];
  let at = 0;
  for (const href of spine) {
    const markup = read(href) ?? read(decodeURIComponent(href));
    if (!markup) continue;
    const text = markupToText(markup);
    if (!text) continue;
    if (parts.length > 0) {
      parts.push('\n');
      at += 1;
    }
    pages.push({
      sheet: pages.length + 1,
      start: at,
      printed: null,
      from: 'none',
      folio: null,
      labelled: null,
      chars: text.length,
      imageOnly: false,
    });
    parts.push(text);
    at += text.length;
  }

  const text = parts.join('');
  return {
    id,
    name,
    kind: 'epub',
    bytes: data.byteLength,
    text,
    pages: pages.length > 0 ? pages : singlePage(text),
    provenance: 'sheet',
    unsearchable: text.replace(/\s+/g, '').length < MIN_DOC_CHARS,
    runningLinesDropped: 0,
    pageNote:
      'EPUBs reflow, so they have no fixed page numbers. Matches are reported by chapter (spine item) and pinpoint references are not checked against this source.',
  };
}

export function extractText(id: number, name: string, raw: string, bytes: number): ExtractedSource {
  const isMarkup = /^\s*<(?:!doctype|html|\?xml)/i.test(raw) || /<\/(?:p|div|body)\s*>/i.test(raw);
  const text = isMarkup ? markupToText(raw) : raw.replace(/\r\n?/g, '\n');
  return {
    id,
    name,
    kind: 'text',
    bytes,
    text,
    pages: singlePage(text),
    provenance: 'sheet',
    unsearchable: text.replace(/\s+/g, '').length < MIN_DOC_CHARS,
    runningLinesDropped: 0,
    pageNote: 'Plain text has no page numbers, so pinpoint references are not checked against this source.',
  };
}

function resolve(dir: string, href: string): string {
  const clean = href.split('#')[0];
  if (!dir) return clean;
  const segments = (dir + clean).split('/');
  const out: string[] = [];
  for (const segment of segments) {
    if (segment === '.' || segment === '') continue;
    if (segment === '..') out.pop();
    else out.push(segment);
  }
  return out.join('/');
}
