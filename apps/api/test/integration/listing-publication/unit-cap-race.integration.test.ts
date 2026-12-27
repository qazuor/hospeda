/**
 * The cap of published units on the production ports (HOS-4480): the real lock, the real plan
 * catalog and one connection per request. The rules themselves are in
 * `packages/verticals/test/publication/unit-publication.test.ts`.
 */
import { randomUUID } from 'node:crypto';
import {
    accommodationMedia,
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    asc,
    eq,
    getDb,
    plans,
    planVersionLimits,
    planVersions,
    sql
} from '@repo/db';
import { LimitKeyEnum, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { withPublicationLock } from '../../../../../packages/verticals/src/publication/publication-lock';
import {
    applyUnitVisibility,
    type UnitVisibilityResult
} from '../../../../../packages/verticals/src/publication/unit-publication';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { getListingPublicationPorts } from '../../../src/utils/listing-publication/ports';
import { testDb } from '../../e2e/setup/test-database';
import { seedGrant } from '../billing-permanent-grant/grant-fixtures';
import {
    createListing,
    createOwner,
    createVerticalDestination,
    ensureAccommodationCatalog
} from './publication-routes.helpers';

const vertical = VerticalEnum.ACCOMMODATION;
const NOW = new Date('2026-10-10T12:00:00.000Z');
const FIRST_PUBLISHED = new Date('2026-01-01T00:00:00.000Z');
let now = NOW;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock: { now: () => now } });
});
beforeEach(async () => {
    now = NOW;
    await testDb.clean();
    await ensureAccommodationCatalog();
});
afterAll(async () => testDb.teardown());

/** An owner whose permanent grant gives the limits of a plan. */
async function ownerWithPlan(
    limits: Partial<Record<LimitKeyEnum, number>>,
    family: 'SINGLE' | 'COMPLEX' | 'HOTEL' = 'COMPLEX'
): Promise<string> {
    const { id } = await createOwner();
    const anchor = await getDb().transaction(async (tx) => {
        const [plan] = await tx
            .insert(plans)
            .values({ vertical, family, slug: `hos4480-${randomUUID()}`, name: 'Units plan' })
            .returning({ id: plans.id });
        if (!plan) throw new Error('Plan insert failed');
        const [version] = await tx
            .insert(planVersions)
            .values({
                planId: plan.id,
                vertical,
                rank: Math.floor(Math.random() * 1_000_000_000) + 1_000,
                sellable: false,
                current: true,
                trialDays: 0,
                allowsPause: false
            })
            .returning({ id: planVersions.id });
        if (!version) throw new Error('Plan version insert failed');
        await tx.insert(planVersionLimits).values(
            Object.entries(limits).map(([key, value]) => ({
                planVersionId: version.id,
                key,
                value
            }))
        );
        return { vertical, planId: plan.id, floorPlanVersionId: version.id };
    });
    await seedGrant({ beneficiaryUserId: id, grantedBy: id, anchor });
    return id;
}

interface SeededUnits {
    readonly listingId: string;
    readonly groupId: string;
    readonly published: readonly string[];
    readonly drafts: readonly string[];
}

/** A listing with one complete group and its units. */
async function seedUnits(input: {
    readonly ownerId: string;
    readonly published?: number;
    readonly drafts?: number;
    readonly family?: 'COMPLEX' | 'HOTEL';
    readonly status?: PublicationStatusEnum;
    /** How many of the published ones are out of service. */
    readonly broken?: number;
    readonly photo?: boolean;
}): Promise<SeededUnits> {
    const db = getDb();
    const { published = 0, drafts = 0, family = 'COMPLEX', broken = 0 } = input;
    const listingId = await createListing({
        ownerId: input.ownerId,
        destinationId: await createVerticalDestination(),
        status: input.status ?? PublicationStatusEnum.PUBLISHED,
        complete: false
    });
    await db
        .update(accommodations)
        .set({ family, unitNoun: family === 'HOTEL' ? 'ROOM' : 'CABIN' })
        .where(eq(accommodations.id, listingId));
    const [group] = await db
        .insert(accommodationUnitGroups)
        .values({
            accommodationId: listingId,
            name: 'Para 4',
            priceMinor: 100_000,
            capacity: 4,
            bedrooms: 1,
            bathrooms: 1
        })
        .returning({ id: accommodationUnitGroups.id });
    if (!group) throw new Error('Group insert failed');
    if (input.photo !== false) {
        await db.insert(accommodationMedia).values({
            accommodationId: listingId,
            unitGroupId: group.id,
            url: 'https://example.test/unit.jpg',
            moderationState: 'APPROVED',
            state: 'visible',
            sortOrder: 0
        });
    }
    const rows = await db
        .insert(accommodationUnits)
        .values(
            Array.from({ length: published + drafts }, (_, index) => ({
                accommodationId: listingId,
                unitGroupId: group.id,
                name: `Unidad ${index}`,
                sortOrder: index,
                outOfService: index < broken,
                ...(index < published
                    ? { status: 'PUBLISHED' as const, firstPublishedAt: FIRST_PUBLISHED }
                    : {})
            }))
        )
        .returning({ id: accommodationUnits.id, status: accommodationUnits.status });
    const idsIn = (status: string) =>
        rows.filter((row) => row.status === status).map(({ id }) => id);
    return {
        listingId,
        groupId: group.id,
        published: idsIn('PUBLISHED'),
        drafts: idsIn('DRAFT')
    };
}

/** One request, in its own transaction and connection. */
function change(input: {
    readonly ownerId: string;
    readonly listingId: string;
    readonly publish?: readonly string[];
    readonly hide?: readonly string[];
    /** Runs with the change written and not committed yet. */
    readonly beforeCommit?: () => Promise<void>;
}): Promise<UnitVisibilityResult> {
    const { unitOfWork, clock } = getListingPublicationPorts();
    return withPublicationLock({
        unitOfWork,
        userId: input.ownerId,
        vertical,
        work: async (tx) => {
            const listing = await tx.readListing({ vertical, listingId: input.listingId });
            if (!listing) throw new Error('Listing not found');
            const result = await applyUnitVisibility({
                tx,
                clock,
                listing,
                publish: input.publish ?? [],
                hide: input.hide ?? []
            });
            await input.beforeCommit?.();
            return result;
        }
    });
}

/** Whether some connection of this database waits for an advisory lock. */
async function someoneWaitsForTheLock(): Promise<boolean> {
    const { rows } = await getDb().execute<{ waiting: boolean }>(sql`
        SELECT EXISTS (
            SELECT 1 FROM pg_locks
            WHERE locktype = 'advisory' AND NOT granted
              AND database = (SELECT oid FROM pg_database WHERE datname = current_database())
        ) AS waiting`);
    return rows[0]?.waiting === true;
}

const unitsOf = (listingId: string) =>
    getDb()
        .select()
        .from(accommodationUnits)
        .where(eq(accommodationUnits.accommodationId, listingId))
        .orderBy(asc(accommodationUnits.sortOrder));

const publishedIn = async (listingId: string) =>
    (await unitsOf(listingId)).filter(({ status }) => status === 'PUBLISHED').length;

describe('the cap', () => {
    it('two requests over two complexes and one free place: one wins (AC-4.5, AC-4.6)', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: 8 });
        // Two listings on purpose: the row lock of one listing cannot be what serializes them.
        const a = await seedUnits({ ownerId, published: 4, drafts: 1 });
        const b = await seedUnits({ ownerId, published: 3, drafts: 1 });

        // The first one does not commit until the second one waits for it, or ends without waiting.
        // Two requests just started together may run one after the other and prove nothing.
        let second: Promise<UnitVisibilityResult> | undefined;
        let secondEnded = false;
        const first = await change({
            ownerId,
            listingId: a.listingId,
            publish: a.drafts,
            beforeCommit: async () => {
                second = change({ ownerId, listingId: b.listingId, publish: b.drafts }).finally(
                    () => {
                        secondEnded = true;
                    }
                );
                await vi.waitUntil(async () => secondEnded || (await someoneWaitsForTheLock()), {
                    timeout: 10_000
                });
                expect(secondEnded).toBe(false);
            }
        });

        expect(first).toEqual({ applied: true, changed: true });
        expect(await second).toEqual({
            applied: false,
            reason: 'LIMIT_REACHED',
            limitKey: 'max_complex_units',
            currentCount: 8,
            maxAllowed: 8
        });
        expect((await publishedIn(a.listingId)) + (await publishedIn(b.listingId))).toBe(8);
    });

    it('a hotel and a complex do not share it (AC-4.7)', async () => {
        const ownerId = await ownerWithPlan(
            { [LimitKeyEnum.MAX_HOTEL_ROOMS]: 8, [LimitKeyEnum.MAX_COMPLEX_UNITS]: 2 },
            'HOTEL'
        );
        const hotel = await seedUnits({ ownerId, family: 'HOTEL', drafts: 9 });
        const complex = await seedUnits({ ownerId, drafts: 2 });

        const rooms = hotel.drafts.slice(0, 8);
        expect(await change({ ownerId, listingId: hotel.listingId, publish: rooms })).toMatchObject(
            { applied: true }
        );
        expect(
            await change({ ownerId, listingId: complex.listingId, publish: complex.drafts })
        ).toMatchObject({ applied: true });
        expect(
            await change({
                ownerId,
                listingId: hotel.listingId,
                publish: hotel.drafts.slice(8)
            })
        ).toMatchObject({ reason: 'LIMIT_REACHED', limitKey: 'max_hotel_rooms', maxAllowed: 8 });
    });

    it('a permanent grant of a common plan adds no units (AC-16.14)', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_ACCOMMODATIONS]: 5 }, 'SINGLE');
        const { listingId, drafts } = await seedUnits({ ownerId, drafts: 1 });
        expect(await change({ ownerId, listingId, publish: drafts })).toMatchObject({
            reason: 'LIMIT_REACHED',
            currentCount: 0,
            maxAllowed: 0
        });
        expect(await publishedIn(listingId)).toBe(0);
    });

    it('counts who keeps a place: not drafts, deleted, or of somebody else', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: 6 });
        const { UNPUBLISHED_BY_BILLING, DRAFT } = PublicationStatusEnum;
        const target = await seedUnits({ ownerId, published: 1, drafts: 1 });
        // 2 places: published, one of them out of service.
        await seedUnits({ ownerId, published: 2, broken: 1 });
        // 3 places: down by billing, and every published unit is out of service.
        await seedUnits({ ownerId, status: UNPUBLISHED_BY_BILLING, published: 3, broken: 3 });
        // No place: down by billing with a unit that works, a draft, another family and owner.
        await seedUnits({ ownerId, status: UNPUBLISHED_BY_BILLING, published: 3, broken: 2 });
        await seedUnits({ ownerId, status: DRAFT, published: 2 });
        await seedUnits({ ownerId, family: 'HOTEL', published: 2 });
        await seedUnits({ ownerId: (await createOwner()).id, published: 2 });
        const gone = await seedUnits({ ownerId, published: 2 });
        await getDb()
            .update(accommodationUnits)
            .set({ deletedAt: NOW, status: 'DRAFT' })
            .where(eq(accommodationUnits.accommodationId, gone.listingId));

        const request = { ownerId, listingId: target.listingId, publish: target.drafts };
        expect(await change(request)).toMatchObject({
            reason: 'LIMIT_REACHED',
            currentCount: 6,
            maxAllowed: 6
        });
    });
});

describe('what a change writes', () => {
    it('hiding frees the place and keeps the calendar and the photos (AC-5.1)', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: 2 });
        const { listingId, published, drafts } = await seedUnits({
            ownerId,
            published: 2,
            drafts: 1
        });
        const [hidden = ''] = published;
        await getDb().insert(accommodationOccupancy).values({
            accommodationId: listingId,
            unitId: hidden,
            date: '2026-12-24',
            source: 'MANUAL',
            createdById: ownerId
        });
        const kept = async () => ({
            occupancy: await getDb()
                .select()
                .from(accommodationOccupancy)
                .where(eq(accommodationOccupancy.accommodationId, listingId)),
            photos: await getDb()
                .select()
                .from(accommodationMedia)
                .where(eq(accommodationMedia.accommodationId, listingId))
        });
        const before = await kept();
        expect(before.occupancy).toHaveLength(1);

        expect(await change({ ownerId, listingId, hide: [hidden] })).toMatchObject({
            applied: true
        });
        expect(await change({ ownerId, listingId, publish: drafts })).toMatchObject({
            applied: true
        });
        expect(await kept()).toEqual(before);
    });

    it('writes the first publication once, and stored_at only while stored (AC-5.10)', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: 3 });
        const { listingId, published, drafts } = await seedUnits({
            ownerId,
            published: 2,
            drafts: 1
        });
        const [stored = '', other = ''] = published;
        const [fresh = ''] = drafts;
        await getDb()
            .update(accommodationUnits)
            .set({ status: 'STORED', storedAt: NOW })
            .where(eq(accommodationUnits.id, stored));

        await change({ ownerId, listingId, publish: [stored, fresh] });
        const firstRound = await unitsOf(listingId);
        now = new Date('2026-11-11T00:00:00.000Z');
        await change({ ownerId, listingId, hide: [fresh] });
        await change({ ownerId, listingId, publish: [fresh] });

        const dates = (rows: typeof firstRound) =>
            Object.fromEntries(
                rows.map((row) => [row.id, [row.status, row.firstPublishedAt, row.storedAt]])
            );
        const expected = {
            [stored]: ['PUBLISHED', FIRST_PUBLISHED, null],
            [other]: ['PUBLISHED', FIRST_PUBLISHED, null],
            [fresh]: ['PUBLISHED', NOW, null]
        };
        expect(dates(firstRound)).toEqual(expected);
        expect(dates(await unitsOf(listingId))).toEqual(expected);
    });

    it('recomputes the price from the units left, and refuses to hide the last (AC-5.2)', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: 2 });
        const { listingId, published } = await seedUnits({ ownerId, published: 1 });
        const [expensive] = await getDb()
            .insert(accommodationUnitGroups)
            .values({
                accommodationId: listingId,
                name: 'Para 8',
                priceMinor: 900_000,
                capacity: 8,
                bedrooms: 3,
                bathrooms: 2
            })
            .returning({ id: accommodationUnitGroups.id });
        const [last] = await getDb()
            .insert(accommodationUnits)
            .values({
                accommodationId: listingId,
                unitGroupId: expensive?.id ?? '',
                name: 'Grande',
                status: 'PUBLISHED',
                firstPublishedAt: NOW
            })
            .returning({ id: accommodationUnits.id });
        const price = async () =>
            (
                await getDb()
                    .select({ price: accommodations.price })
                    .from(accommodations)
                    .where(eq(accommodations.id, listingId))
            )[0]?.price;

        await change({ ownerId, listingId, hide: published });
        expect(await price()).toMatchObject({ price: 9_000 });
        expect(await change({ ownerId, listingId, hide: [last?.id ?? ''] })).toEqual({
            applied: false,
            reason: 'LAST_OPERATIVE_UNIT'
        });
        expect(await price()).toMatchObject({ price: 9_000 });
    });

    it('names what a unit is missing, and refuses one of another listing', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_COMPLEX_UNITS]: 9 });
        const { listingId, groupId, drafts } = await seedUnits({
            ownerId,
            published: 1,
            drafts: 1,
            photo: false
        });
        await getDb()
            .update(accommodationUnitGroups)
            .set({ priceMinor: null })
            .where(eq(accommodationUnitGroups.id, groupId));
        expect(await change({ ownerId, listingId, publish: drafts })).toEqual({
            applied: false,
            reason: 'UNIT_INCOMPLETE',
            units: [{ id: drafts[0], missing: ['price', 'photo'] }]
        });
        const other = await seedUnits({ ownerId, drafts: 1 });
        expect(await change({ ownerId, listingId, publish: other.drafts })).toEqual({
            applied: false,
            reason: 'NOT_FOUND'
        });
    });
});
