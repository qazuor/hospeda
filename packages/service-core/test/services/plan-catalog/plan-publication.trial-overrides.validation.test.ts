/**
 * TEST:V2:10 (a) — unit, without a database: the trial plan accepts only the
 * listing-count limit of its own vertical and stores no entitlement
 * (HOS-1655, piece V2.4a, AC:V2:7, AC-1).
 *
 * Covers:
 * - trial: accepts its vertical's listing-count limit
 * - trial: rejects a limit outside the closed override list
 * - trial: rejects any entitlement (stores effects)
 *
 * The Tourist floor DO exception and the other floors live in
 * `plan-publication.floor-exception.validation.test.ts`.
 */
import { getCatalogKey, type PlanRole, type PlanVersionContentInput } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    PLAN_PUBLICATION_REJECTIONS,
    TRIAL_OVERRIDE_LIMIT_KEYS_BY_VERTICAL
} from '../../../src/services/plan-catalog/plan-publication.rejections';
import type { PublicationContext } from '../../../src/services/plan-catalog/plan-publication.types';
import { validatePublication } from '../../../src/services/plan-catalog/plan-publication.validation';

const PLAN_ID = '00000000-0000-0000-0000-000000000001';

/** The unit limits HOS-55 adds to the accommodation trial. */
const UNIT_LIMIT_KEYS = ['max_complex_units', 'max_hotel_rooms', 'max_photos_per_unit'];

/** All keys that appear in these tests, with their catalog class. */
const ALL_TEST_KEYS = [
    'max_accommodations',
    'max_venues',
    'max_experiences',
    'max_favorites',
    'save_favorites',
    'max_whatsapp_interactions_per_trial',
    'max_photos_per_accommodation',
    'max_venue_active_events',
    'max_venue_guest_list_size',
    'max_venue_event_notifications_per_month',
    ...UNIT_LIMIT_KEYS
];

/** Build a keyClasses map from the catalog for a subset of keys. */
function keyClassesFor(keys: readonly string[]): ReadonlyMap<string, string> {
    return new Map(
        keys.map((key) => {
            const definition = getCatalogKey({ key });
            if (!definition) throw new Error(`the catalog does not declare ${key}`);
            return [key, definition.keyClass];
        })
    );
}

/** A hand-built context; it touches no database. */
function contextOf(input: {
    vertical: string;
    role: PlanRole;
    entitlements: PlanVersionContentInput['entitlements'];
    limits: PlanVersionContentInput['limits'];
    keyClasses?: ReadonlyMap<string, string>;
}): PublicationContext {
    const keys = input.keyClasses ? new Map(input.keyClasses) : keyClassesFor(ALL_TEST_KEYS);
    return {
        planId: PLAN_ID,
        vertical: input.vertical,
        activationEvent: null,
        role: input.role,
        previous: null,
        catalog: [],
        content: {
            rank: 1,
            sellable: false,
            trialDays: 0,
            graceDays: 0,
            allowsPause: true,
            inheritsTouristVip: false,
            entitlements: input.entitlements,
            limits: input.limits
        },
        keyClasses: keys
    };
}

/* ------------------------------------------------------------------ */
/*  AC-1 · trial override list                                         */
/* ------------------------------------------------------------------ */

describe('TEST:V2:10 (a) trial accepts its vertical listing-count limit', () => {
    it('accommodation trial: max_accommodations passes', () => {
        const ctx = contextOf({
            vertical: 'accommodation',
            role: 'trial',
            entitlements: [],
            limits: [{ key: 'max_accommodations', value: 1 }]
        });

        expect(() => validatePublication({ context: ctx })).not.toThrow();
    });

    it('venue trial: max_venues passes', () => {
        const ctx = contextOf({
            vertical: 'venue',
            role: 'trial',
            entitlements: [],
            limits: [{ key: 'max_venues', value: 3 }]
        });

        expect(() => validatePublication({ context: ctx })).not.toThrow();
    });

    it('experience trial: max_experiences passes', () => {
        const ctx = contextOf({
            vertical: 'experience',
            role: 'trial',
            entitlements: [],
            limits: [{ key: 'max_experiences', value: 2 }]
        });

        expect(() => validatePublication({ context: ctx })).not.toThrow();
    });
});

describe('TEST:V2:10 (a) trial rejects a limit outside the override list', () => {
    it('accommodation trial: max_venues (OTHER vertical) is rejected', () => {
        const ctx = contextOf({
            vertical: 'accommodation',
            role: 'trial',
            entitlements: [],
            limits: [{ key: 'max_venues', value: 5 }]
        });

        expect(() => validatePublication({ context: ctx })).toThrow(
            PLAN_PUBLICATION_REJECTIONS.trialLimitOutsideOverrides
        );
    });

    it('trial: max_favorites (not a listing-count key) is rejected', () => {
        const ctx = contextOf({
            vertical: 'accommodation',
            role: 'trial',
            entitlements: [],
            limits: [{ key: 'max_favorites', value: 10 }]
        });

        expect(() => validatePublication({ context: ctx })).toThrow(
            PLAN_PUBLICATION_REJECTIONS.trialLimitOutsideOverrides
        );
    });

    it('tourist trial: any limit is rejected (no mapping)', () => {
        const ctx = contextOf({
            vertical: 'tourist',
            role: 'trial',
            entitlements: [],
            limits: [{ key: 'max_favorites', value: 5 }]
        });

        expect(() => validatePublication({ context: ctx })).toThrow(
            PLAN_PUBLICATION_REJECTIONS.trialLimitOutsideOverrides
        );
    });
});

describe('TEST:V2:10 (a) trial rejects any entitlement', () => {
    it('trial: a COMMERCIAL entitlement is rejected', () => {
        const ctx = contextOf({
            vertical: 'accommodation',
            role: 'trial',
            entitlements: [{ key: 'save_favorites' }],
            limits: []
        });

        expect(() => validatePublication({ context: ctx })).toThrow(
            PLAN_PUBLICATION_REJECTIONS.trialStoresEffects
        );
    });
});

/* ------------------------------------------------------------------ */
/*  HOS-2783 · the WhatsApp trial limit and the trial_period rule       */
/* ------------------------------------------------------------------ */

describe('HOS-2783 AC-7 — the trial plan accepts the WhatsApp trial limit as a second override', () => {
    it.each([
        ['accommodation', 'max_accommodations'],
        ['venue', 'max_venues'],
        ['experience', 'max_experiences']
    ])('%s trial: listing cap + max_whatsapp_interactions_per_trial passes', (vertical, cap) => {
        const ctx = contextOf({
            vertical,
            role: 'trial',
            entitlements: [],
            limits: [
                { key: cap, value: 1 },
                { key: 'max_whatsapp_interactions_per_trial', value: 50 }
            ]
        });

        expect(() => validatePublication({ context: ctx })).not.toThrow();
    });

    it('accommodation trial: max_photos_per_accommodation is still rejected', () => {
        const ctx = contextOf({
            vertical: 'accommodation',
            role: 'trial',
            entitlements: [],
            limits: [
                { key: 'max_accommodations', value: 1 },
                { key: 'max_photos_per_accommodation', value: 10 }
            ]
        });

        expect(() => validatePublication({ context: ctx })).toThrow(
            PLAN_PUBLICATION_REJECTIONS.trialLimitOutsideOverrides
        );
    });

    it('tourist trial: the WhatsApp trial limit is rejected (no override list)', () => {
        const ctx = contextOf({
            vertical: 'tourist',
            role: 'trial',
            entitlements: [],
            limits: [{ key: 'max_whatsapp_interactions_per_trial', value: 50 }]
        });

        expect(() => validatePublication({ context: ctx })).toThrow(
            PLAN_PUBLICATION_REJECTIONS.trialLimitOutsideOverrides
        );
    });
});

describe('HOS-2280 decision 27 — the venue trial active-event override', () => {
    it('venue trial accepts its listing, WhatsApp and active-event limits together', () => {
        // Arrange
        const ctx = contextOf({
            vertical: 'venue',
            role: 'trial',
            entitlements: [],
            limits: [
                { key: 'max_venues', value: 1 },
                { key: 'max_whatsapp_interactions_per_trial', value: 50 },
                { key: 'max_venue_active_events', value: 1 }
            ]
        });

        // Act / Assert
        expect(() => validatePublication({ context: ctx })).not.toThrow();
    });

    it.each([
        'accommodation',
        'experience'
    ])('%s trial rejects the venue-only active-event key', (vertical) => {
        // Arrange
        const ctx = contextOf({
            vertical,
            role: 'trial',
            entitlements: [],
            limits: [{ key: 'max_venue_active_events', value: 1 }]
        });

        // Act / Assert
        expect(() => validatePublication({ context: ctx })).toThrow(
            PLAN_PUBLICATION_REJECTIONS.trialLimitOutsideOverrides
        );
    });
});

describe('HOS-2783 AC-6 — a trial_period key outside the trial plan is rejected', () => {
    it('a sellable (Premium-like) version with max_whatsapp_interactions_per_trial is rejected', () => {
        const base = contextOf({
            vertical: 'accommodation',
            role: 'trial',
            entitlements: [],
            limits: [{ key: 'max_whatsapp_interactions_per_trial', value: 50 }]
        });
        const ctx: PublicationContext = {
            ...base,
            role: null,
            content: { ...base.content, sellable: true }
        };

        expect(() => validatePublication({ context: ctx })).toThrow(
            PLAN_PUBLICATION_REJECTIONS.trialWindowOutsideTrialPlan
        );
    });

    it('a floor version with max_whatsapp_interactions_per_trial is rejected with the same message', () => {
        const ctx = contextOf({
            vertical: 'accommodation',
            role: 'floor',
            entitlements: [],
            limits: [{ key: 'max_whatsapp_interactions_per_trial', value: 50 }]
        });

        expect(() => validatePublication({ context: ctx })).toThrow(
            PLAN_PUBLICATION_REJECTIONS.trialWindowOutsideTrialPlan
        );
    });
});

describe('HOS-2283 — the venue trial guest-list override', () => {
    it('venue trial accepts the 10-place guest-list limit next to its other overrides', () => {
        // Arrange
        const ctx = contextOf({
            vertical: 'venue',
            role: 'trial',
            entitlements: [],
            limits: [
                { key: 'max_venues', value: 1 },
                { key: 'max_venue_active_events', value: 1 },
                { key: 'max_venue_guest_list_size', value: 10 }
            ]
        });

        // Act / Assert
        expect(() => validatePublication({ context: ctx })).not.toThrow();
    });

    it.each([
        'accommodation',
        'experience'
    ])('%s trial rejects the venue-only guest-list key', (vertical) => {
        // Arrange
        const ctx = contextOf({
            vertical,
            role: 'trial',
            entitlements: [],
            limits: [{ key: 'max_venue_guest_list_size', value: 10 }]
        });

        // Act / Assert
        expect(() => validatePublication({ context: ctx })).toThrow(
            PLAN_PUBLICATION_REJECTIONS.trialLimitOutsideOverrides
        );
    });
});

describe('HOS-2281 follow-up — the venue trial follower-notice cap override', () => {
    it('venue trial accepts the 2-notice monthly cap next to its other overrides', () => {
        // Arrange
        const ctx = contextOf({
            vertical: 'venue',
            role: 'trial',
            entitlements: [],
            limits: [
                { key: 'max_venues', value: 1 },
                { key: 'max_venue_event_notifications_per_month', value: 2 }
            ]
        });

        // Act / Assert
        expect(() => validatePublication({ context: ctx })).not.toThrow();
    });

    it.each([
        'accommodation',
        'experience'
    ])('%s trial rejects the venue-only notice cap key', (vertical) => {
        // Arrange
        const ctx = contextOf({
            vertical,
            role: 'trial',
            entitlements: [],
            limits: [{ key: 'max_venue_event_notifications_per_month', value: 2 }]
        });

        // Act / Assert
        expect(() => validatePublication({ context: ctx })).toThrow(
            PLAN_PUBLICATION_REJECTIONS.trialLimitOutsideOverrides
        );
    });
});

describe('HOS-55 — the accommodation trial unit limits', () => {
    it('accommodation trial accepts the three unit limits next to its listing cap', () => {
        // Arrange
        const ctx = contextOf({
            vertical: 'accommodation',
            role: 'trial',
            entitlements: [],
            limits: ['max_accommodations', ...UNIT_LIMIT_KEYS].map((key) => ({ key, value: 5 }))
        });

        // Act / Assert
        expect(() => validatePublication({ context: ctx })).not.toThrow();
    });

    it('keeps the listing cap as the first override of accommodation', () => {
        expect(TRIAL_OVERRIDE_LIMIT_KEYS_BY_VERTICAL.accommodation[0]).toBe('max_accommodations');
    });

    it.each(
        ['venue', 'experience'].flatMap((vertical) =>
            UNIT_LIMIT_KEYS.map((key) => [vertical, key] as const)
        )
    )('%s trial rejects %s', (vertical, key) => {
        // Arrange
        const ctx = contextOf({
            vertical,
            role: 'trial',
            entitlements: [],
            limits: [{ key, value: 5 }]
        });

        // Act / Assert
        expect(() => validatePublication({ context: ctx })).toThrow(
            PLAN_PUBLICATION_REJECTIONS.trialLimitOutsideOverrides
        );
    });
});
