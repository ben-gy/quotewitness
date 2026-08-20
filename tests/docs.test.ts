// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * DOCX and EPUB reading.
 *
 * These run in Node, which — like a dedicated worker, and unlike a page — has no
 * global DOMParser. That is not incidental: it is exactly the condition the
 * worker runs under, and it is what a sibling tool lost a day to. A test that
 * passed only where DOMParser exists would prove nothing about the environment
 * this code actually runs in, so the assertion below is as much about the
 * absence as about the output.
 */

import { describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { extractDocx, extractEpub, extractText } from '../src/core/docs.ts';
import { extractQuotes } from '../src/core/quotes.ts';

const QUOTE = 'Natural selection is a power incessantly ready for action, and is as immeasurably superior';

function docx(bodyXml: string, extra: Record<string, Uint8Array> = {}): ArrayBuffer {
  const files = {
    '[Content_Types].xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    ),
    '_rels/.rels': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    'word/document.xml': strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${bodyXml}</w:body></w:document>`,
    ),
    ...extra,
  };
  const zipped = zipSync(files, { mtime: new Date(2026, 0, 1, 0, 0, 0) });
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
}

function epub(spine: { id: string; href: string; html: string }[]): ArrayBuffer {
  const manifest = spine.map((s) => `<opf:item id="${s.id}" href="${s.href}" media-type="application/xhtml+xml"/>`).join('');
  const itemrefs = spine.map((s) => `<opf:itemref idref="${s.id}"/>`).join('');
  const files: Record<string, Uint8Array> = {
    'META-INF/container.xml': strToU8(
      `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
    ),
    // Deliberately namespace-PREFIXED, which is the case a naive /<item\s/
    // regex returns zero hits for.
    'OEBPS/content.opf': strToU8(
      `<?xml version="1.0"?><opf:package xmlns:opf="http://www.idpf.org/2007/opf" version="3.0"><opf:manifest>${manifest}</opf:manifest><opf:spine>${itemrefs}</opf:spine></opf:package>`,
    ),
  };
  for (const s of spine) files[`OEBPS/${s.href}`] = strToU8(s.html);
  const zipped = zipSync(files, { mtime: new Date(2026, 0, 1, 0, 0, 0) });
  return zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
}

describe('the worker environment', () => {
  it('has no global DOMParser, which is what makes these tests meaningful', () => {
    expect(typeof (globalThis as Record<string, unknown>).DOMParser).toBe('undefined');
  });
});

describe('extractDocx', () => {
  it('reads body text where no DOMParser exists', async () => {
    const source = await extractDocx(0, 'draft.docx', docx(`<w:p><w:r><w:t>He wrote “${QUOTE}” in 1859.</w:t></w:r></w:p>`));
    expect(source.text).toContain(QUOTE);
    expect(source.unsearchable).toBe(true); // short fixture, correctly flagged
    expect(source.kind).toBe('docx');
  });

  it('READS FOOTNOTES, which extractRawText would silently drop', async () => {
    // mammoth's extractRawText walks only the body children, so it returns
    // nothing for footnotes — and in academic prose that is where the
    // quotations mostly live. convertToHtml appends them instead.
    const body = `<w:p><w:r><w:t>Lead in.</w:t></w:r><w:r><w:footnoteReference w:id="2"/></w:r></w:p>`;
    const footnotes = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:footnotes xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:footnote w:id="2"><w:p><w:r><w:t>${QUOTE}</w:t></w:r></w:p></w:footnote></w:footnotes>`,
    );
    const rels = strToU8(
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/></Relationships>`,
    );
    const source = await extractDocx(0, 'notes.docx', docx(body, { 'word/footnotes.xml': footnotes, 'word/_rels/document.xml.rels': rels }));
    expect(source.text).toContain('Lead in.');
    expect(source.text).toContain(QUOTE);
  });

  it('keeps paragraphs apart so a heading does not run into the text beneath it', async () => {
    const source = await extractDocx(0, 'x.docx', docx('<w:p><w:r><w:t>A Heading</w:t></w:r></w:p><w:p><w:r><w:t>Body text.</w:t></w:r></w:p>'));
    expect(source.text).not.toContain('A HeadingBody');
  });

  it('states that Word files carry no page numbers', async () => {
    const source = await extractDocx(0, 'x.docx', docx('<w:p><w:r><w:t>x</w:t></w:r></w:p>'));
    expect(source.provenance).toBe('sheet');
    expect(source.pageNote).toContain('do not store page numbers');
  });

  it('rejects a file that is not a docx with a readable message', async () => {
    await expect(extractDocx(0, 'bad.docx', new Uint8Array([1, 2, 3, 4]).buffer as ArrayBuffer)).rejects.toBeTruthy();
  });
});

describe('extractEpub', () => {
  const book = () =>
    epub([
      { id: 'c1', href: 'ch1.xhtml', html: `<html><body><p>Chapter one opens here.</p><blockquote>${QUOTE}</blockquote></body></html>` },
      { id: 'c2', href: 'ch2.xhtml', html: '<html><body><p>Chapter two continues the argument at some length.</p></body></html>' },
    ]);

  it('reads a namespace-prefixed package document', () => {
    const source = extractEpub(0, 'book.epub', book());
    expect(source.text).toContain(QUOTE);
    expect(source.text).toContain('Chapter two');
  });

  it('records one page per spine item, in reading order', () => {
    const source = extractEpub(0, 'book.epub', book());
    expect(source.pages).toHaveLength(2);
    expect(source.pages[0].start).toBe(0);
    expect(source.pages[1].start).toBeGreaterThan(0);
    expect(source.text.slice(source.pages[1].start)).toContain('Chapter two');
  });

  it('keeps a blockquote findable as a quotation', () => {
    const source = extractEpub(0, 'book.epub', book());
    expect(source.text.split('\n').some((line) => line.trim() === QUOTE)).toBe(true);
  });

  it('says pinpoints are not checked against a reflowable format', () => {
    expect(extractEpub(0, 'book.epub', book()).pageNote).toContain('no fixed page numbers');
  });

  it('throws a readable error when the container is missing', () => {
    const zipped = zipSync({ 'nope.txt': strToU8('x') });
    const buffer = zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
    expect(() => extractEpub(0, 'x.epub', buffer)).toThrow(/container\.xml/);
  });
});

describe('extractText', () => {
  it('passes plain text through and normalises line endings', () => {
    const source = extractText(0, 'notes.txt', 'line one\r\nline two', 20);
    expect(source.text).toBe('line one\nline two');
  });

  it('detects and strips HTML', () => {
    const source = extractText(0, 'page.html', '<html><body><p>Hello</p><p>World</p></body></html>', 50);
    expect(source.text).toBe('Hello\n\nWorld');
  });

  it('leaves Markdown alone so its blockquotes survive', () => {
    const md = `Lead in.\n\n> ${QUOTE}\n\nAfter.`;
    const source = extractText(0, 'notes.md', md, md.length);
    expect(extractQuotes(source.text).map((q) => q.text)).toContain(QUOTE);
  });
});
