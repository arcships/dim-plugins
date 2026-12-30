# Dim Plugin Catalog

Official metadata index for third-party and community-adapted [Dim](https://github.com/arcships/dim) (`dimcode`) plugins.

This repository stores **index metadata only**—never third-party plugin source code. Each listed plugin lives either in its original creator's upstream repository (`source.kind: "upstream"`) or in a clearly attributed maintained fork (`source.kind: "fork"`).

Governance rules live in [Dim Plugin Ecosystem and Maintenance Rules](https://github.com/arcships/dim/blob/main/docs/rules/plugin-ecosystem.md).

## Installing a Listed Plugin

Each entry in [`catalog.json`](catalog.json) provides a verified `installCommand` pinned to an immutable Git tag (Dim installs Git plugins via `git clone --branch <ref>`, so catalog entries pin tags and verify the resolved 40-char commit SHA in CI):

```sh
dimcode plugin install <source.url> --ref <source.ref> [--format native]
```

## Repository Structure

```text
plugins/<name>.json         One entry per plugin (matches dim-plugin.json "name")
schema/entry.schema.json    JSON Schema (draft 2020-12) for plugin entries
catalog.json                Generated aggregate index (do not edit by hand)
scripts/validate.mjs        Zero-dependency entry validator, remote ref verifier & index builder
```

## Submitting or Updating an Entry

1. Ensure the target plugin passes `dimcode plugin check` and Dim's static port checks (`scripts/check-plugin-port.mjs` in `arcships/dim`), uses only `Stable` extension surfaces, and carries an explicit OSI open-source license permitting modification and redistribution.
2. Add or edit `plugins/<name>.json` following [`schema/entry.schema.json`](schema/entry.schema.json).
3. Regenerate [`catalog.json`](catalog.json) and validate locally:

```sh
node scripts/validate.mjs --write-catalog
node scripts/validate.mjs --check-remote
node --test scripts/*.test.mjs
```

4. Open a pull request. CI verifies every entry's schema, SPDX license, non-SHA tag `ref`, `catalog.json` sync, and remote `git ls-remote` commit match.

## Creator Claim, Community Adoption & Retirement

- **Creator Claim:** Original creators hold permanent authorship (`upstream.author`) and can claim their catalog entry at any time using the **Creator Claim** issue template to switch `source` directly to their upstream repository.
- **Community Adoption:** Vetted maintainers may adopt an inactive or fork-maintained plugin using the **Community Adoption** issue template while preserving original author attribution.
- **Three-Stage Retirement:** Entries retire predictably through `deprecated` -> `disabled` -> removal (see the **Plugin Retirement** issue template).
