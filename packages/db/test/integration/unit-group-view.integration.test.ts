/**
 * Integration test: opening a unit group (`UNIT_GROUP_VIEW`) against real Postgres (HOS-4128).
 *
 * - one row per visitor, group and Argentina day, only for a live group of the listing;
 * - a view is never a contact: no total, daily series or start date moves (AC-13.8);
 * - rollup, catch-up and purge all work per group, and deleting a group lowers nothing
 *   (AC-13.6);
 * - a common listing and a venue keep the numbers they had.
 */
import type { EntityInteractionKind } from '@repo/schemas';
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { EntityInteractionModel } from '../../src/models/entity-interaction/entity-interaction.model.ts';
import {
    accommodationUnitGroups,
    entityInteractionMonthlyRollups,
    entityInteractions
} from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { dropLegacyUnitUniques } from './helpers/drop-legacy-unit-uniques.ts';
import { closeTestPool, getTestDb, withTestTransaction } from './helpers.ts';
import { seedGroup, seedListing, seedOwner } from './support/accommodation-units.ts';

const model = new EntityInteractionModel();
const AUG_10 = new Date('2026-08-10T12:00:00.000Z');
const AUG_20 = new Date('2026-08-20T12:00:00.000Z');
const SEP_2 = new Date('2026-09-02T12:00:00.000Z');
/** Far enough for the August rows to be past a 30-day horizon. */
const OCT_20 = new Date('2026-10-20T12:00:00.000Z');

afterAll(async () => {
    await closeTestPool();
});

/** A complex with two groups. */
async function seedComplex(db: DrizzleClient) {
    const owner = await seedOwner({ db });
    const accommodationId = await seedListing({ db, owner });
    return {
        owner,
        accommodationId,
        groupA: await seedGroup({ db, accommodationId, name: 'A' }),
        groupB: await seedGroup({ db, accommodationId, name: 'B' })
    };
}

/** One raw interaction. */
function row({
    entityId,
    kind,
    visitorHash,
    unitGroupId = null,
    entityType = 'ACCOMMODATION',
    occurredAt = AUG_10
}: {
    readonly entityId: string;
    readonly kind: EntityInteractionKind;
    readonly visitorHash: string;
    readonly unitGroupId?: string | null;
    readonly entityType?: 'ACCOMMODATION' | 'VENUE';
    readonly occurredAt?: Date;
}) {
    return { entityType, entityId, kind, visitorHash, unitGroupId, occurredAt };
}

/** The rollup rows of an entity as `kind/group -> total`. */
async function readRollups({
    db,
    entityId
}: {
    readonly db: DrizzleClient;
    readonly entityId: string;
}): Promise<Record<string, number>> {
    const rows = await db
        .select()
        .from(entityInteractionMonthlyRollups)
        .where(eq(entityInteractionMonthlyRollups.entityId, entityId));
    const totals = Object.fromEntries(
        rows.map((r) => [`${r.kind}/${r.unitGroupId ?? 'listing'}`, r.total])
    );
    // Two rows under one key would hide a duplicate.
    expect(Object.keys(totals)).toHaveLength(rows.length);
    return totals;
}

describe('insertUnitGroupView (HOS-4128)', () => {
    it('counts one view per visitor, group and local day', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodationId, groupA, groupB } = await seedComplex(tx);
            const view = (unitGroupId: string, visitorHash = 'v1') =>
                model.insertUnitGroupView({ accommodationId, unitGroupId, visitorHash }, tx);

            expect(await view(groupA)).toBe(1);
            expect(await view(groupA)).toBe(0);
            expect(await view(groupB)).toBe(1);
            expect(await view(groupA, 'v2')).toBe(1);

            await tx
                .update(entityInteractions)
                .set({ occurredAt: sql`now() - interval '1 day'` })
                .where(eq(entityInteractions.entityId, accommodationId));
            expect(await view(groupA)).toBe(1);

            const stored = await tx
                .select()
                .from(entityInteractions)
                .where(eq(entityInteractions.entityId, accommodationId));
            expect(stored).toHaveLength(4);
            expect(stored.every((r) => r.kind === 'UNIT_GROUP_VIEW')).toBe(true);
            expect(stored.filter((r) => r.unitGroupId === groupA)).toHaveLength(3);
        });
    });

    it('writes nothing for a group of another listing, a missing one or a deleted one', async () => {
        await withTestTransaction(async (tx) => {
            const { owner, accommodationId, groupA } = await seedComplex(tx);
            const other = await seedListing({ db: tx, owner });
            const foreign = await seedGroup({ db: tx, accommodationId: other });
            await tx
                .update(accommodationUnitGroups)
                .set({ deletedAt: new Date() })
                .where(eq(accommodationUnitGroups.id, groupA));

            for (const unitGroupId of [foreign, crypto.randomUUID(), groupA]) {
                expect(
                    await model.insertUnitGroupView(
                        { accommodationId, unitGroupId, visitorHash: 'v1' },
                        tx
                    )
                ).toBe(0);
            }
        });
    });
});

describe('contacts (AC-13.8)', () => {
    it('opening photos raises neither the totals nor the daily chart nor the start date', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodationId: entityId, groupA } = await seedComplex(tx);
            const now = new Date();
            await model.insertInteraction(
                {
                    entityType: 'ACCOMMODATION',
                    entityId,
                    kind: 'WHATSAPP_CLICK',
                    unitGroupId: groupA,
                    visitorHash: 'contact'
                },
                tx
            );
            const read = async () => ({
                click: await model.getClickStatsForEntity(
                    { entityType: 'ACCOMMODATION', entityId, windowDays: 30 },
                    tx
                ),
                engagement: await model.getEngagementClickRows(
                    { entityType: 'ACCOMMODATION', entityId, windowDays: 30 },
                    tx
                ),
                start: await model.getMeasurementStart({ entityType: 'ACCOMMODATION' }, tx)
            });
            const before = await read();
            expect(before.click.visitsWithClick).toBe(1);
            expect(before.engagement.byKind).toEqual([
                { kind: 'WHATSAPP_CLICK', unique: 1, total: 1 }
            ]);
            expect(before.engagement.daily.map((d) => d.total)).toEqual([1]);

            await tx.insert(entityInteractions).values([
                row({
                    entityId,
                    kind: 'UNIT_GROUP_VIEW',
                    visitorHash: 'a',
                    unitGroupId: groupA,
                    occurredAt: now
                }),
                row({
                    entityId,
                    kind: 'UNIT_GROUP_VIEW',
                    visitorHash: 'b',
                    unitGroupId: groupA,
                    occurredAt: new Date('2001-01-01T12:00:00.000Z')
                })
            ]);

            expect(await read()).toEqual(before);
        });
    });

    it.each([
        ['ACCOMMODATION', ['PHONE_CLICK', 'WEBSITE_CLICK', 'WHATSAPP_CLICK'], []],
        [
            'VENUE',
            [
                'PHONE_CLICK',
                'MAP_CLICK',
                'WEBSITE_CLICK',
                'INSTAGRAM_CLICK',
                'TICKET_CLICK',
                'WHATSAPP_CLICK'
            ],
            ['EVENT_IMPRESSION']
        ]
    ] as const)('keeps the numbers of a common %s', async (entityType, contacts, others) => {
        await withTestTransaction(async (tx) => {
            const entityId = crypto.randomUUID();
            const values = [...contacts, ...others].flatMap((kind) =>
                ['a', 'b'].map((visitorHash) =>
                    row({ entityType, entityId, kind, visitorHash, occurredAt: AUG_10 })
                )
            );
            await tx.insert(entityInteractions).values(values);

            const { byKind, daily } = await model.getEngagementClickRows(
                { entityType, entityId, windowDays: 30, now: AUG_20 },
                tx
            );

            expect([...byKind].sort((x, y) => x.kind.localeCompare(y.kind))).toEqual(
                [...contacts].sort().map((kind) => ({ kind, unique: 2, total: 2 }))
            );
            expect(daily).toEqual([{ date: '2026-08-10', total: contacts.length * 2 }]);
            // The rollup keeps every kind, contact or not, under the listing itself.
            await model.rollUpMonth({ month: AUG_10, now: SEP_2 }, tx);
            await model.rollUpMonth({ month: AUG_10, now: SEP_2 }, tx);
            expect(await readRollups({ db: tx, entityId })).toEqual(
                Object.fromEntries([...contacts, ...others].map((k) => [`${k}/listing`, 2]))
            );
        });
    });
});

/** Waits until another session of this database is blocked on a lock. */
async function waitForBlockedSession({ db }: { readonly db: DrizzleClient }): Promise<void> {
    for (let attempt = 0; attempt < 200; attempt += 1) {
        const { rows } = await db.execute<{ blocked: number }>(sql`
            SELECT count(*)::int AS blocked FROM pg_stat_activity
            WHERE datname = current_database() AND wait_event_type = 'Lock'
        `);
        if ((rows[0]?.blocked ?? 0) > 0) return;
        await new Promise((resolveWait) => setTimeout(resolveWait, 25));
    }
    throw new Error('The second rollup never waited for the first one');
}

describe('two rollups of one month at the same time', () => {
    // The only way to the `DO UPDATE`: the DELETE of the second run cannot see the rows the
    // first one has not committed yet, so its INSERT meets them. Needs committed rows, on a
    // month nobody else uses.
    const MAR_10 = new Date('2020-03-10T12:00:00.000Z');
    const MAR_20 = new Date('2020-03-20T12:00:00.000Z');
    const APR_2 = new Date('2020-04-02T12:00:00.000Z');

    it.each([
        { name: 'the first snapshot of the month', earlier: false, now: MAR_20, total: 3 },
        { name: 'a month that already had a snapshot', earlier: true, now: MAR_20, total: 3 },
        { name: 'a month the first run finalizes', earlier: false, now: APR_2, total: 2 }
    ])('neither adds up nor loses totals: $name', async ({ earlier, now, total }) => {
        const db = getTestDb();
        const entityId = crypto.randomUUID();
        const unitGroupId = crypto.randomUUID();
        const seen = (visitorHash: string) => [
            row({
                entityId,
                kind: 'UNIT_GROUP_VIEW',
                visitorHash,
                unitGroupId,
                occurredAt: MAR_10
            }),
            row({ entityId, kind: 'PHONE_CLICK', visitorHash, occurredAt: MAR_10 })
        ];
        const rollUp = (tx: DrizzleClient) => model.rollUpMonth({ month: MAR_10, now }, tx);
        try {
            await db.insert(entityInteractions).values([...seen('a'), ...seen('b')]);
            if (earlier) await db.transaction((tx) => rollUp(tx as unknown as DrizzleClient));

            let second: Promise<number> | undefined;
            await db.transaction(async (tx) => {
                await rollUp(tx as unknown as DrizzleClient);
                // The second run counts a visitor the first one did not see.
                await db.insert(entityInteractions).values(seen('c'));
                second = db.transaction((other) => rollUp(other as unknown as DrizzleClient));
                second.catch(() => undefined);
                await waitForBlockedSession({ db });
            });
            await second;

            expect(await readRollups({ db, entityId })).toEqual({
                [`UNIT_GROUP_VIEW/${unitGroupId}`]: total,
                'PHONE_CLICK/listing': total
            });
        } finally {
            await db
                .delete(entityInteractionMonthlyRollups)
                .where(eq(entityInteractionMonthlyRollups.entityId, entityId));
            await db.delete(entityInteractions).where(eq(entityInteractions.entityId, entityId));
        }
    });
});

describe('monthly rollup per group', () => {
    it('separates the groups, does not duplicate on a second run and survives a deleted group (AC-13.6)', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const { accommodationId: entityId, groupA, groupB } = await seedComplex(tx);
            await tx.insert(entityInteractions).values([
                row({
                    entityId,
                    kind: 'UNIT_GROUP_VIEW',
                    visitorHash: 'a',
                    unitGroupId: groupA
                }),
                row({
                    entityId,
                    kind: 'UNIT_GROUP_VIEW',
                    visitorHash: 'b',
                    unitGroupId: groupA
                }),
                row({
                    entityId,
                    kind: 'UNIT_GROUP_VIEW',
                    visitorHash: 'a',
                    unitGroupId: groupB
                }),
                row({
                    entityId,
                    kind: 'WHATSAPP_CLICK',
                    visitorHash: 'a',
                    unitGroupId: groupA
                }),
                row({ entityId, kind: 'WHATSAPP_CLICK', visitorHash: 'c' })
            ]);
            const expected = {
                [`UNIT_GROUP_VIEW/${groupA}`]: 2,
                [`UNIT_GROUP_VIEW/${groupB}`]: 1,
                [`WHATSAPP_CLICK/${groupA}`]: 1,
                'WHATSAPP_CLICK/listing': 1
            };

            await model.rollUpMonth({ month: AUG_10, now: AUG_20 }, tx);
            await model.rollUpMonth({ month: AUG_10, now: AUG_20 }, tx);
            expect(await readRollups({ db: tx, entityId })).toEqual(expected);

            await tx.delete(accommodationUnitGroups).where(eq(accommodationUnitGroups.id, groupA));
            await model.rollUpMonth({ month: AUG_10, now: SEP_2 }, tx);
            await model.rollUpMonth({ month: AUG_10, now: SEP_2 }, tx);
            expect(await readRollups({ db: tx, entityId })).toEqual(expected);
        });
    });

    it('a finalized group, or listing, never hides a group nobody summarised', async () => {
        await withTestTransaction(async (tx) => {
            await dropLegacyUnitUniques({ db: tx });
            const { accommodationId: entityId, groupA, groupB } = await seedComplex(tx);
            const click = (visitorHash: string, unitGroupId: string | null) =>
                row({ entityId, kind: 'WHATSAPP_CLICK', visitorHash, unitGroupId });
            await tx.insert(entityInteractions).values([click('a', groupA), click('b', null)]);
            await model.rollUpMonth({ month: AUG_10, now: SEP_2 }, tx);
            expect(await model.listUnfinalizedClosedMonths({ now: SEP_2 }, tx)).toEqual([]);
            await tx.insert(entityInteractions).values(click('c', groupB));

            // The purge deletes what was summarised, and only that.
            await model.purgeOlderThan({ days: 30, now: OCT_20 }, tx);
            const left = await tx
                .select()
                .from(entityInteractions)
                .where(eq(entityInteractions.entityId, entityId));
            expect(left.map((r) => r.unitGroupId)).toEqual([groupB]);

            // The catch-up still sees the month, and finalizing it keeps the other rows.
            expect(await model.listUnfinalizedClosedMonths({ now: SEP_2 }, tx)).toHaveLength(1);
            await model.rollUpMonth({ month: AUG_10, now: SEP_2 }, tx);
            expect(await readRollups({ db: tx, entityId })).toEqual({
                [`WHATSAPP_CLICK/${groupA}`]: 1,
                [`WHATSAPP_CLICK/${groupB}`]: 1,
                'WHATSAPP_CLICK/listing': 1
            });
            await model.purgeOlderThan({ days: 30, now: OCT_20 }, tx);
            expect(
                await tx.$count(entityInteractions, eq(entityInteractions.entityId, entityId))
            ).toBe(0);
        });
    });

    it('a finalized month of a venue does not grow when its event is deleted afterwards', async () => {
        await withTestTransaction(async (tx) => {
            const entityId = crypto.randomUUID();
            // The rollup keeps the event; the raw row lost it (`ON DELETE SET NULL`).
            await tx.insert(entityInteractionMonthlyRollups).values({
                entityType: 'VENUE',
                entityId,
                kind: 'TICKET_CLICK',
                eventId: crypto.randomUUID(),
                month: '2026-08-01',
                total: 1,
                uniqueVisitors: 1,
                finalizedAt: SEP_2
            });
            await tx
                .insert(entityInteractions)
                .values(
                    row({ entityType: 'VENUE', entityId, kind: 'TICKET_CLICK', visitorHash: 'a' })
                );

            await model.rollUpMonth({ month: AUG_10, now: SEP_2 }, tx);

            expect(await readRollups({ db: tx, entityId })).toEqual({ 'TICKET_CLICK/listing': 1 });
        });
    });

    it('with the old key still in place, the views of a group do not collide with the listing', async () => {
        await withTestTransaction(async (tx) => {
            const { accommodationId: entityId, groupA } = await seedComplex(tx);
            await tx.insert(entityInteractions).values([
                row({
                    entityId,
                    kind: 'UNIT_GROUP_VIEW',
                    visitorHash: 'a',
                    unitGroupId: groupA
                }),
                row({ entityId, kind: 'PHONE_CLICK', visitorHash: 'a' }),
                row({ entityId, kind: 'WHATSAPP_CLICK', visitorHash: 'a' })
            ]);

            await model.rollUpMonth({ month: AUG_10, now: AUG_20 }, tx);
            await model.rollUpMonth({ month: AUG_10, now: SEP_2 }, tx);

            expect(await readRollups({ db: tx, entityId })).toEqual({
                [`UNIT_GROUP_VIEW/${groupA}`]: 1,
                'PHONE_CLICK/listing': 1,
                'WHATSAPP_CLICK/listing': 1
            });
        });
    });
});
