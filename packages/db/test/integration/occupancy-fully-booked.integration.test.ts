/**
 * Integration test: when a multi-unit listing is full (HOS-4090, AC-6.4).
 */
import { OccupancySourceEnum } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { findFullyOccupiedDates } from '../../src/models/accommodation/occupancy-unit-queries.ts';
import { accommodationOccupancy } from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { dropLegacyUnitUniques } from './helpers/drop-legacy-unit-uniques.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';
import { seedGroup, seedListing, seedOwner, seedUnit } from './support/accommodation-units.ts';

const { AIRBNB, BOOKING, MANUAL } = OccupancySourceEnum;
const DAY = '2027-03-10';

afterAll(async () => {
    await closeTestPool();
});

/** A complex, with a way to add units and to occupy them. */
async function seedComplex(db: DrizzleClient, units: number) {
    await dropLegacyUnitUniques({ db });
    const owner = await seedOwner({ db });
    const accommodationId = await seedListing({ db, owner });
    const unitGroupId = await seedGroup({ db, accommodationId });
    const addUnit = (overrides: Partial<Parameters<typeof seedUnit>[0]> = {}) =>
        seedUnit({ db, accommodationId, unitGroupId, status: 'PUBLISHED', ...overrides });
    const ids: string[] = [];
    for (let index = 0; index < units; index += 1) ids.push(await addUnit());
    const occupy = async (
        unitIds: readonly string[],
        overrides: Partial<typeof accommodationOccupancy.$inferInsert> = {}
    ) => {
        await db.insert(accommodationOccupancy).values(
            unitIds.map((unitId) => ({
                accommodationId,
                unitId,
                date: DAY,
                source: MANUAL,
                createdById: owner.ownerId,
                ...overrides
            }))
        );
    };
    const full = (range: { from?: string; to?: string } = {}) =>
        findFullyOccupiedDates({ accommodationId, ...range }, db);
    return { ids, addUnit, occupy, full };
}

describe('findFullyOccupiedDates', () => {
    it('lists a day only when the twelve units are occupied, once', async () => {
        await withTestTransaction(async (db) => {
            const { ids, occupy, full } = await seedComplex(db, 12);
            await occupy(ids.slice(0, 11));
            expect(await full()).toEqual([]);
            await occupy(ids.slice(11));
            expect(await full()).toEqual([DAY]);
        });
    });

    it('two sources on one unit do not make up for the free one', async () => {
        await withTestTransaction(async (db) => {
            const { ids, occupy, full } = await seedComplex(db, 2);
            const [coral = '', ceibo = ''] = ids;
            await occupy([coral], { source: AIRBNB });
            await occupy([coral], { source: BOOKING });
            expect(await full()).toEqual([]);
            await occupy([ceibo]);
            expect(await full()).toEqual([DAY]);
        });
    });

    it.each([
        ['out of service', { outOfService: true }],
        ['in draft', { status: 'DRAFT' as const }],
        ['stored', { status: 'STORED' as const, storedAt: new Date() }],
        ['deleted', { deletedAt: new Date() }]
    ])('a unit %s neither keeps the day open nor fills it', async (_state, overrides) => {
        await withTestTransaction(async (db) => {
            const { ids, addUnit, occupy, full } = await seedComplex(db, 2);
            const inactive = await addUnit(overrides);
            // This one stays free: the day is full all the same.
            await addUnit(overrides);
            await occupy([...ids.slice(0, 1), inactive]);
            expect(await full()).toEqual([]);
            await occupy(ids.slice(1));
            expect(await full()).toEqual([DAY]);
        });
    });

    it('lists nothing without operative units, nor for a day marked as free', async () => {
        await withTestTransaction(async (db) => {
            const { ids, addUnit, occupy, full } = await seedComplex(db, 0);
            expect(ids).toEqual([]);
            await occupy([await addUnit({ status: 'DRAFT' })]);
            expect(await full()).toEqual([]);
            await occupy([await addUnit()], { isBlocked: false });
            expect(await full()).toEqual([]);
        });
    });

    it('takes the range as half-open and orders the days', async () => {
        await withTestTransaction(async (db) => {
            const { ids, occupy, full } = await seedComplex(db, 1);
            for (const date of ['2027-03-12', '2027-03-10', '2027-03-11']) {
                await occupy(ids, { date });
            }
            expect(await full()).toEqual(['2027-03-10', '2027-03-11', '2027-03-12']);
            expect(await full({ from: '2027-03-11', to: '2027-03-12' })).toEqual(['2027-03-11']);
        });
    });
});
