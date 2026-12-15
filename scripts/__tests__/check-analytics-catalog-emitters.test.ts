import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { run } from '../check-analytics-catalog-emitters.js';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const trees: string[] = [];
function tree(options: {
    emitter?: boolean;
    allowlist?: string;
    retiredSrc?: boolean;
    retiredCatalog?: boolean;
    missingDoc?: boolean;
    producer?: 'service' | 'adapter-only' | 'extract-only' | 'none';
}): string {
    const root = mkdtempSync(join(tmpdir(), 'analytics-emitter-'));
    trees.push(root);
    execFileSync('git', ['init', '-q'], { cwd: root });
    mkdirSync(join(root, 'packages/analytics/src'), { recursive: true });
    mkdirSync(join(root, 'apps/api/src'), { recursive: true });
    mkdirSync(join(root, 'docs/analytics'), { recursive: true });
    mkdirSync(join(root, 'scripts'), { recursive: true });
    const facts = join(root, 'packages/service-core/src/services/billing/facts');
    mkdirSync(facts, { recursive: true });
    mkdirSync(join(root, 'apps/api/src/utils/analytics'), { recursive: true });
    writeFileSync(join(facts, 'billing-fact-sink.ts'), 'export type BillingFact = never;\n');
    writeFileSync(
        join(facts, 'addon-fact.ts'),
        "export type AddonFact = { readonly kind: 'ADDON_ACTIVATED' };\n"
    );
    const producer = "export const fact = { kind: 'ADDON_ACTIVATED' };\n";
    if ((options.producer ?? 'service') === 'service')
        writeFileSync(join(facts, '../addon-producer.ts'), producer);
    if (options.producer === 'extract-only')
        writeFileSync(
            join(facts, '../addon-types.ts'),
            "import type { AddonFact } from './facts/addon-fact';\nexport type Activated = Extract<AddonFact, { readonly kind: 'ADDON_ACTIVATED' }>;\n"
        );
    if (options.producer === 'adapter-only')
        writeFileSync(
            join(root, 'apps/api/src/utils/analytics/analytics-facts-addon.ts'),
            producer
        );
    writeFileSync(
        join(root, 'packages/analytics/src/catalog.ts'),
        `export const AnalyticsEvents = {\n    billingGraceEntered: 'billing_grace_entered'${options.missingDoc ? ",\n    trialStarted: 'trial_started'" : ''}\n};\n${options.retiredCatalog ? "export const retiredProbe = 'subscription_created';\n" : ''}`
    );
    writeFileSync(
        join(root, 'apps/api/src/emitter.ts'),
        options.emitter === false
            ? 'export const value = 1;'
            : "import { AnalyticsEvents } from '@repo/analytics';\nvoid AnalyticsEvents.billingGraceEntered;\n"
    );
    const tick = String.fromCharCode(96);
    writeFileSync(
        join(root, 'docs/analytics/event-catalog.md'),
        `| ${tick}billing_grace_entered${tick} | row |\n`
    );
    writeFileSync(
        join(root, 'scripts/analytics-emitter-allowlist.json'),
        options.allowlist ?? '[]'
    );
    return root;
}
afterEach(() => {
    for (const root of trees.splice(0)) rmSync(root, { recursive: true, force: true });
});

describe('analytics catalog emitter guard (TEST:1878:17)', () => {
    it('passes the positive control', () => {
        expect(run({ root: tree({}), minScannedFiles: 1, minCatalogKeys: 1 }).exitCode).toBe(0);
    });
    it('fails when a catalog event has no production mention', () => {
        const result = run({
            root: tree({ emitter: false }),
            minScannedFiles: 1,
            minCatalogKeys: 1
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('billing_grace_entered');
    });
    it('fails when an allowlist entry is stale', () => {
        const result = run({
            root: tree({
                allowlist: '[{"event":"billing_grace_entered","reason":"obsolete","issue":"HOS-1"}]'
            }),
            minScannedFiles: 1,
            minCatalogKeys: 1
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('stale allowlist entry');
    });
    it('fails when an allowlist entry names an uncatalogued event', () => {
        const result = run({
            root: tree({
                allowlist: '[{"event":"not_a_real_event","reason":"probe","issue":"HOS-1"}]'
            }),
            minScannedFiles: 1,
            minCatalogKeys: 1
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('not_a_real_event');
    });
    it('fails when an allowlist entry has no reason', () => {
        const result = run({
            root: tree({ allowlist: '[{"event":"billing_grace_entered","issue":"HOS-1"}]' }),
            minScannedFiles: 1,
            minCatalogKeys: 1
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('reason');
    });
    it('rejects retired names in production src', () => {
        const root = tree({});
        writeFileSync(
            join(root, 'apps/api/src/emitter.ts'),
            "export const retiredProbe = 'subscription_created';"
        );
        const result = run({ root, minScannedFiles: 1, minCatalogKeys: 1 });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('subscription_created');
    });
    it('fails when a catalog event is missing from the docs', () => {
        const result = run({
            root: tree({ missingDoc: true }),
            minScannedFiles: 1,
            minCatalogKeys: 1
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('trial_started');
    });
    it('fails when the production scan is below its minimum', () => {
        const result = run({ root: tree({}), minScannedFiles: 100, minCatalogKeys: 1 });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('only');
    });
    it('rejects retired names inside catalog.ts too (TEST:1878:18)', () => {
        const result = run({
            root: tree({ retiredCatalog: true }),
            minScannedFiles: 1,
            minCatalogKeys: 1
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('subscription_created');
    });
    it('rejects retired event names outside the migration log (TEST:1878:18)', () => {
        const root = tree({});
        const tick = String.fromCharCode(96);
        writeFileSync(
            join(root, 'docs/analytics/event-catalog.md'),
            `| ${tick}subscription_created${tick} | retired |${String.fromCharCode(10)}`
        );
        const result = run({ root, minScannedFiles: 1, minCatalogKeys: 1 });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('subscription_created');
    });
    it('fails when a declared fact kind has no producer (HOS-1883)', () => {
        const result = run({
            root: tree({ producer: 'none' }),
            minScannedFiles: 1,
            minCatalogKeys: 1
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('fact kind ADDON_ACTIVATED has no production producer');
    });
    it('does not count the adapter as a producer of a fact kind (HOS-1883)', () => {
        const result = run({
            root: tree({ producer: 'adapter-only' }),
            minScannedFiles: 1,
            minCatalogKeys: 1
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('fact kind ADDON_ACTIVATED has no production producer');
    });
    it('does not count a kind named only inside Extract<...> as a producer (HOS-1883)', () => {
        const result = run({
            root: tree({ producer: 'extract-only' }),
            minScannedFiles: 1,
            minCatalogKeys: 1
        });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('fact kind ADDON_ACTIVATED has no production producer');
    });
    it('requires a docs row for an addon_* catalog event (HOS-1883)', () => {
        const root = tree({});
        writeFileSync(
            join(root, 'packages/analytics/src/catalog.ts'),
            "export const AnalyticsEvents = {\n    billingGraceEntered: 'billing_grace_entered',\n    addonActivated: 'addon_activated'\n};\nvoid 'addon_activated';\n"
        );
        writeFileSync(
            join(root, 'apps/api/src/emitter.ts'),
            "import { AnalyticsEvents } from '@repo/analytics';\nvoid AnalyticsEvents.billingGraceEntered;\nvoid AnalyticsEvents.addonActivated;\n"
        );
        const result = run({ root, minScannedFiles: 1, minCatalogKeys: 1 });
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('missing docs row for addon_activated');
    });
    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:analytics-catalog-emitters' }))(
        'passes against the real repository tree',
        () => {
            expect(run().exitCode).toBe(0);
        }
    );
});
