/** Shared fixtures of the proposal draft rules (HOS-3285, HOS-3286). */
import {
    type CommercialProposalContent,
    type CommercialProposalDraftInput,
    CommercialProposalDraftInputSchema,
    VerticalEnum
} from '@repo/schemas';
import type {
    ProposalCatalog,
    ProposalCatalogComplement,
    ProposalCatalogPlan,
    ProposalCatalogVertical
} from '../../../src/services/commercial-proposal/commercial-proposal.ports.js';

export const PLAN_ID = '00000000-0000-4000-8000-000000000001';
export const PLAN_VERSION = '00000000-0000-4000-8000-000000000002';
export const OTHER_PLAN_VERSION = '00000000-0000-4000-8000-000000000003';
export const RETIRED_PLAN_VERSION = '00000000-0000-4000-8000-000000000004';
export const ADDON_ID = '00000000-0000-4000-8000-000000000010';
export const PHOTOS = '00000000-0000-4000-8000-000000000011';
export const FEATURED = '00000000-0000-4000-8000-000000000012';
export const EVENTS_ENABLER = '00000000-0000-4000-8000-000000000013';
export const EVENTS_PACK = '00000000-0000-4000-8000-000000000014';
export const RETIRED_ADDON = '00000000-0000-4000-8000-000000000015';

export function complement(
    overrides: Partial<ProposalCatalogComplement> = {}
): ProposalCatalogComplement {
    return {
        addonId: ADDON_ID,
        addonVersionId: PHOTOS,
        slug: 'extra-photos-20',
        name: 'Fotos',
        scope: 'LISTING',
        entitlements: [],
        limits: [{ key: 'max_photos_per_accommodation', value: 20 }],
        allowsQuantity: true,
        ...overrides
    };
}

export function catalogPlan(overrides: Partial<ProposalCatalogPlan> = {}): ProposalCatalogPlan {
    return {
        planId: PLAN_ID,
        planVersionId: PLAN_VERSION,
        slug: 'owner-basico',
        name: 'Básico',
        rank: 1,
        inheritsTouristVip: false,
        entitlements: [
            { key: 'publish_accommodations', quota: null },
            { key: 'can_use_calendar', quota: 5 }
        ],
        limits: [{ key: 'max_accommodations', value: 1 }],
        ...overrides
    };
}

export function catalogVertical(
    overrides: Partial<ProposalCatalogVertical> = {}
): ProposalCatalogVertical {
    return {
        plans: [catalogPlan()],
        complements: [],
        allowedEntitlementKeys: [
            'publish_accommodations',
            'can_use_calendar',
            'view_basic_stats',
            'manage_venue_events',
            'featured_event',
            'subscribe_to_plan'
        ],
        allowedLimitKeys: [
            'max_accommodations',
            'max_photos_per_accommodation',
            'max_venue_active_events'
        ],
        meteredEntitlementKeys: ['can_use_calendar'],
        ...overrides
    };
}

const EMPTY_VERTICAL: ProposalCatalogVertical = {
    plans: [],
    complements: [],
    allowedEntitlementKeys: [],
    allowedLimitKeys: [],
    meteredEntitlementKeys: []
};

export function catalog(overrides: Partial<ProposalCatalogVertical> = {}): ProposalCatalog {
    return {
        [VerticalEnum.ACCOMMODATION]: catalogVertical(overrides),
        [VerticalEnum.VENUE]: EMPTY_VERTICAL,
        [VerticalEnum.EXPERIENCE]: EMPTY_VERTICAL,
        [VerticalEnum.TOURIST]: EMPTY_VERTICAL,
        [VerticalEnum.PARTNER]: EMPTY_VERTICAL
    };
}

type LineInput = CommercialProposalDraftInput['lines'][number];

export function line(overrides: Partial<LineInput> = {}): LineInput {
    return {
        vertical: VerticalEnum.ACCOMMODATION,
        planVersionId: PLAN_VERSION,
        entitlements: [{ key: 'publish_accommodations', quota: null }],
        limits: [{ key: 'max_accommodations', value: 1 }],
        complements: [],
        ...overrides
    };
}

export function draft(
    overrides: Partial<CommercialProposalDraftInput> = {}
): CommercialProposalDraftInput {
    return {
        ...CommercialProposalDraftInputSchema.parse({
            recipientName: 'Ana',
            recipientEmail: 'ana@example.com',
            locale: 'es',
            lines: [line()],
            amountMinor: 1000,
            cycle: 'monthly',
            paymentMethod: 'CARD',
            validityDays: 15,
            conditions: 'keep'
        }),
        ...overrides
    };
}

type StoredLine = CommercialProposalContent['lines'][number];

export function storedLine(overrides: Partial<StoredLine> = {}): StoredLine {
    return {
        vertical: VerticalEnum.ACCOMMODATION,
        planId: PLAN_ID,
        planVersionId: PLAN_VERSION,
        planName: 'Guardado',
        adjusted: false,
        entitlements: [],
        limits: [],
        complements: [],
        ...overrides
    };
}

export function stored(...lines: StoredLine[]): CommercialProposalContent {
    return { schemaVersion: 1, lines, items: [] };
}

/** The reason and path a call refuses with, or `null` when it does not throw. */
export function refusal(run: () => void): { reason?: string; path?: unknown } | null {
    try {
        run();
        return null;
    } catch (error) {
        const { reason, details } = error as { reason?: string; details?: { path?: unknown } };
        return { reason, path: details?.path };
    }
}
