import { EntitlementKeyEnum, LISTING_SECTIONS } from '@repo/schemas';
import { isUnlimitedLimit } from '@/components/billing/plan-card-delta';
import type { PublicPlanData } from '@/lib/billing/fetch-plans';
import { getPlanName } from '@/lib/billing/plan-name';

/** A catalog plan with its `max_active_promotions` limit, in price order. */
export interface VenuePromotionLimitPlanOption {
    readonly name: string;
    readonly maxActive: number;
}

/** Map the ordered venue catalog to the promotion limits needed by the editor. */
export function getVenuePromotionLimitPlanOptions({
    plans,
    t
}: {
    readonly plans: readonly PublicPlanData[];
    readonly t: Translator;
}): readonly VenuePromotionLimitPlanOption[] {
    return plans.map((plan) => ({
        name: getPlanName({ plan, t }),
        maxActive: plan.limits.max_active_promotions ?? 0
    }));
}

/** Return the cheapest catalog plan that strictly raises the current cap. */
export function resolveVenuePromotionLimitPlanName(input: {
    readonly options: readonly VenuePromotionLimitPlanOption[];
    readonly maxActive: number;
}): string | null {
    if (isUnlimitedLimit({ value: input.maxActive })) return null;
    return (
        input.options.find(
            (plan) =>
                isUnlimitedLimit({ value: plan.maxActive }) || plan.maxActive > input.maxActive
        )?.name ?? null
    );
}

type Translator = (key: string, fallback?: string) => string;

/** Plan names resolved for the venue editor's section and menu traits. */
export interface VenueEventLimitPlanOption {
    readonly name: string;
    readonly maxActive: number;
}

/** Map the ordered venue catalog to the active-event limits needed by the editor. */
export function getVenueEventLimitPlanOptions({
    plans,
    t
}: {
    readonly plans: readonly PublicPlanData[];
    readonly t: Translator;
}): readonly VenueEventLimitPlanOption[] {
    return plans.map((plan) => ({
        name: getPlanName({ plan, t }),
        maxActive: plan.limits.max_venue_active_events ?? 0
    }));
}

/** Return the cheapest catalog plan that strictly raises the active-event cap. */
export function resolveVenueEventLimitPlanName(input: {
    readonly options: readonly VenueEventLimitPlanOption[];
    readonly maxActive: number;
}): string | null {
    if (isUnlimitedLimit({ value: input.maxActive })) return null;
    return (
        input.options.find(
            (plan) =>
                isUnlimitedLimit({ value: plan.maxActive }) || plan.maxActive > input.maxActive
        )?.name ?? null
    );
}

export interface VenueUpsellPlans {
    readonly menu: string | null;
    readonly itemPhotos: string | null;
    readonly translations: string | null;
    readonly dailySpecials: string | null;
    readonly venueEvents: string | null;
    /** HOS-2264: the `venueEvents.recurrence` trait. */
    readonly venueEventRecurrence: string | null;
    /** HOS-2271: `create_promotions`; null while the key is ungranted by the catalog. */
    readonly promotions: string | null;
    /** HOS-2258: the `media.videos` trait. `null` while no plan grants it. */
    readonly videos: string | null;
    /** HOS-2275: `venue_reservations`; `null` while no plan grants it (HOS-2283 grants it). */
    readonly reservations: string | null;
    /** HOS-2277 / HOS-2278: `venue_group_reservations`; `null` while no plan grants it (HOS-2283). */
    readonly birthday: string | null;
    /** HOS-2265: the per-event statistics panel. `null` while no plan grants it. */
    readonly venueEventStats: string | null;
    /** First plan granting `venue_guest_list` (HOS-2274); `null` while no plan grants it. */
    readonly venueGuestList: string | null;
}

/**
 * Find the first plan that unlocks an entitlement and return its localized name.
 * This trusts the cheapest-to-most-expensive order supplied by `fetchAudiencePlans`.
 */
export function resolveUnlockingPlanName(input: {
    readonly plans: readonly PublicPlanData[];
    readonly entitlementKey: string;
    readonly t: Translator;
}): string | null {
    const plan = input.plans.find((candidate) =>
        candidate.entitlements.includes(input.entitlementKey)
    );
    return plan ? getPlanName({ plan, t: input.t }) : null;
}

function sectionEntitlement(sectionId: string, vertical: 'venue' | 'experience' = 'venue'): string {
    const section = LISTING_SECTIONS[vertical].find(
        (candidate: { readonly id: string }) => candidate.id === sectionId
    );
    if (!section || !('entitlementKey' in section)) {
        throw new Error(`Missing entitlement for ${vertical} section: ${sectionId}`);
    }
    return section.entitlementKey;
}

/**
 * Cheapest plan of a vertical's catalog that grants `create_promotions` (the
 * entitlement of its «Promociones» section), or `null` when no plan grants it.
 * HOS-2705: shared by the venue and experience editors.
 */
export function resolvePromotionsUpsellPlanName(input: {
    readonly plans: readonly PublicPlanData[];
    readonly vertical: 'venue' | 'experience';
    readonly t: Translator;
}): string | null {
    return resolveUnlockingPlanName({
        plans: input.plans,
        t: input.t,
        entitlementKey: sectionEntitlement('promotions', input.vertical)
    });
}

function traitEntitlement(sectionId: string, traitId: string): string {
    const section = LISTING_SECTIONS.venue.find((candidate) => candidate.id === sectionId);
    const trait =
        section && 'traits' in section
            ? section.traits?.find((candidate) => candidate.id === traitId)
            : undefined;
    if (!trait) throw new Error(`Missing entitlement for venue ${sectionId} trait: ${traitId}`);
    return trait.entitlementKey;
}

function menuTraitEntitlement(traitId: string): string {
    return traitEntitlement('menu', traitId);
}

/** Resolve each venue editor upsell from the catalog's section and trait definitions. */
export function resolveVenueUpsellPlans(input: {
    readonly plans: readonly PublicPlanData[];
    readonly t: Translator;
}): VenueUpsellPlans {
    const resolve = (entitlementKey: string) =>
        resolveUnlockingPlanName({ ...input, entitlementKey });
    return {
        menu: resolve(sectionEntitlement('menu')),
        itemPhotos: resolve(menuTraitEntitlement('itemPhotos')),
        translations: resolve(menuTraitEntitlement('translations')),
        dailySpecials: resolve(sectionEntitlement('dailySpecials')),
        venueEvents: resolve(sectionEntitlement('venueEvents')),
        venueEventRecurrence: resolve(traitEntitlement('venueEvents', 'recurrence')),
        promotions: resolve(sectionEntitlement('promotions')),
        videos: resolve(traitEntitlement('media', 'videos')),
        reservations: resolve(sectionEntitlement('reservations')),
        birthday: resolve(sectionEntitlement('birthday')),
        // The per-event stats panel is gated by a catalog key of its own, not by a
        // section or trait: resolve the plan that grants it directly (never a
        // hardcoded plan name — the venue-editor-upsell guard pins that).
        venueEventStats: resolve(EntitlementKeyEnum.VENUE_EVENT_STATS),
        // The guest list is gated by its catalog key too (HOS-2274). No plan grants it
        // until HOS-2283, so this is `null` today and the panel names no plan.
        venueGuestList: resolve(EntitlementKeyEnum.VENUE_GUEST_LIST)
    };
}
