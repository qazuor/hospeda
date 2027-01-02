/** HOS-3492 (AC-17.2, AC-17.7): what publishing a public version adds to it or raises in it. */
import { describe, expect, it } from 'vitest';
import {
    publicationRemovesOrLowers,
    resolvePublicPlanChange
} from '../../../src/services/plan-catalog/public-plan-launch-change.js';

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

describe('publicationRemovesOrLowers', () => {
    const previous = effects(
        [
            { key: 'plain', planQuota: null },
            { key: 'metered', planQuota: 5 }
        ],
        [{ key: 'photos', value: 3 }]
    );
    const same = [{ key: 'plain' }, { key: 'metered', planQuota: 5 }];
    const photos = [{ key: 'photos', value: 3 }];

    it('is false when everything stays or grows', () => {
        expect(publicationRemovesOrLowers({ previous, content: content(same, photos) })).toBe(
            false
        );
        expect(
            publicationRemovesOrLowers({
                previous,
                content: content(
                    [{ key: 'plain' }, { key: 'metered' }, { key: 'extra' }],
                    [{ key: 'photos', value: 9 }]
                )
            })
        ).toBe(false);
    });

    it.each([
        ['a removed feature', content([{ key: 'metered', planQuota: 5 }], photos)],
        ['a lower quota', content([{ key: 'plain' }, { key: 'metered', planQuota: 4 }], photos)],
        ['a new cap', content([{ key: 'plain', planQuota: 5 }, same[1] as never], photos)],
        ['a lower limit', content(same, [{ key: 'photos', value: 2 }])],
        ['a removed limit', content(same)]
    ])('is true for %s', (_name, next) => {
        expect(publicationRemovesOrLowers({ previous, content: next })).toBe(true);
    });
});
