/**
 * Integration test: a calendar connection belongs to one unit (HOS-4084).
 *
 * Two units of one listing may both be on Airbnb or on Google, each with its own
 * credentials. Looking a connection up by listing and provider alone would return either
 * of them, so the lookups take the unit and the writes take the connection id.
 */
import { CalendarSyncStatusEnum, OccupancySourceEnum } from '@repo/schemas';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { AccommodationCalendarSyncModel } from '../../src/models/accommodation/accommodationCalendarSync.model.ts';
import { fillProviderAccountDigest } from '../../src/models/accommodation/calendar-sync-unit-queries.ts';
import {
    accommodationCalendarSync,
    accommodations,
    destinations,
    users
} from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { dropLegacyUnitUniques } from './helpers/drop-legacy-unit-uniques.ts';
import { closeTestPool, getTestDb, withTestTransaction } from './helpers.ts';
import { seedGroup, seedListing, seedOwner, seedUnit } from './support/accommodation-units.ts';

const { GOOGLE_CALENDAR } = OccupancySourceEnum;
const model = new AccommodationCalendarSyncModel();

afterAll(async () => {
    await closeTestPool();
});

/** A connection whose secrets carry a label, so a mixed-up credential is visible. */
function connectionOf({
    accommodationId,
    ownerId,
    unitId,
    label
}: {
    readonly accommodationId: string;
    readonly ownerId: string;
    readonly unitId: string | null;
    readonly label: string;
}) {
    return {
        accommodationId,
        unitId,
        provider: GOOGLE_CALENDAR,
        externalCalendarId: `calendar-${label}`,
        accessTokenCiphertext: `access-${label}`,
        accessTokenIv: `iv-${label}`,
        accessTokenAuthTag: `tag-${label}`,
        refreshTokenCiphertext: `refresh-${label}`,
        refreshTokenIv: `iv-${label}`,
        refreshTokenAuthTag: `tag-${label}`,
        createdById: ownerId
    };
}

/** A complex whose units "Coral" and "Ceibo" are both on Google, with different accounts. */
async function seedTwoConnections(tx: DrizzleClient) {
    await dropLegacyUnitUniques({ db: tx });
    const owner = await seedOwner({ db: tx });
    const accommodationId = await seedListing({ db: tx, owner });
    const unitGroupId = await seedGroup({ db: tx, accommodationId });
    const base = { accommodationId, ownerId: owner.ownerId };
    const coralUnit = await seedUnit({ db: tx, accommodationId, unitGroupId, name: 'Coral' });
    const ceiboUnit = await seedUnit({ db: tx, accommodationId, unitGroupId, name: 'Ceibo' });
    const coral = await model.upsertConnection(
        connectionOf({ ...base, unitId: coralUnit, label: 'coral' }),
        tx
    );
    const ceibo = await model.upsertConnection(
        connectionOf({ ...base, unitId: ceiboUnit, label: 'ceibo' }),
        tx
    );
    return { ...base, coralUnit, ceiboUnit, coral, ceibo };
}

/** The full stored row, `updated_at` included. */
async function storedRow(tx: DrizzleClient, connectionId: string) {
    const [row] = await tx
        .select()
        .from(accommodationCalendarSync)
        .where(eq(accommodationCalendarSync.id, connectionId));
    return row;
}

describe('calendar connections by unit (HOS-4084)', () => {
    it('AC-7.1, AC-7.17: two units keep separate rows and credentials', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodationId, coralUnit, ceiboUnit, coral, ceibo } =
                await seedTwoConnections(tx);
            const find = (unitId: string | null) =>
                model.findByAccommodationAndProvider(
                    { accommodationId, unitId, provider: GOOGLE_CALENDAR },
                    tx
                );

            expect(coral.id).not.toBe(ceibo.id);
            expect(await find(coralUnit)).toMatchObject({
                id: coral.id,
                unitId: coralUnit,
                accessTokenCiphertext: 'access-coral',
                refreshTokenCiphertext: 'refresh-coral'
            });
            expect(await find(ceiboUnit)).toMatchObject({
                id: ceibo.id,
                unitId: ceiboUnit,
                accessTokenCiphertext: 'access-ceibo',
                refreshTokenCiphertext: 'refresh-ceibo'
            });
            // No unit means a common listing, never "any of them".
            expect(await find(null)).toBeNull();
        });
    });

    const WRITES: ReadonlyArray<
        readonly [string, (connectionId: string, tx: DrizzleClient) => Promise<unknown>]
    > = [
        [
            'updateSyncState',
            (connectionId, tx) =>
                model.updateSyncState(
                    {
                        connectionId,
                        lastSyncAt: new Date(),
                        lastSyncStatus: CalendarSyncStatusEnum.OK
                    },
                    tx
                )
        ],
        [
            'updateTokens',
            (connectionId, tx) =>
                model.updateTokens(
                    {
                        connectionId,
                        accessTokenCiphertext: 'access-new',
                        accessTokenIv: 'iv-new',
                        accessTokenAuthTag: 'tag-new'
                    },
                    tx
                )
        ],
        [
            'updateExternalCalendarId',
            (connectionId, tx) =>
                model.updateExternalCalendarId(
                    { connectionId, externalCalendarId: 'calendar-new' },
                    tx
                )
        ],
        ['deactivate', (connectionId, tx) => model.deactivate({ connectionId }, tx)],
        [
            'markRevocationFailed',
            (connectionId, tx) =>
                model.markRevocationFailed({ connectionId, errorMessage: 'refused' }, tx)
        ],
        ['deleteConnection', (connectionId, tx) => model.deleteConnection({ connectionId }, tx)]
    ];

    it.each(
        WRITES
    )('%s writes one connection and leaves the other intact', async (_name, write) => {
        await withTestTransaction(async (tx) => {
            const { coral, ceibo } = await seedTwoConnections(tx);
            const coralBefore = await storedRow(tx, coral.id);
            const ceiboBefore = await storedRow(tx, ceibo.id);

            await write(ceibo.id, tx);

            expect(await storedRow(tx, coral.id)).toEqual(coralBefore);
            expect(await storedRow(tx, ceibo.id)).not.toEqual(ceiboBefore);
        });
    });

    it('reconnecting rewrites the row of that unit and clears both digests', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodationId, ownerId, ceiboUnit, coral, ceibo } =
                await seedTwoConnections(tx);
            for (const [id, digest] of [
                [coral.id, 'coral'],
                [ceibo.id, 'ceibo']
            ] as const) {
                await tx
                    .update(accommodationCalendarSync)
                    .set({ feedDigest: `feed-${digest}`, providerAccountDigest: `acc-${digest}` })
                    .where(eq(accommodationCalendarSync.id, id));
            }
            const coralBefore = await storedRow(tx, coral.id);

            const again = await model.upsertConnection(
                connectionOf({ accommodationId, ownerId, unitId: ceiboUnit, label: 'other' }),
                tx
            );

            expect(again.id).toBe(ceibo.id);
            expect(await storedRow(tx, ceibo.id)).toMatchObject({
                accessTokenCiphertext: 'access-other',
                feedDigest: null,
                providerAccountDigest: null
            });
            expect(await storedRow(tx, coral.id)).toEqual(coralBefore);
        });
    });

    it.each([
        ['a refresh token', {}],
        [
            'only an access token',
            { refreshTokenCiphertext: null, refreshTokenIv: null, refreshTokenAuthTag: null }
        ]
    ])('the account digest is stored only on the credential it was read with: %s', async (_label, withoutRefresh) => {
        await withTestTransaction(async (tx) => {
            const { accommodationId, ownerId, ceiboUnit } = await seedTwoConnections(tx);
            const connect = (label: string) =>
                model.upsertConnection(
                    {
                        ...connectionOf({ accommodationId, ownerId, unitId: ceiboUnit, label }),
                        ...withoutRefresh
                    },
                    tx
                );
            const { id: connectionId, accessTokenIv, refreshTokenIv } = await connect('read');
            const fill = () =>
                fillProviderAccountDigest({
                    db: tx,
                    connectionId,
                    credentialMark: { accessTokenIv, refreshTokenIv },
                    providerAccountDigest: 'acc-read'
                });

            await connect('other');
            expect(await fill()).toBe(false);
            expect(await storedRow(tx, connectionId)).toMatchObject({
                providerAccountDigest: null
            });

            await connect('read');
            expect(await fill()).toBe(true);
            expect(await storedRow(tx, connectionId)).toMatchObject({
                providerAccountDigest: 'acc-read'
            });
        });
    });

    it('two simultaneous first connects of a common listing end in one row, with the old index', async () => {
        const db = getTestDb();
        const owner = await seedOwner({ db });
        const accommodationId = await seedListing({ db, owner, family: 'SINGLE' });
        const base = { accommodationId, ownerId: owner.ownerId, unitId: null };
        try {
            let second: ReturnType<typeof model.upsertConnection> | undefined;
            const first = await db.transaction(async (tx) => {
                const row = await model.upsertConnection(
                    connectionOf({ ...base, label: 'first' }),
                    tx
                );
                second = db.transaction((other) =>
                    model.upsertConnection(connectionOf({ ...base, label: 'second' }), other)
                );
                second.catch(() => undefined);
                // The second insert has to be waiting on the first before it commits.
                await expect
                    .poll(
                        async () => {
                            const { rows } = await db.execute<{ waiting: number }>(
                                sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                                    WHERE datname = current_database()
                                      AND wait_event_type = 'Lock'`
                            );
                            return rows[0]?.waiting;
                        },
                        { timeout: 15_000 }
                    )
                    .toBeGreaterThan(0);
                return row;
            });

            expect(await second).toMatchObject({
                id: first.id,
                accessTokenCiphertext: 'access-second'
            });
        } finally {
            await db.delete(accommodations).where(eq(accommodations.id, accommodationId));
            await db.delete(users).where(eq(users.id, owner.ownerId));
            await db.delete(destinations).where(eq(destinations.id, owner.destinationId));
        }
    });
});
