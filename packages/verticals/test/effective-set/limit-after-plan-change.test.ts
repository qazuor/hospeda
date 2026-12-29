import { type CoverageSource, CoverageSourceSchema } from '@repo/billing-verticals-contract';
import { VerticalEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { resolveLimitAfterPlanChange } from '../../src/effective-set/limit-after-plan-change';
import { resolveEffectiveSet } from '../../src/effective-set/resolve-effective-set';
import { createInMemoryCatalog, planVersionRow } from '../plan-catalog/in-memory-catalog-reader';

const vertical = VerticalEnum.ACCOMMODATION;
const KEY = 'max_accommodations';
const EFFECTIVE_AT = new Date('2027-01-13T00:00:00.000Z');

function source(args: {
    readonly type: 'SUBSCRIPTION' | 'ADDON';
    readonly id: string;
    readonly until?: Date;
}): CoverageSource {
    return CoverageSourceSchema.parse({
        type: args.type,
        reference:
            args.type === 'ADDON'
                ? { kind: 'ADDON_VERSION', addonVersionId: args.id }
                : { kind: 'PLAN_VERSION', planVersionId: args.id },
        scope: 'VERTICAL',
        target: null,
        since: new Date('2026-01-01T00:00:00.000Z'),
        until: args.until ?? 'NO_KNOWN_DATE',
        charged: args.type === 'ADDON' ? null : true,
        floor: null
    });
}

function fixture() {
    const catalog = createInMemoryCatalog();
    const plan = (value: number) =>
        catalog.addPlanVersion(
            planVersionRow({
                vertical,
                entitlements: [],
                limits: [{ key: KEY, value, aggregationStrategy: 'SUM' }]
            })
        );
    const current = plan(5);
    const target = plan(1);
    const addon = catalog.addAddonVersion({
        addonId: 'more-listings',
        validity: 'WHILE_SUBSCRIPTION_ALIVE',
        validityDays: null,
        scopeType: 'VERTICAL_SUBSCRIPTION',
        entitlements: [],
        limits: [{ key: KEY, value: 3 }]
    });
    const base = {
        reader: catalog.reader,
        trials: { findTrial: async () => null },
        userId: 'owner-1',
        vertical
    };
    const after = (sources: readonly CoverageSource[]) =>
        resolveLimitAfterPlanChange({
            ...base,
            billing: { coverage: async () => ({ covered: true, sources: [...sources] }) },
            key: KEY,
            targetPlanVersionId: target,
            effectiveAt: EFFECTIVE_AT
        });
    return { current, target, addon, after, base };
}

describe('resolveLimitAfterPlanChange', () => {
    it('reads the target plan, not the current one', async () => {
        const f = fixture();
        expect(await f.after([source({ type: 'SUBSCRIPTION', id: f.current })])).toBe(1);
    });

    it('adds the add-ons that outlive the change, as the effective set will', async () => {
        const f = fixture();
        const addon = source({ type: 'ADDON', id: f.addon });
        const expected = await resolveEffectiveSet({
            ...f.base,
            billing: {
                coverage: async () => ({
                    covered: true,
                    sources: [source({ type: 'SUBSCRIPTION', id: f.target }), addon]
                })
            }
        });

        const limit = await f.after([source({ type: 'SUBSCRIPTION', id: f.current }), addon]);

        expect(limit).toBe(4);
        expect(limit).toBe(expected.entries.find(({ key }) => key === KEY)?.value);
    });

    it('drops an add-on that ends by the day of the change and keeps a later one', async () => {
        const f = fixture();
        const plan = source({ type: 'SUBSCRIPTION', id: f.current });
        expect(
            await f.after([plan, source({ type: 'ADDON', id: f.addon, until: EFFECTIVE_AT })])
        ).toBe(1);
        expect(
            await f.after([
                plan,
                source({ type: 'ADDON', id: f.addon, until: new Date('2027-02-01T00:00:00.000Z') })
            ])
        ).toBe(4);
    });
});
