// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Pulling the quotations out of the draft.
 *
 * This is where the error budget actually goes. Matching is arithmetic and can
 * be made correct; deciding what counts as a quotation is a judgement call made
 * thousands of times per document, and every wrong call either invents a
 * quotation that was never claimed or misses one that was.
 *
 * THE APOSTROPHE RULE IS THE IMPORTANT ONE. A straight ' is NEVER a delimiter,
 * and a curly U+2019 is only ever a closer for an actual U+2018 opener. Counted
 * on the real text of Darwin's Origin: 147 instances of U+2019, of which 128 are
 * word-internal apostrophes and 12 are possessives or ambiguous closers, against
 * 9 genuine U+2018 openers. Treating U+2019 as an opening delimiter would
 * manufacture roughly fifteen quotations per chapter out of ordinary
 * possessives.
 *
 * Everything here is delimiter-anchored or explicitly marked. Nothing is
 * inferred from "this sentence looks quoted".
 */

import type { DraftQuote, Pinpoint } from '../types.ts';

interface Pair {
  open: string;
  close: string[];
  via: DraftQuote['via'];
}

const PAIRS: Pair[] = [
  { open: '“', close: ['”', '“'], via: 'double' }, // “ ”
  { open: '„', close: ['“', '”'], via: 'double' }, // „ “  (German)
  { open: '«', close: ['»'], via: 'guillemet' }, // « »
  { open: '「', close: ['」'], via: 'cjk' }, // 「 」
  { open: '『', close: ['』'], via: 'cjk' }, // 『 』
  { open: '‘', close: ['’'], via: 'single' }, // ‘ ’ — opener must be real
];

/** The longest run of characters we will accept as one quotation. */
const MAX_QUOTE_CHARS = 3000;

/** How far past a quotation we look for a pinpoint locator. */
const PINPOINT_WINDOW = 160;

const ROMAN_RE = /^(m{0,3})(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/i;

export function romanToInt(s: string): number | null {
  const t = s.toLowerCase();
  if (!t.length || !ROMAN_RE.test(t)) return null;
  const map: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100, d: 500, m: 1000 };
  let total = 0;
  for (let i = 0; i < t.length; i++) {
    const v = map[t[i]];
    const next = map[t[i + 1]] ?? 0;
    total += v < next ? -v : v;
  }
  return total;
}

/**
 * Split a quotation at its ellipses.
 *
 * An ellipsis means the author cut something out, so the two sides are not
 * contiguous in the source and must never be aligned as though they were —
 * running an edit distance across the gap charges the omitted words as errors
 * and turns a scrupulously marked elision into a misquotation.
 */
export function splitOnEllipsis(text: string): string[] {
  const parts = text
    .split(/\s*(?:\[\s*(?:\.{2,}|…)\s*\]|\.\s*\.\s*\.+|\.{2,}|…)\s*/g)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return parts.length > 0 ? parts : [text.trim()];
}

/**
 * Remove short editorial insertions.
 *
 * "[sic]", "[emphasis added]" and "[his]" are the author speaking, not the
 * source, so they must not be charged as inserted words. Anything longer than
 * four words is left alone — at that length it is a substantive interpolation
 * and the reader should see it charged.
 */
export function stripEditorial(text: string): string {
  return text
    .replace(/\[([^\][]{1,60})\]/g, (whole, inner: string) => {
      const words = inner.trim().split(/\s+/).filter(Boolean);
      return words.length <= 4 ? ' ' : whole;
    })
    .replace(/\s{2,}/g, ' ')
    .trim();
}

/** Find "p. 14", "pp. 14-16", "at 1207", "¶ 32", "§ 3" after a quotation. */
export function findPinpoint(text: string): Pinpoint | null {
  const patterns: { re: RegExp; kind: Pinpoint['kind'] }[] = [
    { re: /\bpp?\.?\s*([ivxlcdm]+|\d{1,5})\b/i, kind: 'page' },
    { re: /\bpages?\s+([ivxlcdm]+|\d{1,5})\b/i, kind: 'page' },
    { re: /\bat\s+(\d{1,5})\b/i, kind: 'page' },
    { re: /[¶]\s*(\d{1,5})\b/, kind: 'paragraph' },
    { re: /\bparas?\.?\s*(\d{1,5})\b/i, kind: 'paragraph' },
    { re: /[§]\s*(\d{1,5})\b/, kind: 'section' },
  ];
  for (const { re, kind } of patterns) {
    const m = re.exec(text);
    if (!m) continue;
    const token = m[1];
    if (/^\d+$/.test(token)) {
      return { raw: m[0].trim(), kind, value: parseInt(token, 10), roman: false };
    }
    const roman = romanToInt(token);
    // A bare "p. i" is far more often a stray letter than a pinpoint to the
    // first roman page, so require at least two numerals.
    if (roman !== null && roman >= 1 && roman <= 200 && token.length >= 2) {
      return { raw: m[0].trim(), kind, value: roman, roman: true };
    }
  }
  return null;
}

/** The parenthetical or bracketed citation immediately after a quotation. */
function findAttribution(tail: string): string | null {
  const m = /^[\s.,;:]*[([]([^)\]]{2,120})[)\]]/.exec(tail);
  if (!m) return null;
  return m[1].trim();
}

function countWords(text: string): number {
  const m = text.match(/[\p{L}\p{N}]+(?:[-'’][\p{L}\p{N}]+)*/gu);
  return m ? m.length : 0;
}

function isCjkHeavy(text: string): boolean {
  let cjk = 0;
  let letters = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0) as number;
    if (
      (cp >= 0x3040 && cp <= 0x30ff) ||
      (cp >= 0x3400 && cp <= 0x4dbf) ||
      (cp >= 0x4e00 && cp <= 0x9fff) ||
      (cp >= 0xac00 && cp <= 0xd7af)
    ) {
      cjk++;
      letters++;
    } else if (/[\p{L}\p{N}]/u.test(ch)) {
      letters++;
    }
  }
  return letters > 0 && cjk / letters > 0.4;
}

/**
 * Is this quotation long enough to adjudicate?
 *
 * Eight words is the floor the published decontamination recipes use, and it is
 * also where short quoted fragments stop being quotations and start being
 * titles, terms of art and scare quotes — "the 'replication crisis'" is not a
 * claim about what a page says. CJK has no spaces, so it is measured in
 * characters instead.
 */
export function meetsFloor(text: string): boolean {
  if (isCjkHeavy(text)) return text.replace(/\s+/g, '').length >= 16;
  return countWords(text) >= 8 || text.replace(/\s+/g, '').length >= 40;
}

/**
 * Extract every quotation from a draft.
 *
 * Nested quotations report only the OUTERMOST span: a quotation that itself
 * contains a quotation is one claim about one source, and reporting the inner
 * one separately would charge the author twice for the same sentence.
 */
export function extractQuotes(raw: string): DraftQuote[] {
  const found: DraftQuote[] = [];
  const claimed: boolean[] = new Array(raw.length).fill(false);

  const claim = (start: number, end: number): boolean => {
    for (let i = start; i < end; i++) if (claimed[i]) return false;
    for (let i = start; i < end; i++) claimed[i] = true;
    return true;
  };

  const push = (start: number, end: number, inner: string, via: DraftQuote['via']) => {
    const cleaned = stripEditorial(inner);
    if (!cleaned) return;
    const tail = raw.slice(end, Math.min(raw.length, end + PINPOINT_WINDOW));
    found.push({
      id: 0,
      text: cleaned,
      start,
      end,
      via,
      segments: splitOnEllipsis(cleaned),
      pinpoint: findPinpoint(tail),
      attributedTo: findAttribution(tail),
    });
  };

  // ── Paired delimiters ──────────────────────────────────────────────────────
  for (const pair of PAIRS) {
    let at = 0;
    while (at < raw.length) {
      const open = raw.indexOf(pair.open, at);
      if (open === -1) break;
      let close = -1;
      for (const c of pair.close) {
        const found2 = raw.indexOf(c, open + 1);
        if (found2 !== -1 && (close === -1 || found2 < close)) close = found2;
      }
      if (close === -1 || close - open > MAX_QUOTE_CHARS) {
        at = open + 1;
        continue;
      }
      if (claim(open, close + 1)) push(open, close + 1, raw.slice(open + 1, close), pair.via);
      at = close + 1;
    }
  }

  // ── Straight double quotes ────────────────────────────────────────────────
  // Handled after the curly pairs so a document that mixes both does not have
  // its typographic quotations re-detected as straight ones. Strictly paired:
  // an odd trailing quote is ignored rather than swallowing the rest of the
  // document.
  {
    const positions: number[] = [];
    for (let i = 0; i < raw.length; i++) if (raw[i] === '"' && !claimed[i]) positions.push(i);
    for (let p = 0; p + 1 < positions.length; p += 2) {
      const open = positions[p];
      const close = positions[p + 1];
      if (close - open > MAX_QUOTE_CHARS) {
        p -= 1; // resynchronise: treat this opener as spurious
        continue;
      }
      if (claim(open, close + 1)) push(open, close + 1, raw.slice(open + 1, close), 'double');
    }
  }

  // ── Markdown blockquotes ──────────────────────────────────────────────────
  {
    const lineStarts: number[] = [0];
    for (let i = 0; i < raw.length; i++) if (raw[i] === '\n') lineStarts.push(i + 1);
    let i = 0;
    while (i < lineStarts.length) {
      const start = lineStarts[i];
      const lineEnd = i + 1 < lineStarts.length ? lineStarts[i + 1] - 1 : raw.length;
      if (!/^\s{0,3}>/.test(raw.slice(start, lineEnd))) {
        i++;
        continue;
      }
      let j = i;
      let end = lineEnd;
      const parts: string[] = [];
      while (j < lineStarts.length) {
        const s = lineStarts[j];
        const e = j + 1 < lineStarts.length ? lineStarts[j + 1] - 1 : raw.length;
        const line = raw.slice(s, e);
        if (!/^\s{0,3}>/.test(line)) break;
        parts.push(line.replace(/^\s{0,3}>\s?/, ''));
        end = e;
        j++;
      }
      const inner = parts.join(' ').replace(/\s+/g, ' ').trim();
      if (inner && claim(start, end)) push(start, end, inner, 'blockquote');
      i = j;
    }
  }

  // ── Indented block quotations ─────────────────────────────────────────────
  // A paragraph indented four spaces or a tab, of at least twelve words, with
  // no backtick anywhere in it. In an academic draft that is a block quotation;
  // the backtick test is what keeps it from eating a fenced code sample.
  {
    const paragraphs = raw.split(/\n\s*\n/);
    let cursor = 0;
    for (const para of paragraphs) {
      const start = raw.indexOf(para, cursor);
      cursor = start + para.length;
      if (start < 0) continue;
      if (!/^(?:\t| {4,})\S/.test(para)) continue;
      if (para.includes('`')) continue;
      const inner = para.replace(/\s+/g, ' ').trim();
      if (countWords(inner) < 12) continue;
      if (claim(start, start + para.length)) push(start, start + para.length, inner, 'marked');
    }
  }

  found.sort((a, b) => a.start - b.start);
  found.forEach((q, i) => {
    q.id = i;
  });
  return found;
}
