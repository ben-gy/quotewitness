// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Ben Richardson <hi@ben.gy>
// Additional terms apply under AGPL-3.0 section 7(b) — see ADDITIONAL-TERMS.md

/*
 * Build gates. Run automatically after `vite build`.
 *
 * Every one of these guards a claim this tool makes IN ITS OWN INTERFACE, and
 * guards it against a change made later by somebody who did not read the threat
 * model. A promise nothing enforces is a promise that decays on the next commit.
 */

import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DIST = join(ROOT, 'dist');
const failures = [];
const fail = (message) => failures.push(message);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

if (!existsSync(DIST)) {
  process.stderr.write('gate: dist/ does not exist — run the build first\n');
  process.exit(1);
}

const distFiles = walk(DIST);
// dist/** and NOT dist/assets/**: generateSW emits sw.js and workbox-<hash>.js
// at the dist ROOT, and a scan of assets/ alone would never look at them.
const distJs = distFiles.filter((f) => extname(f) === '.js' || extname(f) === '.mjs');

const firstPartyJs = distJs.filter(
  (f) => !/workbox-[a-f0-9]+\.js$/.test(f) && !/pdf\.worker[.\-]/.test(f) && !/^cmaps\//.test(f.slice(DIST.length + 1)),
);

// ── 1. No console.* in first-party code ──────────────────────────────────────
// A stray debug line in a tool that holds an unpublished draft and somebody's
// licensed source PDFs would print that text to the console.
//
// This scans SOURCE rather than the bundle, and that is deliberate. mammoth and
// pdf.js each ship their own logger, so the built chunks legitimately contain
// `console.warn` that no first-party code path reaches — scanning the bundle
// therefore fails on vendored code forever, and the usual response to a gate
// that cries wolf is to delete it. esbuild's `drop` removes ours at build time;
// this catches one written after that config line, at the only place where the
// distinction between our code and theirs still exists.
for (const file of walk(join(ROOT, 'src'))) {
  if (!['.ts'].includes(extname(file))) continue;
  const text = readFileSync(file, 'utf8');
  const match = text.match(/(?<!\/\/[^\n]*)\bconsole\s*\.\s*(log|error|warn|info|debug|trace|table|dir)\s*\(/);
  if (match) fail(`console.${match[1]} in ${file.slice(ROOT.length + 1)} — route it through the event log instead`);
}

// ── 2. No persistent storage ─────────────────────────────────────────────────
// The privacy modal says none of YOUR text is written to disk, and names the
// service worker's precache as the one thing that is. workbox-expiration would
// quietly pull IndexedDB into the bundle and falsify that line, which is why
// there is no runtimeCaching. pdf.js is excluded: it probes for these APIs in
// feature tests it never reaches here, and it is not first-party code — which
// is why the modal claims this check covers the code I wrote, and no more.
const firstPartyStorage = distJs.filter((f) => !/pdf\.worker[.\-]/.test(f) && !/pdf\.min|pdfjs/.test(f));
for (const file of firstPartyStorage) {
  const text = readFileSync(file, 'utf8');
  for (const banned of ['indexedDB', 'getDirectory(', 'webkitRequestFileSystem', 'localStorage']) {
    if (text.includes(banned)) {
      fail(`${banned} appears in ${file.slice(DIST.length + 1)} — the "nothing is written to disk" claim is no longer true`);
    }
  }
}

// ── 3. Nothing is uploaded ───────────────────────────────────────────────────
// The single most important claim on the page. The only permitted network
// egress is the four citation registries, and the only thing they are ever sent
// is an identifier in a GET URL.
//
// XMLHttpRequest is NOT in this list, though pdf.js contains it: that is its
// URL-loading path, and this tool always hands pdf.js an ArrayBuffer, so it is
// unreachable. Banning it would fail the build on code we do not call, which
// teaches everyone to ignore the gate. A request BODY is the thing that would
// actually carry a file out of the tab, so that is what is banned.
for (const file of firstPartyJs) {
  const text = readFileSync(file, 'utf8');
  for (const banned of ['new FormData', "method:'POST'", 'method: "POST"', 'method:"POST"', 'navigator.sendBeacon']) {
    if (text.includes(banned)) {
      fail(`${banned} appears in ${file.slice(DIST.length + 1)} — this tool never sends anything anywhere`);
    }
  }
}
// And first-party code must never call fetch with a body.
for (const file of walk(join(ROOT, 'src'))) {
  if (extname(file) !== '.ts') continue;
  const text = readFileSync(file, 'utf8');
  if (/fetch\([^)]*\bbody\s*:/.test(text)) fail(`${file.slice(ROOT.length + 1)} calls fetch with a request body`);
}

// ── 4. No literal control bytes in first-party source ────────────────────────
// A literal control byte is invisible in review, in a diff and in a terminal,
// while silently changing what a regex matches. This tool's normaliser is full
// of deliberate escapes for exactly these code points; a literal one would be
// indistinguishable from a typo.
const srcFiles = walk(join(ROOT, 'src'));
for (const file of srcFiles) {
  const text = readFileSync(file, 'utf8');
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    const printable = code === 0x09 || code === 0x0a || code === 0x0d;
    if (code < 0x20 && !printable) {
      fail(`literal control byte U+${code.toString(16).padStart(4, '0')} at offset ${i} of ${file.slice(ROOT.length + 1)}`);
      break;
    }
  }
}

// ── 5. The CSP carries every origin the page actually needs ──────────────────
// Each of these fails SILENTLY when missing: the feedback widget loads and every
// submission vanishes with nothing but a console violation the user never sees,
// or the identifier check dies with no visible error.
const html = readFileSync(join(DIST, 'index.html'), 'utf8');
const csp = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)?.[1] ?? '';
if (!csp) fail('no Content-Security-Policy meta tag in dist/index.html');
for (const required of [
  'https://static.cloudflareinsights.com',
  'https://cloudflareinsights.com',
  'https://feedback.benrichardson.dev',
  'https://api.crossref.org',
  'https://api.datacite.org',
  'https://api.openalex.org',
  'https://eutils.ncbi.nlm.nih.gov',
]) {
  if (!csp.includes(required)) fail(`CSP is missing ${required}`);
}
// And connect-src carries NOTHING ELSE. A registry granted here but never
// called still gets named in the privacy modal's list of who sees the user's
// citations — a claim about their exposure that is not true — and one sat in
// this file for a day doing exactly that. The privacy modal enumerates these
// hosts by hand, so the closed check has to live somewhere.
const ANALYTICS_AND_FEEDBACK = ['https://cloudflareinsights.com', 'https://static.cloudflareinsights.com', 'https://feedback.benrichardson.dev'];
const connectSrc = csp.match(/connect-src\s([^;]+)/)?.[1] ?? '';
const resolverSource = readFileSync(join(ROOT, 'src', 'core', 'identifiers.ts'), 'utf8');
for (const host of connectSrc.match(/https:\/\/[a-z0-9.-]+/g) ?? []) {
  if (ANALYTICS_AND_FEEDBACK.includes(host)) continue;
  if (!resolverSource.includes(`${host}/`)) {
    fail(`connect-src grants ${host}, but no resolver in src/core/identifiers.ts ever calls it — the privacy modal would be naming a host that never receives anything`);
  }
}
if (!/script-src[^;]*feedback\.benrichardson\.dev/.test(csp)) fail('CSP script-src is missing the feedback origin');
if (!/connect-src[^;]*feedback\.benrichardson\.dev/.test(csp)) fail('CSP connect-src is missing the feedback origin');
// A tool whose promise is "nothing is uploaded" must not be able to submit a form.
if (!/form-action\s+'none'/.test(csp)) fail("CSP is missing form-action 'none'");

// ── 6. The analytics beacon and feedback widget are present ──────────────────
if (!html.includes('static.cloudflareinsights.com/beacon.min.js')) fail('the Cloudflare Web Analytics beacon is missing');
if (!html.includes('feedback.benrichardson.dev/w.js')) fail('the feedback widget is missing');

// ── 7. The honesty gate survived the build ───────────────────────────────────
// These sentences ARE the product. If a refactor drops them, the tool starts
// asserting more than it knows, which is the one failure it cannot recover from.
const bundleText = firstPartyJs.map((f) => readFileSync(f, 'utf8')).join('\n');
for (const sentence of [
  'I can only check what I can read',
  'does not mean the quotation is wrong',
  'no text layer',
  'I do not produce a score',
]) {
  if (!bundleText.includes(sentence)) fail(`the honesty-gate sentence ${JSON.stringify(sentence)} is not in the bundle`);
}
// Words this tool must never use about a person's work.
for (const banned of ['hallucinat', 'plagiaris']) {
  if (new RegExp(banned, 'i').test(bundleText)) fail(`the word "${banned}..." appears in the bundle — this tool reports evidence, not motive`);
}

// ── 8. PWA icons ─────────────────────────────────────────────────────────────
// An SVG-only icon set does not install: iOS ignores it and renders a screenshot.
const manifestFile = distFiles.find((f) => f.endsWith('.webmanifest') || f.endsWith('manifest.json'));
if (!manifestFile) {
  fail('no web app manifest in dist/');
} else {
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  if (!manifest.icons?.some((i) => i.purpose === 'maskable')) fail('the manifest has no maskable icon');
  if (!manifest.icons?.some((i) => i.type === 'image/png' && i.sizes === '192x192')) fail('the manifest has no 192x192 PNG icon');
  if (!manifest.icons?.some((i) => i.type === 'image/png' && i.sizes === '512x512')) fail('the manifest has no 512x512 PNG icon');
  for (const key of ['name', 'short_name', 'start_url', 'scope', 'id', 'display']) {
    if (!manifest[key]) fail(`the manifest is missing ${key}`);
  }
}
for (const icon of ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'favicon.svg', 'og.png']) {
  if (!existsSync(join(DIST, icon))) fail(`dist/${icon} is missing`);
}

// iOS renders a TRANSPARENT apple-touch-icon against BLACK, so a home-screen
// icon with any see-through pixel is a visible defect. The tempting check —
// "colour type is not 4 or 6" — is the wrong property: an RGBA PNG whose alpha
// is entirely 0xff is perfectly opaque, and that is what the shared generator
// emits. So this decodes the image and asserts what actually matters.
const apple = join(DIST, 'apple-touch-icon.png');
if (existsSync(apple)) {
  const bytes = readFileSync(apple);
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const bitDepth = bytes[24];
  const colourType = bytes[25];
  if (width !== 180 || height !== 180) fail(`apple-touch-icon.png is ${width}x${height}, expected 180x180`);
  if (bytes.includes(Buffer.from('tRNS'))) fail('apple-touch-icon.png has a tRNS transparency chunk');
  if (colourType === 4 || colourType === 6) {
    if (bitDepth !== 8) fail(`apple-touch-icon.png has an alpha channel at bit depth ${bitDepth}, which this gate cannot verify`);
    else {
      const transparent = countTransparentPixels(bytes, width, height, colourType);
      if (transparent > 0) fail(`apple-touch-icon.png has ${transparent} non-opaque pixels — iOS renders those as black`);
    }
  }
}

/** Inflate the IDAT stream, undo the per-scanline filters, count alpha < 255. */
function countTransparentPixels(png, width, height, colourType) {
  const chunks = [];
  let at = 8;
  while (at + 8 <= png.length) {
    const length = png.readUInt32BE(at);
    const type = png.toString('ascii', at + 4, at + 8);
    if (type === 'IDAT') chunks.push(png.subarray(at + 8, at + 8 + length));
    if (type === 'IEND') break;
    at += 12 + length;
  }
  const raw = inflateSync(Buffer.concat(chunks));
  const channels = colourType === 6 ? 4 : 2;
  const stride = width * channels;
  const previous = Buffer.alloc(stride);
  const current = Buffer.alloc(stride);
  let transparent = 0;
  let offset = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[offset++];
    raw.copy(current, 0, offset, offset + stride);
    offset += stride;
    for (let i = 0; i < stride; i++) {
      const a = i >= channels ? current[i - channels] : 0;
      const b = previous[i];
      const c = i >= channels ? previous[i - channels] : 0;
      switch (filter) {
        case 1: current[i] = (current[i] + a) & 0xff; break;
        case 2: current[i] = (current[i] + b) & 0xff; break;
        case 3: current[i] = (current[i] + ((a + b) >> 1)) & 0xff; break;
        case 4: {
          const p = a + b - c;
          const pa = Math.abs(p - a);
          const pb = Math.abs(p - b);
          const pc = Math.abs(p - c);
          current[i] = (current[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 0xff;
          break;
        }
        default: break;
      }
    }
    for (let x = channels - 1; x < stride; x += channels) if (current[x] !== 0xff) transparent++;
    current.copy(previous);
  }
  return transparent;
}

// ── 9. The demo sample is present and precached ──────────────────────────────
// A tool that claims to work offline and whose only zero-friction entry point
// 404s when offline is not offline.
for (const sample of ['samples/draft-with-quotes.md', 'samples/sources.zip']) {
  if (!existsSync(join(DIST, sample))) fail(`dist/${sample} is missing`);
}
const sw = distFiles.find((f) => f.endsWith('sw.js'));
if (!sw) {
  fail('no service worker in dist/');
} else {
  const precacheText = distFiles
    .filter((f) => f.endsWith('.js'))
    .map((f) => readFileSync(f, 'utf8'))
    .join('\n');
  for (const sample of ['draft-with-quotes.md', 'sources.zip']) {
    if (!precacheText.includes(sample)) fail(`${sample} is not in the precache manifest`);
  }
  // The pdf.js worker is on the critical path for the primary input format. If
  // it is not precached the tool installs, opens offline, and then silently
  // cannot read a PDF.
  if (!precacheText.includes('pdf.worker')) fail('the pdf.js worker is not in the precache manifest');
}

// ── 10. The LEGACY pdf.js build shipped ──────────────────────────────────────
// The modern build evaluates `Iterator.prototype.join` at module top level and
// uses Map.prototype.getOrInsertComputed and Uint8Array.prototype.toHex. On an
// engine missing any of them the result is a blank page and zero extracted
// text — with no error a user would ever see. This is the gate that stops
// someone "optimising" 35 KB off the bundle and breaking every older device.
//
// The check is a byte comparison against the legacy file on disk, because the
// tempting textual discriminator does not work: `typeof Iterator.prototype.join`
// appears in BOTH builds — in the legacy one it sits inside a core-js feature
// detect, which is precisely what makes it safe. Comparing bytes cannot be
// fooled that way.
const workerAsset = distFiles.find((f) => /pdf\.worker[.\-].*\.m?js$/.test(f));
if (!workerAsset) {
  fail('no pdf.js worker asset in dist/');
} else {
  const legacy = join(ROOT, 'node_modules', 'pdfjs-dist', 'legacy', 'build', 'pdf.worker.min.mjs');
  if (!existsSync(legacy)) {
    fail('pdfjs-dist/legacy/build/pdf.worker.min.mjs is missing from node_modules');
  } else if (!readFileSync(workerAsset).equals(readFileSync(legacy))) {
    fail(
      `${workerAsset.slice(DIST.length + 1)} is not the LEGACY pdf.js worker. The modern build evaluates ` +
        'Iterator.prototype.join at module top level and uses Map.prototype.getOrInsertComputed and ' +
        'Uint8Array.prototype.toHex, so on an older engine it blanks with no error and extracts nothing. ' +
        'Import from pdfjs-dist/legacy/.',
    );
  }
}

// ── 11. SPDX headers on every first-party source file ────────────────────────
for (const file of srcFiles) {
  if (!['.ts', '.css'].includes(extname(file))) continue;
  const head = readFileSync(file, 'utf8').slice(0, 220);
  if (!head.includes('SPDX-License-Identifier: AGPL-3.0-or-later')) {
    fail(`${file.slice(ROOT.length + 1)} has no SPDX header`);
  }
}

if (failures.length > 0) {
  process.stderr.write(`\ngate: ${failures.length} failure${failures.length === 1 ? '' : 's'}\n`);
  for (const failure of failures) process.stderr.write(`  ✕ ${failure}\n`);
  process.exit(1);
}
process.stdout.write('gate: all checks passed\n');
