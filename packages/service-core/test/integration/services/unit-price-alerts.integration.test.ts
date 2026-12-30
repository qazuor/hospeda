/**
 * Price alerts of a complex (HOS-4120), on a real database: the real operations on its groups and
 * units, and then the evaluator. Only a price the owner lowers is notified. The rows are
 * committed, so the fixtures delete them.
 */
import {
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    eq,
    inArray,
    touristPriceAlerts,
    users
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: () => ({ scheduleRevalidation: vi.fn() })
}));

import {
    AccommodationUnitGroupService,
    AccommodationUnitService,
    recomputeUnitDerivedFields,
    UnitDeletionService
} from '../../../src/services/accommodation-unit';
import { PriceDropEvaluatorService } from '../../../src/services/alert/price-drop-evaluator.service';
import type { Actor } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import {
    cleanDeletionListings,
    type DeletionComplex,
    NOW,
    seedCommon,
    seedDeletionComplex
} from './unit-deletion.fixtures';

const config = { logger: createLoggerMock() };
const groups = new AccommodationUnitGroupService(config);
const units = new AccommodationUnitService(config);
const deletions = new UnitDeletionService(config, { now: () => NOW });

/** Pesos 19 999,99: `19999.99 * 100` is not an integer in floating point. */
const CHEAP_CENTS = 1_999_999;
const DEAR_CENTS = 3_000_000;

let complex: DeletionComplex;
let owner: Actor;
let tourists: string[] = [];

async function addAlert(
    values: Partial<typeof touristPriceAlerts.$inferInsert> = {}
): Promise<string> {
    const db = getServiceTestDb();
    const [tourist] = await db
        .insert(users)
        .values({ email: `hos4120-${crypto.randomUUID()}@example.com`, displayName: 'Tourist' })
        .returning();
    if (!tourist) throw new Error('No tourist');
    tourists.push(tourist.id);
    const [alert] = await db
        .insert(touristPriceAlerts)
        .values({
            userId: tourist.id,
            accommodationId: complex.accommodationId,
            basePriceSnapshot: CHEAP_CENTS,
            targetPercentDrop: 10,
            ...values
        })
        .returning();
    if (!alert) throw new Error('No alert');
    return alert.id;
}

async function alertOf(id: string) {
    const [row] = await getServiceTestDb()
        .select()
        .from(touristPriceAlerts)
        .where(eq(touristPriceAlerts.id, id));
    if (!row) throw new Error('No alert');
    return row;
}

const baseOf = async (id: string) => (await alertOf(id)).basePriceSnapshot;

async function priceOf(id = complex.accommodationId) {
    const [row] = await getServiceTestDb()
        .select({ price: accommodations.price })
        .from(accommodations)
        .where(eq(accommodations.id, id));
    return row?.price;
}

/** What the daily cron would notify about the alerts of this test. */
async function notified() {
    const matches = await new PriceDropEvaluatorService({
        globalDefaultThresholdPercent: 5
    }).evaluatePriceDrops({ since: new Date(0) });
    return tourists.flatMap((id) => matches.get(id) ?? []);
}

async function versionOf(groupId: string): Promise<number> {
    const [row] = await getServiceTestDb()
        .select({ version: accommodationUnitGroups.version })
        .from(accommodationUnitGroups)
        .where(eq(accommodationUnitGroups.id, groupId));
    return row?.version ?? 0;
}

async function patchGroup(groupId: string, data: Record<string, unknown>) {
    const answer = await groups.patch({
        actor: owner,
        accommodationId: complex.accommodationId,
        groupId,
        data: { version: await versionOf(groupId), ...data }
    });
    expect(answer.error).toBeUndefined();
}

async function setService(unitIds: readonly string[], outOfService: boolean) {
    for (const unitId of unitIds) {
        const answer = await units.patch({
            actor: owner,
            accommodationId: complex.accommodationId,
            unitId,
            data: { outOfService }
        });
        expect(answer.error).toBeUndefined();
    }
}

beforeEach(async () => {
    complex = await seedDeletionComplex();
    owner = createActor({
        id: complex.userId,
        permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
    });
    const db = getServiceTestDb();
    await db
        .update(accommodationUnitGroups)
        .set({ priceMinor: CHEAP_CENTS })
        .where(eq(accommodationUnitGroups.id, complex.pair));
    await db.transaction((tx) =>
        recomputeUnitDerivedFields({
            accommodationId: complex.accommodationId,
            cause: 'PRICE_EDIT',
            tx
        })
    );
});
afterEach(async () => {
    if (tourists.length > 0) {
        await getServiceTestDb().delete(users).where(inArray(users.id, tourists));
    }
    tourists = [];
    await cleanDeletionListings();
});
afterAll(closeServiceTestPool);

describe('a price the owner lowers (AC-21.1)', () => {
    it('on the cheapest group is notified as "From" and leaves the base', async () => {
        const alert = await addAlert();

        await patchGroup(complex.pair, { price: 15_999.99 });

        expect(await baseOf(alert)).toBe(CHEAP_CENTS);
        expect(await notified()).toMatchObject([
            {
                alertId: alert,
                basePriceSnapshot: CHEAP_CENTS,
                currentPrice: 1_599_999,
                isFromPrice: true
            }
        ]);
    });

    it.each([
        ['the capacity', { capacity: 3 }],
        ['the name', { name: 'Otra' }]
    ])('is notified although %s was saved with it', async (_name, data) => {
        const alert = await addAlert();

        await patchGroup(complex.pair, { price: 15_999.99, ...data });

        expect(await baseOf(alert)).toBe(CHEAP_CENTS);
        expect(await notified()).toMatchObject([{ alertId: alert, currentPrice: 1_599_999 }]);
    });

    it('on a group that is not the cheapest is not notified', async () => {
        const alert = await addAlert();

        await patchGroup(complex.single, { price: 24_000 });

        expect(await baseOf(alert)).toBe(CHEAP_CENTS);
        expect(await notified()).toEqual([]);
    });
});

describe('a change of composition (AC-21.2)', () => {
    it('moves the base when the cheapest is hidden and when it is shown again', async () => {
        const alert = await addAlert();

        await setService([complex.coral, complex.ceibo], true);
        expect(await baseOf(alert)).toBe(DEAR_CENTS);
        expect(await notified()).toEqual([]);

        await setService([complex.coral], false);
        expect(await baseOf(alert)).toBe(CHEAP_CENTS);
        expect(await notified()).toEqual([]);
    });

    it('moves the base when the units of the cheapest group are deleted', async () => {
        const alert = await addAlert();

        const answer = await deletions.deleteGroup({
            actor: owner,
            accommodationId: complex.accommodationId,
            groupId: complex.pair
        });

        expect(answer.error).toBeUndefined();
        expect(await baseOf(alert)).toBe(DEAR_CENTS);
        expect(await notified()).toEqual([]);
    });

    it('counts a price in another currency as composition', async () => {
        // Every group of a listing has the same currency: only one can change it.
        await deletions.deleteGroup({
            actor: owner,
            accommodationId: complex.accommodationId,
            groupId: complex.single
        });
        const alert = await addAlert();

        await patchGroup(complex.pair, { price: 99.99, currency: 'USD' });

        expect(await baseOf(alert)).toBe(9_999);
        expect(await notified()).toEqual([]);
    });

    it('moves the base when only the currency changes', async () => {
        await deletions.deleteGroup({
            actor: owner,
            accommodationId: complex.accommodationId,
            groupId: complex.single
        });
        const alert = await addAlert({ basePriceSnapshot: 9_000_000 });

        await patchGroup(complex.pair, { currency: 'USD' });

        expect(await priceOf()).toEqual({ price: 19_999.99, currency: 'USD' });
        expect(await baseOf(alert)).toBe(CHEAP_CENTS);
    });

    it('leaves the base when the "From" does not change', async () => {
        const alert = await addAlert({ basePriceSnapshot: 9_000_000 });

        // The capacity of the listing changes, so it is written, and its "From" stays.
        await patchGroup(complex.single, { capacity: 8 });

        expect(await baseOf(alert)).toBe(9_000_000);
    });

    it('touches only the active alerts of the listing', async () => {
        const inactive = await addAlert({ isActive: false });
        const deleted = await addAlert({ deletedAt: new Date() });
        const other = await seedCommon(complex.userId);
        const elsewhere = await addAlert({ accommodationId: other });

        await setService([complex.coral, complex.ceibo], true);

        for (const id of [inactive, deleted, elsewhere]) {
            expect(await baseOf(id)).toBe(CHEAP_CENTS);
        }
    });

    it('moves nothing when the transaction rolls back', async () => {
        const alert = await addAlert();
        const before = await alertOf(alert);

        const rolledBack = getServiceTestDb().transaction(async (tx) => {
            await tx
                .update(accommodationUnits)
                .set({ outOfService: true })
                .where(eq(accommodationUnits.unitGroupId, complex.pair));
            await recomputeUnitDerivedFields({
                accommodationId: complex.accommodationId,
                cause: 'COMPOSITION',
                tx
            });
            const [inside] = await tx
                .select()
                .from(touristPriceAlerts)
                .where(eq(touristPriceAlerts.id, alert));
            expect(inside?.basePriceSnapshot).toBe(DEAR_CENTS);
            throw new Error('rollback');
        });

        await expect(rolledBack).rejects.toThrow('rollback');
        expect(await alertOf(alert)).toEqual(before);
    });
});

describe('a listing without a derived price', () => {
    it('keeps the alert, which is not evaluated, and moves its base when a price is back', async () => {
        const alert = await addAlert({ basePriceSnapshot: 9_000_000 });
        await getServiceTestDb()
            .update(accommodations)
            .set({ publicationStatus: 'DRAFT' })
            .where(eq(accommodations.id, complex.accommodationId));
        // A published unit would not let its group lose the price.
        await getServiceTestDb()
            .update(accommodationUnits)
            .set({ status: 'DRAFT' })
            .where(eq(accommodationUnits.accommodationId, complex.accommodationId));

        await patchGroup(complex.pair, { price: null });
        await patchGroup(complex.single, { price: null });

        expect(await priceOf()).toBeNull();
        expect(await alertOf(alert)).toMatchObject({ isActive: true, deletedAt: null });
        // The base moved to the last "From" there was, before there was none.
        expect(await baseOf(alert)).toBe(DEAR_CENTS);
        expect(await notified()).toEqual([]);

        // A first price is not a price the owner lowered.
        await patchGroup(complex.pair, { price: 15_999.99 });

        expect(await baseOf(alert)).toBe(1_599_999);
        expect(await notified()).toEqual([]);
    });
});

describe('several alerts and a published listing without a price', () => {
    it('moves the base of every active alert of the listing', async () => {
        const first = await addAlert();
        const second = await addAlert();

        await setService([complex.coral, complex.ceibo], true);

        expect([await baseOf(first), await baseOf(second)]).toEqual([DEAR_CENTS, DEAR_CENTS]);
    });

    it('does not evaluate the alert', async () => {
        const alert = await addAlert({ basePriceSnapshot: 9_000_000 });

        await getServiceTestDb().transaction(async (tx) => {
            await tx
                .update(accommodationUnits)
                .set({ outOfService: true })
                .where(eq(accommodationUnits.accommodationId, complex.accommodationId));
            await recomputeUnitDerivedFields({
                accommodationId: complex.accommodationId,
                cause: 'COMPOSITION',
                tx
            });
        });

        expect(await priceOf()).toBeNull();
        expect(await baseOf(alert)).toBe(9_000_000);
        expect(await notified()).toEqual([]);
    });
});

describe('a common listing', () => {
    it('is notified as before, without "From", and its base is never moved', async () => {
        const other = await seedCommon(complex.userId);
        const db = getServiceTestDb();
        await db
            .update(accommodations)
            .set({ price: { price: 15_000, currency: 'ARS' } as never })
            .where(eq(accommodations.id, other));
        const alert = await addAlert({ accommodationId: other });

        await db.transaction((tx) =>
            recomputeUnitDerivedFields({ accommodationId: other, cause: 'COMPOSITION', tx })
        );

        expect(await baseOf(alert)).toBe(CHEAP_CENTS);
        const [match, ...rest] = await notified();
        expect(rest).toEqual([]);
        expect(match).toMatchObject({ alertId: alert, currentPrice: 1_500_000 });
        expect(match).not.toHaveProperty('isFromPrice');
    });
});
