// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

import { describe, expect, it } from 'vitest';
import { decodeEntities, elementsWithAttributes, firstAttribute, markupToText } from '../src/core/markup.ts';

describe('decodeEntities', () => {
  it('decodes named entities', () => {
    expect(decodeEntities('a &amp; b &lt; c &gt; d &quot;e&quot;')).toBe('a & b < c > d "e"');
  });
  it('decodes typographic entities', () => {
    expect(decodeEntities('&ldquo;quoted&rdquo; &mdash; yes')).toBe('“quoted” — yes');
  });
  it('decodes decimal and hex references', () => {
    expect(decodeEntities('&#8220;a&#x201D;')).toBe('“a”');
  });
  it('leaves an unknown entity alone rather than mangling it', () => {
    expect(decodeEntities('&notarealentity;')).toBe('&notarealentity;');
  });
  it('is a no-op on text with no ampersand', () => {
    expect(decodeEntities('plain text')).toBe('plain text');
  });
});

describe('markupToText', () => {
  it('turns block boundaries into paragraph breaks and inline tags into nothing', () => {
    // A paragraph boundary stays a blank line: quotation extraction reads
    // indented and block-quoted paragraphs, so it needs to see where one
    // paragraph ends and the next begins.
    expect(markupToText('<p>First <em>para</em>.</p><p>Second.</p>')).toBe('First para.\n\nSecond.');
  });

  it('removes script and style content entirely', () => {
    expect(markupToText('<p>keep</p><script>var secret = 1;</script><style>p{color:red}</style>')).toBe('keep');
  });

  it('removes comments', () => {
    expect(markupToText('<p>a</p><!-- hidden --><p>b</p>')).toBe('a\n\nb');
  });

  it('keeps a blockquote as its own paragraph so quote extraction can see it', () => {
    const text = markupToText('<p>Lead in.</p><blockquote>The quoted passage.</blockquote><p>Lead out.</p>');
    expect(text.split('\n')).toContain('The quoted passage.');
  });

  it('handles namespace-prefixed tags', () => {
    expect(markupToText('<opf:p>text here</opf:p>')).toBe('text here');
  });

  it('handles empty input', () => {
    expect(markupToText('')).toBe('');
  });
});

describe('firstAttribute and elementsWithAttributes', () => {
  const CONTAINER = `<?xml version="1.0"?>
    <container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">
      <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>
    </container>`;

  it('reads an attribute off the first matching element', () => {
    expect(firstAttribute(CONTAINER, 'rootfile', 'full-path')).toBe('OEBPS/content.opf');
  });

  it('READS A NAMESPACE-PREFIXED ELEMENT, which a naive regex misses entirely', () => {
    // An OPF package written with an `opf:` prefix returns zero hits to
    // /<item\s/ and four to /<\w*:?item\s/. This is the EPUB trap.
    const prefixed = `<opf:package><opf:manifest>
      <opf:item id="c1" href="ch1.xhtml"/><opf:item id="c2" href="ch2.xhtml"/>
    </opf:manifest></opf:package>`;
    const items = elementsWithAttributes(prefixed, 'item');
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({ id: 'c1', href: 'ch1.xhtml' });
  });

  it('reads self-closing and open elements alike', () => {
    const xml = `<manifest><item id="a" href="a.xhtml"/><item id="b" href="b.xhtml"></item></manifest>`;
    expect(elementsWithAttributes(xml, 'item')).toHaveLength(2);
  });

  it('handles single-quoted attribute values', () => {
    expect(firstAttribute("<rootfile full-path='a/b.opf'/>", 'rootfile', 'full-path')).toBe('a/b.opf');
  });

  it('returns null when the element is absent', () => {
    expect(firstAttribute('<other/>', 'rootfile', 'full-path')).toBeNull();
  });

  it('decodes entities inside attribute values', () => {
    expect(firstAttribute('<rootfile full-path="a&amp;b.opf"/>', 'rootfile', 'full-path')).toBe('a&b.opf');
  });
});
