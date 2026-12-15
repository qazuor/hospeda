/**
 * Shared fixtures for the experience and venue media route tests
 * (`experience-venue-media*.test.ts`): rows, actor headers, ids and URLs.
 *
 * The `vi.mock` setup stays in each test file (it must be hoisted there); the
 * helper doubles are passed in so these fixtures stay free of mocking.
 *
 * @module test/routes/helpers/experience-venue-media.fixtures
 */
import { ModerationStatusEnum } from '@repo/schemas';
import type { Mock } from 'vitest';

/** The five helpers one vertical's media routes forward to. */
export interface MediaHelperMocks {
    readonly add: Mock;
    readonly remove: Mock;
    readonly get: Mock;
    readonly reorder: Mock;
    readonly setFeatured: Mock;
}

/** One vertical with media routes on both tiers. */
export interface VerticalRow {
    readonly vertical: 'experience' | 'venue';
    /** URL segment, e.g. `experiences`. */
    readonly segment: string;
    /** Parent-id key the helpers receive and the media row carries. */
    readonly idKey: 'experienceId' | 'venueId';
    readonly helpers: MediaHelperMocks;
    /** The `*.editAll` permission of the vertical. */
    readonly editAll: string;
    /** The `*.editOwn` permission of the vertical. */
    readonly editOwn: string;
    /** The owner role of the vertical. */
    readonly ownerRole: string;
}

/** One tier the media routes live under. */
export interface TierRow {
    readonly tier: 'admin' | 'protected';
    /** Owner of the listing as the listing-access ports report it. */
    readonly ownerId: string;
    /** Whether the owner's effective set grants the photo limit. */
    readonly withPhotoLimit: boolean;
    /** Headers of the actor the happy paths run as. */
    readonly actorHeaders: (row: VerticalRow) => Record<string, string>;
}

export const buildVerticals = (mocks: {
    readonly experience: MediaHelperMocks;
    readonly venue: MediaHelperMocks;
}): readonly VerticalRow[] => [
    {
        vertical: 'experience',
        segment: 'experiences',
        idKey: 'experienceId',
        helpers: mocks.experience,
        editAll: 'experience.editAll',
        editOwn: 'experience.editOwn',
        ownerRole: 'EXPERIENCE_OWNER'
    },
    {
        vertical: 'venue',
        segment: 'venues',
        idKey: 'venueId',
        helpers: mocks.venue,
        editAll: 'venue.editAll',
        editOwn: 'venue.editOwn',
        ownerRole: 'VENUE_OWNER'
    }
];

export const USER_AGENT = { 'user-agent': 'vitest' };
export const ADMIN_ACTOR_ID = '11111111-1111-4111-8111-111111111111';
export const FOREIGN_OWNER_ID = '22222222-2222-4222-8222-222222222222';
export const OWNER_ACTOR_ID = '33333333-3333-4333-8333-333333333333';

export const adminHeaders = (row: VerticalRow): Record<string, string> => ({
    ...USER_AGENT,
    'x-mock-actor-id': ADMIN_ACTOR_ID,
    'x-mock-actor-role': 'ADMIN',
    'x-mock-actor-permissions': JSON.stringify([
        'access.panelAdmin',
        row.editAll,
        'listing.foreignContent.edit'
    ])
});

export const ownerHeaders = (row: VerticalRow): Record<string, string> => ({
    ...USER_AGENT,
    'x-mock-actor-id': OWNER_ACTOR_ID,
    'x-mock-actor-role': row.ownerRole,
    'x-mock-actor-permissions': JSON.stringify([row.editOwn])
});

export const TIERS: readonly TierRow[] = [
    {
        tier: 'admin',
        ownerId: FOREIGN_OWNER_ID,
        withPhotoLimit: false,
        actorHeaders: adminHeaders
    },
    {
        tier: 'protected',
        ownerId: OWNER_ACTOR_ID,
        withPhotoLimit: true,
        actorHeaders: ownerHeaders
    }
];

export const buildMatrix = (verticals: readonly VerticalRow[]) =>
    TIERS.flatMap((tier) =>
        verticals.map((vertical) => ({
            ...vertical,
            ...tier,
            label: `${tier.tier} ${vertical.vertical}`
        }))
    );

export const LISTING_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
export const MEDIA_ID_1 = 'cccccccc-cccc-4ccc-8ccc-cccccccccc01';
export const MEDIA_ID_2 = 'cccccccc-cccc-4ccc-8ccc-cccccccccc02';
export const NOW = new Date('2026-01-15T12:00:00.000Z');
export const JSON_CT = { 'Content-Type': 'application/json' };
export const PHOTO = JSON.stringify({ url: 'https://example.com/photo.jpg' });

export const buildMediaRow = ({
    idKey,
    id,
    sortOrder
}: {
    readonly idKey: VerticalRow['idKey'];
    readonly id: string;
    readonly sortOrder: number;
}) => ({
    id,
    [idKey]: LISTING_ID,
    url: `https://res.cloudinary.com/demo/image/upload/${id}.jpg`,
    publicId: `hospeda/dev/${id}`,
    caption: 'Vista panoramica',
    alt: 'Foto',
    description: undefined,
    attribution: null,
    moderationState: ModerationStatusEnum.APPROVED,
    state: 'visible' as const,
    isFeatured: false,
    sortOrder,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null
});

export const baseUrl = ({ tier, segment }: { readonly tier: string; readonly segment: string }) =>
    `/api/v1/${tier}/${segment}/${LISTING_ID}/media`;
