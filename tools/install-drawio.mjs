#!/usr/bin/env node
// Postinstall hook: vendor the draw.io static webapp into public/drawio/ so
// the embedded iframe loads from same-origin (no roundtrip to
// embed.diagrams.net at runtime). The bytes never enter git — public/drawio/
// is gitignored. Re-run is idempotent via the .installed-version stamp.

import { execSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';

const DRAWIO_VERSION = '30.0.1';
const ARCHIVE_URL = `https://github.com/jgraph/drawio/archive/refs/tags/v${DRAWIO_VERSION}.tar.gz`;
const DEST = join(process.cwd(), 'public', 'drawio');
const STAMP = join(DEST, '.installed-version');
const TMP = `/tmp/thousand-words-drawio-${DRAWIO_VERSION}.tar.gz`;

if (existsSync(STAMP)) {
  const installed = readFileSync(STAMP, 'utf8').trim();
  if (installed === DRAWIO_VERSION) {
    console.log(`drawio v${DRAWIO_VERSION} already installed at ${DEST}`);
    process.exit(0);
  }
  console.log(
    `drawio version drift (have ${installed}, want ${DRAWIO_VERSION}); reinstalling`,
  );
  rmSync(DEST, { recursive: true, force: true });
}

console.log(`Downloading drawio v${DRAWIO_VERSION}...`);
mkdirSync(DEST, { recursive: true });
execSync(`curl -fsSL -o "${TMP}" "${ARCHIVE_URL}"`, { stdio: 'inherit' });

console.log('Extracting webapp/ ...');
// Tarball entries look like `drawio-30.0.1/src/main/webapp/index.html`.
// Strip 4 path components so files land directly under public/drawio/.
execSync(
  `tar -xzf "${TMP}" --strip-components=4 -C "${DEST}" "drawio-${DRAWIO_VERSION}/src/main/webapp/"`,
  { stdio: 'inherit' },
);

writeFileSync(STAMP, `${DRAWIO_VERSION}\n`);
rmSync(TMP, { force: true });
console.log(`Installed drawio v${DRAWIO_VERSION} to ${DEST}`);
