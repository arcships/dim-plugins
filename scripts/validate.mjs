import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const NAME_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const SHA40_RE = /^[0-9a-f]{40}$/;
const SHA40_ANY_CASE_RE = /^[0-9a-f]{40}$/i;
const DATE_RE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const ALLOWED_KINDS = new Set(['skills', 'hooks', 'mcp', 'code', 'ui']);
const ALLOWED_CLIENTS = new Set(['tui', 'web', 'desktop']);
const ALLOWED_TELEMETRY = new Set(['none', 'opt-in', 'disclosed']);
const ALLOWED_STATUS = new Set(['active', 'deprecated', 'disabled']);
const ALLOWED_SOURCE_KIND = new Set(['upstream', 'fork']);
const ALLOWED_FORMAT = new Set(['native', 'compat']);
const ALLOWED_MAINTAINER_KIND = new Set(['upstream', 'dim', 'community']);
const ALLOWED_SPDX = new Set([
  '0BSD',
  'AGPL-3.0',
  'AGPL-3.0-only',
  'AGPL-3.0-or-later',
  'Apache-2.0',
  'Artistic-2.0',
  'BlueOak-1.0.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BSL-1.0',
  'CC0-1.0',
  'CDDL-1.0',
  'EPL-1.0',
  'EPL-2.0',
  'EUPL-1.2',
  'GPL-2.0',
  'GPL-2.0-only',
  'GPL-2.0-or-later',
  'GPL-3.0',
  'GPL-3.0-only',
  'GPL-3.0-or-later',
  'ISC',
  'LGPL-2.1',
  'LGPL-2.1-only',
  'LGPL-2.1-or-later',
  'LGPL-3.0',
  'LGPL-3.0-only',
  'LGPL-3.0-or-later',
  'MIT',
  'MIT-0',
  'MPL-2.0',
  'MS-PL',
  'NCSA',
  'PostgreSQL',
  'Python-2.0',
  'Unlicense',
  'WTFPL',
  'Zlib',
]);

function normalizeGitUrl(url) {
  return String(url).trim().replace(/\.git$/i, '').replace(/\/+$/, '').toLowerCase();
}

export function isAllowedSpdx(expr) {
  if (typeof expr !== 'string' || !expr.trim()) return false;
  const trimmed = expr.trim();
  const upper = trimmed.toUpperCase();
  if (upper === 'UNLICENSED' || upper === 'PROPRIETARY' || upper === 'NONE') return false;
  const withoutWith = trimmed.replace(/\s+WITH\s+([A-Za-z0-9][A-Za-z0-9.-]*)/gi, '');
  if (/\bWITH\b/i.test(withoutWith)) return false;
  const tokens = withoutWith
    .replace(/[()]/g, ' ')
    .split(/\s+(?:AND|OR)\s+/i)
    .map((t) => t.trim())
    .filter(Boolean);
  if (tokens.length === 0) return false;
  const isOr = /\s+OR\s+/i.test(withoutWith) && !/\s+AND\s+/i.test(withoutWith);
  const checks = tokens.map((t) => ALLOWED_SPDX.has(t.replace(/\+$/, '')));
  return isOr ? checks.some(Boolean) : checks.every(Boolean);
}

export function buildInstallCommand(entry) {
  if (entry.status === 'disabled') return null;
  const parts = ['dimcode', 'plugin', 'install', entry.source.url, '--ref', entry.source.ref];
  if (entry.source.format === 'compat') parts.push('--format', 'compat');
  else if (entry.source.multiHost === true) parts.push('--format', 'native');
  return parts.join(' ');
}

export function validateEntry(entry, filenameSlug) {
  const errors = [];
  const err = (msg) => errors.push(`${filenameSlug}: ${msg}`);

  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
    return [`${filenameSlug}: entry must be a JSON object`];
  }
  if (typeof entry.name !== 'string' || !NAME_RE.test(entry.name)) {
    err('invalid "name"');
  } else if (entry.name !== filenameSlug) {
    err(`"name" (${entry.name}) must match filename (${filenameSlug}.json)`);
  }
  if (typeof entry.displayName !== 'string' || entry.displayName.trim().length === 0 || entry.displayName.length > 80) {
    err('"displayName" must be 1..80 characters');
  }
  if (typeof entry.summary !== 'string' || entry.summary.trim().length < 10 || entry.summary.length > 240) {
    err('"summary" must be 10..240 characters');
  }
  if (!isAllowedSpdx(entry.license)) {
    err(`disallowed or invalid SPDX license: ${String(entry.license)}`);
  }
  if (entry.surface !== 'stable') {
    err(`"surface" must be "stable" for public catalog entries (got ${String(entry.surface)})`);
  }

  const upstream = entry.upstream;
  if (!upstream || typeof upstream !== 'object') {
    err('missing "upstream" object');
  } else {
    if (typeof upstream.url !== 'string' || !upstream.url.startsWith('https://')) {
      err('upstream.url must start with https://');
    }
    if (typeof upstream.author?.name !== 'string' || !upstream.author.name.trim()) {
      err('upstream.author.name must be non-empty');
    }
    if (typeof upstream.author?.url !== 'string' || !upstream.author.url.startsWith('https://')) {
      err('upstream.author.url must start with https://');
    }
  }

  const source = entry.source;
  if (!source || typeof source !== 'object') {
    err('missing "source" object');
  } else {
    if (!ALLOWED_SOURCE_KIND.has(source.kind)) err(`invalid source.kind: ${String(source.kind)}`);
    if (typeof source.url !== 'string' || !source.url.startsWith('https://')) {
      err('source.url must start with https://');
    }
    if (typeof source.ref !== 'string' || !source.ref.trim()) {
      err('source.ref must be a non-empty tag or branch name');
    } else if (SHA40_ANY_CASE_RE.test(source.ref.trim())) {
      err('source.ref must not be a raw 40-char commit SHA (Dim uses git clone --branch); pin an immutable tag');
    }
    if (typeof source.commit !== 'string' || !SHA40_RE.test(source.commit)) {
      err('source.commit must be a lowercase 40-char hex SHA');
    }
    if (!ALLOWED_FORMAT.has(source.format)) err(`invalid source.format: ${String(source.format)}`);
    if (source.upstreamPr !== undefined && (typeof source.upstreamPr !== 'string' || !source.upstreamPr.startsWith('https://'))) {
      err('source.upstreamPr must start with https://');
    }
    if (typeof upstream?.url === 'string' && typeof source.url === 'string') {
      const sameRepo = normalizeGitUrl(upstream.url) === normalizeGitUrl(source.url);
      if (source.kind === 'upstream' && !sameRepo) {
        err('source.kind is "upstream" but source.url does not match upstream.url');
      }
      if (source.kind === 'fork' && sameRepo) {
        err('source.kind is "fork" but source.url is identical to upstream.url');
      }
    }
  }

  const maintainer = entry.maintainer;
  if (!maintainer || typeof maintainer !== 'object') {
    err('missing "maintainer" object');
  } else {
    if (!ALLOWED_MAINTAINER_KIND.has(maintainer.kind)) err(`invalid maintainer.kind: ${String(maintainer.kind)}`);
    if (typeof maintainer.name !== 'string' || !maintainer.name.trim()) err('maintainer.name must be non-empty');
    if (typeof maintainer.url !== 'string' || !maintainer.url.startsWith('https://')) {
      err('maintainer.url must start with https://');
    }
  }

  if (!Array.isArray(entry.kinds) || entry.kinds.length === 0 || entry.kinds.some((k) => !ALLOWED_KINDS.has(k))) {
    err('kinds must be a non-empty subset of skills|hooks|mcp|code|ui');
  }
  if (!Array.isArray(entry.clients) || entry.clients.length === 0 || entry.clients.some((c) => !ALLOWED_CLIENTS.has(c))) {
    err('clients must be a non-empty subset of tui|web|desktop');
  }

  const disclosure = entry.disclosure;
  if (!disclosure || typeof disclosure !== 'object') {
    err('missing "disclosure" object');
  } else {
    for (const flag of ['externalNetwork', 'requiresAccountOrPaid', 'outOfWorkspaceAccess']) {
      if (typeof disclosure[flag] !== 'boolean') err(`disclosure.${flag} must be boolean`);
    }
    if (!ALLOWED_TELEMETRY.has(disclosure.telemetry)) {
      err(`disclosure.telemetry must be none|opt-in|disclosed (got ${String(disclosure.telemetry)})`);
    }
  }

  if (!ALLOWED_STATUS.has(entry.status)) {
    err(`status must be active|deprecated|disabled (got ${String(entry.status)})`);
  } else if (entry.status === 'active') {
    if (entry.retirement !== undefined && entry.retirement !== null) {
      err('active entries must not carry a retirement record');
    }
  } else {
    const r = entry.retirement;
    if (!r || typeof r !== 'object') {
      err(`status "${entry.status}" requires a retirement object { date, reason }`);
    } else {
      if (typeof r.date !== 'string' || !DATE_RE.test(r.date)) err('retirement.date must match YYYY-MM-DD');
      if (typeof r.reason !== 'string' || !r.reason.trim()) err('retirement.reason must be non-empty');
    }
  }

  return errors;
}

export function verifyRemoteEntry(entry) {
  const errors = [];
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0' };
  const upstreamProbe = spawnSync('git', ['ls-remote', '--exit-code', entry.upstream.url, 'HEAD'], {
    encoding: 'utf8',
    env,
    timeout: 30_000,
  });
  if (upstreamProbe.status !== 0) {
    errors.push(`${entry.name}: upstream repo unreachable (${entry.upstream.url})`);
  }

  const ref = entry.source.ref;
  const targets = [`refs/tags/${ref}`, `refs/tags/${ref}^{}`, `refs/heads/${ref}`];
  const sourceProbe = spawnSync('git', ['ls-remote', '--exit-code', entry.source.url, ...targets], {
    encoding: 'utf8',
    env,
    timeout: 30_000,
  });
  if (sourceProbe.status !== 0) {
    errors.push(`${entry.name}: source ref "${ref}" unreachable on ${entry.source.url}`);
    return errors;
  }
  const map = new Map();
  for (const line of sourceProbe.stdout.split('\n')) {
    const [sha, name] = line.trim().split(/\s+/);
    if (sha && name) map.set(name, sha.toLowerCase());
  }
  const resolved = map.get(`refs/tags/${ref}^{}`) ?? map.get(`refs/tags/${ref}`) ?? map.get(`refs/heads/${ref}`) ?? null;
  if (!resolved) {
    errors.push(`${entry.name}: remote did not resolve ref "${ref}"`);
  } else if (resolved !== entry.source.commit) {
    errors.push(`${entry.name}: ref "${ref}" resolved to ${resolved}, expected ${entry.source.commit}`);
  }
  return errors;
}

export function buildCatalogDocument(entries) {
  const sorted = [...entries].sort((a, b) => a.name.localeCompare(b.name));
  return {
    version: 1,
    entries: sorted.map((entry) => {
      const clean = { ...entry };
      delete clean.$schema;
      return {
        ...clean,
        installCommand: buildInstallCommand(entry),
      };
    }),
  };
}

export function validateCatalog(rootDir, { checkRemote = false, writeCatalog = false } = {}) {
  const pluginsDir = path.join(rootDir, 'plugins');
  const catalogPath = path.join(rootDir, 'catalog.json');
  const errors = [];
  const entries = [];

  if (!existsSync(pluginsDir)) {
    return { ok: false, entries: [], errors: ['plugins/ directory not found'] };
  }

  const files = readdirSync(pluginsDir)
    .filter((name) => name.endsWith('.json'))
    .sort();

  for (const file of files) {
    const slug = file.slice(0, -'.json'.length);
    const fullPath = path.join(pluginsDir, file);
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(fullPath, 'utf8'));
    } catch (error) {
      errors.push(`${slug}: invalid JSON (${error.message})`);
      continue;
    }
    const entryErrors = validateEntry(parsed, slug);
    errors.push(...entryErrors);
    if (entryErrors.length === 0) {
      entries.push(parsed);
      if (checkRemote) errors.push(...verifyRemoteEntry(parsed));
    }
  }

  const generated = JSON.stringify(buildCatalogDocument(entries), null, 2) + '\n';
  if (writeCatalog) {
    if (errors.length === 0) writeFileSync(catalogPath, generated);
  } else {
    if (!existsSync(catalogPath)) {
      errors.push('catalog.json is missing; run `node scripts/validate.mjs --write-catalog`');
    } else if (readFileSync(catalogPath, 'utf8') !== generated) {
      errors.push('catalog.json is out of date; run `node scripts/validate.mjs --write-catalog`');
    }
  }

  return { ok: errors.length === 0, entries, errors };
}

if (import.meta.main) {
  const args = new Set(process.argv.slice(2));
  const rootDir = path.resolve(import.meta.dirname, '..');
  const result = validateCatalog(rootDir, {
    checkRemote: args.has('--check-remote'),
    writeCatalog: args.has('--write-catalog'),
  });
  if (!result.ok) {
    for (const error of result.errors) console.error(`ERROR: ${error}`);
    process.exit(1);
  }
  console.log(`Catalog valid: ${result.entries.length} plugin entry(ies).`);
}
