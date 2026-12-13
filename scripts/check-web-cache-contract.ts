/**
 * @file check-web-cache-contract.ts
 * @description GUARD (HOS-2808 / HOS-2799 T-7.3): the apps/web cache contract, out of vitest.
 * Cacheable pages and server-rendered components are session-blind, the photo editor pages
 * read no cap on the server, the venue WhatsApp button stays session-blind, and a page's
 * cache class agrees with the cache tag it declares.
 *
 * Each rule used to be a vitest file under `apps/web/test` that read source files and
 * asserted a rule. The rule modules under `scripts/web-source-contracts/` keep each original
 * header, including what it cannot see. Read a rule's header before trusting its green.
 *
 * What stays in vitest (the `static` project): `ssr-protected-cookie-forwarding` (it parses
 * with the TypeScript AST) and the `cacheable-responses-*` / `deploy-purge-invariants`
 * family (they import a shared detector module and runtime constants). The inventory is in
 * `.specs/HOS-2799-ci-fast-healthy-test-suite/docs/phase-7-guards-out-of-vitest.md`.
 *
 * A rule that throws (a moved file, a directory that is gone) is a violation, never a pass.
 * `run({ overrides })` takes an overlay of replaced files; the fixtures are in
 * `scripts/__tests__/check-web-cache-contract.test.ts`.
 *
 * Exit codes: 0 = clean; 1 = a violation.
 */

import { invokedDirectly } from './lib/invoked-directly.js';
import type { TreeCache, TreeOverrides } from './package-scanners/core.js';
import { CACHE_RULES } from './web-source-contracts/rules-cache.js';
import { SESSION_BLIND_RULES } from './web-source-contracts/rules-cache-session.js';
import {
    mainWebCluster,
    runWebCluster,
    type WebClusterRun,
    type WebContractRule
} from './web-source-contracts/runner.js';

/** Every cache-contract rule, in report order. */
export const WEB_CACHE_CONTRACT_RULES: readonly WebContractRule[] = [
    ...SESSION_BLIND_RULES,
    ...CACHE_RULES
];

/**
 * Runs the cache-contract rules.
 *
 * @param args.root - Repository root; defaults to this repo
 * @param args.overrides - Overlay of replaced (string) or removed (`null`) files
 * @param args.rules - The rules to run; defaults to {@link WEB_CACHE_CONTRACT_RULES}
 * @param args.cache - Reads shared between runs (tests)
 * @returns The exit code, the report and one result per rule
 */
export function run(
    args: {
        readonly root?: string;
        readonly overrides?: TreeOverrides;
        readonly rules?: readonly WebContractRule[];
        readonly cache?: TreeCache;
    } = {}
): WebClusterRun {
    return runWebCluster({
        title: 'apps/web cache contract (HOS-2808 T-7.3)',
        rules: args.rules ?? WEB_CACHE_CONTRACT_RULES,
        root: args.root,
        overrides: args.overrides,
        cache: args.cache
    });
}

if (invokedDirectly(import.meta.url)) mainWebCluster(() => run());
