import { describe, expect, it } from 'vitest';
import {
    OWNER_PLAN_REMOVED_TOURIST_ENTITLEMENT_KEYS,
    OWNER_PLAN_REMOVED_TOURIST_LIMIT_KEYS
} from '../../src/catalog/next-version-entitlements.js';
import {
    assertReanchorCompatible,
    type ReanchorVersionSnapshot,
    reanchorSubscriptionsToVersion,
    remapBillingOptionId
} from '../../src/data-migrations/helpers/reanchorSubscriptionsToVersion.js';

const version = (overrides: Partial<ReanchorVersionSnapshot> = {}): ReanchorVersionSnapshot => ({
    planId: 'basic',
    vertical: 'accommodation',
    planSlug: 'owner-basico',
    inheritsTouristVip: true,
    options: [{ id: 'monthly-old', cycle: 'monthly', amount: 100, currency: 'ARS' }],
    entitlements: [{ key: 'listing', planQuota: 1, trialQuota: 1 }],
    limits: [{ key: 'photos', value: 10 }],
    ...overrides
});

describe('reanchorSubscriptionsToVersion guards', () => {
    it('refuses a different plan', () => {
        expect(() =>
            assertReanchorCompatible({ from: version(), to: version({ planId: 'pro' }) })
        ).toThrow('different plans');
    });

    it('refuses a price change for the same cycle', () => {
        expect(() =>
            assertReanchorCompatible({
                from: version(),
                to: version({
                    options: [{ id: 'monthly-new', cycle: 'monthly', amount: 101, currency: 'ARS' }]
                })
            })
        ).toThrow('prices differ');
    });

    it('refuses a different vertical', () => {
        expect(() =>
            assertReanchorCompatible({ from: version(), to: version({ vertical: 'venue' }) })
        ).toThrow('different verticals');
    });

    it('refuses a price change on any one of several cycles', () => {
        const two = [
            { id: 'm', cycle: 'monthly', amount: 100, currency: 'ARS' },
            { id: 'a', cycle: 'annual', amount: 1000, currency: 'ARS' }
        ];
        expect(() =>
            assertReanchorCompatible({
                from: version({ options: two }),
                to: version({
                    options: [
                        two[0] as (typeof two)[0],
                        { ...two[1], amount: 999 } as (typeof two)[0]
                    ]
                })
            })
        ).toThrow('prices differ');
    });

    it('refuses a different currency or a missing cycle', () => {
        expect(() =>
            assertReanchorCompatible({
                from: version(),
                to: version({
                    options: [{ id: 'x', cycle: 'monthly', amount: 100, currency: 'USD' }]
                })
            })
        ).toThrow('prices differ');
        expect(() =>
            assertReanchorCompatible({ from: version(), to: version({ options: [] }) })
        ).toThrow('prices differ');
    });

    it('refuses a shrunk entitlement quota and a reduced or removed limit', () => {
        expect(() =>
            assertReanchorCompatible({
                from: version(),
                to: version({ entitlements: [{ key: 'listing', planQuota: 0, trialQuota: 1 }] })
            })
        ).toThrow('removes or reduces an entitlement');
        expect(() =>
            assertReanchorCompatible({
                from: version(),
                to: version({ limits: [{ key: 'photos', value: 9 }] })
            })
        ).toThrow('removes or reduces a limit');
        expect(() =>
            assertReanchorCompatible({ from: version(), to: version({ limits: [] }) })
        ).toThrow('removes or reduces a limit');
    });

    it('refuses a removed entitlement', () => {
        expect(() =>
            assertReanchorCompatible({ from: version(), to: version({ entitlements: [] }) })
        ).toThrow('removes or reduces an entitlement');
    });

    it('throws when no target option matches the old option cycle', () => {
        expect(() =>
            remapBillingOptionId({
                oldOptionId: 'monthly-old',
                fromOptions: version().options,
                toOptions: []
            })
        ).toThrow('No target billing option');
    });

    it('remaps the billing option by cycle and accepts additive entitlements', () => {
        const from = version();
        const to = version({
            options: [{ id: 'monthly-new', cycle: 'monthly', amount: 100, currency: 'ARS' }],
            entitlements: [
                ...from.entitlements,
                { key: 'can_embed_video', planQuota: null, trialQuota: null }
            ]
        });
        expect(() => assertReanchorCompatible({ from, to })).not.toThrow();
        expect(
            remapBillingOptionId({
                oldOptionId: 'monthly-old',
                fromOptions: from.options,
                toOptions: to.options
            })
        ).toBe('monthly-new');
    });

    it('is idempotent when already anchored to the target version', async () => {
        await expect(
            reanchorSubscriptionsToVersion({
                db: undefined as never,
                fromVersionId: 'same-version',
                toVersionId: 'same-version'
            })
        ).resolves.toEqual({ movedCount: 0, remappedScheduledChanges: 0, userIds: [] });
    });
});

describe('HOS-2398 option B: owner versions may drop the inherited tourist keys', () => {
    const touristEntitlements = OWNER_PLAN_REMOVED_TOURIST_ENTITLEMENT_KEYS.map((key) => ({
        key,
        planQuota: null,
        trialQuota: null
    }));
    const touristLimits = OWNER_PLAN_REMOVED_TOURIST_LIMIT_KEYS.map((key) => ({
        key,
        value: 200
    }));
    const ownerFrom = (overrides: Partial<ReanchorVersionSnapshot> = {}) =>
        version({
            entitlements: [
                { key: 'listing', planQuota: 1, trialQuota: 1 },
                { key: 'ai_chat', planQuota: 50, trialQuota: 50 },
                ...touristEntitlements
            ],
            limits: [
                { key: 'photos', value: 10 },
                { key: 'max_ai_chat_per_month', value: 50 },
                ...touristLimits
            ],
            ...overrides
        });
    const ownerTo = (overrides: Partial<ReanchorVersionSnapshot> = {}) =>
        version({
            entitlements: [
                { key: 'listing', planQuota: 1, trialQuota: 1 },
                { key: 'ai_chat', planQuota: 50, trialQuota: 50 }
            ],
            limits: [
                { key: 'photos', value: 10 },
                { key: 'max_ai_chat_per_month', value: 50 }
            ],
            ...overrides
        });

    it('lists exactly the 15 entitlements and 7 limits of the owner decision, never ai_chat', () => {
        expect(OWNER_PLAN_REMOVED_TOURIST_ENTITLEMENT_KEYS).toHaveLength(15);
        expect(OWNER_PLAN_REMOVED_TOURIST_LIMIT_KEYS).toHaveLength(7);
        expect(OWNER_PLAN_REMOVED_TOURIST_ENTITLEMENT_KEYS).not.toContain('ai_chat');
        for (const ownerChatLimit of [
            'max_ai_chat_per_month',
            'max_ai_chat_venue_per_month',
            'max_ai_chat_experience_per_month'
        ])
            expect(OWNER_PLAN_REMOVED_TOURIST_LIMIT_KEYS).not.toContain(ownerChatLimit);
    });

    it('accepts an owner target that drops every allowlisted tourist key', () => {
        expect(() => assertReanchorCompatible({ from: ownerFrom(), to: ownerTo() })).not.toThrow();
    });

    it('still refuses dropping ai_chat', () => {
        const to = ownerTo();
        expect(() =>
            assertReanchorCompatible({
                from: ownerFrom(),
                to: { ...to, entitlements: to.entitlements.filter((e) => e.key !== 'ai_chat') }
            })
        ).toThrow('removes or reduces an entitlement');
    });

    it('still refuses dropping the owner chat limit', () => {
        const to = ownerTo();
        expect(() =>
            assertReanchorCompatible({
                from: ownerFrom(),
                to: {
                    ...to,
                    limits: to.limits.filter((l) => l.key !== 'max_ai_chat_per_month')
                }
            })
        ).toThrow('removes or reduces a limit');
    });

    it('still refuses dropping any other entitlement or limit alongside the tourist keys', () => {
        expect(() =>
            assertReanchorCompatible({
                from: ownerFrom(),
                to: ownerTo({ entitlements: [{ key: 'ai_chat', planQuota: 50, trialQuota: 50 }] })
            })
        ).toThrow('removes or reduces an entitlement');
        expect(() =>
            assertReanchorCompatible({
                from: ownerFrom(),
                to: ownerTo({ limits: [{ key: 'max_ai_chat_per_month', value: 50 }] })
            })
        ).toThrow('removes or reduces a limit');
    });

    it('still refuses REDUCING an allowlisted tourist limit that the target keeps', () => {
        expect(() =>
            assertReanchorCompatible({
                from: ownerFrom(),
                to: ownerTo({
                    limits: [...ownerTo().limits, { key: 'max_favorites', value: 199 }]
                })
            })
        ).toThrow('removes or reduces a limit');
    });

    it('refuses dropping the tourist keys on the Tourist vertical, where they are the product', () => {
        expect(() =>
            assertReanchorCompatible({
                from: ownerFrom({ vertical: 'tourist' }),
                to: ownerTo({ vertical: 'tourist' })
            })
        ).toThrow('removes or reduces an entitlement');
    });

    it('refuses dropping the tourist keys when either version does not inherit Tourist VIP', () => {
        expect(() =>
            assertReanchorCompatible({
                from: ownerFrom(),
                to: ownerTo({ inheritsTouristVip: false })
            })
        ).toThrow('removes or reduces an entitlement');
        expect(() =>
            assertReanchorCompatible({
                from: ownerFrom({ inheritsTouristVip: false }),
                to: ownerTo()
            })
        ).toThrow('removes or reduces an entitlement');
    });
});

describe('HOS-2943 D8: the three Pro plans may drop only featured_listing', () => {
    const proFrom = (overrides: Partial<ReanchorVersionSnapshot> = {}) =>
        version({
            planId: 'owner-pro',
            planSlug: 'owner-pro',
            entitlements: [
                { key: 'listing', planQuota: 1, trialQuota: 1 },
                { key: 'featured_listing', planQuota: null, trialQuota: null }
            ],
            ...overrides
        });
    const proTo = (overrides: Partial<ReanchorVersionSnapshot> = {}) =>
        version({
            planId: 'owner-pro',
            planSlug: 'owner-pro',
            ...overrides
        });

    it.each([
        { vertical: 'accommodation', planSlug: 'owner-pro' },
        { vertical: 'venue', planSlug: 'venue-pro' },
        { vertical: 'experience', planSlug: 'experience-pro' }
    ])('allows $vertical/$planSlug to drop featured_listing', ({ vertical, planSlug }) => {
        expect(() =>
            assertReanchorCompatible({
                from: proFrom({ vertical, planSlug }),
                to: proTo({ vertical, planSlug })
            })
        ).not.toThrow();
    });

    it('refuses a Pro target that drops another entitlement', () => {
        expect(() =>
            assertReanchorCompatible({
                from: proFrom(),
                to: proTo({ entitlements: [] })
            })
        ).toThrow('removes or reduces an entitlement');
    });

    it('refuses a plan outside the removal list even when it drops featured_listing', () => {
        expect(() =>
            assertReanchorCompatible({
                from: proFrom({ planSlug: 'owner-premium' }),
                to: proTo({ planSlug: 'owner-premium' })
            })
        ).toThrow('removes or reduces an entitlement');
    });

    it('refuses a quota reduction on a kept key while dropping featured_listing', () => {
        expect(() =>
            assertReanchorCompatible({
                from: proFrom(),
                to: proTo({
                    entitlements: [{ key: 'listing', planQuota: 0, trialQuota: 1 }]
                })
            })
        ).toThrow('removes or reduces an entitlement');
    });
});

describe('HOS-2706: the six Basico and Pro plans may drop only vip_only_promotions', () => {
    const planFrom = (overrides: Partial<ReanchorVersionSnapshot> = {}) =>
        version({
            planId: 'plan',
            planSlug: 'owner-basico',
            entitlements: [
                { key: 'listing', planQuota: 1, trialQuota: 1 },
                { key: 'vip_only_promotions', planQuota: null, trialQuota: null }
            ],
            ...overrides
        });
    const planTo = (overrides: Partial<ReanchorVersionSnapshot> = {}) =>
        version({ planId: 'plan', planSlug: 'owner-basico', ...overrides });

    it.each([
        { vertical: 'accommodation', planSlug: 'owner-basico' },
        { vertical: 'accommodation', planSlug: 'owner-pro' },
        { vertical: 'venue', planSlug: 'venue-basico' },
        { vertical: 'venue', planSlug: 'venue-pro' },
        { vertical: 'experience', planSlug: 'experience-basico' },
        { vertical: 'experience', planSlug: 'experience-pro' }
    ])('allows $vertical/$planSlug to drop vip_only_promotions', ({ vertical, planSlug }) => {
        expect(() =>
            assertReanchorCompatible({
                from: planFrom({ vertical, planSlug }),
                to: planTo({ vertical, planSlug })
            })
        ).not.toThrow();
    });

    it.each([
        'owner-premium',
        'venue-premium',
        'experience-premium'
    ])('refuses %s dropping vip_only_promotions', (planSlug) => {
        expect(() =>
            assertReanchorCompatible({
                from: planFrom({ planSlug }),
                to: planTo({ planSlug })
            })
        ).toThrow('removes or reduces an entitlement');
    });

    it('refuses a removal-list slug under the wrong vertical', () => {
        expect(() =>
            assertReanchorCompatible({
                from: planFrom({ vertical: 'venue', planSlug: 'owner-pro' }),
                to: planTo({ vertical: 'venue', planSlug: 'owner-pro' })
            })
        ).toThrow('removes or reduces an entitlement');
    });

    it('refuses dropping another entitlement alongside vip_only_promotions', () => {
        expect(() =>
            assertReanchorCompatible({ from: planFrom(), to: planTo({ entitlements: [] }) })
        ).toThrow('removes or reduces an entitlement');
    });
});
