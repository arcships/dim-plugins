import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { buildInstallCommand, isAllowedSpdx, validateCatalog, validateEntry } from './validate.mjs';

function sampleEntry(overrides = {}) {
  return {
    name: 'sample-plugin',
    displayName: 'Sample Plugin',
    summary: 'Workspace-safe helper tools for Dim sessions.',
    license: 'MIT',
    upstream: {
      url: 'https://github.com/creator/sample-plugin',
      author: { name: 'creator', url: 'https://github.com/creator' },
    },
    source: {
      kind: 'fork',
      url: 'https://github.com/dim-community/sample-plugin.git',
      ref: 'v1.0.0-dim.1',
      commit: 'a'.repeat(40),
      format: 'native',
      multiHost: true,
    },
    maintainer: {
      kind: 'community',
      name: 'dim-community',
      url: 'https://github.com/dim-community/sample-plugin/issues',
    },
    surface: 'stable',
    kinds: ['code', 'skills'],
    clients: ['tui', 'web', 'desktop'],
    disclosure: {
      externalNetwork: false,
      requiresAccountOrPaid: false,
      outOfWorkspaceAccess: false,
      telemetry: 'none',
    },
    status: 'active',
    ...overrides,
  };
}

test('validates compliant entries and generates deterministic install commands', () => {
  const entry = sampleEntry();
  assert.deepEqual(validateEntry(entry, 'sample-plugin'), []);
  assert.equal(
    buildInstallCommand(entry),
    'dimcode plugin install https://github.com/dim-community/sample-plugin.git --ref v1.0.0-dim.1 --format native',
  );
  assert.equal(buildInstallCommand(sampleEntry({ status: 'disabled' })), null);
});

test('rejects raw 40-char SHA refs, experimental surfaces, disallowed licenses, and inconsistent retirement', () => {
  const badRef = validateEntry(
    sampleEntry({ source: { ...sampleEntry().source, ref: 'b'.repeat(40) } }),
    'sample-plugin',
  );
  assert.ok(badRef.some((e) => e.includes('raw 40-char commit SHA')));

  const exp = validateEntry(sampleEntry({ surface: 'experimental' }), 'sample-plugin');
  assert.ok(exp.some((e) => e.includes('"stable"')));

  assert.equal(isAllowedSpdx('Apache-2.0 WITH LLVM-exception'), true);
  assert.equal(isAllowedSpdx('SSPL-1.0'), false);
  assert.equal(isAllowedSpdx('UNLICENSED'), false);

  const missingRetire = validateEntry(sampleEntry({ status: 'deprecated' }), 'sample-plugin');
  assert.ok(missingRetire.some((e) => e.includes('requires a retirement object')));

  const forkSameUrl = validateEntry(
    sampleEntry({ source: { ...sampleEntry().source, url: 'https://github.com/creator/sample-plugin.git' } }),
    'sample-plugin',
  );
  assert.ok(forkSameUrl.some((e) => e.includes('identical to upstream.url')));
});

test('writes catalog.json and detects drift when edited out of sync', (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'dim-catalog-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(path.join(dir, 'plugins'), { recursive: true });
  writeFileSync(path.join(dir, 'plugins', 'sample-plugin.json'), JSON.stringify(sampleEntry(), null, 2) + '\n');

  assert.equal(validateCatalog(dir).ok, false);
  assert.equal(validateCatalog(dir, { writeCatalog: true }).ok, true);
  assert.equal(validateCatalog(dir).ok, true);

  writeFileSync(path.join(dir, 'catalog.json'), '{"version":1,"entries":[]}\n');
  const drifted = validateCatalog(dir);
  assert.equal(drifted.ok, false);
  assert.ok(drifted.errors.some((e) => e.includes('out of date')));
});
