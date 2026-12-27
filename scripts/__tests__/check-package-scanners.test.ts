/**
 * @fileoverview `check:package-scanners` (HOS-2808 T-7.4) over the real tree and over the
 * two directory failures every directory scan must report: the directory absent, and the
 * directory present but emptied. The one failing fixture per rule lives in
 * `check-package-scanners.mutations.test.ts`; the in-file detector cases ported from the
 * vitest originals live in `check-package-scanners.helpers.test.ts`.
 */
import { describe, expect, it } from 'vitest';
import { PACKAGE_SCANNER_RULES, run } from '../check-package-scanners.js';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';
import {
    emptied,
    type OverlayEdit,
    overlay,
    readReal,
    SHARED_CACHE
} from './helpers/package-scanners-overlay.js';

const SC = 'packages/service-core/src';
const SCT = 'packages/service-core/test';
const BILLING = `${SC}/services/billing`;
const DATA = 'packages/seed/src/data';
const LOCALES = 'packages/i18n/src/locales';

/** The rule with that id. */
function rule(id: string) {
    const found = PACKAGE_SCANNER_RULES.find((candidate) => candidate.id === id);
    if (found === undefined) throw new Error(`no rule ${id}`);
    return found;
}

/** The violations of one rule over an overlay. */
function violationsOf(id: string, edits: readonly OverlayEdit[]): readonly string[] {
    return (
        run({ rules: [rule(id)], overrides: overlay(edits), cache: SHARED_CACHE }).results[0]
            ?.violations ?? []
    );
}

/** rule id → the directory it scans (a directory whose absence or emptiness must fail it). */
const DIRECTORY_SCANS: readonly (readonly [string, string])[] = [
    ['test-files-do-not-import-tests', SCT],
    ['no-random-plan-version-rank', `${SCT}/integration`],
    ['no-static-i18n-import', SC],
    ['search-pagination-from-ctx', `${SC}/services`],
    ['degraded-is-forwarded', `${SC}/services`],
    ['publish-eligibility-canonical-predicate', SC],
    ['featured-media-single-implementation', SC],
    ['provider-cancel-sites', BILLING],
    ['activation-after-commit', BILLING],
    ['agreement-child-emits-no-fact', BILLING],
    ['summary-window-source', `${BILLING}/reconciliation/summary`],
    ['permanent-grant-rejections', `${BILLING}/grant`],
    ['last-swept-at-writer', 'packages/db/src'],
    ['model-table-name-registration', 'packages/db/src/models'],
    ['location-exception-events-append-only', 'apps/api/src'],
    ['listing-publication-single-writer', 'packages/verticals/src'],
    ['db-utils-barrel-stays-schema-free', 'packages/db/src/utils'],
    ['safe-external-url', 'packages/schemas/src'],
    ['array-query-param-enum', 'packages/schemas/src'],
    ['accommodation-nested-embed', 'packages/schemas/src/entities'],
    ['ai-core-isolation', 'packages/ai-core/src'],
    ['utm-only-through-helper', 'packages/notifications/src'],
    ['help-runtime-imports', 'packages/help/src'],
    ['locale-placeholder-markers', `${LOCALES}/es`],
    ['i18n-key-coverage', `${LOCALES}/es`],
    ['seed-tag-files', `${DATA}/tag`],
    ['seed-sponsorship', `${DATA}/sponsorshipLevel`],
    ['seed-destination-content-faqs', `${DATA}/destination`],
    ['seed-destination-coordinates', `${DATA}/destination`],
    ['seed-listing-fixtures-publication-status', `${DATA}/accommodation`],
    ['seed-example-user-slug-ascii', `${DATA}/user/example`],
    ['seed-no-phone-in-public-text', `${DATA}/venue/faqs`],
    ['seed-venue-night-catalog-items', `${DATA}/amenity`],
    ['seed-data-migrations-identity', 'packages/seed/src/data-migrations'],
    ['seed-poi-tourism-weights', `${DATA}/pointOfInterest`]
];

describe('check:package-scanners over the real tree', () => {
    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:package-scanners' }))(
        'passes, and prints one OK line per run',
        () => {
            const { exitCode, output, results } = run({ cache: SHARED_CACHE });
            const failing = results.filter((result) => result.violations.length > 0);
            expect(failing).toEqual([]);
            expect(exitCode).toBe(0);
            expect(output).toContain(`OK: ${PACKAGE_SCANNER_RULES.length} rule(s) passed.`);
        }
    );

    it('carries unique ids, and every origin is a package test path', () => {
        const ids = PACKAGE_SCANNER_RULES.map((candidate) => candidate.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const { origin } of PACKAGE_SCANNER_RULES)
            expect(origin).toMatch(/^packages\/[^/]+\/(test|src\/__tests__)\//);
    });

    it('reports a rule that throws as a violation, never as a pass', () => {
        const thrower = {
            id: 'thrower',
            origin: 'packages/x/test/x.test.ts',
            check: () => {
                throw new Error('boom');
            }
        };
        const { exitCode, output } = run({ rules: [thrower], cache: SHARED_CACHE });
        expect(exitCode).toBe(1);
        expect(output).toContain('the rule threw: boom');
    });
});

describe.each(DIRECTORY_SCANS)('%s over %s', (id, dir) => {
    it('fails when the directory is absent', () => {
        expect(violationsOf(id, [{ path: dir, remove: true }]).length).toBeGreaterThan(0);
    });

    it('fails when the directory is emptied', () => {
        expect(violationsOf(id, emptied(dir)).length).toBeGreaterThan(0);
    });
});

describe('optional directories', () => {
    it('no-phone stays green when the experience FAQ directories are absent', () => {
        expect(
            violationsOf('seed-no-phone-in-public-text', [
                { path: `${DATA}/experiences/faqs`, remove: true },
                { path: `${DATA}/experience/faqs`, remove: true }
            ])
        ).toEqual([]);
    });

    it('sweep-single skips a workspace without a scripts directory', () => {
        expect(
            violationsOf('sweep-single-mode-test-only', [
                { path: 'packages/payments/scripts', remove: true }
            ])
        ).toEqual([]);
    });
});

describe('branches with no fixture of their own', () => {
    it('listing-faq-intro-copy fails when a fourth locale ships listing.json', () => {
        const violations = violationsOf('listing-faq-intro-copy', [
            { path: `${LOCALES}/fr/listing.json`, add: readReal(`${LOCALES}/es/listing.json`) }
        ]);
        expect(violations).toContain(
            'locales with listing.json are [en, es, fr, pt], expected [en, es, pt]'
        );
    });

    it('help-runtime-imports fails on a generator module two hops from the entry', () => {
        const help = 'packages/help/src';
        const violations = violationsOf('help-runtime-imports', [
            {
                path: `${help}/index.ts`,
                from: "export * from './anchors';",
                to: "export * from './zz-hop-a';\nexport * from './anchors';"
            },
            { path: `${help}/zz-hop-a.ts`, add: "import './zz-hop-b';\n" },
            { path: `${help}/zz-hop-b.ts`, add: "export { x } from './generator/cli';\n" }
        ]);
        expect(violations).toContain(
            `${help}/generator/cli.ts: generator module reached from the runtime`
        );
    });

    it('contract-testing-never-in-production fails when the entry reaches src/testing/', () => {
        const pkg = 'packages/billing-verticals-contract/src';
        const violations = violationsOf('contract-testing-never-in-production', [
            {
                path: `${pkg}/index.ts`,
                from: "export type { Clock } from './clock';",
                to: "export type { Clock } from './clock';\nexport * from './testing/index';"
            }
        ]);
        expect(violations).toContain(`${pkg}/testing/index.ts: reached from src/index.ts`);
    });

    it('activation-after-commit fails when the post-commit call is only in a comment', () => {
        const file = `${BILLING}/subscription/activate-subscription.service.ts`;
        const violations = violationsOf('activation-after-commit', [
            {
                path: file,
                from: 'await afterSubscriptionActivated(',
                to: '// await afterSubscriptionActivated('
            }
        ]);
        expect(violations).toContain(`${file}: activates without afterSubscriptionActivated`);
    });

    it('activation-after-commit fails when an agreement activation drops its after-commit', () => {
        const file = `${BILLING}/agreement/activate-agreement-payer.ts`;
        const violations = violationsOf('activation-after-commit', [
            {
                path: file,
                from: 'afterCommit: () => afterAgreementActivated(',
                to: 'afterCommit: () => skipped('
            }
        ]);
        expect(violations).toEqual([`${file}: afterCommit is not afterAgreementActivated`]);
    });

    it('activation-after-commit fails when a caller never runs the agreement after-commit', () => {
        const file = `${BILLING}/notice/complement-authorized.ts`;
        const violations = violationsOf('activation-after-commit', [
            {
                path: file,
                from: 'await activatePendingWithSignupNotice(',
                to: 'await activateAgreementPayer(input, ports);\n await activatePendingWithSignupNotice('
            }
        ]);
        expect(violations).toEqual([`${file}: activates an agreement without running afterCommit`]);
    });
});

describe('agreement-child-emits-no-fact catches each bypass', () => {
    const planted = (name: string, content: string): OverlayEdit => ({
        path: `${BILLING}/${name}.ts`,
        add: content
    });

    it('a second emitter without a skip in a file that already skips', () => {
        const violations = violationsOf('agreement-child-emits-no-fact', [
            planted(
                'zz-second-emitter',
                [
                    'import { isAgreementChild } from "./agreement-facts";',
                    'function guarded(row) { if (!isAgreementChild(row)) emitBillingFact({ sink: {}, fact: {} }); }',
                    'function unguarded() { emitBillingFact({ sink: {}, fact: {} }); }'
                ].join('\n')
            )
        ]);
        expect(violations).toContain(
            `${BILLING}/zz-second-emitter.ts:3: emits a billing fact without an agreement-child skip`
        );
    });

    it('an import alias of emitBillingFact', () => {
        const violations = violationsOf('agreement-child-emits-no-fact', [
            planted(
                'zz-alias',
                [
                    'import { emitBillingFact as sendFact } from "./billing-fact-sink";',
                    'sendFact({ sink: {}, fact: {} });'
                ].join('\n')
            )
        ]);
        expect(violations).toContain(
            `${BILLING}/zz-alias.ts:2: emits a billing fact without an agreement-child skip`
        );
    });

    it('a direct sink emit through billingFacts?.emit', () => {
        const violations = violationsOf('agreement-child-emits-no-fact', [
            planted(
                'zz-sink-emit',
                [
                    'type Sink = { emit(fact: unknown): void };',
                    'const ports: { billingFacts?: Sink } = {};',
                    'ports.billingFacts?.emit({ kind: "RECOVERED" });'
                ].join('\n')
            )
        ]);
        expect(violations).toContain(
            `${BILLING}/zz-sink-emit.ts:3: emits a billing fact without an agreement-child skip`
        );
    });

    it('an isAgreementChild call whose result is ignored', () => {
        const violations = violationsOf('agreement-child-emits-no-fact', [
            planted(
                'zz-ignored-skip',
                [
                    'const row = {} as { paymentMethod: string };',
                    'isAgreementChild(row);',
                    'emitBillingFact({ sink: {}, fact: {} });'
                ].join('\n')
            )
        ]);
        expect(violations).toContain(
            `${BILLING}/zz-ignored-skip.ts:3: emits a billing fact without an agreement-child skip`
        );
    });
});
