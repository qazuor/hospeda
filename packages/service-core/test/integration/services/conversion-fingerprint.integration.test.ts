/**
 * HOS-55 U13.6 — the plan of a conversion against PostgreSQL: what changes its hash and what does
 * not, who may see it, and that nothing of it writes on the listings.
 *
 * It works on committed rows, not in one rolled-back transaction: there `now()` never advances, so
 * a moved `updated_at` could not be told apart.
 */
import {
    accommodationConversions,
    accommodationMedia,
    accommodationOccupancy,
    accommodationReviews,
    accommodations,
    conversations,
    type DrizzleClient,
    domainEvent,
    eq,
    features,
    inArray,
    rAccommodationFeature,
    sql
} from '@repo/db';
import {
    AccommodationTypeEnum,
    LifecycleStatusEnum,
    ModerationStatusEnum,
    PermissionEnum,
    RoleEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
    AccommodationConversionService,
    computeConversionPlanHash,
    readConversionSource
} from '../../../src/services/accommodation-conversion';
import { withConversionSnapshot } from '../../../src/services/accommodation-conversion/conversion-planning';
import { AccommodationReviewService } from '../../../src/services/accommodationReview/accommodationReview.service';
import { extractPostgresErrorCause } from '../../../src/utils/postgres-error-cause';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    expectError,
    flagsOn,
    ownerActor,
    planFor,
    reachStatus,
    readConversion,
    seedListings,
    seedStaff,
    seedUser,
    staffActor,
    storedHash
} from './accommodation-conversion.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

const service = new AccommodationConversionService({
    flags: flagsOn,
    readUnitLimit: async () => 1,
    readPhotoCaps: async () => ({ gallery: 15, unitGroup: 5 })
});
let ownerId: string;
/** Every owner with committed listings, for the cleanup. */
let owners: string[] = [];
let adminId: string;
let targetId: string;
let sourceId: string;
let conversionId: string;

/** Adds a photo, returning its id. */
async function addPhoto(accommodationId: string, isFeatured = false): Promise<string> {
    const id = crypto.randomUUID();
    await getServiceTestDb()
        .insert(accommodationMedia)
        .values({
            id,
            accommodationId,
            url: `https://example.com/${id}.jpg`,
            moderationState: 'APPROVED',
            isFeatured,
            sortOrder: isFeatured ? 0 : 1
        });
    return id;
}

/** The hash the server gives today to the saved plan. */
const hashNow = async (): Promise<string> =>
    (await service.preview({ actor: staffActor(adminId), conversionId })).planHash;

const listingUpdatedAt = async (id: string): Promise<number | undefined> => {
    const [row] = await getServiceTestDb()
        .select({ updatedAt: accommodations.updatedAt })
        .from(accommodations)
        .where(eq(accommodations.id, id));
    return row?.updatedAt.getTime();
};

beforeAll(() => {
    getServiceTestDb();
});

afterAll(async () => {
    await closeServiceTestPool();
});

beforeEach(async () => {
    const db = getServiceTestDb();
    const scenario = await seedListings(db, 2);
    ownerId = scenario.ownerId;
    owners = [ownerId];
    [targetId, sourceId] = scenario.listingIds as [string, string];
    await db
        .update(accommodations)
        .set({ type: AccommodationTypeEnum.CABIN })
        .where(eq(accommodations.ownerId, ownerId));
    await addPhoto(targetId, true);
    // A second one of the target, so that its group has a photo too.
    await addPhoto(targetId);
    await addPhoto(sourceId, true);
    adminId = await seedStaff(db);
    const conversion = await reachStatus(
        service,
        db,
        { ownerId, targetId, sourceId },
        adminId,
        'PREPARED'
    );
    conversionId = conversion.id;
});

/** The rows are committed: left behind, the listings and reviews reach the searches of other suites. */
afterEach(async () => {
    const db = getServiceTestDb();
    await db.delete(accommodationConversions).where(eq(accommodationConversions.ownerId, ownerId));
    await db.delete(conversations).where(eq(conversations.accommodationId, sourceId));
    await db.delete(accommodations).where(inArray(accommodations.ownerId, owners));
});

describe('fingerprint of a conversion (AC-18.3, AC-18.21)', () => {
    it('changes when a photo is uploaded, though the listing row does not move', async () => {
        const db = getServiceTestDb();
        const conversion = await readConversion(db, conversionId);
        const plan = await planFor(db, conversionId);
        const hash = async () =>
            computeConversionPlanHash({
                plan,
                source: await readConversionSource({ conversion, tx: db })
            });
        const before = await hash();
        const movedAt = await listingUpdatedAt(sourceId);

        await addPhoto(sourceId);

        expect(await listingUpdatedAt(sourceId)).toBe(movedAt);
        expect(await hash()).not.toBe(before);
    });

    it('changes when a photo is edited or deleted', async () => {
        const db = getServiceTestDb();
        const before = await hashNow();
        await db
            .update(accommodationMedia)
            .set({ caption: 'New' })
            .where(eq(accommodationMedia.accommodationId, sourceId));
        expect(await hashNow()).not.toBe(before);

        await db
            .update(accommodationMedia)
            .set({ deletedAt: new Date() })
            .where(eq(accommodationMedia.accommodationId, sourceId));
        // The plan names a photo that is gone.
        await expectError(hashNow(), ServiceErrorCode.CONVERSION_STALE);
    });

    it('does not change with a review, pending or published, though the listing row moves', async () => {
        const db = getServiceTestDb();
        const reviews = new AccommodationReviewService({ logger: createLoggerMock() });
        const before = await hashNow();
        const movedAt = await listingUpdatedAt(sourceId);
        const touristId = crypto.randomUUID();
        await seedUser(db, touristId, 'Staff');

        const created = await reviews.create(
            {
                id: touristId,
                roles: [RoleEnum.USER],
                permissions: [PermissionEnum.ACCOMMODATION_REVIEW_CREATE]
            },
            {
                userId: touristId,
                accommodationId: sourceId,
                lifecycleState: LifecycleStatusEnum.ACTIVE,
                title: 'Good stay',
                content: 'The stay was excellent.',
                rating: {
                    cleanliness: 5,
                    hospitality: 5,
                    services: 5,
                    accuracy: 5,
                    communication: 5,
                    location: 5
                }
            }
        );
        expect(created.error).toBeUndefined();
        const reviewId = created.data?.id ?? '';
        await db
            .update(accommodationReviews)
            .set({ moderationState: 'PENDING' })
            .where(eq(accommodationReviews.id, reviewId));
        expect(await hashNow()).toBe(before);

        const published = await reviews.moderateReview({
            id: reviewId,
            decision: ModerationStatusEnum.APPROVED,
            actor: {
                id: adminId,
                roles: [RoleEnum.ADMIN],
                permissions: [PermissionEnum.ACCOMMODATION_REVIEW_MODERATE]
            }
        });
        expect(published.error).toBeUndefined();
        expect(await listingUpdatedAt(sourceId)).not.toBe(movedAt);
        expect(await hashNow()).toBe(before);
        const { preview } = await service.preview({ actor: staffActor(adminId), conversionId });
        expect(preview.moves.reviews).toBe(1);
    });

    it('changes when an origin gets a feature, which the preview names as lost', async () => {
        const db = getServiceTestDb();
        const before = await hashNow();
        const id = crypto.randomUUID();
        await db
            .insert(features)
            .values({ id, slug: `feature-${id.slice(0, 8)}`, category: 'LOCATION' });
        await db.insert(rAccommodationFeature).values({ accommodationId: sourceId, featureId: id });
        expect(await hashNow()).not.toBe(before);
        const { preview } = await service.preview({ actor: staffActor(adminId), conversionId });
        expect(preview.lost.featureIds).toEqual([id]);
    });

    it('changes with the recorded first publication, which orders the units', async () => {
        const before = await hashNow();
        await getServiceTestDb()
            .insert(domainEvent)
            .values({
                eventType: 'listing.status_changed',
                entityType: 'accommodation',
                entityId: sourceId,
                actorType: 'job',
                occurredAt: new Date('2020-01-01T00:00:00Z'),
                changes: [{ field: 'publicationStatus', old: 'DRAFT', new: 'PUBLISHED' }],
                correlationId: crypto.randomUUID()
            });
        expect(await hashNow()).not.toBe(before);
    });

    it('does not change with an inquiry nor with a booked day', async () => {
        const db = getServiceTestDb();
        const before = await hashNow();
        await db.insert(conversations).values({ accommodationId: sourceId, userId: ownerId });
        await db.insert(accommodationOccupancy).values({
            accommodationId: sourceId,
            date: '2027-01-10',
            source: 'MANUAL',
            createdById: ownerId
        });
        expect(await hashNow()).toBe(before);
        const { preview } = await service.preview({ actor: staffActor(adminId), conversionId });
        expect(preview.moves.conversations).toBe(1);
    });
});

describe('the hash is the one of the server', () => {
    const save = (plan: unknown, extra: object = {}) =>
        service.savePlan({
            actor: staffActor(adminId),
            conversionId,
            input: { plan, ...extra }
        });

    it('stores its own when it saves, and refuses one from the client', async () => {
        const db = getServiceTestDb();
        const plan = await planFor(db, conversionId);
        const saved = await save(plan);
        expect(saved.planHash).toBe(await hashNow());
        await expectError(
            save(plan, { planHash: 'from-client' }),
            ServiceErrorCode.VALIDATION_ERROR
        );
        expect(await storedHash(db, conversionId)).toBe(saved.planHash);
    });

    it('computes it again when it sends', async () => {
        const db = getServiceTestDb();
        const saved = await storedHash(db, conversionId);
        await db
            .update(accommodations)
            .set({ name: 'Renamed' })
            .where(eq(accommodations.id, sourceId));
        const sent = await service.send({ actor: staffActor(adminId), conversionId });
        expect(sent.planHash).not.toBe(saved);
        expect(sent.planHash).toBe(await hashNow());
    });

    it('does not send a plan that no longer fits the listings', async () => {
        await addPhoto(sourceId);
        await expectError(
            service.send({ actor: staffActor(adminId), conversionId }),
            ServiceErrorCode.CONVERSION_STALE
        );
        expect((await readConversion(getServiceTestDb(), conversionId)).status).toBe('PREPARED');
    });

    it('refuses a plan with a photo or a listing of somebody else', async () => {
        const db = getServiceTestDb();
        const stranger = await seedListings(db, 1);
        owners.push(stranger.ownerId);
        const [strangerListing] = stranger.listingIds as [string];
        const foreignPhoto = await addPhoto(strangerListing);
        const plan = await planFor(db, conversionId);

        await expectError(
            save({
                ...plan,
                photos: [...plan.photos, { destination: 'GENERAL', photoId: foreignPhoto }]
            }),
            ServiceErrorCode.VALIDATION_ERROR
        );
        await expectError(
            save({ ...plan, texts: { ...plan.texts, name: strangerListing } }),
            ServiceErrorCode.VALIDATION_ERROR
        );
    });
});

describe('proposal and preview (AC-18.1, AC-18.11)', () => {
    it('writes nothing', async () => {
        const db = getServiceTestDb();
        // Only the rows of this conversion: other test files write in the same database.
        const listingIds = [targetId, sourceId];
        const tables: readonly (readonly [table: string, column: string, ids: string[]])[] = [
            ['accommodations', 'id', listingIds],
            ['accommodation_media', 'accommodation_id', listingIds],
            ['accommodation_unit_group', 'accommodation_id', listingIds],
            ['accommodation_unit', 'accommodation_id', listingIds],
            ['accommodation_conversion', 'id', [conversionId]],
            ['accommodation_conversion_source', 'conversion_id', [conversionId]],
            ['domain_event', 'entity_id', [...listingIds, conversionId]]
        ];
        const dump = async () => {
            const parts: unknown[] = [];
            for (const [table, column, ids] of tables) {
                const { rows } = await db.execute(
                    sql`SELECT t::text AS content FROM ${sql.identifier(table)} t WHERE ${sql.identifier(column)}::text = ANY(${sql.param(ids)}::text[]) ORDER BY 1`
                );
                parts.push([table, rows]);
            }
            return parts;
        };
        const before = await dump();
        expect(before).toContainEqual(['accommodations', [expect.anything(), expect.anything()]]);
        const plan = await service.propose({ actor: staffActor(adminId), conversionId });
        await service.preview({ actor: staffActor(adminId), conversionId, plan });
        await service.preview({ actor: staffActor(adminId), conversionId });
        expect(await dump()).toEqual(before);
    });

    it('leaves a photo that already was archived out of every gallery', async () => {
        const db = getServiceTestDb();
        const photoId = await addPhoto(sourceId);
        await db
            .update(accommodationMedia)
            .set({ state: 'archived' })
            .where(eq(accommodationMedia.id, photoId));
        const { photos } = await service.propose({ actor: staffActor(adminId), conversionId });
        expect(photos).toHaveLength(4);
        expect(photos).toContainEqual({ destination: 'ARCHIVED', photoId });
    });

    it('names the unit that would be stored under the cap of the owner', async () => {
        const db = getServiceTestDb();
        await db
            .update(accommodations)
            .set({
                price: { price: 100, currency: 'ARS' },
                extraInfo: { capacity: 2, minNights: 1, bedrooms: 1, bathrooms: 1 }
            } as never)
            .where(eq(accommodations.ownerId, ownerId));
        const photoId = await addPhoto(targetId);
        const proposal = await service.propose({ actor: staffActor(adminId), conversionId });
        const plan = {
            ...proposal,
            photos: proposal.photos.map((item) =>
                item.photoId === photoId
                    ? { destination: 'GROUP', photoId, groupId: proposal.groups[0]?.id }
                    : item
            )
        };
        const { preview } = await service.preview({
            actor: staffActor(adminId),
            conversionId,
            plan
        });
        expect(preview.plan).toMatchObject({ maxUnits: 1, unitsInUse: 0 });
        expect(preview.plan.units.map(({ status }) => status).sort()).toEqual([
            'PUBLISHED',
            'STORED'
        ]);
    });

    it('dates a listing taken down for lack of coverage, with no recorded publication, by its creation', async () => {
        const db = getServiceTestDb();
        await db
            .update(accommodations)
            .set({ publicationStatus: 'UNPUBLISHED_BY_BILLING' })
            .where(eq(accommodations.id, sourceId));
        const source = await readConversionSource({
            conversion: await readConversion(db, conversionId),
            tx: db
        });
        const listing = source.listings.find(({ id }) => id === sourceId);
        expect(listing?.firstPublishedAt).toEqual(listing?.createdAt);
    });

    it('answers 404 to an outsider, and to the owner until it is sent', async () => {
        const preview = (id: string) => service.preview({ actor: ownerActor(id), conversionId });
        const outsider = crypto.randomUUID();
        await expectError(preview(outsider), ServiceErrorCode.NOT_FOUND);
        await expectError(
            service.propose({ actor: ownerActor(outsider), conversionId }),
            ServiceErrorCode.NOT_FOUND
        );
        await expectError(preview(ownerId), ServiceErrorCode.NOT_FOUND);
        await expectError(
            service.propose({ actor: ownerActor(ownerId), conversionId }),
            ServiceErrorCode.FORBIDDEN
        );

        const sent = await service.send({ actor: staffActor(adminId), conversionId });
        expect((await preview(ownerId)).planHash).toBe(sent.planHash);
        await expectError(preview(outsider), ServiceErrorCode.NOT_FOUND);
        await expectError(
            service.preview({ actor: ownerActor(ownerId), conversionId, plan: {} }),
            ServiceErrorCode.FORBIDDEN
        );
    });

    it('refuses to plan over a conversion that ended', async () => {
        await service.cancel({ actor: staffActor(adminId), conversionId });
        await expectError(
            service.propose({ actor: staffActor(adminId), conversionId }),
            ServiceErrorCode.CONVERSION_STALE
        );
    });
});

describe('withConversionSnapshot', () => {
    const readPhotos = (tx: DrizzleClient) =>
        tx
            .select({ id: accommodationMedia.id })
            .from(accommodationMedia)
            .where(eq(accommodationMedia.accommodationId, sourceId));

    it('does not see what another connection commits between two reads', async () => {
        await withConversionSnapshot(
            async (tx) => {
                expect(await readPhotos(tx)).toHaveLength(1);
                await addPhoto(sourceId);
                expect(await readPhotos(tx)).toHaveLength(1);
            },
            { readOnly: true }
        );
        expect(await readPhotos(getServiceTestDb())).toHaveLength(2);
    });

    it('cannot write when it is read-only', async () => {
        const write = withConversionSnapshot(
            (tx) =>
                tx
                    .update(accommodations)
                    .set({ name: 'Written' })
                    .where(eq(accommodations.id, sourceId)),
            { readOnly: true }
        ).catch((error: unknown) => extractPostgresErrorCause(error)?.code);
        expect(await write).toBe('25006');
    });
});
