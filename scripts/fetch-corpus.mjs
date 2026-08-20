// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Fetches the public-domain excerpts the demo sample is typeset from.
 *
 * Run BY HAND, once. Its output is committed, so `npm run sample` is offline and
 * deterministic and the build never depends on gutenberg.org being up.
 *
 * THE ANCHOR BUG THIS FILE EXISTS TO NOT REPEAT: a first version anchored the
 * Mill excerpt with indexOf('CHAPTER II.', 200), which finds the entry in the
 * TABLE OF CONTENTS, not the chapter. The shipped PDF then carried the title and
 * running head of Chapter II while containing the whole of Chapter I — with two
 * planted quotations hanging off it. A quotation-verification tool whose own
 * demo corpus misattributes a chapter is self-refuting, so every excerpt now
 * anchors on a string that cannot appear in a contents list, and assertOpening
 * checks the result.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CORPUS = join(ROOT, 'corpus');
const CACHE = join(ROOT, 'node_modules', '.cache', 'quotewitness-pg');

const WORKS = [
  {
    id: 1228,
    out: 'darwin-origin-1859-ch3.txt',
    from: 'CHAPTER III.',
    chars: 11000,
    // A phrase from the chapter's own opening, absent from any contents entry.
    expect: 'struggle for existence',
    prov:
      'Charles Darwin, On the Origin of Species, 1st ed. (London: John Murray, 1859). Author d. 1882; ' +
      'published 1859 — public domain worldwide. Body text via Project Gutenberg ebook #1228, header/footer stripped.',
  },
  {
    id: 1228,
    out: 'darwin-origin-1859-ch3-tail.txt',
    from: 'CHAPTER III.',
    skip: 11000,
    chars: 5200,
    expect: null,
    prov:
      'Charles Darwin, On the Origin of Species, 1st ed. (London: John Murray, 1859). Same source; ' +
      'a later portion of Chapter III.',
  },
  {
    id: 4239,
    out: 'malthus-population-1798-ch2.txt',
    from: 'CHAPTER 2',
    chars: 11000,
    expect: 'population',
    prov:
      'T. R. Malthus, An Essay on the Principle of Population (London: J. Johnson, 1798). Author d. 1834; ' +
      'published 1798 — public domain worldwide. Body text via Project Gutenberg ebook #4239, header/footer stripped.',
  },
  {
    id: 34901,
    out: 'mill-liberty-1859-ch2.txt',
    // NOT 'CHAPTER II.' — that string appears in the table of contents first.
    // The full chapter heading, with its trailing period, appears only at the
    // chapter itself.
    from: 'OF THE LIBERTY OF THOUGHT AND DISCUSSION.',
    chars: 11000,
    expect: 'liberty of thought',
    prov:
      'John Stuart Mill, On Liberty (London: John W. Parker & Son, 1859). Author d. 1873; published 1859 — ' +
      'public domain worldwide. Body text via Project Gutenberg ebook #34901, header/footer stripped.',
  },
];

mkdirSync(CORPUS, { recursive: true });
mkdirSync(CACHE, { recursive: true });

for (const work of WORKS) {
  const cache = join(CACHE, `pg${work.id}.txt`);
  let raw;
  if (existsSync(cache)) {
    raw = readFileSync(cache, 'utf8');
  } else {
    const response = await fetch(`https://www.gutenberg.org/cache/epub/${work.id}/pg${work.id}.txt`);
    if (!response.ok) throw new Error(`pg${work.id}: HTTP ${response.status}`);
    raw = await response.text();
    writeFileSync(cache, raw);
  }

  const startMarker = raw.indexOf('*** START OF');
  const endMarker = raw.indexOf('*** END OF');
  if (startMarker < 0 || endMarker < 0) throw new Error(`pg${work.id}: Project Gutenberg markers not found`);
  const body = raw.slice(raw.indexOf('\n', startMarker) + 1, endMarker).replace(/\r\n?/g, '\n');

  const at = body.indexOf(work.from, 200);
  if (at < 0) throw new Error(`pg${work.id}: anchor ${JSON.stringify(work.from)} not found`);

  let chunk = body.slice(at + (work.skip ?? 0), at + (work.skip ?? 0) + work.chars);
  // Snap to paragraph boundaries at both ends: a fixed-offset slice starts the
  // excerpt mid-sentence, which shows up as a stray "e eggs or seeds" on the
  // first typeset line.
  if (work.skip) chunk = chunk.slice(chunk.indexOf('\n\n') + 2);
  const lastBreak = chunk.lastIndexOf('\n\n');
  if (lastBreak > work.chars * 0.6) chunk = chunk.slice(0, lastBreak);
  chunk = chunk.trim();

  // THE ASSERTION THE MILL BUG NEEDED: the excerpt's own opening must contain a
  // phrase from the chapter it claims to be.
  if (work.expect) {
    const opening = chunk.slice(0, 2500).toLowerCase();
    if (!opening.includes(work.expect)) {
      throw new Error(
        `pg${work.id} -> ${work.out}: the excerpt does not open with ${JSON.stringify(work.expect)}. ` +
          `The anchor probably matched a table of contents. First 200 chars: ${JSON.stringify(chunk.slice(0, 200))}`,
      );
    }
  }

  writeFileSync(join(CORPUS, work.out), `<<PROVENANCE: ${work.prov}>>\n\n${chunk}\n`);
  process.stdout.write(`${work.out.padEnd(36)} ${String(chunk.length).padStart(6)} chars\n`);
}
