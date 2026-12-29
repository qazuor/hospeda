/**
 * Changing the family of a draft while its owner publishes it (HOS-4474), with the real locks of
 * both. Whoever goes first decides: a published listing never has another family than the one it
 * was checked with. The change itself is covered in
 * `packages/service-core/test/integration/services/accommodation-family.integration.test.ts`.
 */
import {
    accommodations,
    accommodationUnits,
    type DrizzleClient,
    eq,
    featureFlags,
    getDb,
    listingPublicationModel,
    lockCalendarFeedsOfOwner,
    sql
} from '@repo/db';
import {
    ACCOMMODATION_FAMILIES_FLAG_KEY,
    AccommodationTypeEnum,
    LimitKeyEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { AccommodationFamilyService, clearFeatureFlagCache } from '@repo/service-core';
import { trialMachineLockKey } from '@repo/verticals';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ListingPublicationService } from '../../../src/services/listing-publication/listing-publication.service';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { apiLogger } from '../../../src/utils/logger';
import { testDb } from '../../e2e/setup/test-database';
import {
    createListing,
    createVerticalDestination,
    ensureAccommodationCatalog
} from './publication-routes.helpers';
import { ownerWithPlan } from './unit-publication.helpers';

const { DRAFT, PUBLISHED } = PublicationStatusEnum;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock: { now: () => new Date('2026-10-10T12:00:00.000Z') } });
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
    await getDb().insert(featureFlags).values({
        key: ACCOMMODATION_FAMILIES_FLAG_KEY,
        description: 'Complexes and hotels',
        enabled: true
    });
    clearFeatureFlagCache();
});
// The rows are committed, and the database is shared with the other suites of the worker.
afterEach(async () => {
    await testDb.clean();
    clearFeatureFlagCache();
});
afterAll(async () => testDb.teardown());

/** Waits until so many sessions of this database wait for a lock. */
const waiting = (count: number) =>
    expect
        .poll(
            async () => {
                const { rows } = await getDb().execute(
                    sql`SELECT count(DISTINCT pid)::int AS n FROM pg_stat_activity
                        WHERE datname = current_database() AND wait_event_type = 'Lock'`
                );
                return (rows[0] as { n: number }).n;
            },
            { timeout: 10_000 }
        )
        .toBe(count);

/** A draft ready to be published, and the two requests of its owner. */
async function draftOfOwner() {
    const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_ACCOMMODATIONS]: 5 }, 'SINGLE');
    const listingId = await createListing({
        ownerId,
        destinationId: await createVerticalDestination(),
        status: DRAFT
    });
    const actor = {
        id: ownerId,
        roles: [RoleEnum.HOST],
        permissions: [
            PermissionEnum.ACCOMMODATION_UPDATE_OWN,
            PermissionEnum.ACCOMMODATION_VIEW_OWN
        ]
    };
    return {
        listingId,
        ownerId,
        publish: () =>
            new ListingPublicationService().publish({ actor, id: listingId }).then(
                () => 'done',
                (error: { code?: string }) => error.code ?? String(error)
            ),
        change: async () => {
            const { error } = await new AccommodationFamilyService({
                logger: apiLogger
            }).change({
                actor,
                accommodationId: listingId,
                data: {
                    family: 'COMPLEX',
                    type: AccommodationTypeEnum.CABIN,
                    unitNoun: 'CABIN'
                }
            });
            return error?.code ?? 'done';
        }
    };
}

/** Runs both with the listing taken, so the second one starts while the first one is inside. */
async function inOrder({
    listingId,
    first,
    second
}: {
    readonly listingId: string;
    readonly first: () => Promise<string>;
    readonly second: () => Promise<string>;
}) {
    let running: readonly Promise<string>[] = [];
    await getDb().transaction(async (tx) => {
        await tx
            .select({ id: accommodations.id })
            .from(accommodations)
            .where(eq(accommodations.id, listingId))
            .for('update');
        const started = first();
        await waiting(1);
        running = [started, second()];
        await waiting(2);
    });
    const answers = await Promise.all(running);
    const [listing] = await getDb()
        .select({ family: accommodations.family, status: accommodations.publicationStatus })
        .from(accommodations)
        .where(eq(accommodations.id, listingId));
    const units = await getDb()
        .select({ status: accommodationUnits.status })
        .from(accommodationUnits)
        .where(eq(accommodationUnits.accommodationId, listingId));
    return { answers, listing, units };
}

describe('changing the family against publishing', () => {
    it('the change goes first: the publication of a common listing is refused', async () => {
        const { listingId, change, publish } = await draftOfOwner();

        expect(await inOrder({ listingId, first: change, second: publish })).toEqual({
            answers: ['done', ServiceErrorCode.ALREADY_EXISTS],
            listing: { family: 'COMPLEX', status: DRAFT },
            units: [{ status: 'DRAFT' }]
        });
    });

    it('the publication goes first: the family is fixed', async () => {
        const { listingId, change, publish } = await draftOfOwner();

        expect(await inOrder({ listingId, first: publish, second: change })).toEqual({
            answers: ['done', ServiceErrorCode.FAMILY_LOCKED],
            listing: { family: 'SINGLE', status: PUBLISHED },
            units: []
        });
    });

    it('takes the locks of the owner before the listing', async () => {
        const { listingId, ownerId, change } = await draftOfOwner();
        const isListing = eq(accommodations.id, listingId);
        for (const lock of [
            (tx: DrizzleClient) =>
                listingPublicationModel.lock({
                    tx,
                    key: trialMachineLockKey({
                        userId: ownerId,
                        vertical: VerticalEnum.ACCOMMODATION
                    }).key
                }),
            (tx: DrizzleClient) => lockCalendarFeedsOfOwner({ tx, accommodationId: listingId })
        ]) {
            let running = Promise.resolve('');
            await getDb().transaction(async (tx) => {
                await lock(tx);
                running = change();
                await waiting(1);
                // It would be a deadlock if the change had the listing while it waits.
                await tx
                    .select()
                    .from(accommodations)
                    .where(isListing)
                    .for('update', { noWait: true });
            });
            expect(await running).toBe('done');
        }
    });
});
