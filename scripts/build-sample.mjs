// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Builds the demo sample: a draft with planted quotations, and a zip of the
 * sources they are supposed to come from.
 *
 * THE INVARIANT: the PDFs are typeset FIRST, every page number is MEASURED off
 * the resulting layout, and only then is the draft written. No page number is
 * ever hard-coded, and a sentence that straddles a page break is ineligible —
 * the running head and folio get spliced into the middle of its extracted text,
 * so it could never be an honest exact-match demo.
 *
 * Everything here is offline and deterministic: the excerpts are vendored in
 * corpus/ by scripts/fetch-corpus.mjs, and repeated runs are byte-identical.
 * `npm run sample` is therefore a check as well as a build — if the extraction
 * ever changes, the manifest changes with it.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument } from 'pdf-lib';
import { zipSync } from 'fflate';
import { typeset, normalise } from './typeset.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CORPUS = join(ROOT, 'corpus');
const SAMPLES = join(ROOT, 'public', 'samples');
const FIXTURES = join(ROOT, 'tests', 'fixtures');
const SCAN_DPI = 130;

for (const tool of ['pdftoppm', 'magick']) {
  try {
    execFileSync('which', [tool], { stdio: 'pipe' });
  } catch {
    process.stderr.write(
      `build-sample: ${tool} is not installed. It is needed only to rasterise the image-only demo PDF.\n` +
        `Install poppler and imagemagick, or keep the committed public/samples/sources.zip.\n`,
    );
    process.exit(1);
  }
}

mkdirSync(SAMPLES, { recursive: true });
mkdirSync(FIXTURES, { recursive: true });

const WORKS = [
  {
    id: 'darwin',
    file: 'darwin-origin-1859-ch3.txt',
    pdf: 'darwin-origin-1859.pdf',
    cite: 'Darwin 1859',
    title: 'On the Origin of Species (1859) — Chapter III: Struggle for Existence',
    running: 'Darwin, On the Origin of Species, 1st ed., John Murray, 1859',
  },
  {
    id: 'malthus',
    file: 'malthus-population-1798-ch2.txt',
    pdf: 'malthus-population-1798.pdf',
    cite: 'Malthus 1798',
    title: 'An Essay on the Principle of Population (1798) — Chapter II',
    running: 'Malthus, An Essay on the Principle of Population, J. Johnson, 1798',
  },
  {
    id: 'mill',
    file: 'mill-liberty-1859-ch2.txt',
    pdf: 'mill-on-liberty-1859.pdf',
    cite: 'Mill 1859',
    title: 'On Liberty (1859) — Chapter II: Of the Liberty of Thought and Discussion',
    running: 'Mill, On Liberty, John W. Parker & Son, 1859',
  },
  {
    id: 'scan',
    file: 'darwin-origin-1859-ch3-tail.txt',
    pdf: 'reading-notes-scan.pdf',
    cite: 'Reading notes (scan)',
    raster: true,
    title: 'Reading notes on Chapter III',
    running: 'Photocopy — Chapter III, later pages',
  },
];

function paragraphsOf(work) {
  return readFileSync(join(CORPUS, work.file), 'utf8')
    .replace(/^<<PROVENANCE:[\s\S]*?>>\s*/, '')
    .split(/\r?\n\s*\r?\n/)
    .map(normalise)
    .filter((p) => p.length > 200);
}

/**
 * Render one of our own text PDFs to a thresholded bitmap and re-wrap it, so it
 * has pixels and no text layer. This is the UNSEARCHABLE demo, and it matters:
 * without it nobody ever sees the state that separates "I could not read this"
 * from "this quotation is missing".
 *
 * Thresholding is what keeps it small. pdf-lib stores a PNG as raw Flate pixel
 * data, so the cost is pixel entropy, not PNG file size.
 */
async function rasterise(pdfBytes, title) {
  const dir = mkdtempSync(join(tmpdir(), 'quotewitness-raster-'));
  try {
    writeFileSync(join(dir, 'src.pdf'), pdfBytes);
    execFileSync('pdftoppm', ['-png', '-gray', '-r', String(SCAN_DPI), join(dir, 'src.pdf'), join(dir, 'pg')]);
    const pngs = readdirSync(dir).filter((f) => f.endsWith('.png')).sort();
    for (const file of pngs) {
      execFileSync('magick', [
        join(dir, file), '-colorspace', 'Gray', '-threshold', '62%',
        '-depth', '8', '-define', 'png:color-type=0', join(dir, file),
      ]);
    }
    const out = await PDFDocument.create();
    out.setTitle(title);
    out.setProducer('quotewitness sample builder');
    out.setCreationDate(new Date(Date.UTC(2026, 0, 1)));
    out.setModificationDate(new Date(Date.UTC(2026, 0, 1)));
    for (const file of pngs) {
      const image = await out.embedPng(readFileSync(join(dir, file)));
      const page = out.addPage([595.28, 841.89]);
      page.drawImage(image, { x: 0, y: 0, width: 595.28, height: 841.89 });
    }
    return { bytes: await out.save({ useObjectStreams: false }), pages: pngs.length };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const built = [];
for (const work of WORKS) {
  const laid = await typeset({ title: work.title, running: work.running, paragraphs: paragraphsOf(work) });
  const final = work.raster ? await rasterise(laid.bytes, work.title) : laid;
  built.push({ ...work, bytes: final.bytes, pages: final.pages, sentences: laid.sentencePages });
  process.stdout.write(
    `${work.pdf.padEnd(30)} ${String(final.bytes.length).padStart(7)} B  ${final.pages}p  ${laid.sentencePages.length} sentences\n`,
  );
}
const by = Object.fromEntries(built.map((b) => [b.id, b]));

// Eligible = wholly on one page, quotable length, and unique across the whole
// corpus so "found on p. N" is unambiguous.
const corpusLower = built.map((b) => b.sentences.map((s) => s.text).join(' ')).join(' ').toLowerCase();
const occurrences = (text) => corpusLower.split(text.toLowerCase()).length - 1;

const eligible = (b) =>
  b.sentences.filter(
    (s) => s.page === s.endPage && s.text.length >= 110 && s.text.length <= 230 && occurrences(s.text) === 1,
  );

/** Round-robin across pages, so consecutive picks land on DIFFERENT pages. */
function spread(b) {
  const byPage = [];
  for (let p = 1; p <= b.pages; p++) byPage.push(eligible(b).filter((s) => s.page === p));
  const out = [];
  for (let i = 0; byPage.some((q) => q.length > i); i++) {
    for (const q of byPage) if (q[i]) out.push(q[i]);
  }
  return out;
}
const pool = Object.fromEntries(built.map((b) => [b.id, spread(b)]));
const take = (id, n) => {
  const s = pool[id][n];
  if (!s) throw new Error(`no eligible quotation #${n} in ${id} (pool has ${pool[id].length})`);
  return s;
};

/** Swap exactly one word. The variant must exist nowhere in the corpus. */
function alterOneWord(text, from, to) {
  const re = new RegExp(`\\b${from}\\b`);
  if (!re.test(text)) throw new Error(`the word "${from}" is not in: ${text}`);
  const out = text.replace(re, to);
  if (corpusLower.includes(out.toLowerCase())) throw new Error('the altered variant exists verbatim somewhere');
  return out;
}

const planted = [];
const push = (o) => planted.push(o);

[['darwin', 0], ['malthus', 4], ['mill', 6]].forEach(([id, n], i) => {
  const s = take(id, n);
  push({ id: `V${i + 1}`, kind: 'verbatim', source: by[id].pdf, cite: by[id].cite, truePage: s.page, citedPage: s.page, quote: s.text });
});

// One content-word swap and one function-word swap. The function word is the
// adversarial case: it is the edit a human proofreader never catches.
const n1 = take('darwin', 3);
push({
  id: 'N1', kind: 'near-miss', source: by.darwin.pdf, cite: by.darwin.cite,
  truePage: n1.page, citedPage: n1.page, original: n1.text,
  quote: alterOneWord(n1.text, 'must', 'may'), changed: 'must -> may',
});
const n2 = take('mill', 2);
push({
  id: 'N2', kind: 'near-miss', source: by.mill.pdf, cite: by.mill.cite,
  truePage: n2.page, citedPage: n2.page, original: n2.text,
  quote: alterOneWord(n2.text, 'the', 'this'), changed: 'the -> this',
});

// Wrong pinpoint: the words are verbatim, the page in the citation is not — and
// the two pages are deliberately far apart, so nobody can dismiss the finding
// as an off-by-one in the tool rather than an error in the draft.
[['darwin', 10], ['malthus', 9]].forEach(([id, n], i) => {
  const s = take(id, n);
  const wrong = s.page >= 3 ? s.page - 2 : s.page + 2;
  if (Math.abs(wrong - s.page) < 2) throw new Error('wrong-pinpoint demo is not far enough from the true page');
  push({ id: `P${i + 1}`, kind: 'wrong-pinpoint', source: by[id].pdf, cite: by[id].cite, truePage: s.page, citedPage: wrong, quote: s.text });
});

// Present in no source at all. Written in period voice so the demo is not
// trivially obvious from register alone.
[
  ['F1', 'Malthus 1798', 2, 'The naturalist who counts only the survivors has already mistaken the arithmetic of extinction for its cause.'],
  ['F2', 'Mill 1859', 1, 'No opinion is made safer by silencing it; it is only made less interesting to defend.'],
].forEach(([id, cite, page, quote]) => {
  if (corpusLower.includes(quote.toLowerCase())) throw new Error(`${id} is not actually absent from the corpus`);
  push({ id, kind: 'absent', source: null, cite, truePage: null, citedPage: page, quote });
});

// Present, but only inside the image-only PDF — the UNSEARCHABLE demo.
const u = take('scan', 1);
push({ id: 'U1', kind: 'unsearchable', source: by.scan.pdf, cite: by.scan.cite, truePage: u.page, citedPage: u.page, quote: u.text });

/*
 * The identifier layer. Every record was checked against the live API at
 * authoring time.
 *
 * R2 IS THE REAL-DOI-WRONG-PAPER DEMO, and its asserted author is a deliberate
 * placeholder. Attaching a title that does not exist to a real researcher's real
 * name — in a file published on the web — would be a small act of defamation in
 * service of a demo, so the name is invented and obviously so.
 */
const IDENTIFIERS = [
  {
    id: 'R1', scheme: 'pmid', value: '11209064',
    assertedTitle: 'A default mode of brain function', assertedAuthor: 'Raichle, M. E., et al.', assertedYear: 2001,
    expect: 'match',
  },
  {
    id: 'R2', scheme: 'doi', value: '10.1371/journal.pbio.0020449',
    assertedTitle: 'Natural selection and the origin of adaptive complexity',
    assertedAuthor: 'Placeholder, A. N.', assertedYear: 2004,
    expect: 'title-mismatch',
    note: 'A real DOI carrying a title it does not have. Crossref resolves it to "Cro-Magnons Conquered Europe, but Left Neanderthals Alone".',
  },
  {
    id: 'R3', scheme: 'doi', value: '10.9999/quotewitness.sample.404',
    assertedTitle: 'A reassessment of Malthusian checks in island populations',
    assertedAuthor: 'Placeholder, B. N.', assertedYear: 2019,
    expect: 'unresolvable',
  },
  {
    id: 'R4', scheme: 'arxiv', value: '1706.03762',
    assertedTitle: 'Attention Is All You Need', assertedAuthor: 'Vaswani, A., et al.', assertedYear: 2017,
    expect: 'match',
  },
];

const refLine = (i) => {
  const tag = { doi: `https://doi.org/${i.value}`, pmid: `PMID: ${i.value}`, arxiv: `arXiv:${i.value}` }[i.scheme];
  return `- ${i.assertedAuthor} (${i.assertedYear}). *${i.assertedTitle}*. ${tag}`;
};

const draft = [
  '# Malthusian pressure and the argument of Chapter III',
  '',
  '*DEMO DRAFT — do not cite anything from this file. Every source quoted below is*',
  '*inside `sources.zip`. Some quotations and one reference are deliberately wrong,*',
  '*so that quotewitness has something to find. The author names in the reference*',
  '*list attached to incorrect titles are invented placeholders.*',
  '',
  '## 1. The arithmetic of increase',
  '',
];
const ORDER = ['V1', 'N1', 'P1', 'V2', 'F1', 'P2', 'V3', 'N2', 'F2', 'U1'];
const SECTIONS = { V2: '## 2. Checks on population', V3: '## 3. Discussion and dissent', U1: '## 4. From the working notes' };
for (const id of ORDER) {
  const p = planted.find((x) => x.id === id);
  if (!p) throw new Error(`planted quotation ${id} was never created`);
  if (SECTIONS[id]) draft.push(SECTIONS[id], '');
  draft.push(`> ${p.quote}`, '', `— ${p.cite}, p. ${p.citedPage}.`, '');
}
draft.push('## References', '');
draft.push('*The author names beside incorrect titles below are invented placeholders.*', '');
for (const i of IDENTIFIERS) draft.push(refLine(i));
draft.push('');

const draftText = draft.join('\n');
writeFileSync(join(SAMPLES, 'draft-with-quotes.md'), draftText);

const files = Object.fromEntries(built.map((b) => [b.pdf, b.bytes]));
// fflate writes the DOS timestamp with LOCAL date getters, so a UTC-constructed
// Date yields a different archive in every timezone and any committed-hash gate
// fails on its first CI run somewhere else. The local constructor is stable.
const zip = zipSync(files, { level: 9, mtime: new Date(2026, 0, 1, 0, 0, 0) });
writeFileSync(join(SAMPLES, 'sources.zip'), zip);

// The answer key. Committed under tests/, never shipped to the browser.
writeFileSync(
  join(FIXTURES, 'sample-manifest.json'),
  `${JSON.stringify(
    {
      note: 'Measured from the built layout. Regenerated by `npm run sample`; never edited by hand.',
      scanDpi: SCAN_DPI,
      sources: built.map((b) => ({ file: b.pdf, pages: b.pages, textLayer: !b.raster, bytes: b.bytes.length })),
      identifiers: IDENTIFIERS,
      planted,
    },
    null,
    2,
  )}\n`,
);

process.stdout.write(
  `\ndraft-with-quotes.md ${Buffer.byteLength(draftText)} B\n` +
    `sources.zip          ${zip.length} B\n` +
    `SHIPPED TOTAL        ${Buffer.byteLength(draftText) + zip.length} B\n` +
    `planted: ${planted.map((p) => `${p.id}=${p.kind}`).join(' ')}\n`,
);
