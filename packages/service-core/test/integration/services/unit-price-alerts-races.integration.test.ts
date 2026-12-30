/**
 * Price alerts of a complex when a change of composition crosses the evaluator or a new alert
 * (HOS-4120), on two real connections. Each crossing is forced from inside the request it crosses,
 * and nothing is waited for by the clock.
 */
import {
    AccommodationModel,
    accommodations,
    accommodationUnitGroups,
    accommodationUnits,
    eq,
    inArray,
    sql,
    TouristPriceAlertModel,
    touristPriceAlerts,
    users
} from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../src/revalidation/revalidation-init.js', () => ({
    getRevalidationService: () => ({ scheduleRevalidation: vi.fn() })
}));

import {
    AccommodationUnitService,
    recomputeUnitDerivedFields
} from '../../../src/services/accommodation-unit';
import { AlertSubscriptionService } from '../../../src/services/alert/alert-subscription.service';
import { PriceDropEvaluatorService } from '../../../src/services/alert/price-drop-evaluator.service';
import type { Actor } from '../../../src/types';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import {
    cleanDeletionListings,
    type DeletionComplex,
    seedDeletionComplex
} from './unit-deletion.fixtures';

const config = { logger: createLoggerMock() };
const units = new AccommodationUnitService(config);

const CHEAP_CENTS = 1_999_999;
const DEAR_CENTS = 3_000_000;

let complex: DeletionComplex;
let owner: Actor;
let tourist: Actor;

/** How many connections of this database wait for a lock. */
async function countWaiting(): Promise<number> {
    const { rows } = await getServiceTestDb().execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'`
    );
    return rows[0]?.n ?? 0;
}

/** Resolves once `running` has ended or waits for a lock, which tells whether it is blocked. */
async function endedOrBlocked(running: Promise<unknown>): Promise<void> {
    let ended = false;
    const done = () => {
        ended = true;
    };
    running.then(done, done);
    await vi.waitUntil(async () => ended || (await countWaiting()) > 0, { timeout: 10_000 });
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

/** Hides or shows the cheapest group. */
const cheapest = (outOfService: boolean) =>
    setService([complex.coral, complex.ceibo], outOfService);

async function addAlert(basePriceSnapshot: number) {
    await getServiceTestDb().insert(touristPriceAlerts).values({
        userId: tourist.id,
        accommodationId: complex.accommodationId,
        basePriceSnapshot,
        targetPercentDrop: 10
    });
}

async function baseOfAlert(): Promise<number | undefined> {
    const [row] = await getServiceTestDb()
        .select()
        .from(touristPriceAlerts)
        .where(eq(touristPriceAlerts.userId, tourist.id));
    return row?.basePriceSnapshot;
}

/**
 * Evaluates with `change` committed between the first of its two reads and the second, whichever
 * comes first.
 */
async function evaluateCrossedBy(change: () => Promise<void>) {
    let reads = 0;
    const cross = async <T>(read: Promise<T>): Promise<T> => {
        const rows = await read;
        reads += 1;
        if (reads === 1) await change();
        return rows;
    };
    const alertModel = new TouristPriceAlertModel();
    const findAll = alertModel.findAll.bind(alertModel);
    vi.spyOn(alertModel, 'findAll').mockImplementation((...args) => cross(findAll(...args)));
    const accommodationModel = new AccommodationModel();
    const findByIds = accommodationModel.findByIds.bind(accommodationModel);
    vi.spyOn(accommodationModel, 'findByIds').mockImplementation((...args) =>
        cross(findByIds(...args))
    );
    const matches = await new PriceDropEvaluatorService({
        alertModel,
        accommodationModel,
        globalDefaultThresholdPercent: 5
    }).evaluatePriceDrops({ since: new Date(0) });
    expect(reads).toBe(2);
    return matches.get(tourist.id) ?? [];
}

const subscribe = (accommodationModel?: AccommodationModel) =>
    new AlertSubscriptionService({ ...config, accommodationModel }).create(tourist, {
        accommodationId: complex.accommodationId,
        targetPercentDrop: 10
    });

beforeEach(async () => {
    complex = await seedDeletionComplex();
    owner = createActor({
        id: complex.userId,
        permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
    });
    const db = getServiceTestDb();
    const [user] = await db
        .insert(users)
        .values({ email: `hos4120-${crypto.randomUUID()}@example.com`, displayName: 'Tourist' })
        .returning();
    if (!user) throw new Error('No tourist');
    tourist = createActor({ id: user.id });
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
    vi.restoreAllMocks();
    await getServiceTestDb()
        .delete(users)
        .where(inArray(users.id, [tourist.id]));
    await cleanDeletionListings();
});
afterAll(closeServiceTestPool);

describe('a change of composition in the middle of the evaluation', () => {
    it('that lowers the price does not notify it against the old base', async () => {
        await cheapest(true);
        await addAlert(DEAR_CENTS);

        const matches = await evaluateCrossedBy(() => setService([complex.coral], false));

        expect(matches).toEqual([]);
        expect(await baseOfAlert()).toBe(CHEAP_CENTS);
    });

    it('that raises the price leaves the whole evaluation as it was before', async () => {
        // A drop the owner did make and that is still to be notified.
        await addAlert(2_500_000);

        const matches = await evaluateCrossedBy(() => cheapest(true));

        expect(matches).toMatchObject([
            { basePriceSnapshot: 2_500_000, currentPrice: CHEAP_CENTS }
        ]);
        expect(await baseOfAlert()).toBe(DEAR_CENTS);
    });
});

describe('a new alert that crosses a change of composition', () => {
    it('that starts after the price was read waits for it and moves the alert', async () => {
        await cheapest(true);
        const accommodationModel = new AccommodationModel();
        const findById = accommodationModel.findById.bind(accommodationModel);
        let change: Promise<void> | undefined;
        vi.spyOn(accommodationModel, 'findById').mockImplementation(async (...args) => {
            const listing = await findById(...args);
            change = setService([complex.coral], false);
            await endedOrBlocked(change);
            return listing;
        });

        const answer = await subscribe(accommodationModel);
        await change;

        expect(answer.error).toBeUndefined();
        expect(await baseOfAlert()).toBe(CHEAP_CENTS);
    });

    it('that is not committed yet is waited for before the price is read', async () => {
        let alert: ReturnType<typeof subscribe> | undefined;

        await getServiceTestDb().transaction(async (tx) => {
            await tx
                .update(accommodationUnits)
                .set({ outOfService: true })
                .where(eq(accommodationUnits.unitGroupId, complex.pair));
            await recomputeUnitDerivedFields({
                accommodationId: complex.accommodationId,
                cause: 'COMPOSITION',
                tx
            });
            alert = subscribe();
            await endedOrBlocked(alert);
        });

        expect((await alert)?.error).toBeUndefined();
        expect(await baseOfAlert()).toBe(DEAR_CENTS);
    });

    it('does not stop a plain edit of the listing', async () => {
        const accommodationModel = new AccommodationModel();
        const findById = accommodationModel.findById.bind(accommodationModel);
        vi.spyOn(accommodationModel, 'findById').mockImplementation(async (...args) => {
            const listing = await findById(...args);
            // On another connection, while the lock of the alert is held.
            await getServiceTestDb()
                .update(accommodations)
                .set({ summary: 'Edited while subscribing' })
                .where(eq(accommodations.id, complex.accommodationId));
            return listing;
        });

        expect((await subscribe(accommodationModel)).error).toBeUndefined();
    });

    it('answers the duplicate as before', async () => {
        await subscribe();

        expect((await subscribe()).error?.code).toBe('ALREADY_EXISTS');
    });
});
