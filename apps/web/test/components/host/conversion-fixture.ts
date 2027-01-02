/**
 * The proposal to join two cabins, as the API answers it (HOS-55): every answer goes through the
 * schema of the route.
 */

import {
    type ConversionPreviewResponse,
    type OwnerConversionDetail,
    OwnerConversionDetailSchema
} from '@repo/schemas';
import type { ConversionNames } from '@/components/host/conversion/conversion-texts';
import type {
    ConversionPlanContext,
    ConversionPlanOption,
    OwnerListing,
    OwnerPlanNow
} from '@/lib/units/conversion-plan';

export const id = (n: number): string => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

export const TARGET = id(900);
export const SOURCE = id(901);
export const CONVERSION = id(700);
export const HASH = 'a'.repeat(64);
export const NEW_HASH = 'b'.repeat(64);
const GROUP = id(1);

/** What a test changes of the preview, block by block. */
export type PreviewChanges = {
    readonly [Key in keyof ConversionPreviewResponse]?: ConversionPreviewResponse[Key] extends readonly unknown[]
        ? ConversionPreviewResponse[Key]
        : Partial<ConversionPreviewResponse[Key]>;
};

/** Two cabins that become a complex, covered by the plan. */
export function preview(changes: PreviewChanges = {}): ConversionPreviewResponse {
    return {
        stays: {
            listingId: TARGET,
            slug: 'cabanas-del-rio',
            name: 'Cabañas del Río',
            summary: 'Dos cabañas frente al río.',
            description: 'Con parque y parrilla.',
            family: 'COMPLEX',
            type: 'CABIN' as ConversionPreviewResponse['stays']['type'],
            unitNoun: 'CABIN',
            coverPhotoId: id(50),
            priceFrom: { price: 45000, currency: 'ARS' },
            groups: [
                {
                    id: GROUP,
                    name: 'Cabaña grande',
                    priceMinor: 4_500_000,
                    currency: 'ARS',
                    capacity: 4,
                    unitCount: 2
                }
            ],
            ...changes.stays
        },
        moves: {
            reviews: 3,
            conversations: 2,
            photos: 8,
            favorites: 0,
            calendars: 1,
            calendarExports: 0,
            ...changes.moves
        },
        lost: {
            listings: [{ id: SOURCE, name: 'Cabaña El Sauce', slug: 'cabana-el-sauce' }],
            items: ['TEXTS', 'VIDEOS', 'PROMOTIONS', 'STATS'],
            featureIds: [],
            amenityIds: [],
            ...changes.lost
        },
        plan: {
            maxUnits: 5,
            unitsInUse: 0,
            planRequired: false,
            units: [
                { id: id(11), groupId: GROUP, name: 'Coral', status: 'PUBLISHED' },
                { id: id(12), groupId: GROUP, name: 'Sauce', status: 'PUBLISHED' }
            ],
            storedUnitIds: [],
            ...changes.plan
        },
        notices: changes.notices ?? [],
        impediments: changes.impediments ?? []
    };
}

/** What the plan block says when the owner has a common plan. */
export const NOT_COVERED = {
    maxUnits: 0,
    planRequired: true,
    units: [
        { id: id(11), groupId: GROUP, name: 'Coral', status: 'STORED' as const },
        { id: id(12), groupId: GROUP, name: 'Sauce', status: 'STORED' as const }
    ],
    storedUnitIds: [id(11), id(12)]
};

/** The proposal, sent and with no answer. */
export function proposal(changes: Partial<OwnerConversionDetail> = {}): OwnerConversionDetail {
    return OwnerConversionDetailSchema.parse({
        id: CONVERSION,
        kind: 'MERGE',
        status: 'SENT',
        targetAccommodationId: TARGET,
        targetFamily: 'COMPLEX',
        acceptedAt: null,
        createdAt: '2026-12-20T12:00:00.000Z',
        preview: preview(),
        planHash: HASH,
        ...changes
    });
}

export const NAMES: ConversionNames = {
    destinations: { [id(300)]: 'Concepción del Uruguay' },
    amenities: { [id(400)]: 'Pileta' },
    features: { [id(500)]: 'Vista al río' }
};

const option = (
    slug: string,
    name: string,
    complexUnits: number,
    hotelRooms = 0
): ConversionPlanOption => ({ slug, name, complexUnits, hotelRooms, photosPerUnit: 10 });

/** A common plan, one complex plan that is short and one that is enough. */
export const OPTIONS: readonly ConversionPlanOption[] = [
    option('owner-pro', 'Pro', 0),
    option('complex-mini', 'Complejo Mini', 1),
    option('complex-basico', 'Complejo Básico', 5),
    option('hotel-basico', 'Hotel Básico', 0, 20)
];

/** What the owner has contracted: the common Pro plan, which they can change. */
export function planNow(
    changes: Partial<Extract<OwnerPlanNow, { state: 'LIVE' | 'INACTIVE' }>> = {}
): OwnerPlanNow {
    return {
        state: 'LIVE',
        slug: 'owner-pro',
        name: 'Pro',
        change: { kind: 'OPEN', date: null },
        scheduled: null,
        ...changes
    };
}

/** The two listings as the owner has them today. */
export function ownListings(target: 'DRAFT' | 'PUBLISHED'): readonly OwnerListing[] {
    const isDraft = target === 'DRAFT';
    return [
        { id: TARGET, name: 'Cabaña Coral', isDraft, isPublished: !isDraft },
        { id: SOURCE, name: 'Cabaña El Sauce', isDraft: false, isPublished: true }
    ];
}

/** An owner with the common Pro plan and nothing loaded in complexes. */
export function planContext(changes: Partial<ConversionPlanContext> = {}): ConversionPlanContext {
    return {
        now: planNow(),
        options: OPTIONS,
        loaded: { complexUnits: 0, hotelRooms: 0 },
        listings: ownListings('PUBLISHED'),
        ...changes
    };
}
