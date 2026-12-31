/**
 * @file static-test-files.ts
 * @description The test files of this app's `static` vitest project (HOS-2799 T-7.6).
 *
 * The `static` project runs tests that read source files and assert a rule, in `node`,
 * and skip `test/setup.ts` (env bootstrap, global mocks, hooks). Their only setup file
 * is the Mercado Pago network block (`test/helpers/block-mercadopago.setup.ts`).
 *
 * `vitest.config.ts` resolves the exact file list with `resolveStaticTestFiles`
 * (`vitest.shared.config.ts`). The `unit` project excludes that list, so a file runs in
 * exactly one project.
 *
 * A NEW file matching {@link STATIC_TEST_PATTERNS} lands in `static` by default. If it
 * needs the setup (the test env variables, a global mock, `initApp`), it fails there; add
 * it to {@link STATIC_KEEP_IN_MAIN} with the reason.
 *
 * Paths are relative to the app root. A stale entry in either list throws when the
 * config loads.
 */

/** Globs whose matches run in the `static` project. */
export const STATIC_TEST_PATTERNS: readonly string[] = [
    'test/static-guards/**/*.test.ts',
    'test/**/*.guard.test.ts'
];

/**
 * Source-reading tests outside {@link STATIC_TEST_PATTERNS} that run in `static`.
 * HOS-2808 T-7.2 left them in vitest because a plain script would be lossy.
 */
export const STATIC_EXTRA_FILES: readonly string[] = [
    // TypeScript AST over every `scripts/*.tsx` template.
    'test/scripts/scripts-tsx-load.test.ts'
];

/** Files matched by {@link STATIC_TEST_PATTERNS} that need the `unit` project's setup. */
export const STATIC_KEEP_IN_MAIN: readonly string[] = [
    // Renders the whole email catalog; its non-vacuity case (`ioGuardsAreArmed()`) needs
    // the global `@repo/db` mock that `test/setup.ts` installs, so without it it fails.
    'test/services/email-preview/email-catalog-attribution.guard.test.ts'
];
