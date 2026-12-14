/**
 * @file check-web-listing-composition.ts
 * @description GUARD (HOS-2808 / HOS-2799 T-7.3): how the three apps/web listing detail
 * pages are composed, out of vitest: the action bar is always mounted, the shared header,
 * contact and location components draw their blocks, WhatsApp controls use the brand mark,
 * icons are never glyphs, and the accommodation pages read the catalog through its helper.
 *
 * Each rule used to be a vitest file under `apps/web/test` that read source files. The rule
 * modules under `scripts/web-source-contracts/` keep each original header, including what it
 * cannot see. Read a rule's header before trusting its green.
 *
 * What stays in vitest (the `static` project): `listing-detail-section-order` (imports the
 * `LISTING_DETAIL_SLOTS` constants) and the per-page listing contracts that are not one rule
 * (`listing-pagination`, `listing-landing-cta`, `listing-contact-channels-no-whatsapp`,
 * `accommodation-listing-forwards-availability`). The inventory is in
 * `.specs/HOS-2799-ci-fast-healthy-test-suite/docs/phase-7-guards-out-of-vitest.md`.
 *
 * A rule that throws is a violation, never a pass. Fixtures:
 * `scripts/__tests__/check-web-listing-composition.test.ts`.
 *
 * Exit codes: 0 = clean; 1 = a violation.
 */

import { invokedDirectly } from './lib/invoked-directly.js';
import type { TreeCache, TreeOverrides } from './package-scanners/core.js';
import { LISTING_RULES } from './web-source-contracts/rules-listing.js';
import {
    mainWebCluster,
    runWebCluster,
    type WebClusterRun,
    type WebContractRule
} from './web-source-contracts/runner.js';

/** Every listing-composition rule, in report order. */
export const WEB_LISTING_COMPOSITION_RULES: readonly WebContractRule[] = [...LISTING_RULES];

/**
 * Runs the listing-composition rules.
 *
 * @param args.root - Repository root; defaults to this repo
 * @param args.overrides - Overlay of replaced (string) or removed (`null`) files
 * @param args.rules - The rules to run; defaults to {@link WEB_LISTING_COMPOSITION_RULES}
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
        title: 'apps/web listing composition (HOS-2808 T-7.3)',
        rules: args.rules ?? WEB_LISTING_COMPOSITION_RULES,
        root: args.root,
        overrides: args.overrides,
        cache: args.cache
    });
}

if (invokedDirectly(import.meta.url)) mainWebCluster(() => run());
