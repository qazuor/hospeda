/**
 * The daily reconciler over complexes and hotels, on the production ports and a real database
 * (HOS-55, U4.7): a lost coverage notice ends as the notice would have left it, a second run
 * changes nothing, drifted derived values are fixed and logged, and publishing counts the places
 * as the distribution of the cap does.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodationMedia,
    accommodations,
    accommodationUnits,
    emailOutbox,
    eq,
    getDb,
    inArray,
    listingPublicationModel,
    subscriptions
} from '@repo/db';
import { LimitKeyEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { recomputeUnitDerivedFields } from '@repo/service-core';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { runDailyCoverageReconciler } from '../../../../../packages/verticals/src/publication/coverage-reconciler';
import { publishListing } from '../../../../../packages/verticals/src/publication/publish-listing';
import { listingInactivityArchiveJob } from '../../../src/cron/jobs/listing-inactivity-archive.job';
import { listingRetentionPassJob } from '../../../src/cron/jobs/listing-retention-pass.job';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { getCoverageNotices } from '../../../src/utils/listing-access/coverage-notices';
import { getListingAccessPorts } from '../../../src/utils/listing-access/ports';
import {
    drainListingCoverageRecalculations,
    subscribeListingCoverageRecalculation
} from '../../../src/utils/listing-publication/coverage-listener';
import { getListingPublicationPorts } from '../../../src/utils/listing-publication/ports';
import { getListingReconcilerPorts } from '../../../src/utils/listing-publication/reconciler-ports';
import { apiLogger } from '../../../src/utils/logger';
import { testDb } from '../../e2e/setup/test-database';
import { agedUnits, type Limits, seedPlan, unitsOf } from '../billing/unit-downgrade.helpers';
import {
    createListing,
    createOwner,
    createVerticalDestination,
    ensureAccommodationCatalog
} from './publication-routes.helpers';
import { ownerWithPlan, seedUnits } from './unit-publication.helpers';

// A working cache: without Redis every read is fresh and a stale cap cannot happen.
vi.mock('../../../src/utils/redis', async (importOriginal) => {
    const values = new Map<string, string>();
    const client = {
        get: async (key: string) => values.get(key) ?? null,
        hget: async (key: string, field: string) => values.get(`${key}/${field}`) ?? null,
        hset: async (key: string, field: string, value: string) =>
            values.set(`${key}/${field}`, value),
        pexpire: async () => 1,
        incr: async (key: string) => {
            const next = Number(values.get(key) ?? 0) + 1;
            values.set(key, String(next));
            return next;
        }
    };
    return {
        ...(await importOriginal<typeof import('../../../src/utils/redis')>()),
        getRedisClient: async () => client
    };
});

const vertical: VerticalEnum.ACCOMMODATION = VerticalEnum.ACCOMMODATION;
const NOW = new Date('2026-10-10T12:00:00.000Z');
const LONG_AGO = new Date('2025-09-01T00:00:00.000Z');
const { DRAFT, PUBLISHED, UNPUBLISHED_BY_BILLING, ARCHIVED } = PublicationStatusEnum;
const COMPLEX = LimitKeyEnum.MAX_COMPLEX_UNITS;
const LISTINGS = LimitKeyEnum.MAX_ACCOMMODATIONS;
const PER_UNIT = LimitKeyEnum.MAX_PHOTOS_PER_UNIT;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock: { now: () => NOW } });
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => testDb.teardown());

const reconcile = async () => {
    const result = await runDailyCoverageReconciler({ ports: getListingReconcilerPorts() });
    expect(result.failures).toEqual([]);
    return result;
};

/** An owner with a paid plan that can be changed behind the back of the notices. */
async function subscriber(limits: Limits) {
    const { id: ownerId } = await createOwner();
    const source = await seedPlan(limits);
    const [subscription] = await getDb()
        .insert(subscriptions)
        .values({
            userId: ownerId,
            vertical,
            ...source,
            paymentMethod: 'CARD',
            status: 'ACTIVE',
            class: 'PRINCIPAL'
        })
        .returning({ id: subscriptions.id });
    if (!subscription) throw new Error('Subscription insert failed');
    const change = async (values: Partial<typeof subscriptions.$inferInsert>) => {
        await getDb()
            .update(subscriptions)
            .set(values)
            .where(eq(subscriptions.id, subscription.id));
    };
    /** Changes the plan and emits nothing: the notice was lost. */
    const moveTo = async (next: Limits) => change(await seedPlan(next));
    return { ownerId, change, moveTo };
}

/** Stores the derived values of a seeded listing, as its services would have. */
const settle = (listingId: string) =>
    getDb().transaction((tx) =>
        recomputeUnitDerivedFields({ accommodationId: listingId, cause: 'COMPOSITION', tx })
    );

const cachedCap = async (userId: string) =>
    (await getListingAccessPorts().effectiveSet({ userId, vertical })).limits.get({
        key: COMPLEX,
        userId,
        vertical
    });

const statusesOf = async (ownerId: string) =>
    (await unitsOf(ownerId)).map(({ status }) => status).sort();

const listingOf = async (listingId: string) => {
    const [row] = await getDb()
        .select()
        .from(accommodations)
        .where(eq(accommodations.id, listingId));
    if (!row) throw new Error('Listing not found');
    return row;
};

const mailsOf = (ownerId: string) =>
    getDb().select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, ownerId));

const photoStates = async (listingId: string) =>
    (
        await getDb()
            .select({ state: accommodationMedia.state })
            .from(accommodationMedia)
            .where(eq(accommodationMedia.accommodationId, listingId))
    )
        .map(({ state }) => state)
        .sort();

const store = (unitIds: readonly string[]) =>
    getDb()
        .update(accommodationUnits)
        .set({ status: 'STORED', storedAt: LONG_AGO })
        .where(inArray(accommodationUnits.id, [...unitIds]));

const archivedFrom = async (listingId: string, from: PublicationStatusEnum) =>
    getDb().transaction((tx) =>
        listingPublicationModel.insertStatusChangedEvent({
            tx: tx as never,
            vertical,
            listingId,
            from,
            to: ARCHIVED,
            actorType: 'job',
            correlationId: randomUUID()
        })
    );

describe('a lost coverage notice (AC-16.11)', () => {
    const full = { [LISTINGS]: 5, [COMPLEX]: 5, [PER_UNIT]: 10 };
    const lower = { [LISTINGS]: 5, [COMPLEX]: 2, [PER_UNIT]: 4 };

    /** A complex with 5 units and 10 photos in its group. */
    async function complexOfFive() {
        const owner = await subscriber(full);
        const seeded = await agedUnits({ ownerId: owner.ownerId, published: 5, photo: false });
        await getDb()
            .insert(accommodationMedia)
            .values(
                Array.from({ length: 10 }, (_, index) => ({
                    accommodationId: seeded.listingId,
                    unitGroupId: seeded.groupId,
                    url: `https://example.test/${index}.jpg`,
                    moderationState: 'APPROVED' as const,
                    sortOrder: index
                }))
            );
        await settle(seeded.listingId);
        return { ...owner, ...seeded };
    }

    const shapeOf = async (owner: Awaited<ReturnType<typeof complexOfFive>>) => {
        const units = await unitsOf(owner.ownerId);
        const listing = await listingOf(owner.listingId);
        return {
            units: owner.published.map((id) => units.find((unit) => unit.id === id)?.status),
            status: listing.publicationStatus,
            price: listing.price,
            extraInfo: listing.extraInfo,
            photos: await photoStates(owner.listingId)
        };
    };

    it('leaves units and photos as the notice would, with the old cap still cached', async () => {
        const noticed = await complexOfFive();
        const stop = subscribeListingCoverageRecalculation();
        await noticed.moveTo(lower);
        await getCoverageNotices().emitCoverageChanged({
            userId: noticed.ownerId,
            vertical,
            sourceType: 'SUBSCRIPTION',
            change: 'CHANGED'
        });
        await drainListingCoverageRecalculations();
        stop();

        const lost = await complexOfFive();
        expect(await cachedCap(lost.ownerId)).toBe(5);
        await lost.moveTo(lower);
        expect(await cachedCap(lost.ownerId)).toBe(5);

        const result = await reconcile();

        expect(result).toMatchObject({ unitsStored: 3, unitsReturned: 0, photosArchived: 6 });
        const expected = await shapeOf(noticed);
        expect(expected.units).toEqual(['PUBLISHED', 'PUBLISHED', 'STORED', 'STORED', 'STORED']);
        expect(await shapeOf(lost)).toEqual(expected);
        expect(await mailsOf(lost.ownerId)).toHaveLength((await mailsOf(noticed.ownerId)).length);
    });

    it('a second run changes no unit and enqueues no mail (AC-16.12)', async () => {
        const owner = await complexOfFive();
        await owner.moveTo(lower);
        await reconcile();
        const state = async () => ({
            units: await unitsOf(owner.ownerId),
            listing: await shapeOf(owner),
            mails: (await mailsOf(owner.ownerId)).length
        });
        const before = await state();
        expect(before.mails).toBeGreaterThan(0);

        const second = await reconcile();

        expect(second).toMatchObject({
            lowered: 0,
            restored: 0,
            unitsStored: 0,
            unitsReturned: 0,
            derivedFixed: 0,
            photosArchived: 0
        });
        expect(await state()).toEqual(before);
    });

    it('a higher cap brings the stored units back', async () => {
        const owner = await subscriber({ [COMPLEX]: 2 });
        const { listingId, published } = await agedUnits({ ownerId: owner.ownerId, published: 5 });
        await store(published.slice(2));
        await settle(listingId);
        expect(await cachedCap(owner.ownerId)).toBe(2);
        await owner.moveTo({ [COMPLEX]: 4 });

        const result = await reconcile();

        expect(result).toMatchObject({ unitsReturned: 2, unitsStored: 0 });
        expect(await statusesOf(owner.ownerId)).toEqual([
            'PUBLISHED',
            'PUBLISHED',
            'PUBLISHED',
            'PUBLISHED',
            'STORED'
        ]);
    });

    it('a hidden hotel that cannot come back does not keep the place from a stored room', async () => {
        /** One room to give: a hidden incomplete hotel seems to hold it, and another waits. */
        async function hotels() {
            const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_HOTEL_ROOMS]: 1 }, 'HOTEL');
            const family = 'HOTEL' as const;
            const hidden = await seedUnits({
                ownerId,
                family,
                published: 1,
                broken: 1,
                status: UNPUBLISHED_BY_BILLING,
                complete: false
            });
            const waiting = await seedUnits({ ownerId, family, published: 1, complete: true });
            await store(waiting.published);
            await settle(hidden.listingId);
            await settle(waiting.listingId);
            const shape = async () => {
                const units = await unitsOf(ownerId);
                const statusOf = (id: string | undefined) =>
                    units.find((unit) => unit.id === id)?.status;
                const listings = await Promise.all(
                    [hidden, waiting].map(async ({ listingId }) => {
                        const { publicationStatus, price, extraInfo } = await listingOf(listingId);
                        return { publicationStatus, price, extraInfo };
                    })
                );
                return {
                    units: [statusOf(hidden.published[0]), statusOf(waiting.published[0])],
                    listings
                };
            };
            return { ownerId, shape };
        }
        const noticed = await hotels();
        const stop = subscribeListingCoverageRecalculation();
        await getCoverageNotices().emitCoverageChanged({
            userId: noticed.ownerId,
            vertical,
            sourceType: 'SUBSCRIPTION',
            change: 'CHANGED'
        });
        await drainListingCoverageRecalculations();
        stop();
        const lost = await hotels();

        await reconcile();

        const expected = await noticed.shape();
        expect(expected.units).toEqual(['PUBLISHED', 'PUBLISHED']);
        expect(await lost.shape()).toEqual(expected);

        const state = async () => ({
            units: await unitsOf(lost.ownerId),
            shape: await lost.shape(),
            mails: (await mailsOf(lost.ownerId)).length
        });
        const before = await state();
        const second = await reconcile();

        expect(second).toMatchObject({
            lowered: 0,
            restored: 0,
            unitsStored: 0,
            unitsReturned: 0,
            derivedFixed: 0
        });
        expect(await state()).toEqual(before);
    });

    it('hides an owner of complexes only who lost the coverage', async () => {
        const owner = await subscriber({ [COMPLEX]: 5 });
        const { listingId } = await seedUnits({ ownerId: owner.ownerId, published: 2 });
        await owner.change({ status: 'CANCELLED' });

        const result = await reconcile();

        expect(result.lowered).toBe(1);
        expect((await listingOf(listingId)).publicationStatus).toBe(UNPUBLISHED_BY_BILLING);
        expect(await statusesOf(owner.ownerId)).toEqual(['PUBLISHED', 'PUBLISHED']);
    });

    it('stores the units of a hidden complex whose owner came back on a common plan', async () => {
        const owner = await subscriber({ [LISTINGS]: 3 });
        await seedUnits({
            ownerId: owner.ownerId,
            published: 2,
            status: UNPUBLISHED_BY_BILLING,
            complete: true
        });

        const result = await reconcile();

        expect(result.unitsStored).toBe(2);
        expect(await statusesOf(owner.ownerId)).toEqual(['STORED', 'STORED']);
    });

    it('brings back a hidden complex that fits in the cap', async () => {
        const ownerId = await ownerWithPlan({ [COMPLEX]: 2 });
        const { listingId } = await seedUnits({
            ownerId,
            published: 2,
            status: UNPUBLISHED_BY_BILLING,
            complete: true
        });

        expect((await reconcile()).restored).toBe(1);
        expect((await listingOf(listingId)).publicationStatus).toBe(PUBLISHED);
    });
});

describe('derived values', () => {
    it('fixes a price changed by hand and logs an error, and then nothing', async () => {
        const ownerId = await ownerWithPlan({ [COMPLEX]: 5 });
        const { listingId } = await seedUnits({ ownerId, published: 2 });
        // A complex with no unit yet: it must not look drifted forever.
        const empty = await createListing({
            ownerId,
            destinationId: await createVerticalDestination(),
            status: DRAFT,
            complete: false
        });
        await getDb()
            .update(accommodations)
            .set({ family: 'COMPLEX', unitNoun: 'CABIN' })
            .where(eq(accommodations.id, empty));
        await settle(listingId);
        const right = (await listingOf(listingId)).price;
        await getDb()
            .update(accommodations)
            .set({ price: { price: 1, currency: 'ARS' } })
            .where(eq(accommodations.id, listingId));
        const logged = vi.spyOn(apiLogger, 'error');

        expect((await reconcile()).derivedFixed).toBe(1);

        expect((await listingOf(listingId)).price).toEqual(right);
        const drifts = () =>
            logged.mock.calls.filter(([, message]) => String(message).includes('drifted'));
        expect(drifts()).toEqual([[{ userId: ownerId, listingId }, expect.any(String)]]);

        expect((await reconcile()).derivedFixed).toBe(0);
        expect(drifts()).toHaveLength(1);
    });
});

describe('retention (AC-22.5)', () => {
    it('leaves a live listing and its units stored a year ago as they were', async () => {
        const ownerId = await ownerWithPlan({ [COMPLEX]: 1 });
        const { listingId, published } = await agedUnits({ ownerId, published: 3 });
        await store(published.slice(1));
        await getDb()
            .update(accommodations)
            .set({ inactiveSince: LONG_AGO })
            .where(eq(accommodations.id, listingId));
        // The clock of a covered listing restarts on its own: that is not touching the units.
        const state = async () => {
            const { publicationStatus, price, extraInfo } = await listingOf(listingId);
            return [await unitsOf(ownerId), { publicationStatus, price, extraInfo }];
        };
        await settle(listingId);
        const before = await state();

        for (const job of [listingInactivityArchiveJob, listingRetentionPassJob]) {
            const result = await job.handler({
                logger: apiLogger,
                startedAt: new Date(),
                dryRun: false
            } as never);
            expect(result.success).toBe(true);
        }

        expect(await state()).toEqual(before);
    });
});

describe('publishing counts the places as the distribution of the cap does', () => {
    /** A hidden listing whose only unit is in repair, and a draft that wants the one place. */
    async function withHidden(
        input: Omit<Parameters<typeof seedUnits>[0], 'ownerId'>,
        archivedAfter?: PublicationStatusEnum
    ) {
        const ownerId = await ownerWithPlan({ [COMPLEX]: 1 });
        const hidden = await seedUnits({ ownerId, published: 1, broken: 1, ...input });
        if (archivedAfter) await archivedFrom(hidden.listingId, archivedAfter);
        const { listingId } = await seedUnits({ ownerId, drafts: 1, status: DRAFT });
        return publishListing({
            ...getListingPublicationPorts(),
            userId: ownerId,
            vertical,
            listingId,
            event: 'listing_published',
            emailPseudonym: randomUUID().replaceAll('-', '').repeat(2),
            correlationId: randomUUID()
        });
    }
    const refused = { published: false, reason: 'LIMIT_REACHED' };

    it('an archived one with all in repair that may come back holds its place', async () => {
        expect(
            await withHidden({ status: ARCHIVED, complete: true }, UNPUBLISHED_BY_BILLING)
        ).toMatchObject(refused);
    });

    it('one archived from a draft holds none', async () => {
        expect(await withHidden({ status: ARCHIVED, complete: true }, DRAFT)).toMatchObject({
            published: true
        });
    });

    it('a hidden one that can come back holds its place', async () => {
        expect(await withHidden({ status: UNPUBLISHED_BY_BILLING, complete: true })).toMatchObject(
            refused
        );
    });

    it('a hidden one that lacks something of its own holds none', async () => {
        expect(await withHidden({ status: UNPUBLISHED_BY_BILLING, complete: false })).toMatchObject(
            { published: true }
        );
    });

    it('a hidden one whose group is incomplete holds none', async () => {
        expect(
            await withHidden({ status: UNPUBLISHED_BY_BILLING, complete: true, photo: false })
        ).toMatchObject({ published: true });
    });

    it('a published one holds it whatever it lacks', async () => {
        expect(await withHidden({ status: PUBLISHED, photo: false })).toMatchObject(refused);
    });
});
