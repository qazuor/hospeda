/**
 * packages/service-core/test/services/venue/venue.featured-media.test.ts
 *
 * HOS-803 — `addVenueFeaturedMedia`, the venue/experience wiring of the shared
 * born-featured primitive.
 *
 * The primitive's policy is proved once, against a fake table, in
 * `test/services/media/add-featured-media.test.ts`. This file asserts only the
 * things the WIRING can get wrong and the primitive cannot:
 *
 *  - that the foreign key threaded into every read and write is `venueId`;
 *  - that the permission gate still runs before any of it;
 *  - that the outgoing cover is soft-deleted with the actor stamped on it;
 *  - and that the bug is actually fixed here too — a full gallery no longer
 *    blocks a cover replacement.
 *
 * Experience is the same code with one word changed, covered by its own twin.
 */

// ---- vi.mock MUST be first — hoisted by vitest ---------------------------

const mockScheduleRevalidation = vi.fn();

vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: vi.fn(() => ({ scheduleRevalidation: mockScheduleRevalidation }))
}));

const mockMediaModel = {
    findAll: vi.fn(),
    count: vi.fn(),
    findById: vi.fn(),
    findByVenue: vi.fn(),
    findFeatured: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    softDelete: vi.fn()
};

/** Clears an unresolved cover proposal: runs on every upload, apart from releasing the old cover. */
const dropCoverProposal = vi.fn(async (..._args: unknown[]) => 0);

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/db')>();
    // HOS-1642: these writes now record an owner-act event; the double keeps
    // the write off the (nonexistent) test database.
    const doubles = await import('../../helpers/owner-act-doubles');
    return {
        ...actual,
        domainEventModel: doubles.domainEventModelDouble,
        VenueMediaModel: vi.fn(function () {
            return {
                ...mockMediaModel,
                softDelete: (where: Record<string, unknown>, ...rest: unknown[]) =>
                    where.isCoverProposal
                        ? dropCoverProposal(where, ...rest)
                        : mockMediaModel.softDelete(where, ...rest)
            };
        }),
        lockListingCover: vi.fn(),
        withTransaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn({ __tx: true }))
    };
});

// ---------------------------------------------------------------------------

import { ModerationStatusEnum, PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addVenueFeaturedMedia } from '../../../src/services/venue/venue.media';
import type { Actor } from '../../../src/types';
import { runWithAdministrativeAuthorization } from '../../../src/utils/administrative-authorization';
import * as permissionUtils from '../../../src/utils/permission';

const VENUE_ID = '00000000-0000-4000-a000-000000000001';
const PREVIOUS_ID = '00000000-0000-4000-a000-000000000002';
const OWNER_ID = '00000000-0000-4000-a000-000000000003';

/** 30 for the venue and experience verticals — the cap this wiring must actually pass on. */
/** A full gallery at the old literal cap (HOS-2495 removed the literal; the cover stays exempt). */
const ENTITY_CAP = 30;

const PAYLOAD = { url: 'https://cdn.example.com/new-cover.jpg' };

function makeMediaRow(overrides: Record<string, unknown> = {}) {
    return {
        id: '00000000-0000-4000-a000-00000000000a',
        venueId: VENUE_ID,
        url: PAYLOAD.url,
        moderationState: ModerationStatusEnum.PENDING,
        state: 'visible' as const,
        isFeatured: true,
        sortOrder: 5,
        createdAt: new Date('2024-01-01'),
        updatedAt: new Date('2024-01-01'),
        ...overrides
    };
}

const ownerActor: Actor = {
    id: OWNER_ID,
    roles: [RoleEnum.VENUE_OWNER],
    permissions: [PermissionEnum.VENUE_EDIT_OWN]
};

const touristActor: Actor = {
    id: 'tourist-id',
    roles: [RoleEnum.USER],
    permissions: []
};

function makeVenueModel(entity: Record<string, unknown> | null = null) {
    return { findById: vi.fn().mockResolvedValue(entity) };
}

type ModelArg = Parameters<typeof addVenueFeaturedMedia>[0];

function arrangeGallery({
    galleryCount,
    previousFeatured
}: {
    galleryCount: number;
    previousFeatured: boolean;
}) {
    mockMediaModel.count.mockResolvedValue(galleryCount);
    mockMediaModel.findAll.mockResolvedValue({
        items: [{ sortOrder: galleryCount - 1 }],
        total: galleryCount
    });
    mockMediaModel.findFeatured.mockResolvedValue(
        previousFeatured ? makeMediaRow({ id: PREVIOUS_ID, sortOrder: 0 }) : null
    );
}

beforeEach(() => {
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.spyOn(permissionUtils, 'hasPermission').mockImplementation((actor, permission) =>
        (actor as Actor).permissions.includes(permission)
    );

    mockMediaModel.count.mockResolvedValue(0);
    mockMediaModel.findAll.mockResolvedValue({ items: [], total: 0 });
    mockMediaModel.findFeatured.mockResolvedValue(null);
    mockMediaModel.create.mockImplementation(async (row: Record<string, unknown>) =>
        makeMediaRow(row)
    );
    mockMediaModel.update.mockImplementation(async (_w: unknown, patch: Record<string, unknown>) =>
        makeMediaRow(patch)
    );
    mockMediaModel.softDelete.mockResolvedValue(1);
});

describe('addVenueFeaturedMedia (HOS-803)', () => {
    it('succeeds with the gallery exactly at the cap — the reported bug', async () => {
        const model = makeVenueModel({ id: VENUE_ID, ownerId: OWNER_ID });
        arrangeGallery({ galleryCount: ENTITY_CAP, previousFeatured: true });

        const result = await addVenueFeaturedMedia(model as unknown as ModelArg, ownerActor, {
            venueId: VENUE_ID,
            media: PAYLOAD
        });

        expect(result.error).toBeUndefined();
        expect(result.data?.media).toBeDefined();
    });

    it('creates the row already featured', async () => {
        const model = makeVenueModel({ id: VENUE_ID, ownerId: OWNER_ID });
        arrangeGallery({ galleryCount: ENTITY_CAP, previousFeatured: true });

        await addVenueFeaturedMedia(model as unknown as ModelArg, ownerActor, {
            venueId: VENUE_ID,
            media: PAYLOAD
        });

        const created = mockMediaModel.create.mock.calls[0]?.[0] as Record<string, unknown>;
        // Read the fields directly — `objectContaining` cannot see a key that
        // is missing, and missing is the failure being excluded.
        expect(created.isFeatured).toBe(true);
        expect(created.state).toBe('visible');
        expect(created.venueId).toBe(VENUE_ID);
    });

    it('persists a cover sent without a moderationState as APPROVED', async () => {
        const model = makeVenueModel({ id: VENUE_ID, ownerId: OWNER_ID });
        arrangeGallery({ galleryCount: 1, previousFeatured: false });

        await addVenueFeaturedMedia(model as unknown as ModelArg, ownerActor, {
            venueId: VENUE_ID,
            media: PAYLOAD
        });

        const created = mockMediaModel.create.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(created.moderationState).toBe(ModerationStatusEnum.APPROVED);
    });

    it('keeps an explicit PENDING moderationState on the cover', async () => {
        const model = makeVenueModel({ id: VENUE_ID, ownerId: OWNER_ID });
        arrangeGallery({ galleryCount: 1, previousFeatured: false });

        await addVenueFeaturedMedia(model as unknown as ModelArg, ownerActor, {
            venueId: VENUE_ID,
            media: { ...PAYLOAD, moderationState: ModerationStatusEnum.PENDING }
        });

        const created = mockMediaModel.create.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(created.moderationState).toBe(ModerationStatusEnum.PENDING);
        // Pending means proposed: the published cover stays in place (HOS-4530).
        expect(created.isFeatured).toBe(false);
        expect(created.isCoverProposal).toBe(true);
    });

    it('persists a cover sent without a moderationState as PENDING inside an ACC_15 scope', async () => {
        const model = makeVenueModel({ id: VENUE_ID, ownerId: OWNER_ID });
        arrangeGallery({ galleryCount: 1, previousFeatured: false });

        await runWithAdministrativeAuthorization({
            authorization: { action: 'ACC_15', subjectId: OWNER_ID },
            run: () =>
                addVenueFeaturedMedia(model as unknown as ModelArg, ownerActor, {
                    venueId: VENUE_ID,
                    media: PAYLOAD
                })
        });

        const created = mockMediaModel.create.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(created.moderationState).toBe(ModerationStatusEnum.PENDING);
        // Pending means proposed: the published cover stays in place (HOS-4530).
        expect(created.isFeatured).toBe(false);
        expect(created.isCoverProposal).toBe(true);
    });

    it('threads venueId, not another vertical key, through the reads and writes', async () => {
        const model = makeVenueModel({ id: VENUE_ID, ownerId: OWNER_ID });
        arrangeGallery({ galleryCount: 4, previousFeatured: true });

        await addVenueFeaturedMedia(model as unknown as ModelArg, ownerActor, {
            venueId: VENUE_ID,
            media: PAYLOAD
        });

        const created = mockMediaModel.create.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(created.venueId).toBe(VENUE_ID);

        const findFeaturedArg = mockMediaModel.findFeatured.mock.calls[0]?.[0] as Record<
            string,
            unknown
        >;
        expect(findFeaturedArg.venueId).toBe(VENUE_ID);

        // The swap moves the gallery by zero, so nothing counts it.
        expect(mockMediaModel.count).not.toHaveBeenCalled();
    });

    it('soft-deletes the previous cover, stamping the actor', async () => {
        const model = makeVenueModel({ id: VENUE_ID, ownerId: OWNER_ID });
        arrangeGallery({ galleryCount: 4, previousFeatured: true });

        const result = await addVenueFeaturedMedia(model as unknown as ModelArg, ownerActor, {
            venueId: VENUE_ID,
            media: PAYLOAD
        });

        expect(mockMediaModel.softDelete).toHaveBeenCalledTimes(1);
        const [where, deletedById] = mockMediaModel.softDelete.mock.calls[0] as [
            Record<string, unknown>,
            string
        ];
        expect(where.id).toBe(PREVIOUS_ID);
        // A soft delete must record WHO — see scripts/check-soft-delete-actor.ts.
        expect(deletedById).toBe(OWNER_ID);
        expect(result.data?.previousFeatured).toEqual({ id: PREVIOUS_ID });
    });

    it('deletes the previous cover at the cap too, so the gallery cannot grow', async () => {
        const model = makeVenueModel({ id: VENUE_ID, ownerId: OWNER_ID });
        arrangeGallery({ galleryCount: ENTITY_CAP, previousFeatured: true });

        const result = await addVenueFeaturedMedia(model as unknown as ModelArg, ownerActor, {
            venueId: VENUE_ID,
            media: PAYLOAD
        });

        // Unconditional, and never a demotion: the old cover leaves the table
        // rather than joining the gallery, so repeated swaps move no count.
        expect(result.error).toBeUndefined();
        expect(mockMediaModel.softDelete).toHaveBeenCalledTimes(1);

        // The single `update` clears `isFeatured` as part of the release
        // (HOS-803 C-1: softDelete alone leaves the row still flagged as the
        // cover, and a deleted-but-flagged row can be re-featured). It is not a
        // demotion — the soft delete follows it immediately.
        expect(mockMediaModel.update).toHaveBeenCalledTimes(1);
        const patch = mockMediaModel.update.mock.calls[0]?.[1] as Record<string, unknown>;
        expect(patch.isFeatured).toBe(false);
        expect(patch.state).toBeUndefined();
    });

    it('reports no previous cover when the listing had none', async () => {
        const model = makeVenueModel({ id: VENUE_ID, ownerId: OWNER_ID });
        arrangeGallery({ galleryCount: 2, previousFeatured: false });

        const result = await addVenueFeaturedMedia(model as unknown as ModelArg, ownerActor, {
            venueId: VENUE_ID,
            media: PAYLOAD
        });

        expect(mockMediaModel.softDelete).not.toHaveBeenCalled();
        expect(result.data?.previousFeatured).toBeNull();
        expect(dropCoverProposal.mock.calls.map(([where]) => where)).toEqual([
            { venueId: VENUE_ID, isCoverProposal: true, deletedAt: null }
        ]);
    });

    // ── Gates ──────────────────────────────────────────────────────────────

    it('returns NOT_FOUND when the listing does not exist', async () => {
        const model = makeVenueModel(null);

        const result = await addVenueFeaturedMedia(model as unknown as ModelArg, ownerActor, {
            venueId: VENUE_ID,
            media: PAYLOAD
        });

        expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expect(mockMediaModel.create).not.toHaveBeenCalled();
    });

    it('refuses an actor without VENUE_EDIT_OWN, before touching the table', async () => {
        const model = makeVenueModel({ id: VENUE_ID, ownerId: OWNER_ID });
        arrangeGallery({ galleryCount: 0, previousFeatured: false });

        const result = await addVenueFeaturedMedia(model as unknown as ModelArg, touristActor, {
            venueId: VENUE_ID,
            media: PAYLOAD
        });

        expect(result.error).toBeDefined();
        expect(mockMediaModel.create).not.toHaveBeenCalled();
    });

    it('rejects a payload with no url', async () => {
        const model = makeVenueModel({ id: VENUE_ID, ownerId: OWNER_ID });

        const result = await addVenueFeaturedMedia(model as unknown as ModelArg, ownerActor, {
            venueId: VENUE_ID,
            media: {} as never
        });

        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(mockMediaModel.create).not.toHaveBeenCalled();
    });
});
