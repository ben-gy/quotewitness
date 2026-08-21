// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Assembles THIRD-PARTY-NOTICES.md and public/third-party-notices.txt.
 *
 * Licence BODIES are copied verbatim from the files already on disk under
 * node_modules — they are never retyped, reformatted or summarised. Only the
 * short per-component headers and the intro below are authored.
 *
 * The component list comes from what is ACTUALLY IN THE BUILD OUTPUT, read out
 * of the `sources` arrays in dist/**\/*.js.map, rather than from `npm ls`, which
 * over-reports by an order of magnitude. Assets copied in by a build step are
 * added by hand in EXTRA_ASSETS, because no source map can see them.
 */

import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const MODULES = join(ROOT, 'node_modules');

const LICENCE_FILES = [
  'LICENSE', 'LICENSE.md', 'LICENSE.txt', 'LICENSE.markdown',
  'LICENCE', 'LICENCE.md', 'LICENCE.txt', 'COPYING', 'COPYING.md',
];
const NOTICE_FILES = ['NOTICE', 'NOTICE.md', 'NOTICE.txt'];

/**
 * Third-party material that reaches dist/ without appearing in a source map:
 * the pdf.js worker is emitted as a standalone asset, and the character maps and
 * standard-14 font programs are copied verbatim by scripts/copy-cmaps.mjs and
 * scripts/copy-standard-fonts.mjs.
 *
 * The fonts need their own entry rather than riding on the pdfjs-dist licence
 * above: the Liberation faces are OFL-1.1 and the Foxit faces carry a separate
 * grant, and pdf.js ships both texts as files inside `standard_fonts/` precisely
 * because Apache-2.0 does not cover them. `licenceFiles` are read off disk with
 * everything else — never retyped.
 */
const EXTRA_ASSETS = [
  {
    name: 'pdfjs-dist (prebuilt worker and CJK character maps)',
    note:
      'dist/assets/pdf.worker.min-*.mjs is the pdfjs-dist legacy worker, emitted verbatim as a build asset, ' +
      'and dist/cmaps/ is a verbatim copy of pdfjs-dist/cmaps. Both are covered by the pdfjs-dist licence ' +
      'reproduced above.',
  },
  {
    name: 'pdfjs-dist (standard-14 font programs)',
    note:
      'dist/standard_fonts/ is a verbatim copy of pdfjs-dist/standard_fonts, served so that pdf.js can ' +
      'resolve the metrics of a font a PDF names but does not embed. It holds the Foxit base-14 substitutes ' +
      'and the Liberation faces, whose licences pdf.js ships alongside them and which are reproduced below. ' +
      'Those two licence files are copied into dist/standard_fonts/ as well, so they travel with the fonts.',
    licenceFiles: ['LICENSE_FOXIT', 'LICENSE_LIBERATION'].map((f) =>
      join(MODULES, 'pdfjs-dist', 'standard_fonts', f),
    ),
  },
];

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/**
 * mammoth is imported as `mammoth/mammoth.browser.js`, which is a browserify
 * bundle with its whole dependency tree already inlined. Those packages are
 * genuinely present in our build output but appear in no source map and under no
 * node_modules path, so a scan alone would silently omit every one of their
 * licences. They are listed here from mammoth's own `dependencies`, and their
 * licence texts are still read off disk like everything else.
 */
const MAMMOTH_INLINED = [
  '@xmldom/xmldom', 'base64-js', 'bluebird', 'dingbat-to-unicode', 'jszip',
  'lop', 'path-is-absolute', 'underscore', 'xmlbuilder', 'argparse',
];

/** Every `node_modules/<pkg>` path named by a source map in the build output. */
function bundledPackages() {
  const found = new Set(MAMMOTH_INLINED);
  for (const file of walk(DIST)) {
    if (!file.endsWith('.map')) continue;
    let map;
    try {
      map = JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      continue;
    }
    for (const source of map.sources ?? []) {
      const match = /node_modules\/((?:@[^/]+\/)?[^/]+)/.exec(source);
      if (match) found.add(match[1]);
    }
  }
  // The pdf.js worker is emitted as a raw asset with no source map of its own,
  // so the package that produced it has to be named explicitly.
  found.add('pdfjs-dist');
  return [...found].sort();
}

function readPackage(name) {
  const dir = join(MODULES, name);
  const pkgPath = join(dir, 'package.json');
  if (!existsSync(pkgPath)) return null;
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  const licenceFile = LICENCE_FILES.map((f) => join(dir, f)).find((f) => existsSync(f));
  const noticeFile = NOTICE_FILES.map((f) => join(dir, f)).find((f) => existsSync(f));
  return {
    name,
    version: pkg.version ?? 'unknown',
    spdx: typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? 'see below'),
    url: pkg.repository?.url ?? pkg.homepage ?? `https://www.npmjs.com/package/${name}`,
    // Copied, never composed.
    licenceText: licenceFile ? readFileSync(licenceFile, 'utf8').trimEnd() : null,
    noticeText: noticeFile ? readFileSync(noticeFile, 'utf8').trimEnd() : null,
  };
}

const INTRO = `quotewitness is licensed under the GNU Affero General Public License v3.0 or later, with an
attribution requirement added under section 7(b) — see LICENSE and ADDITIONAL-TERMS.md.

The components listed below are third-party and keep their own licences. The list covers everything
present in the build output, determined by reading the \`sources\` arrays of the source maps in
\`dist/\`, plus assets emitted or copied by a build step, which no source map can see. Licence texts
are reproduced verbatim from the files shipped by each component.

quotewitness has three runtime dependencies: pdfjs-dist for the PDF text layer, mammoth for .docx,
and fflate for unzipping EPUBs and the demo archive. The normaliser, tokeniser, five-gram index,
semi-global aligner, word differ, quotation extractor, folio harvester, markup reader, CSV writer and
HTML report writer are all first-party.
`;

const packages = bundledPackages().map(readPackage).filter(Boolean);

const sections = [];
for (const p of packages) {
  sections.push(`## ${p.name} ${p.version}\n\nSPDX-License-Identifier: ${p.spdx}  \n${p.url}\n`);
  if (p.noticeText) sections.push(`### NOTICE\n\n\`\`\`\n${p.noticeText}\n\`\`\`\n`);
  if (p.licenceText) sections.push(`\`\`\`\n${p.licenceText}\n\`\`\`\n`);
  else sections.push(`_This package ships no licence file; the SPDX identifier above is the one declared in its \`package.json\`._\n`);
}
for (const asset of EXTRA_ASSETS) {
  sections.push(`## ${asset.name}\n\n${asset.note}\n`);
  for (const file of asset.licenceFiles ?? []) {
    if (!existsSync(file)) {
      process.stderr.write(`notices: ${file} is missing — run npm install first\n`);
      process.exit(1);
    }
    // Copied, never composed — same rule as every package licence above.
    sections.push(`### ${file.split('/').pop()}\n\n\`\`\`\n${readFileSync(file, 'utf8').trimEnd()}\n\`\`\`\n`);
  }
}

const markdown = `# Third-party notices\n\n${INTRO}\n---\n\n${sections.join('\n')}`;
writeFileSync(join(ROOT, 'THIRD-PARTY-NOTICES.md'), markdown, 'utf8');

// Served as well as committed: Vite strips legal comments from the bundle, so a
// notices file that only exists in the repository is not actually delivered with
// the thing it covers.
writeFileSync(join(ROOT, 'public', 'third-party-notices.txt'), markdown.replace(/^#+ /gm, '').replace(/```/g, ''), 'utf8');

process.stdout.write(
  `notices: ${packages.length} component${packages.length === 1 ? '' : 's'} + ${EXTRA_ASSETS.length} build asset\n` +
    packages.map((p) => `  ${p.name}@${p.version} ${p.spdx}${p.licenceText ? '' : ' (no licence file on disk)'}`).join('\n') +
    '\n',
);
