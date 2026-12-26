/**
 * HOS-4143 (AC-F2-2.3, AC-F2-2.4): moderating a hosted video of the three verticals through
 * the real HTTP stack and a real PostgreSQL.
 *
 * The bug: the decision was written whatever state the video was in, so of two operators
 * deciding on the same card the last one silently overwrote the first.
 */
import {
    accommodationVideoAssetModel,
    experienceVideoAssetModel,
    getDb,
    sql,
    venueVideoAssetModel
} from '@repo/db';
import { PermissionEnum, PublicationStatusEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    actorHeaders,
    createListing,
    createOwner,
    createVerticalDestination,
    createVerticalListing
} from '../listing-publication/publication-routes.helpers';

const app = initApp();

const MODERATOR_PERMISSIONS = [
    PermissionEnum.ACCESS_API_PUBLIC,
    PermissionEnum.ACCESS_API_PRIVATE,
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.ACCESS_API_ADMIN,
    PermissionEnum.LISTING_MODERATE
];

const READY = { bytes: 10, durationMs: 30_000, width: 1280, height: 720 };
const publicId = (listingId: string) => `hospeda/test/${listingId}/video/${crypto.randomUUID()}`;

type ListingInput = Omit<Parameters<typeof createListing>[0], 'complete'>;

const listingCase = (
    vertical: typeof VerticalEnum.VENUE | typeof VerticalEnum.EXPERIENCE,
    model: typeof venueVideoAssetModel
) => ({
    createListing: (input: ListingInput) => createVerticalListing({ ...input, vertical }),
    reserve: (listingId: string) =>
        model.reserveSlot({ listingId, providerPublicId: publicId(listingId) }),
    markReady: (id: string) => model.markReady({ id, ...READY }),
    softDelete: (id: string, listingId: string) =>
        model.softDeleteAndQueueCleanup({ id, listingId }),
    findLive: (listingId: string) => model.findLiveByListing({ listingId }),
    findPublic: (listingId: string) => model.findPublicCandidate({ listingId })
});

const CASES = [
    {
        name: 'accommodations',
        table: 'accommodation_video_asset',
        createListing: (input: ListingInput) => createListing(input),
        reserve: (accommodationId: string) =>
            accommodationVideoAssetModel.reserveSlot({
                accommodationId,
                providerPublicId: publicId(accommodationId)
            }),
        markReady: (id: string) => accommodationVideoAssetModel.markReady({ id, ...READY }),
        softDelete: (id: string, accommodationId: string) =>
            accommodationVideoAssetModel.softDeleteAndQueueCleanup({ id, accommodationId }),
        findLive: (accommodationId: string) =>
            accommodationVideoAssetModel.findLiveByAccommodation({ accommodationId }),
        findPublic: (accommodationId: string) =>
            accommodationVideoAssetModel.findPublicCandidate({ accommodationId })
    },
    {
        name: 'venues',
        table: 'venue_video_asset',
        ...listingCase(VerticalEnum.VENUE, venueVideoAssetModel)
    },
    {
        name: 'experiences',
        table: 'experience_video_asset',
        ...listingCase(VerticalEnum.EXPERIENCE, experienceVideoAssetModel)
    }
];

interface ModerateBody {
    readonly data?: { readonly moderationState?: string; readonly rejectionReason?: string | null };
    readonly error?: {
        readonly code?: string;
        readonly reason?: string;
        readonly details?: unknown;
    };
}

describe('PATCH /admin/{vertical}/:id/videos/:assetId/moderation: expected state (HOS-4143)', () => {
    beforeAll(async () => {
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        await testDb.setup();
        validateApiEnv();
    });
    beforeEach(async () => testDb.clean());
    afterAll(async () => testDb.teardown());

    describe.each(CASES)('$name', (vertical) => {
        let listingId: string;
        let assetId: string;
        let firstModerator: string;
        let secondModerator: string;

        beforeEach(async () => {
            listingId = await vertical.createListing({
                ownerId: (await createOwner()).id,
                destinationId: await createVerticalDestination(),
                status: PublicationStatusEnum.PUBLISHED
            });
            firstModerator = (await createOwner()).id;
            secondModerator = (await createOwner()).id;
            const reserved = await vertical.reserve(listingId);
            if (!reserved) throw new Error('Video reservation failed');
            assetId = reserved.id;
        });

        async function decide(input: {
            readonly moderatorId?: string;
            readonly body: Record<string, unknown>;
        }) {
            const res = await app.request(
                `/api/v1/admin/${vertical.name}/${listingId}/videos/${assetId}/moderation`,
                {
                    method: 'PATCH',
                    headers: actorHeaders({
                        id: input.moderatorId ?? firstModerator,
                        role: RoleEnum.ADMIN,
                        permissions: MODERATOR_PERMISSIONS
                    }),
                    body: JSON.stringify(input.body)
                }
            );
            return { status: res.status, body: (await res.json()) as ModerateBody };
        }

        it('lets one of two simultaneous decisions win and answers 409 to the other', async () => {
            // Arrange: a third connection holds the row, so both decisions reach the database
            // before either can write.
            await vertical.markReady(assetId);
            let release: () => void = () => undefined;
            const gate = new Promise<void>((resolve) => {
                release = resolve;
            });
            let markLocked: () => void = () => undefined;
            const locked = new Promise<void>((resolve) => {
                markLocked = resolve;
            });
            const holder = getDb().transaction(async (tx) => {
                await tx.execute(
                    sql`SELECT id FROM ${sql.identifier(vertical.table)} WHERE id = ${assetId} FOR UPDATE`
                );
                markLocked();
                await gate;
            });
            await locked;

            // Act
            const approve = decide({ body: { decision: 'APPROVED', expectedState: 'PENDING' } });
            const reject = decide({
                moderatorId: secondModerator,
                body: { decision: 'REJECTED', rejectionReason: 'Blurry', expectedState: 'PENDING' }
            });
            let waiting = 0;
            for (let attempt = 0; attempt < 200 && waiting < 2; attempt += 1) {
                const probe = await getDb().execute(
                    sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'
                        AND query ILIKE ${`update "${vertical.table}"%`}`
                );
                waiting = (probe.rows[0] as { n: number }).n;
                if (waiting < 2) await new Promise((resolve) => setTimeout(resolve, 25));
            }
            release();
            await holder;
            const [approved, rejected] = await Promise.all([approve, reject]);

            // Assert
            expect(waiting).toBe(2);
            expect([approved.status, rejected.status].sort()).toEqual([200, 409]);
            const approveWon = approved.status === 200;
            const winner = approveWon
                ? { moderationState: 'APPROVED', reviewedById: firstModerator }
                : { moderationState: 'REJECTED', reviewedById: secondModerator };
            expect((approveWon ? rejected : approved).body.error).toMatchObject({
                code: 'ALREADY_EXISTS',
                reason: 'MODERATION_ALREADY_RESOLVED',
                details: { currentState: winner.moderationState }
            });
            expect(await vertical.findLive(listingId)).toMatchObject(winner);
        });

        it('rejects with its reason, keeps it private, and refuses a late decision', async () => {
            await vertical.markReady(assetId);

            const rejected = await decide({
                body: { decision: 'REJECTED', rejectionReason: 'Blurry', expectedState: 'PENDING' }
            });
            const late = await decide({
                moderatorId: secondModerator,
                body: { decision: 'APPROVED', expectedState: 'PENDING' }
            });

            expect(rejected.status).toBe(200);
            expect(rejected.body.data).toMatchObject({
                moderationState: 'REJECTED',
                rejectionReason: 'Blurry'
            });
            expect(late.status).toBe(409);
            expect(late.body.error?.details).toEqual({ currentState: 'REJECTED' });
            expect(await vertical.findLive(listingId)).toMatchObject({
                moderationState: 'REJECTED',
                rejectionReason: 'Blurry',
                reviewedById: firstModerator
            });
            expect(await vertical.findPublic(listingId)).toBeNull();
        });

        it('answers 404, not 409, for an unprocessed video and for a deleted one', async () => {
            const body = { decision: 'APPROVED', expectedState: 'REJECTED' };

            const unprocessed = await decide({ body });
            await vertical.markReady(assetId);
            const resolved = await decide({ body });
            await vertical.softDelete(assetId, listingId);
            const deleted = await decide({ body });

            expect([unprocessed.status, resolved.status, deleted.status]).toEqual([404, 409, 404]);
            expect(deleted.body.error?.code).toBe('NOT_FOUND');
        });

        it('without expectedState the last decision applies, as before', async () => {
            await vertical.markReady(assetId);
            await decide({ body: { decision: 'REJECTED', rejectionReason: 'Blurry' } });

            const again = await decide({
                moderatorId: secondModerator,
                body: { decision: 'APPROVED' }
            });

            expect(again.status).toBe(200);
            expect((await vertical.findPublic(listingId))?.reviewedById).toBe(secondModerator);
        });
    });
});
