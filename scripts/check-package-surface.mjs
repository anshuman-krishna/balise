/**
 * holds the published packages to what their licence promises: an auditor can
 * read every line that produced a number. no dependency nobody looked at, no
 * network, no environment, no clock.
 */

import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

/** `schemas` is here because the other four depend on it. */
const PUBLISHED = ['schemas', 'measure-core', 'carbon-models', 'criteria-engine', 'rule-packs'];

/** every runtime dependency a published package may carry, and why. */
const ALLOWED_RUNTIME_DEPENDENCIES = {
  '@balise/schemas': 'published alongside, same licence',
  zod: 'the validation library the contracts are written in',
};

const REQUIRED_FILES = ['LICENSE', 'README.md', 'CHANGELOG.md'];
const REQUIRED_FIELDS = ['repository', 'homepage', 'bugs', 'files', 'publishConfig', 'description'];

const FORBIDDEN_IN_SOURCE = [
  { pattern: /\bfetch\s*\(/, reason: 'network access' },
  { pattern: /\bXMLHttpRequest\b/, reason: 'network access' },
  { pattern: /\bWebSocket\b/, reason: 'network access' },
  { pattern: /\bnavigator\.sendBeacon\b/, reason: 'telemetry' },
  { pattern: /\bprocess\.env\b/, reason: 'environment-dependent behaviour' },
  { pattern: /\bDate\.now\s*\(/, reason: 'a clock makes output irreproducible' },
  { pattern: /\bnew Date\s*\(\s*\)/, reason: 'a clock makes output irreproducible' },
  { pattern: /\bMath\.random\s*\(/, reason: 'randomness makes output irreproducible' },
];

/** static imports, re-exports, side-effect imports, dynamic imports and require. */
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)(['"])([^'"\n]+)\1/g;

const failures = [];
const fail = (pkg, message) => failures.push(`${pkg}: ${message}`);

function sourceFiles(dir) {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.[cm]?tsx?$/.test(entry.name))
    .map((entry) => join(entry.parentPath, entry.name));
}

/** `@scope/name/sub` and `name/sub` both belong to the package before the subpath. */
function packageOf(specifier) {
  return specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/');
}

function checkManifest(base, pkg) {
  if (pkg.private === true) fail(pkg.name, 'marked private but listed as published');
  if (pkg.license !== 'Apache-2.0') fail(pkg.name, `license is "${pkg.license}", expected Apache-2.0`);

  const present = readdirSync(base);
  for (const file of REQUIRED_FILES) {
    if (!present.includes(file)) fail(pkg.name, `${file} is missing`);
    else if (readFileSync(join(base, file), 'utf8').trim().length === 0) fail(pkg.name, `${file} is empty`);
    if (!(pkg.files ?? []).includes(file)) fail(pkg.name, `${file} is not in "files", so it would not be published`);
  }
  for (const field of REQUIRED_FIELDS) {
    if (pkg[field] === undefined) fail(pkg.name, `package.json has no ${field}`);
  }
  if (pkg.publishConfig?.exports?.['.']?.types === undefined) {
    fail(pkg.name, 'publishConfig does not point the published exports at built types');
  }
  if (pkg.scripts?.build === undefined) {
    fail(pkg.name, 'no build script, so nothing produces the files it promises to publish');
  }
  for (const dependency of Object.keys(pkg.dependencies ?? {})) {
    if (!(dependency in ALLOWED_RUNTIME_DEPENDENCIES)) {
      fail(pkg.name, `runtime dependency "${dependency}" is not on the allowlist in this script`);
    }
  }
}

function checkSource(file, pkg) {
  const text = readFileSync(file, 'utf8');
  const name = relative(ROOT, file).split(sep).join('/');

  for (const [, , specifier] of text.matchAll(IMPORT)) {
    if (specifier.startsWith('.')) continue;
    if (specifier.startsWith('node:')) {
      fail(pkg.name, `${name} imports ${specifier}; published packages run in a browser too`);
    } else if (!(packageOf(specifier) in (pkg.dependencies ?? {}))) {
      fail(pkg.name, `${name} imports "${specifier}", which is not a declared dependency`);
    }
  }
  for (const { pattern, reason } of FORBIDDEN_IN_SOURCE) {
    if (pattern.test(text)) fail(pkg.name, `${name} uses ${pattern.source} (${reason})`);
  }
}

const readManifest = (dir) => JSON.parse(readFileSync(join(ROOT, 'packages', dir, 'package.json'), 'utf8'));

let checked = 0;
for (const dir of PUBLISHED) {
  const base = join(ROOT, 'packages', dir);
  const pkg = readManifest(dir);
  checkManifest(base, pkg);
  for (const file of sourceFiles(join(base, 'src'))) {
    checkSource(file, pkg);
    checked += 1;
  }
}

// a new package must say it is private, or adding it here would put it on npm.
for (const dir of readdirSync(join(ROOT, 'packages'))) {
  if (PUBLISHED.includes(dir)) continue;
  const pkg = readManifest(dir);
  if (pkg.private !== true) fail(pkg.name, 'is not private and is not on the published list');
}

if (failures.length > 0) {
  console.error(`package surface check failed, ${failures.length} problem(s):\n`);
  for (const failure of failures) console.error(`  ${failure}`);
  process.exit(1);
}

console.log(`package surface check passed: ${PUBLISHED.length} published packages, ${checked} source files.`);
