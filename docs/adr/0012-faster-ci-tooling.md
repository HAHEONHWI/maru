# 0012. Faster CI tooling (bun check, oxlint, timed Vitest shards)

- Status: accepted; decision 3 (timed shards) retired
- Date: 2026-11-17
- Related: ADR [0003](0003-desktop-toolchain.md), issue #162, PR parallel jobs #155 / #158

## Context

CI already runs lint, typecheck, test, and build in parallel (~1m33s wall). The slow parts are the checks themselves. Contributors must still run `npm run typecheck`, `npm run lint`, and `npm test` after `npm ci` with no extra global tools.

## Decision

1. **Typecheck:** `bun check` via the `bun` npm package (Bun 1.4.4+). It reads the same `tsconfig*.json` files and reports the same `TSxxxx` diagnostics as `tsc --noEmit` for the cases we verified. `typescript` stays for emit (`tsc -p tsconfig.build.json`, electron-vite).
2. **Lint:** Oxlint (with `oxlint-tsgolint` for type-aware rules in packages that used `strictTypeChecked`). Categories `correctness`, `suspicious`, and `perf` are errors. Prettier stays for desktop formatting (`prettier --check`). ESLint packages and configs are removed; unsupported ESLint rules are listed below.
3. **Tests:** Root Vitest workspace with `vitest-shard-balancer` (`DurationSequencer` + `TimingsReporter`). Timings live in `.vitest-timings.json` (committed seed + Actions cache refresh on `main` / `v*` pushes via blob reports + `--merge-reports`). **Both PRs and pushes use three duration-balanced shards** with no serial `test-plan` job — shards restore timings from cache (or the committed seed) in parallel. Pull requests add `vitest --changed` against the merge base (a config-wide PR can still select nearly the whole suite — then sharding still caps wall time). Pushes to `main` / tags run the full suite in those shards and refresh timings via `test-merge`.
   **Retired.** Sharding stopped when CI moved to the self-hosted Mac runners (2c44ca1). One runner runs `vitest --changed` on PRs and the full suite on `main` and tags. `vitest-shard-balancer`, `.vitest-timings.json`, the `test:ci:*` scripts, and the shard and blob modes of `scripts/ci-test.mjs` were removed afterwards.
4. **CI install cost:** `.github/actions/setup-npm` restores `node_modules` from Actions cache keyed on `package-lock.json` (Bun’s npm package lives there — no separate Bun install). Self-hosted runners skip that cache and the npm cache and run `npm ci` from their local `~/.npm`: downloading the caches took longer than the install. Lint caches shellcheck + actionlint binaries under `~/.local/bin`.

## bun check vs `tsc` gaps

Verified locally: a deliberate `string` assigned to `number` produced identical `TS2322` from `tsc` and `bun check` in `packages/memory-import`.

Known / accepted gaps to watch:

- `bun check` is a parallel type checker; path/project-reference edge cases may differ from `tsc -b` in rare setups. Maru typechecks per tsconfig with `bun check -p`, not solution-style `-b`.
- Emit and declaration emit stay on `tsc` / electron-vite. Do not use `bun check` for build output.
- If Bun is absent from `node_modules` (broken install), typecheck fails clearly; contributors do not need a global Bun install.

## Oxlint rule notes (no silent weakening)

Migrated from prior ESLint flat configs with `@oxlint/migrate --type-aware --with-nursery`.

**Unsupported by oxlint (documented, not reimplemented):**

- `no-dupe-args`, `no-octal` — superseded by strict mode.
- `react-hooks/config`, `react-hooks/gating` — Oxlint React Compiler options not configurable yet.

**Categories left off (do not fit without a large style rewrite; tracked for follow-up):**

- `pedantic`, `style`, `restriction`, `nursery` as bulk categories. Enabling `-D all` produced hundreds of hits (`sort-keys`, `id-length`, `prefer-readonly-parameter-types`, etc.) unrelated to the previous typescript-eslint `strict` / `strictTypeChecked` surface.

**Individual rules turned off after enabling `correctness` / `suspicious` / `perf` (would be new failures vs prior ESLint; cleanup later):**

| Rule | Why off |
| --- | --- |
| `no-await-in-loop` | Sequential IO and test setup are intentional. |
| `typescript/no-unsafe-type-assertion` | Stricter than prior typescript-eslint results on this tree. |
| `typescript/consistent-return` | Switch / undefined return style churn. |
| `unicorn/no-array-sort`, `unicorn/no-array-reverse` | In-place mutate is common; prefer `toSorted`/`toReversed` in a follow-up. |
| `unicorn/consistent-function-scoping` | Local helpers preferred for readability. |
| `unicorn/no-useless-spread`, `unicorn/require-module-specifiers` | Noise vs current style. |
| `no-underscore-dangle`, `no-shadow`, `no-unneeded-ternary` | Electron / test conventions. |
| `jsx-a11y/prefer-tag-over-role` | Intentional roles on non-semantic wrappers. |
| `jsx-a11y/control-has-associated-label` | Was off in jsx-a11y recommended; oxlint rejects `includeRoles`. |
| `react/react-in-jsx-scope` | Automatic JSX runtime. |
| `react/no-array-index-key`, `react/jsx-no-constructed-context-values`, `react/no-unstable-nested-components`, `react/exhaustive-effect-dependencies`, `react/no-object-type-as-default-prop` | New vs prior react-hooks/recommended surface. |

`react/only-export-components` stays a **warning** (same as previous `react-refresh/only-export-components`).

## Consequences

- Root `devDependencies` include `bun`, `oxlint`, `oxlint-tsgolint`, `vitest`, `vite` (`vitest-shard-balancer` was removed with sharding).
- ADR 0003’s “ESLint 9 + typescript-eslint” quality-tools line is superseded for lint; TypeScript 6.0.x remains for emit and editor emit paths.
- CI keeps parallel `lint` / `typecheck` / `test` / `build` jobs and the aggregate `check` job from #155.
- First CI run after a lockfile change pays a cold `node_modules` cache; later PRs reuse it. Typical app-only PRs stay well under the pre-change ~93s wall; lockfile-wide PRs rely on sharding + cache rather than `--changed` alone.
