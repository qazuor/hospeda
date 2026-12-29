/**
 * HOS-55 U3.10 — editing a listing whose price and rooms may come from its units, on a real
 * database: what is ignored, what is refused, and an edit that waits, on its own connection, for
 * whoever turns the listing into a complex.
 */
import { accommodations, accommodationUnitGroups, accommodationUnits, eq, sql } from '@repo/db';
import { type AccommodationUpdateInput, PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { UNIT_ONLY_VALUES_REASON } from '../../../src/services/accommodation/accommodation.types';
import {
    AccommodationFamilyService,
    recomputeUnitDerivedFields
} from '../../../src/services/accommodation-unit';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    addUnits,
    cleanFamilyListing,
    ids,
    seedFamilyListing,
    setListing,
    snapshot,
    TO
} from './accommodation-family.fixtures';
import { arrange, cleanConversions } from './apply-conversion.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

vi.mock('../../../src/services/accommodation-unit/accommodation-families-flag', () => ({
    canUseAccommodationFamilies: async () => true
}));

const DESCRIPTION = 'A description that is long enough to be the one of a real listing.';
const PRICE = { price: 99_999, currency: 'ARS' } as never;

afterAll(async () => {
    await closeServiceTestPool();
});

const ownerOf = (id: string) =>
    createActor({ id, permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN] });

const edit = (id: string, ownerId: string, data: AccommodationUpdateInput) =>
    new AccommodationService({ logger: createLoggerMock() }).update(ownerOf(ownerId), id, data);

/** Waits until `count` sessions of this database wait for a lock. */
const waiting = (count: number) =>
    expect
        .poll(
            async () => {
                const { rows } = await getServiceTestDb().execute(
                    sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'`
                );
                return (rows[0] as { n: number }).n;
            },
            { timeout: 8_000 }
        )
        .toBe(count);

/** Queues both behind the lock of the listing, the first one first, and lets them go. */
async function inOrder<A, B>(id: string, first: () => Promise<A>, second: () => Promise<B>) {
    let running: Promise<[A, B]> | undefined;
    await getServiceTestDb().transaction(async (tx) => {
        await tx
            .select({ id: accommodations.id })
            .from(accommodations)
            .where(eq(accommodations.id, id))
            .for('update');
        const started = first();
        await waiting(1);
        running = Promise.all([started, second()]);
        await waiting(2);
    });
    if (!running) throw new Error('Nothing ran');
    return running;
}

describe('the edit of a listing with units', () => {
    afterEach(cleanFamilyListing);

    /** A published complex of one unit without bathroom, at 50000.50 the night. */
    async function seedComplex() {
        await seedFamilyListing();
        const { groupId, unitId } = await addUnits('COMPLEX');
        const db = getServiceTestDb();
        await db
            .update(accommodationUnitGroups)
            .set({ priceMinor: 5_000_050, capacity: 4, bedrooms: 1, bathrooms: 0 })
            .where(eq(accommodationUnitGroups.id, groupId));
        await db
            .update(accommodationUnits)
            .set({ status: 'PUBLISHED' })
            .where(eq(accommodationUnits.id, unitId));
        await recompute();
        return groupId;
    }

    const recompute = () =>
        getServiceTestDb().transaction((tx) =>
            recomputeUnitDerivedFields({
                accommodationId: ids.accommodationId,
                cause: 'COMPOSITION',
                tx: tx as never
            })
        );

    const editOwn = (data: Record<string, unknown>) =>
        edit(ids.accommodationId, ids.userId, data as AccommodationUpdateInput);

    it('AC-20.2: its own values are ignored and the rest is saved', async () => {
        await seedComplex();
        const { listing: before } = await snapshot();
        expect(before.price).toEqual({ price: 50_000.5, currency: 'ARS' });
        expect(before.extraInfo).toMatchObject({ capacity: 4, bedrooms: 1, bathrooms: 0 });

        const { error } = await editOwn({
            description: DESCRIPTION,
            price: { price: 50_000.5, currency: 'ARS' },
            extraInfo: { capacity: 4, bedrooms: 1, bathrooms: 0 }
        });

        expect(error).toBeUndefined();
        const { listing } = await snapshot();
        expect(listing.description).toBe(DESCRIPTION);
        expect(listing.price).toEqual(before.price);
        expect(listing.extraInfo).toEqual(before.extraInfo);
    });

    it('does not record the ignored values as something the owner changed', async () => {
        await seedComplex();

        await editOwn({ description: DESCRIPTION, price: { price: 50_000.5 } });

        const { events } = await snapshot();
        const edited = events.filter(({ eventType }) => eventType === 'listing.edited');
        expect(edited.map(({ changes }) => changes)).toEqual([[{ field: 'description' }]]);
    });

    it.each([
        ['price', { price: { price: 50_000 } }],
        ['extraInfo.bathrooms', { extraInfo: { bathrooms: 1 } }],
        ['extraInfo.beds', { extraInfo: { beds: 2 } }]
    ])('AC-20.1: another value of %s saves nothing', async (field, change) => {
        await seedComplex();
        const before = await snapshot();

        const { error } = await editOwn({ description: DESCRIPTION, ...change });

        expect(error).toMatchObject({
            code: ServiceErrorCode.DERIVED_FROM_UNITS,
            details: { fields: [field] }
        });
        expect(await snapshot()).toEqual(before);
    });

    it('changes the length of the stay', async () => {
        await seedComplex();

        expect((await editOwn({ policies: { minNights: 2, maxNights: 9 } })).error).toBeUndefined();

        expect((await snapshot()).listing.policies).toMatchObject({ minNights: 2, maxNights: 9 });
    });

    it('the units still move the values after an edit', async () => {
        const groupId = await seedComplex();
        await editOwn({ description: DESCRIPTION, price: { price: 50_000.5 } });
        await getServiceTestDb()
            .update(accommodationUnitGroups)
            .set({ priceMinor: 6_000_000, bathrooms: 2 })
            .where(eq(accommodationUnitGroups.id, groupId));

        await recompute();

        const { listing } = await snapshot();
        expect(listing.price).toEqual({ price: 60_000, currency: 'ARS' });
        expect(listing.extraInfo).toMatchObject({ bathrooms: 2 });
    });

    it('a common listing edits its price and rooms, and keeps the rest of both', async () => {
        await seedFamilyListing();
        await setListing({
            price: { price: 100, currency: 'USD' } as never,
            extraInfo: { capacity: 2, beds: 1 } as never
        });

        const { error } = await editOwn({
            price: { price: 150.5 },
            extraInfo: { capacity: 5, bathrooms: 0 }
        });

        expect(error).toBeUndefined();
        const { listing } = await snapshot();
        expect(listing.price).toEqual({ price: 150.5, currency: 'USD' });
        expect(listing.extraInfo).toEqual({ capacity: 5, beds: 1, bathrooms: 0 });
    });

    it('refuses what the route marked as only of a complex, and a complex takes it', async () => {
        await seedComplex();
        const refuse = () =>
            new AccommodationService({ logger: createLoggerMock() }).update(
                ownerOf(ids.userId),
                ids.accommodationId,
                { description: DESCRIPTION },
                { hookState: { hasUnitOnlyValues: true } }
            );
        expect((await refuse()).error).toBeUndefined();

        await setListing({ family: 'SINGLE', unitNoun: null, description: 'before' });
        expect((await refuse()).error).toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR,
            reason: UNIT_ONLY_VALUES_REASON
        });
        expect((await snapshot()).listing.description).toBe('before');
    });

    it('AC-1.10: an old common listing of class HOTEL is edited as always and keeps its class', async () => {
        await seedFamilyListing();
        await setListing({ type: 'HOTEL' as never });

        const { error } = await editOwn({
            type: 'HOTEL',
            description: DESCRIPTION,
            price: { price: 200, currency: 'ARS' }
        });

        expect(error).toBeUndefined();
        expect((await snapshot()).listing).toMatchObject({
            family: 'SINGLE',
            type: 'HOTEL',
            description: DESCRIPTION,
            price: { price: 200, currency: 'ARS' }
        });
    });
});

describe('an edit that waits for the change of family of its listing (U3.9)', () => {
    afterEach(cleanFamilyListing);

    const change = () =>
        new AccommodationFamilyService({ logger: createLoggerMock() }).change({
            actor: ownerOf(ids.userId),
            accommodationId: ids.accommodationId,
            data: TO.COMPLEX
        });

    it.each([
        ['price', { price: PRICE }, ServiceErrorCode.DERIVED_FROM_UNITS],
        ['class', { type: 'CAMPING' as never }, ServiceErrorCode.TYPE_NOT_ALLOWED_FOR_FAMILY]
    ])('its %s is not written over the complex', async (_name, data, code) => {
        await seedFamilyListing();

        const [changed, edited] = await inOrder(ids.accommodationId, change, () =>
            edit(ids.accommodationId, ids.userId, { description: DESCRIPTION, ...data })
        );

        expect(changed.error).toBeUndefined();
        expect(edited.error?.code).toBe(code);
        const { listing } = await snapshot();
        expect(listing).toMatchObject({ family: 'COMPLEX', type: 'CABIN', price: null });
        expect(listing.description).not.toBe(DESCRIPTION);
    });

    it('the edit goes first: both are done', async () => {
        await seedFamilyListing();

        const [edited, changed] = await inOrder(
            ids.accommodationId,
            () => edit(ids.accommodationId, ids.userId, { description: DESCRIPTION, price: PRICE }),
            change
        );

        expect([edited.error, changed.error]).toEqual([undefined, undefined]);
        expect((await snapshot()).listing).toMatchObject({
            family: 'COMPLEX',
            description: DESCRIPTION,
            price: null
        });
    });
});

describe('an edit that waits for the conversion of its listing (U13.8)', () => {
    afterEach(cleanConversions);

    it.each([
        ['price', { price: PRICE }, ServiceErrorCode.DERIVED_FROM_UNITS],
        ['class', { type: 'CAMPING' as never }, ServiceErrorCode.TYPE_NOT_ALLOWED_FOR_FAMILY]
    ])('its %s is not written over the complex', async (_name, data, code) => {
        const world = await arrange();

        const [, edited] = await inOrder(
            world.targetId,
            () => world.apply(),
            () => edit(world.targetId, world.ownerId, { description: DESCRIPTION, ...data })
        );

        expect(edited.error?.code).toBe(code);
        const { listings } = await world.read();
        expect(listings[0]?.family).toBe('COMPLEX');
        expect(listings[0]?.type).not.toBe('CAMPING');
        expect(listings[0]?.price).not.toMatchObject({ price: 99_999 });
        expect(listings[0]?.description).not.toBe(DESCRIPTION);
    });
});
