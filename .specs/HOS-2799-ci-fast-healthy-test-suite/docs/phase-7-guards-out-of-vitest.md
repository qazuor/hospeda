# F7. Guards out of vitest

Parent: [spec.md](../spec.md) (HOS-2799). Linear phase issue: `HOS-<F7>`.
Hard dependency: F0. Soft dependency: F1 T-1.7, the Guards split. Follows spec section 6.4.

## Goal

Tests that only read source files and assert a rule (static guards) stop paying vitest's
per-file import and setup cost in the unit shards. Each one becomes one of:

- a fast `scripts/check-*.ts` guard;
- a test in a dedicated `static` vitest project with no setupFiles and the node
  environment.

Cheap, staged-scoped guards also run in pre-commit through one runner. `test:scripts` and
the bun suites run only when their inputs change.

## Rationale (estimates, E)

- **apps/api:** 77 pure static guard files, ~278 tests (report 03 D).
- **apps/web:** 545 files read source or data from disk without rendering; 277 of them are
  pure string scans (report 04 B). Each pays web's jsdom setup and lazy i18n bootstrap.
- **Packages:** ~28 scanners and the seed fixture checks (report 05 E).
- **admin:** the route-permission tests (report 04 C3) assert the same rule per route file.
- **Guards job:** `test:scripts` takes 98 s and runs on every PR, even when nothing under
  `scripts/` changed (measured, report 01).
- **Pre-commit:** the ilike scan greps the whole repo on every commit. It is not
  staged-scoped (verified, `.husky/pre-commit` step 1.5).

## Scope: files to touch

- New `scripts/precommit/run-staged-guards.ts`, `scripts/precommit/registry.ts` and their tests.
- `.husky/pre-commit`: replace step 1.5 with the runner.
- New `scripts/check-api-static-guards.ts`, `scripts/check-web-*.ts` (clusters),
  `scripts/check-package-scanners.ts` and `scripts/check-admin-route-permissions.ts`, each
  with a non-vacuity test under `scripts/__tests__/`.
- The deleted vitest guard files.
- `apps/web/vitest.config.ts` and `apps/api/vitest.config.ts`: a `static` project.
- `.github/workflows/ci.yml` and root `package.json`.

## Design

### T-7.1 Staged-file pre-commit runner

- **`registry.ts`** exports
  `readonly GuardEntry[] = [{ id, globs, run: ({ files }) => Promise<{ ok, messages }>, budgetMs }]`.
- **`run-staged-guards.ts`:**
  1. reads `git diff --cached --name-only --diff-filter=ACMR`;
  2. matches each entry's globs;
  3. runs the matching entries in-process (imported `run()`, never `spawn tsx`);
  4. prints per-guard timings and fails on any `ok: false`.
- **Budget.** When a guard exceeds `budgetMs` (≤ 2000), the runner prints a warning naming
  it. A test asserts every registered guard's `budgetMs` ≤ 2000.
- **Initial entries**, each staged-scoped:
  - unsafe-ilike (a port of `check-unsafe-ilike.sh` logic over the staged files only);
  - `check-vitest-worker-cap`;
  - `check-no-disabled-tests`;
  - `check-permissive-status-asserts` (if F4 has landed);
  - `check-one-test-location` (if F6 has landed).
- **CI still runs every guard repo-wide** in the Guards jobs. Pre-commit is a fast subset,
  never the gate.

### T-7.2 api static guards → one script

- **Inventory.** List the api tests that only `readFileSync`/`readdirSync`/`glob` source
  files and assert a pattern, with no `initApp`, no mocks and no imports from `src` beyond
  constants. Commit the list in this doc.
- **Port** them into `scripts/check-api-static-guards.ts`, one named rule each (~55 after
  merging rules that are the same). Each rule keeps its original header text and blind
  spots.
- **Non-vacuity tests**: one failing and one passing fixture per rule, table-driven.
- **Wiring:** its own Guards step and in `check:guards` (spec section 6.4 wiring rule).
  `check-ci-guard-wiring` (T-3.7) enforces it.

#### T-7.2 inventory (measured on `staging` at `df5f8f841d`)

**Method.** Of the 1,796 api unit test files (`apps/api/test` and `apps/api/src`, integration
and e2e excluded), 127 read files (`readFileSync`, `readdirSync`, `readFile`, `globSync`). 91
of them use no `initApp`, `vi.mock`, `vi.fn`, `vi.spyOn` or `.request(`. Each of the 91 was
read and classified by what it imports.

**Ported: 59 files into 58 rules** of `scripts/check-api-static-guards.ts` (rule modules under
`scripts/api-static-guards/`). They import only `node:*` and `vitest` (one also `glob`).
`venue-public-list-no-contact-info` and `experience-public-list-no-contact-info` were the same
rule for two verticals and are merged into `public-list-no-contact-info`. Each rule keeps its
original header and blind spots. The inline detector cases of the old files are in
`scripts/__tests__/check-api-static-guards.helpers.test.ts`. The 59 files are the rows of the
deletion ledger below.

**Left for T-7.6 (static, but a plain script would be lossy): 13.**

| File (`apps/api/test/…`) | Why it stays in vitest |
|---|---|
| `static-guards/image-size-patched.guard.test.ts` | Resolves the installed `image-size` through Node's module resolution (`createRequire`). The fixture overlay cannot model installed packages. |
| `static-guards/better-auth-expo-bundled.guard.test.ts` | Same: its last case resolves the installed plugin's entries and walks their chunks. |
| `guards/no-umami-write-credential.guard.test.ts` | Imports `ENV_REGISTRY` (`@repo/config`). |
| `lib/auth-email-layout-wiring.guard.test.ts` | Imports `AUTH_EMAIL_KEYS` from `src`. |
| `cron/entity-views-retention.guard.test.ts` | Imports `ENTITY_VIEWS_RETENTION_DAYS` (`@repo/service-core`). |
| `routes/video-gate-shape.guard.test.ts` | Imports `LISTING_SECTIONS` (`@repo/schemas`). |
| `routes/conversation-pending-message-leak.guard.test.ts` | Walks the runtime Zod schemas of `@repo/schemas`. |
| `utils/error-contract.guard.test.ts` | Imports `MAPPED_HTTP_STATUSES` from `src` and a test helper. |
| `routes/u1-gate-inventory.guard.test.ts` | TypeScript AST (`typescript`). |
| `scripts/scripts-tsx-load.test.ts` | TypeScript AST. |
| `scripts/tsx-jsx-coverage.guard.test.ts` | TypeScript AST. |
| `static-guards/integration-suite-coverage.guard.test.ts` | Imports the integration vitest config and suite module. |
| `scripts/ai-sweep-feature-coverage.guard.test.ts` | Imports the AI sweep generator and `@repo/schemas`. |

**Not static guards: 19.** They import and run product code (or a database), and read files
only as fixtures or as one half of a mixed test. T-7.6's split of mixed files decides whether
any has a static half worth moving: `cron/conversation-email-urls.test.ts`,
`cron/email-outbox-template-registry.guard.test.ts`, `cron/mp-cron-stagger.guard.test.ts`,
`integration/trial/trial-clock.test.ts` (database), `lib/auth-admin-access.test.ts`,
`lib/indexnow-visibility.test.ts`, `mcp/tools/activity-labels.registry.test.ts`,
`mcp/tools/required-permissions.registry.test.ts`, `routes/ai/protected/poi-allowlist.test.ts`,
`routes/email-unverified-staff-bypass.guard.test.ts`, `scripts/ai-sweep-contexts-parity.test.ts`,
`scripts/ai-sweep-tasks-parity.test.ts`, `services/listing-brochure-render.test.ts`,
`services/listing-brochure.test.ts`, `utils/provider-watch/provider-watch-measurement-id.test.ts`,
`utils/zod-i18n-flow.test.ts`, `whatsapp/agent/confirmation-resolver-cancel-and-ownership.test.ts`,
`whatsapp/channel/ogg-opus-duration.test.ts`, `whatsapp/copy-link-review.test.ts`.

Guard-named files that read no file at all (registry and prompt-key checks over runtime values,
for example `mcp/tool-names-registry.guard.test.ts`) are outside T-7.2's scope.

**Wiring.** `pnpm check:api-static-guards` is its own step at the end of `Guards (1/2)` and is
in `pnpm check:guards`. `Guards (1/2)` is the lighter job: 230 s against 315 s for
`Guards (2/2)` on staging run 49085199948. `check-ci-guard-wiring` is green.

**Fixtures.** Every rule has a passing fixture and a failing one in
`scripts/__tests__/check-api-static-guards.test.ts`. The passing fixture is the real tree. The
failing one is the real tree with one overlaid change. A failing fixture whose replacement no
longer applies fails the test. A fixture must also fail through the rule's predicate, not
through the rule crashing.

**Real-source mutations.** Each was reverted after the run. The script exited 1 and named the
rule for these seven: `listing-qr-sheet-no-entitlement-gate`, `entity-qr-purpose`,
`auth-handler-lockout-gate`, `ai-usage-chat-consumer`, `protected-get-write-permission`,
`coverage-step-coverage` and `payment-provider-traffic-class`.

**Fixture step.** The fixture tests read real api files, so Guards (1/2) runs them on every PR in their own step, outside the filtered `test:scripts`.

### T-7.3 web clusters

Port these clusters, each to one script:

- **cache contract:** session-blind pages, cache tags and `ssr-protected-cookie-forwarding`.
  The guard `apps/web/test/pages/cacheable-pages-are-session-blind.guard.test.ts` is
  referenced by CLAUDE.md. Update that reference in a separate docs commit if it moves.
- **retired surfaces:** retired routes or words.
- **css:** vanilla CSS rules, no Tailwind in web.
- **listing composition.**
- **i18n usage:** no hardcoded strings, key presence.

Tests that must keep TypeScript AST semantics may stay in the `static` vitest project
(T-7.6) instead of becoming scripts. Decide per cluster, with the measured time of each.

### T-7.4 package scanners and seed fixtures

Port the ~28 package scanners (report 05 E list; re-count) and the seed fixture
consistency checks. Some may already have script twins; check `scripts/check-*` first.
When a vitest test and a script assert the same rule, delete the test (justification d).

### T-7.5 admin route permissions

- **`check-admin-route-permissions.ts`** asserts that every `apps/admin/src/routes/**`
  route with a `beforeLoad` guard declares its permission per the admin convention.
- **Delete the per-route C3 tests.** Mutation: remove one route's permission and the
  script fails.

### T-7.6 `static` vitest project + triage of web page-source contracts

- **Add a project** named `static` to `apps/web` and `apps/api`: `environment: 'node'`,
  no setupFiles, `include: ['test/static-guards/**', 'test/**/*.guard.test.ts']`. It runs
  in the same turbo `test` task.
- **Move the remaining source-reading tests that need vitest** (AST, imports of
  constants) there.
- **Triage the A21 "halves"**: files that mix a render test and a source scan. Split each
  into a render part, which stays in the main project, and a static part.
- **Measure** web unit wall time before and after.

#### T-7.6 result

**Projects.** `apps/web` runs `unit-node`, `unit-dom` and `static`. `apps/api` runs `unit` and
`static`. `static` is `node`, with no setupFiles and no globalSetup. It inherits everything else,
including the `DurationSequencer`.

- **Where setup lives.** Inline projects inherit the root `test` block and concatenate its
  arrays (measured with a probe file). A root `setupFiles` therefore cannot be removed for one
  project. `setupFiles` and web's i18n `globalSetup` moved from the root into each main project.
- **One list, two projects.** Each app's `test/static-test-files.ts` declares three things:
  - the patterns `test/static-guards/**/*.test.ts` and `test/**/*.guard.test.ts`;
  - `STATIC_EXTRA_FILES`;
  - `STATIC_KEEP_IN_MAIN`.

  `resolveStaticTestFiles` (`vitest.shared.config.ts`) resolves them into one sorted list.
  `static` includes the list and the main project excludes it. Vitest's `exclude` cannot
  re-include a file, so this is the only way to keep a guard-named file in main. A stale entry
  throws when the config loads, and so does a path that vitest would read as a glob. Web DOM
  files (`test/dom-test-files.ts`) are never static.
- **Partition check.** `vitest list --filesOnly` lists the same files as with the static lists
  emptied (web 1,650, api 1,349), and no file appears twice. Web: static 226, unit-node 784,
  unit-dom 640. Api: static 31, unit 1,318.
- **Turbo and sharding.** Same `test` task and same package script, so the
  `VITEST_SHARD`/`--shard` split covers all the projects together. The duration sequencer keys
  files by path, not by project, so `test-durations/*.json` stay valid. A moved file keeps its
  measured weight until the next refresh. `vitest.shared.config.ts` is already a shared input
  of every test task, and `glob` (which it now imports) is a root dependency.

**Moved (no file renamed or relocated).**

| App | Files in `static` | How |
|---|---|---|
| api | 31 | 30 by pattern; the 13 T-7.2 left are all here. 12 match the patterns and `scripts/scripts-tsx-load.test.ts` is the one extra |
| web | 226 | 106 by pattern; 117 extras (they read a file and import a constant, a `src` helper, `@repo/*` or `typescript`, with no render and no mock); 3 split halves |

Every moved file passed in `static`: api 31 files and 1,024 tests, web 226 files.

**Kept in the main project.**

- `apps/api/test/services/email-preview/email-catalog-attribution.guard.test.ts`. Its
  non-vacuity case (`ioGuardsAreArmed()`) needs the global `@repo/db` mock of
  `test/setup.ts`.
- `apps/web/test/static-guards/feedback-lazy-css.test.ts`. It is in `dom-test-files.ts`.
- **Web source scans that import only `node:*` (263 files).** They pass in node but belong to
  T-7.3, which ports them to `scripts/check-web-*.ts`. Listing them now would make T-7.3 edit a
  263-entry list.

**Mixed halves.** A file counts as mixed when it reads a file and renders
(`@testing-library/react`, `render(`, `AstroContainer`). Web has 65 such files and api has none.

- **Split (3):** `ImageGallery.cls`, `pages/hos2667-visual-bugs` and
  `account/ui/nested-cards-hos2892`. Each source half became a sibling `*.guard.test.ts`. The
  cases are the same before and after: 21 → 16 + 5, 23 → 21 + 2 and 28 → 19 + 9. The
  `turbo-test-inputs.json` reader moved with the i18n scan of `hos2667`.
- **Not split (62).** A split does not lower wall time on its own. The render half still pays
  jsdom and the setup, and the new file adds one module import. The only gain is a separable
  static half for T-7.3. These three had whole `describe` blocks of source scans. The other 62
  interleave scans inside render `describe` blocks or are mostly render with one scan. They are
  listed for T-7.3 (paths under `apps/web/test/`): `components/AiSearchEntry.dock.test.tsx`, `components/Dialog.sheet.test.tsx`, `components/ImageGallery.network.test.tsx`, `components/ImageGalleryMobileTrack.test.tsx`, `components/accommodation/AiChatFab.test.tsx`, `components/accommodation/AiChatWidget.dock.test.tsx`, `components/accommodation/AiChatWidget.test.tsx`, `components/accommodation/DetailCompareButton.test.tsx`, `components/accommodation/WhatsNearbySection.test.ts`, `components/account/ConversationReply.noReload.test.tsx`, `components/account/ExpiredDeclinedSignupNotice.test.tsx`, `components/account/OwnerListingsByState.test.ts`, `components/account/PartnerMentionsSection.test.ts`, `components/account/PartnerTrafficSection.test.tsx`, `components/account/alliance-applications-section.test.tsx`, `components/account/favorites/CollectionDetailView.test.tsx`, `components/account/ui/Composer.test.tsx`, `components/account/ui/DataList.test.tsx`, `components/account/ui/ListingCard.test.tsx`, `components/account/ui/LockedState.test.tsx`, `components/account/ui/Repeater.test.tsx`, `components/account/ui/Section.test.tsx`, `components/account/ui/Skeleton.test.tsx`, `components/account/ui/account-kit-audit-fixes.test.tsx`, `components/analytics/EntityViewTracker.test.tsx`, `components/analytics/InternalEntryTracker.test.tsx`, `components/auth/AuthRequiredPopover.test.tsx`, `components/auth/OAuthConsent.client.test.tsx`, `components/billing/PlanCardCta.test.tsx`, `components/contributions/ContributionForm.test.tsx`, `components/gallery/GalleryCounter.test.tsx`, `components/gallery/gallery-tap-bridge.test.tsx`, `components/host/ImportFromUrl.test.tsx`, `components/host/editor/PhotoSection.limit.test.tsx`, `components/host/editor/RichTextEditor.placeholder-position.test.tsx`, `components/host/editor/amenity-catalog/AmenityCatalogBrowser.test.tsx`, `components/host/editor/editor-i18n-hos-2436.test.tsx`, `components/listing/ListingActions.publish.test.tsx`, `components/listing/ListingContactBar.test.tsx`, `components/listing/ListingContactCard.test.tsx`, `components/listing/ListingSectionTabs.test.tsx`, `components/maps/ListingMap.test.tsx`, `components/newsletter/NewsletterForm.authed-email.test.tsx`, `components/newsletter/ScheduleOptOuts.test.tsx`, `components/partner/PartnerClaim.client.test.tsx`, `components/sections/HeroImageRotator.test.tsx`, `components/shared/cards/ReviewCard.react.test.tsx`, `components/shared/compare/CompareBar.dock.test.tsx`, `components/shared/compare/CompareBar.test.tsx`, `components/shared/favorite/FavoriteButton.test.tsx`, `components/shared/filters/filter-types/StarsFilter.test.tsx`, `components/shared/navigation/UserMenu.test.tsx`, `components/shared/navigation/user-menu-viewport-fit.test.tsx`, `components/ui/PasswordField.test.tsx`, `components/ui/ToastViewport.test.tsx`, `components/umami-block-markers.test.tsx`, `components/venue/VenueMenuManager.locked-intro.test.tsx`, `components/venue/VenueMenuManager.test.tsx`, `components/venue/VenueWhatsAppButton.test.tsx`, `lib/auth-client.session-teardown.test.ts`, `lib/cookie-consent.session-recording-copy.test.tsx`, `pages/facet-popstate-coherence.test.tsx`.

**Local measurement.** Each file set ran twice, before (static lists emptied, so the files ran
in `unit-node` / `unit`) and after (`--project static`), with 3 workers. The table shows the
warm second run.

| File set | Before | After |
|---|---|---|
| web, 106 pattern files | 29.1 s (setup 30%) | 21.8 s |
| web, 117 extras | 69.1 s (setup 12%) | 59.5 s |
| api, 31 files | 31.5 s | 33.5 s (within noise: api setup only sets variables) |

**CI measurement (one run, inconclusive).** The method is the same as F8's: the vitest
`Duration` of each package, summed over the 5 unit shards. The runs are full misses without
coverage. The setup seconds are each shard's `Duration` × its `setup` share, summed.

| Run | web summed | web setup (est.) | api summed |
|---|---|---|---|
| staging push 49098022687 (this branch's base, `39bc3a62ab`) | 4845 s | 436 s | 5181 s |
| staging push 49099324843 (`d366f367f4`, next) | 4334 s | 375 s | 4476 s |
| this branch, `workflow_dispatch` 49100938654 (`f7f032e5bf`) | 4739 s | 351 s | 4723 s |

Two staging runs of nearly the same code differ by 511 s (web) and 705 s (api). The branch's
totals fall inside that range, so one run cannot show the drop. Shard 4/5 of the branch run
took 1274 s (web) and 1336 s (api), against 697–1085 s on the other shards, which points to a
slow runner. Web's setup share fell from 8–10% to 7–8% per shard. T-7.8 has to re-measure over
several runs before AC-F7-6 can be called met.

### T-7.7 Path-filtered `test:scripts` and bun suites

- **In the Guards job,** gate `pnpm test:scripts` and the bun test steps behind a
  `dorny/paths-filter` step (same mechanism as T-3.8 and F9).
- **Filter:** `scripts/**`, `package.json`, `pnpm-lock.yaml`, `.github/workflows/**`,
  `turbo.json`, `vitest*.ts`, and the paths the script tests read (audited the same way
  as T-1.4).
- **Always run them** on pushes to `staging`/`main` and on PRs to `main`.
- The `check-ci-guard-wiring` guard learns that a filtered step still counts as wired.

### T-7.8 Re-measure and close

Measure the Guards jobs and the unit shards, and complete the ledger.

## Acceptance criteria

- **AC-F7-1.** The pre-commit runner runs only guards whose globs match staged files. A
  commit staging one `.md` file runs zero guards. A commit staging one api test file runs
  the matching guards in ≤ 2 s total on the owner's machine (measured, posted).
- **AC-F7-2.** `.husky/pre-commit` no longer greps the whole repo for ilike. The staged
  port catches a raw `ilike(` in a staged file (mutation).
- **AC-F7-3.** Every ported rule has a failing fixture and a passing fixture.
  `check-ci-guard-wiring` is green, so every new script is its own CI step and is in
  `check:guards`.
- **AC-F7-4.** The deleted vitest guard files are in the ledger, with justification (d)
  naming the script and its CI step.
- **AC-F7-5.** On a PR that touches only `apps/web/src`, the Guards job skips
  `test:scripts` and the bun suites (log shows them skipped). On a push to `staging` they
  run.
- **AC-F7-6.** The web and api unit wall times (summed shards, full miss) fall. Record the
  numbers. The Guards jobs stay ≤ 300 s each (G-12).

## Risks and mitigations

- **R-F7-1. A ported guard loses a case the regex test caught.**
  - Mitigation: port the old test's fixtures as the script's fixtures before deleting it.
- **R-F7-2. The pre-commit runner slows commits.**
  - Mitigation: the budget assertion and staged scoping. CI remains the gate.
- **R-F7-3. The path filter skips `test:scripts` when a script reads a changed file
  elsewhere.**
  - Mitigation: an audited filter list, and full runs on push.

## Rollback

Restore the vitest files from git. Remove the runner step from `.husky/pre-commit` and
restore step 1.5.

## Local-resource impact

Positive. Cheaper unit runs (no jsdom for scans), and faster, staged-scoped commits.

## Staging-mergeability

Every port adds the script first, then deletes the tests in the same PR, with CI green.

## PR plan

1. `[HOS-<F7>] chore(precommit): one staged-file guard runner with a 2 s budget` (T-7.1)
2. `[HOS-<F7>] ci(guards): move api static guard tests to one script` (T-7.2)
3. `[HOS-<F7>] ci(guards): move web source-contract clusters to scripts` (T-7.3, one PR per cluster)
4. `[HOS-<F7>] ci(guards): move package scanners and seed fixture checks to scripts` (T-7.4)
5. `[HOS-<F7>] ci(guards): one admin route-permission guard` (T-7.5)
6. `[HOS-<F7>] test(web,api): add a static vitest project and split mixed files` (T-7.6)
7. `[HOS-<F7>] ci(guards): run script and bun suites only when their inputs change` (T-7.7)
8. `[HOS-<F7>] chore(test): close guards migration with measurements` (T-7.8). The last PR carries `Closes HOS-<F7>`.

## Tasks

| ID | Title | Est. | Deps |
|---|---|---|---|
| T-7.1 | Staged-file pre-commit runner + ilike port | M | T-0.7 |
| T-7.2 | api static guards → script | L | T-3.7 |
| T-7.3 | web clusters → scripts | L | T-3.7 |
| T-7.4 | package scanners + seed fixtures → scripts | M | T-3.7 |
| T-7.5 | admin route-permission guard | S | — |
| T-7.6 | `static` vitest project + mixed-file split | M | — |
| T-7.7 | path-filter `test:scripts` and bun | S | T-1.7 |
| T-7.8 | Re-measure + ledger | S | T-7.2 to T-7.7 |

### Verification (targeted only)

| Task | Command |
|---|---|
| T-7.1 | `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/precommit`; a scratch commit with one staged `.ts` file |
| T-7.2-7.5 | `pnpm check:<name>`; `pnpm exec vitest run --config scripts/vitest.config.ts __tests__/check-<name>.test.ts` |
| T-7.6 | `pnpm --filter hospeda-web exec vitest run --project static` |
| T-7.7 | one scratch PR touching only `apps/web/src` |

**Definition of done for every task:** its ACs are met and its ledger rows are filled.

## Measurements (fill during implementation)

| Metric | Before | After |
|---|---|---|
| web unit summed wall (full miss) | 4172 s | |
| api unit summed wall (full miss) | 3073 s | |
| api unit test files (T-7.2) | 1408 | 1349 |
| `check:api-static-guards` wall, local (T-7.2) | | 3.0 s (58 rules) |
| its tests in `test:scripts`, local (T-7.2) | | 5.7 s (81 tests, 2 files) |
| web static-project files, local, 3 workers (T-7.6) | 98.2 s (223 files) | 81.3 s |
| api static-project files, local, 3 workers (T-7.6) | 31.5 s (31 files) | 33.5 s |
| web / api unit summed wall, CI, one run (T-7.6) | 4334–4845 s / 4476–5181 s (two staging runs) | 4739 s / 4723 s (run 49100938654; inside the noise) |
| Guards jobs | | |
| Pre-commit wall (1 staged `.ts`) | | |

## Deletion ledger

| Deleted / merged (path > test) | Category | Justification | Mutation check | PR |
|---|---|---|---|---|
| `apps/api/test/cron/one-time-charge-no-clock.guard.test.ts` | api static guard | (d) rule `one-time-charge-no-clock` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/guards/ai-quota-month-argentina.guard.test.ts` | api static guard | (d) rule `ai-quota-month-argentina` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/guards/ai-usage-chat-consumer.guard.test.ts` | api static guard | (d) rule `ai-usage-chat-consumer` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/guards/payment-provider-traffic-class.guard.test.ts` | api static guard | (d) rule `payment-provider-traffic-class` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/lib/auth-cookie-prefix-wiring.guard.test.ts` | api static guard | (d) rule `auth-cookie-prefix-wiring` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/lib/auth-partner-claim-hook.test.ts` | api static guard | (d) rule `auth-partner-claim-hook` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/lib/auth-schema-validation.guard.test.ts` | api static guard | (d) rule `auth-schema-validation` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/lib/lead-intake-wiring.guard.test.ts` | api static guard | (d) rule `lead-intake-wiring` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/mcp/tools/promotion/list-promotions.vertical-agnostic.guard.test.ts` | api static guard | (d) rule `list-promotions-vertical-agnostic` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/admin-list-search-schema.guard.test.ts` | api static guard | (d) rule `admin-list-search-schema` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/ai/quota-enforcement.test.ts` | api static guard | (d) rule `ai-quota-enforcement` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/auth/handler.lockout-gate.guard.test.ts` | api static guard | (d) rule `auth-handler-lockout-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/routes/chargeback-detection-wiring.guard.test.ts` | api static guard | (d) rule `chargeback-detection-wiring` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/content-edit-gate-coverage.guard.test.ts` | api static guard | (d) rule `content-edit-gate-coverage` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/coverage-step-coverage.guard.test.ts` | api static guard | (d) rule `coverage-step-coverage` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/routes/email-unverified-declarations.guard.test.ts` | api static guard | (d) rule `email-unverified-declarations` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/faq-payload-schema.guard.test.ts` | api static guard | (d) rule `faq-payload-schema` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/host-trade/usage-endpoint-shape.guard.test.ts` | api static guard | (d) rule `host-trade-usage-endpoint-shape` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/isverified-badge-gate.guard.test.ts` | api static guard | (d) rule `isverified-badge-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/listing-admin-action-parity.guard.test.ts` | api static guard | (d) rule `listing-admin-action-parity` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/listing-content-call.guard.test.ts` | api static guard | (d) rule `listing-content-call` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/listing-moderation-permission.guard.test.ts` | api static guard | (d) rule `listing-moderation-permission` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/media/remove-media-deletes-asset.guard.test.ts` | api static guard | (d) rule `remove-media-deletes-asset` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/partners/partner-billing-setup-gate.guard.test.ts` | api static guard | (d) rule `partner-billing-setup-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/partners/partner-empty-presence-gate.guard.test.ts` | api static guard | (d) rule `partner-empty-presence-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/partners/partner-presence-moderation-gate.guard.test.ts` | api static guard | (d) rule `partner-presence-moderation-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/partners/partner-role-never-revoked.guard.test.ts` | api static guard | (d) rule `partner-role-never-revoked` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/partners/partner-stats-gates.guard.test.ts` | api static guard | (d) rule `partner-stats-gates` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/plan-change-route-requires-succession-wiring.guard.test.ts` | api static guard | (d) rule `plan-change-succession-wiring` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/protected-get-write-permission.guard.test.ts` | api static guard | (d) rule `protected-get-write-permission` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/routes/provider-watch-admin-gate.guard.test.ts` | api static guard | (d) rule `provider-watch-admin-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/public-read-floor-coverage.guard.test.ts` | api static guard | (d) rule `public-read-floor-coverage` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/public-review-overall-rating.guard.test.ts` | api static guard | (d) rule `public-review-overall-rating` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/public-review-readers.guard.test.ts` | api static guard | (d) rule `public-review-readers` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/rich-description-strip.guard.test.ts` | api static guard | (d) rule `rich-description-strip` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/routes/webhooks/mercadopago-ports-callers.test.ts` | api static guard | (d) rule `mercadopago-ports-callers` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/services/ai-context/venue-no-video.test.ts` | api static guard | (d) rule `ai-context-no-video` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/services/calendar-sync/revocation-port-registration.guard.test.ts` | api static guard | (d) rule `calendar-revocation-port-registration` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/services/email-preview/email-assets-registration.guard.test.ts` | api static guard | (d) rule `email-assets-registration` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/services/partner-application/partner-link-claim.static.test.ts` | api static guard | (d) rule `partner-link-claim-constant-time` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/cached-public-routes-guest-actor.guard.test.ts` | api static guard | (d) rule `cached-public-routes-guest-actor` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/experience-public-list-no-contact-info.guard.test.ts` | api static guard | (d) rule `public-list-no-contact-info` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/listing-qr-sheet-no-entitlement-gate.guard.test.ts` | api static guard | (d) rule `listing-qr-sheet-no-entitlement-gate` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/static-guards/no-cache-ttl-route-option.guard.test.ts` | api static guard | (d) rule `no-cache-ttl-route-option` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/protected-routes-resolve-session-actor.test.ts` | api static guard | (d) rule `protected-routes-resolve-session-actor` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/utm-only-through-helper.guard.test.ts` | api static guard | (d) rule `utm-only-through-helper` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/venue-public-list-no-contact-info.guard.test.ts` | api static guard | (d) rule `public-list-no-contact-info` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/static-guards/venue-public-reads-gate-menu-file.guard.test.ts` | api static guard | (d) rule `venue-public-reads-gate-menu-file` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/app-import-timeout.guard.test.ts` | api static guard | (d) rule `app-import-timeout` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/effective-set-coverage-invalidation.guard.test.ts` | api static guard | (d) rule `effective-set-coverage-invalidation` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/email-sender.guard.test.ts` | api static guard | (d) rule `email-sender-deployment-marker` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/entity-qr-purpose.guard.test.ts` | api static guard | (d) rule `entity-qr-purpose` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture + real-source mutation | T-7.2 |
| `apps/api/test/utils/existence-disclosure.guard.test.ts` | api static guard | (d) rule `existence-disclosure` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/listing-access/accommodation-import-access-ports.guard.test.ts` | api static guard | (d) rule `accommodation-import-access-ports` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/listing-faq-visibility.guard.test.ts` | api static guard | (d) rule `listing-faq-visibility` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/listing-featured/featured-sync-listener.guard.test.ts` | api static guard | (d) rule `featured-sync-listener` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/listing-publication/ports-completeness.test.ts` | api static guard | (d) rule `listing-publication-ports-completeness` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/utils/zod-barrel.guard.test.ts` | api static guard | (d) rule `zod-barrel` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/api/test/whatsapp/linking/link-service.static.test.ts` | api static guard | (d) rule `whatsapp-link-service-no-contact-info` of `scripts/check-api-static-guards.ts`, CI step "Check the apps/api static guards (HOS-2808)" in Guards (1/2) | failing fixture | T-7.2 |
| `apps/admin/test/billing-deadlines-route.guard.test.ts` > protects and renders the deadlines screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/billing-addon-catalog-route.guard.test.ts` > requires the existing permission and mounts the single screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/billing-plan-catalog-route.guard.test.ts` > requires maintenance permission and renders the feature screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/billing-settings-route.guard.test.ts` > requires billing settings view permission and renders the signup freeze card | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/billing-subscriptions-route.guard.test.ts` > protects the list route / protects the detail index route with the inspection permission | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/listing-fix-requests-route.guard.test.ts` > requires LISTING_MODERATE and renders the screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
| `apps/admin/test/partner-applications-route.guard.test.ts` > requires PARTNER_RESOLVE_APPLICATION and renders the screen | admin route permission (C3) | (d) `scripts/check-admin-route-permissions.ts` asserts the same permission and screen from `EXPECTED_ROUTES`, CI step `Check admin route permissions (HOS-2808)` in Guards (2/2). The file stays: its sidebar, breadcrumb and feature-isolation cases are not permission declarations | Removed `requireAdminPermission(context, PermissionEnum.X)` from `billing/deadlines.tsx`: the script exits 1; renamed a member in `billing/promo-codes.tsx`: exits 1 | T-7.5 |
