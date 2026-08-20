// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Typeset a public-domain excerpt into a paginated PDF, recording which page
 * every sentence landed on.
 *
 * The recording is the point. The demo's answer key is MEASURED from the layout
 * rather than written by hand, so a planted "found on p. 2" cannot drift out of
 * step with the file it describes.
 */

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const PAGE = { w: 595.28, h: 841.89 };
const MARGIN = { top: 76, bottom: 64, left: 78, right: 78 };
const SIZE = 10.5;
const LEAD = 14.6;

export function normalise(text) {
  // \r is the trap: Project Gutenberg text is CRLF, a lone \r survives a
  // /\n/g replace, and pdf-lib then dies with `WinAnsi cannot encode "" (0x000d)`.
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\n/g, ' ')
    .replace(/ /g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

function wrap(text, font, size, width) {
  const words = text.split(' ');
  const lines = [];
  let current = '';
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (font.widthOfTextAtSize(candidate, size) <= width) current = candidate;
    else {
      if (current) lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

export function splitSentences(paragraph) {
  return paragraph
    .split(/(?<=[.!?])\s+(?=[“"'A-Z])/)
    .map((s) => normalise(s))
    .filter(Boolean);
}

export async function typeset({ title, running, paragraphs }) {
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator('quotewitness sample builder');
  pdf.setProducer('quotewitness sample builder');
  // Fixed dates so repeated builds are byte-identical.
  pdf.setCreationDate(new Date(Date.UTC(2026, 0, 1)));
  pdf.setModificationDate(new Date(Date.UTC(2026, 0, 1)));

  const body = await pdf.embedFont(StandardFonts.TimesRoman);
  const bold = await pdf.embedFont(StandardFonts.TimesRomanBold);
  const width = PAGE.w - MARGIN.left - MARGIN.right;

  let page = null;
  let y = 0;
  let pageNo = 0;
  const newPage = () => {
    page = pdf.addPage([PAGE.w, PAGE.h]);
    pageNo += 1;
    page.drawText(running, { x: MARGIN.left, y: PAGE.h - 46, size: 8, font: body, color: rgb(0.45, 0.45, 0.45) });
    page.drawText(String(pageNo), { x: PAGE.w / 2 - 4, y: 40, size: 9, font: body, color: rgb(0.45, 0.45, 0.45) });
    y = PAGE.h - MARGIN.top;
  };
  newPage();

  page.drawText(title.length > 78 ? `${title.slice(0, 75)}…` : title, {
    x: MARGIN.left, y, size: 14, font: bold,
  });
  y -= 30;

  const sentencePages = [];
  for (const paragraph of paragraphs) {
    for (const sentence of splitSentences(paragraph)) {
      const lines = wrap(sentence, body, SIZE, width);
      let startPage = null;
      for (const line of lines) {
        if (y < MARGIN.bottom) newPage();
        if (startPage === null) startPage = pageNo;
        page.drawText(line, { x: MARGIN.left, y, size: SIZE, font: body });
        y -= LEAD;
      }
      // endPage matters: a sentence straddling a page break has the running
      // head and folio spliced into the middle of its extracted text, so it can
      // never be an honest exact-match demo.
      sentencePages.push({ text: sentence, page: startPage, endPage: pageNo });
    }
    y -= 6;
  }

  return { bytes: await pdf.save({ useObjectStreams: false }), sentencePages, pages: pageNo };
}
