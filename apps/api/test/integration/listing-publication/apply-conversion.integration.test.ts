/**
 * Converting a common listing into a complex on the production ports (HOS-4056): the real
 * publication lock, plan catalog and unit writer. Who may apply it, what stops it and the race with
 * a paid add-on are in
 * `packages/service-core/test/integration/services/apply-conversion*.integration.test.ts`.
 */
import {
    accommodationConversionSources,
    accommodationConversions,
    accommodations,
    accommodationUnitGroups,
    type DrizzleClient,
    eq,
    getDb,
    listingPublicationModel,
    lockCalendarFeedsOfOwner,
    sql
} from '@repo/db';
import {
    DRAFT_DESCRIPTION_PLACEHOLDER,
    LimitKeyEnum,
    PublicationStatusEnum,
    ServiceErrorCode,
    VerticalEnum
} from '@repo/schemas';
import { APPLY_CONVERSION_STEPS } from '@repo/service-core';
import { trialMachineLockKey } from '@repo/verticals';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { readCalendarExportFeed } from '../../../src/services/calendar-export/calendar-export.service';
import { injectClock } from '../../../src/utils/clock';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    acceptedConversion,
    addPrivateRows,
    calendarOf,
    commonListing,
    everything,
    FIRST_PUBLISHED,
    listingRow,
    NOW,
    ownerWithUnits,
    PRIVATE,
    unitsOf
} from './apply-conversion.helpers';
import { createOwner, createTrial, ensureAccommodationCatalog } from './publication-routes.helpers';
import { ownerWithPlan, seedTrialUnitCaps, seedUnits } from './unit-publication.helpers';

const { DRAFT, PUBLISHED, UNPUBLISHED_BY_BILLING } = PublicationStatusEnum;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    injectClock({ clock: { now: () => NOW } });
});
beforeEach(async () => {
    await testDb.clean();
    await ensureAccommodationCatalog();
});
// The rows are committed, and the database is shared with the other suites of the worker.
afterEach(async () => testDb.clean());
afterAll(async () => testDb.teardown());

/** What a calendar app reads. When each event was last written is not part of what is kept. */
async function feedOf(token: string): Promise<string> {
    const feed = await readCalendarExportFeed({ token, today: '2026-10-10' });
    if (feed.kind !== 'ok') throw new Error('The link does not answer');
    return feed.body.replaceAll(/^DTSTAMP:.*$/gm, '');
}

describe('a published listing', () => {
    it('becomes a complex with the same address, link and events (AC-18.8, AC-18.15)', async () => {
        const ownerId = await ownerWithUnits(3);
        const listingId = await commonListing(ownerId, PUBLISHED);
        const token = await addPrivateRows(ownerId, listingId);
        const otherId = await commonListing(ownerId, PUBLISHED);
        const before = await listingRow(listingId);
        const calendar = await calendarOf(listingId);
        const other = { row: await listingRow(otherId), ...(await calendarOf(otherId)) };
        const feed = await feedOf(token);
        expect(feed).toContain('UID:');
        const world = await acceptedConversion(ownerId, listingId);

        await world.apply();

        expect(await listingRow(listingId)).toMatchObject({
            id: before.id,
            slug: before.slug,
            name: before.name,
            publicationStatus: PUBLISHED,
            family: 'COMPLEX',
            unitNoun: 'CABIN',
            price: { price: 1500, currency: 'ARS' },
            extraInfo: { capacity: 4, bedrooms: 2, bathrooms: 1 }
        });
        const groups = await getDb()
            .select()
            .from(accommodationUnitGroups)
            .where(eq(accommodationUnitGroups.accommodationId, listingId));
        expect(groups).toMatchObject([{ id: world.groupId, priceMinor: 150_000, capacity: 4 }]);
        expect(await unitsOf(listingId)).toMatchObject([
            { id: world.unitId, status: 'PUBLISHED', firstPublishedAt: FIRST_PUBLISHED }
        ]);

        const after = await calendarOf(listingId);
        expect(after.exports).toMatchObject([
            {
                id: calendar.exports[0]?.id,
                tokenDigest: calendar.exports[0]?.tokenDigest,
                revokedAt: null,
                unitId: world.unitId,
                uidScope: listingId
            }
        ]);
        expect(await feedOf(token)).toBe(feed);
        expect(after.connections).toEqual([
            { ...calendar.connections[0], unitId: world.unitId, updatedAt: expect.any(Date) }
        ]);
        expect(after.days.map(({ id, unitId }) => ({ id, unitId }))).toEqual(
            calendar.days.map(({ id }) => ({ id, unitId: world.unitId }))
        );
        expect(after.photos).toMatchObject([
            { id: calendar.photos[0]?.id, isFeatured: true, unitGroupId: null },
            { id: calendar.photos[1]?.id, isFeatured: false, unitGroupId: world.groupId }
        ]);

        const [conversion] = await getDb()
            .select()
            .from(accommodationConversions)
            .where(eq(accommodationConversions.id, world.conversionId));
        expect(conversion).toMatchObject({
            status: 'APPLIED',
            preparedById: world.adminId,
            preparedAt: expect.any(Date),
            acceptedById: ownerId,
            acceptedAt: expect.any(Date),
            appliedById: world.adminId,
            appliedAt: NOW,
            result: {
                groups: 1,
                units: 1,
                photos: 1,
                calendars: 1,
                calendarExports: 1,
                occupiedDays: 2
            },
            snapshot: {
                listings: [
                    {
                        id: listingId,
                        slug: before.slug,
                        family: 'SINGLE',
                        price: before.price,
                        extraInfo: before.extraInfo
                    }
                ],
                moved: {
                    calendars: [
                        {
                            listingId,
                            unitId: world.unitId,
                            connectionIds: [calendar.connections[0]?.id],
                            exportIds: [calendar.exports[0]?.id]
                        }
                    ]
                }
            }
        });
        const sources = await getDb()
            .select()
            .from(accommodationConversionSources)
            .where(eq(accommodationConversionSources.conversionId, world.conversionId));
        expect(sources).toMatchObject([{ accommodationId: listingId, isOpen: false }]);

        // Another common listing of the same owner stays as it was.
        expect({ row: await listingRow(otherId), ...(await calendarOf(otherId)) }).toEqual(other);
    });

    it('is copied without credentials, messages nor data of a guest', async () => {
        const ownerId = await ownerWithUnits(3);
        const listingId = await commonListing(ownerId, PUBLISHED);
        const token = await addPrivateRows(ownerId, listingId);
        const { exports } = await calendarOf(listingId);
        const world = await acceptedConversion(ownerId, listingId);
        const { snapshot, result } = await world.apply();

        const stored = JSON.stringify({ snapshot, result });
        expect(stored).toContain(listingId);
        for (const secret of [
            ...Object.values(PRIVATE),
            token,
            exports[0]?.tokenDigest ?? 'no digest',
            'f'.repeat(64)
        ]) {
            expect(stored).not.toContain(secret);
        }
    });

    it('is converted during a trial', async () => {
        await seedTrialUnitCaps();
        const { id: ownerId } = await createOwner();
        await createTrial({ userId: ownerId, status: 'TRIAL_ACTIVE', now: NOW });
        const listingId = await commonListing(ownerId, PUBLISHED);
        await (await acceptedConversion(ownerId, listingId)).apply();
        expect(await unitsOf(listingId)).toMatchObject([{ status: 'PUBLISHED' }]);
    });

    it('needs a plan that covers units (AC-18.4)', async () => {
        const ownerId = await ownerWithPlan({ [LimitKeyEnum.MAX_ACCOMMODATIONS]: 5 }, 'SINGLE');
        const world = await acceptedConversion(ownerId, await commonListing(ownerId, PUBLISHED));
        const before = await everything();
        await expect(world.apply()).rejects.toMatchObject({
            code: ServiceErrorCode.CONVERSION_PLAN_REQUIRED
        });
        expect(await everything()).toEqual(before);
    });
});

describe('the places of the plan', () => {
    it.each([
        { was: PUBLISHED, cap: 2, is: PUBLISHED, unit: 'PUBLISHED' },
        { was: PUBLISHED, cap: 1, is: UNPUBLISHED_BY_BILLING, unit: 'STORED' },
        { was: UNPUBLISHED_BY_BILLING, cap: 2, is: PUBLISHED, unit: 'PUBLISHED' },
        { was: UNPUBLISHED_BY_BILLING, cap: 1, is: UNPUBLISHED_BY_BILLING, unit: 'STORED' },
        { was: DRAFT, cap: 2, is: DRAFT, unit: 'DRAFT' }
    ])('one is taken: $was with a cap of $cap ends $is', async ({ was, cap, is, unit }) => {
        const ownerId = await ownerWithUnits(cap);
        const taken = await seedUnits({ ownerId, published: 1 });
        const listingId = await commonListing(ownerId, was);
        const world = await acceptedConversion(ownerId, listingId);

        await world.apply();

        expect((await listingRow(listingId)).publicationStatus).toBe(is);
        expect(await unitsOf(listingId)).toMatchObject([
            { status: unit, firstPublishedAt: was === DRAFT ? null : FIRST_PUBLISHED }
        ]);
        // The unit that was already visible never makes room.
        expect(await unitsOf(taken.listingId)).toMatchObject([{ status: 'PUBLISHED' }]);
    });
});

describe('a listing the plan had hidden', () => {
    it('comes back for what it is now, not for what it lacked as a common one', async () => {
        const ownerId = await ownerWithUnits(3);
        const listingId = await commonListing(ownerId, UNPUBLISHED_BY_BILLING);
        const { extraInfo } = await listingRow(listingId);
        await getDb()
            .update(accommodations)
            .set({ extraInfo: { ...extraInfo, capacity: undefined } as never })
            .where(eq(accommodations.id, listingId));
        await (await acceptedConversion(ownerId, listingId, { capacity: 4 })).apply();
        expect((await listingRow(listingId)).publicationStatus).toBe(PUBLISHED);
        expect(await unitsOf(listingId)).toMatchObject([{ status: 'PUBLISHED' }]);
    });

    it('stays hidden, with its unit stored, while it lacks something of its own', async () => {
        const ownerId = await ownerWithUnits(3);
        const listingId = await commonListing(ownerId, UNPUBLISHED_BY_BILLING);
        await getDb()
            .update(accommodations)
            .set({ description: DRAFT_DESCRIPTION_PLACEHOLDER })
            .where(eq(accommodations.id, listingId));
        await (await acceptedConversion(ownerId, listingId)).apply();
        expect((await listingRow(listingId)).publicationStatus).toBe(UNPUBLISHED_BY_BILLING);
        expect(await unitsOf(listingId)).toMatchObject([{ status: 'STORED' }]);
    });
});

describe('all or nothing', () => {
    it.each(
        APPLY_CONVERSION_STEPS.map(({ name }) => name)
    )('a failure after `%s` leaves every table as it was (AC-18.8)', async (failing) => {
        const ownerId = await ownerWithUnits(3);
        const listingId = await commonListing(ownerId, PUBLISHED);
        await addPrivateRows(ownerId, listingId);
        const world = await acceptedConversion(ownerId, listingId);
        const before = await everything();

        await expect(
            world.apply(
                APPLY_CONVERSION_STEPS.map((step) =>
                    step.name === failing
                        ? {
                              name: step.name,
                              run: async (ctx) => {
                                  await step.run(ctx);
                                  throw new Error(`Injected in ${failing}`);
                              }
                          }
                        : step
                )
            )
        ).rejects.toThrow(`Injected in ${failing}`);

        expect(await everything()).toEqual(before);
    });
});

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

describe('two connections', () => {
    it('two admins at once: one applies it, the other is told so (AC-18.14)', async () => {
        const ownerId = await ownerWithUnits(3);
        const listingId = await commonListing(ownerId, PUBLISHED);
        const world = await acceptedConversion(ownerId, listingId);
        let answers: Promise<PromiseSettledResult<{ status: string }>[]> | undefined;
        await getDb().transaction(async (tx) => {
            await tx
                .select()
                .from(accommodations)
                .where(eq(accommodations.id, listingId))
                .for('update');
            answers = Promise.allSettled([world.apply(), world.apply()]);
            await waiting(2);
        });

        const settled = (await answers) ?? [];
        expect(settled.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
        expect(settled.find(({ status }) => status === 'rejected')).toMatchObject({
            reason: { code: ServiceErrorCode.CONVERSION_ALREADY_APPLIED }
        });
        expect(await unitsOf(listingId)).toHaveLength(1);
    });

    it('waits for each lock before it takes the next one', async () => {
        const ownerId = await ownerWithUnits(3);
        const listingId = await commonListing(ownerId, PUBLISHED);
        const world = await acceptedConversion(ownerId, listingId);
        const lockKey = trialMachineLockKey({
            userId: ownerId,
            vertical: VerticalEnum.ACCOMMODATION
        }).key;
        const lockRow = (tx: DrizzleClient, options?: { noWait: true }) =>
            tx
                .select()
                .from(accommodationConversions)
                .where(eq(accommodationConversions.id, world.conversionId))
                .for('update', options);
        const lockListing = (tx: DrizzleClient, options?: { noWait: true }) =>
            tx
                .select()
                .from(accommodations)
                .where(eq(accommodations.id, listingId))
                .for('update', options);
        // Publication, conversion, calendars, listing. While it waits for one, the later are free.
        const locks: readonly ((tx: DrizzleClient, probe: boolean) => Promise<unknown>)[] = [
            (tx) => listingPublicationModel.lock({ tx, key: lockKey }),
            (tx, probe) => lockRow(tx, probe ? { noWait: true } : undefined),
            (tx) => lockCalendarFeedsOfOwner({ tx, accommodationId: listingId }),
            (tx, probe) => lockListing(tx, probe ? { noWait: true } : undefined)
        ];
        for (const [index, hold] of locks.entries()) {
            let running: Promise<unknown> = Promise.resolve();
            await getDb().transaction(async (raw) => {
                const tx = raw as DrizzleClient;
                await hold(tx, false);
                running = world
                    .apply([
                        ...APPLY_CONVERSION_STEPS.slice(0, 1),
                        {
                            name: 'finish',
                            run: async () => {
                                throw new Error('Enough');
                            }
                        }
                    ])
                    .catch((error: Error) => error.message);
                await waiting(1);
                await tx.execute(sql`SET LOCAL lock_timeout = '500ms'`);
                for (const next of locks.slice(index + 1)) await next(tx, true);
            });
            expect(await running).toBe('Enough');
        }
    });
});
