// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Copies pdf.js's CJK character maps into public/ so they are served from our
 * own origin.
 *
 * Without them, a PDF using a predefined CID font returns `items: []` — no
 * error, no exception, just a console warning and an empty text layer. Every
 * quotation checked against such a file would come back NOT FOUND, which is the
 * single most damaging thing this tool can say. They are copied rather than
 * committed because they are 1.6 MB of vendored binary that npm already holds.
 */

import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(ROOT, 'node_modules', 'pdfjs-dist', 'cmaps');
const TARGET = join(ROOT, 'public', 'cmaps');

if (!existsSync(SOURCE)) {
  process.stderr.write(`copy-cmaps: ${SOURCE} does not exist — run npm install first\n`);
  process.exit(1);
}

rmSync(TARGET, { recursive: true, force: true });
mkdirSync(TARGET, { recursive: true });
cpSync(SOURCE, TARGET, { recursive: true });

const files = readdirSync(TARGET);
const bytes = files.reduce((total, f) => total + statSync(join(TARGET, f)).size, 0);
process.stdout.write(`copy-cmaps: ${files.length} files, ${bytes.toLocaleString()} bytes -> public/cmaps/\n`);
