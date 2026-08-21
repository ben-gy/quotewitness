// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Copies pdf.js's standard-14 font programs into public/ so they are served
 * from our own origin, exactly as copy-cmaps.mjs does for the character maps.
 *
 * WHY THIS EXISTS, given that nothing is ever rendered to a canvas. Without
 * `standardFontDataUrl`, opening an ordinary PDF that names Helvetica/Times
 * without embedding it makes pdf.js log
 *
 *   Warning: UnknownErrorException: Ensure that the `standardFontDataUrl` API
 *   parameter is provided.
 *
 * once per non-embedded font — measured at six over the whole bundled sample —
 * and each one is a font pdf.js failed to load. Extracted STRINGS came
 * back identical on that sample either way, which is what the original comment
 * in core/pdf.ts recorded; what it did not account for is that this tool derives
 * its word separators from `item.width` (see core/layout.ts), and that width
 * comes out of the font program. A tool whose spaces are geometry has no
 * business letting the font machinery fail on the fallback path.
 *
 * 800 KB, copied rather than committed: they are vendored binaries npm already
 * holds. They are deliberately NOT precached by the service worker — see the
 * globPatterns note in vite.config.ts.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'node_modules', 'pdfjs-dist', 'standard_fonts');
const TARGET = join(ROOT, 'public', 'standard_fonts');

if (!existsSync(SOURCE)) {
  process.stderr.write(`copy-standard-fonts: ${SOURCE} does not exist — run npm install first\n`);
  process.exit(1);
}

rmSync(TARGET, { recursive: true, force: true });
mkdirSync(TARGET, { recursive: true });
// The LICENSE_FOXIT and LICENSE_LIBERATION files ride along on purpose: these
// are redistributed third-party binaries and their licences must travel with
// them.
cpSync(SOURCE, TARGET, { recursive: true });

const files = readdirSync(TARGET);
const bytes = files.reduce((total, f) => total + statSync(join(TARGET, f)).size, 0);
process.stdout.write(
  `copy-standard-fonts: ${files.length} files, ${bytes.toLocaleString()} bytes -> public/standard_fonts/\n`,
);
