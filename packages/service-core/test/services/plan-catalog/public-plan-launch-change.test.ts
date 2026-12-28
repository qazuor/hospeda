/** HOS-3492 (AC-17.2, AC-17.7): what publishing a public version adds to it or raises in it. */
import { describe, expect, it } from 'vitest';
import { resolvePublicPlanChange } from '../../../src/services/plan-catalog/public-plan-launch-change.js';

const effects = (
    entitlements: readonly { key: string; planQuota: number | null }[] = [],
    limits: readonly { key: string; value: number }[] = []
) => ({
    entitlements: entitlements.map((row) => ({
        ...row,
        trialQuota: row.planQuota === null ? null : 1
    })),
    limits
});
const content = (
    entitlements: { key: string; planQuota?: number | null; trialQuota?: number | null }[] = [],
    limits: { key: string; value: number }[] = []
) => ({ entitlements, limits });

describe('resolvePublicPlanChange', () => {
    it('lists new keys without a previous value', () => {
        expect(
            resolvePublicPlanChange({
                previous: effects(),
                content: content(
                    [{ key: 'plain' }, { key: 'metered', planQuota: 5, trialQuota: 1 }],
                    [{ key: 'photos', value: 0 }]
                )
            })
        ).toEqual({
            entitlements: [
                { key: 'plain', planQuota: null },
                { key: 'metered', planQuota: 5 }
            ],
            limits: [{ key: 'photos', value: 0 }]
        });
    });

    it('lists raises with the value they come from, zero included', () => {
        expect(
            resolvePublicPlanChange({
                previous: effects(
                    [
                        { key: 'more', planQuota: 0 },
                        { key: 'uncapped', planQuota: 5 }
                    ],
                    [{ key: 'photos', value: 0 }]
                ),
                content: content(
                    [
                        { key: 'more', planQuota: 6, trialQuota: 1 },
                        { key: 'uncapped', planQuota: null }
                    ],
                    [{ key: 'photos', value: 10 }]
                )
            })
        ).toEqual({
            entitlements: [
                { key: 'more', planQuota: 6, previousQuota: 0 },
                { key: 'uncapped', planQuota: null, previousQuota: 5 }
            ],
            limits: [{ key: 'photos', value: 10, previousValue: 0 }]
        });
    });

    it.each([
        ['the same content', 5, 10],
        ['lowered values', 4, 9]
    ])('answers null for %s', (_name, planQuota, value) => {
        expect(
            resolvePublicPlanChange({
                previous: effects(
                    [
                        { key: 'plain', planQuota: null },
                        { key: 'metered', planQuota: 5 }
                    ],
                    [{ key: 'photos', value: 10 }]
                ),
                content: content(
                    [{ key: 'plain' }, { key: 'metered', planQuota, trialQuota: 1 }],
                    [{ key: 'photos', value }]
                )
            })
        ).toBeNull();
    });

    it('never lists what the version removes or starts to cap', () => {
        expect(
            resolvePublicPlanChange({
                previous: effects(
                    [
                        { key: 'plain', planQuota: null },
                        { key: 'gone', planQuota: 5 }
                    ],
                    [{ key: 'photos', value: 10 }]
                ),
                content: content([{ key: 'plain', planQuota: 5, trialQuota: 1 }])
            })
        ).toBeNull();
    });
});
