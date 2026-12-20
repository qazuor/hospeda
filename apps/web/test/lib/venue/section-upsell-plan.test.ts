import { EntitlementKeyEnum, LISTING_SECTIONS, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { PublicPlanData } from '@/lib/billing/fetch-plans';
import {
    getVenueEventLimitPlanOptions,
    resolveUnlockingPlanName,
    resolveVenueEventLimitPlanName,
    resolveVenueUpsellPlans
} from '@/lib/venue/section-upsell-plan';

const menuEntitlement = LISTING_SECTIONS.venue.find((section) => section.id === 'menu')!
    .entitlementKey!;
const plan = (
    slug: string,
    name: string,
    entitlements: readonly string[],
    limits: PublicPlanData['limits'] = {}
) =>
    ({
        id: slug,
        vertical: 'venue',
        slug,
        name,
        description: '',
        category: 'owner',
        monthlyPriceArs: 100,
        annualPriceArs: null,
        hasTrial: false,
        trialDays: 0,
        sortOrder: 1,
        isActive: true,
        inheritsTouristVip: false,
        entitlements,
        limits
    }) satisfies PublicPlanData;

describe('venue section upsell plan resolution', () => {
    it('returns the cheapest plan that contains the entitlement', () => {
        const plans = [
            plan('basic', 'Básico', []),
            plan('middle', 'Intermedio', [menuEntitlement]),
            plan('top', 'Superior', [menuEntitlement])
        ];
        expect(
            resolveUnlockingPlanName({
                plans,
                entitlementKey: menuEntitlement,
                t: (key, fallback) => fallback ?? key
            })
        ).toBe('Intermedio');
    });

    it('uses the renamed catalog name and localized translation', () => {
        const plans = [plan('middle', 'Nuevo nombre', [menuEntitlement])];
        expect(
            resolveUnlockingPlanName({
                plans,
                entitlementKey: menuEntitlement,
                t: (key, fallback) =>
                    key === 'billing.plan.middle.name' ? 'Nombre localizado' : (fallback ?? key)
            })
        ).toBe('Nombre localizado');
    });

    it('returns null when no plan or no catalog entry unlocks the entitlement', () => {
        const t = (key: string, fallback?: string) => fallback ?? key;
        expect(
            resolveUnlockingPlanName({
                plans: [plan('basic', 'Básico', [])],
                entitlementKey: menuEntitlement,
                t
            })
        ).toBeNull();
        expect(
            resolveUnlockingPlanName({ plans: [], entitlementKey: menuEntitlement, t })
        ).toBeNull();
    });

    it('resolves all venue editor section and trait plan names', () => {
        const t = (key: string, fallback?: string) => fallback ?? key;
        const plans = [
            plan('all', 'Plan completo', [
                ...LISTING_SECTIONS.venue.flatMap((section) => [
                    ...('entitlementKey' in section && section.entitlementKey
                        ? [section.entitlementKey]
                        : []),
                    ...('traits' in section
                        ? (section.traits ?? []).map((trait) => trait.entitlementKey)
                        : [])
                ]),
                // HOS-2265: the per-event stats key is not a section key.
                EntitlementKeyEnum.VENUE_EVENT_STATS
            ])
        ];
        expect(resolveVenueUpsellPlans({ plans, t })).toEqual({
            venueEventStats: 'Plan completo',
            menu: 'Plan completo',
            itemPhotos: 'Plan completo',
            translations: 'Plan completo',
            dailySpecials: 'Plan completo',
            venueEvents: 'Plan completo',
            venueEventRecurrence: 'Plan completo',
            venueGuestList: 'Plan completo',
            promotions: 'Plan completo',
            videos: 'Plan completo',
            reservations: 'Plan completo',
            birthday: 'Plan completo'
        });
    });

    it('resolves the active-event upsell from ordered catalog limits', () => {
        // Arrange
        const t = (key: string, fallback?: string) => fallback ?? key;
        const plans = [
            plan('basic', 'Básico', [], { max_venue_active_events: 1 }),
            plan('pro', 'Pro', [], { max_venue_active_events: 10 }),
            plan('premium', 'Premium', [], { max_venue_active_events: UNLIMITED_LIMIT_VALUE })
        ];
        const options = getVenueEventLimitPlanOptions({ plans, t });

        // Act / Assert
        expect(options.map(({ name, maxActive }) => [name, maxActive])).toEqual([
            ['Básico', 1],
            ['Pro', 10],
            ['Premium', UNLIMITED_LIMIT_VALUE]
        ]);
        expect(resolveVenueEventLimitPlanName({ options, maxActive: 1 })).toBe('Pro');
        expect(resolveVenueEventLimitPlanName({ options, maxActive: 10 })).toBe('Premium');
        expect(
            resolveVenueEventLimitPlanName({ options, maxActive: UNLIMITED_LIMIT_VALUE })
        ).toBeNull();
    });

    it('resolves the videos trait to null while no plan grants it, and to its plan once one does (HOS-2258)', () => {
        const t = (key: string, fallback?: string) => fallback ?? key;
        const none = resolveVenueUpsellPlans({
            plans: [plan('basic', 'Básico', [menuEntitlement])],
            t
        });
        const some = resolveVenueUpsellPlans({
            plans: [plan('basic', 'Básico', []), plan('pro', 'Pro', ['can_embed_video'])],
            t
        });

        expect(none.videos).toBeNull();
        expect(none.promotions).toBeNull();
        expect(some.videos).toBe('Pro');
    });
});
