/**
 * Integration tests for the HOS-2187 engagement reads, against real Postgres.
 *
 * `entity_interactions` and `entity_favorite_activity` are polymorphic (no FK on
 * `entity_id`), so a random uuid is a valid listing here.
 *
 * What a mocked model cannot see:
 * - the window aggregations EXECUTE and honour the Argentina day boundary;
 * - a provider total neither jumps nor drops across rollup + purge (HOS-920);
 * - the favorite window is a DISTINCT over the window, not a sum of days;
 * - the provider-kind CHECK of extras 063 (only exercised when extras are applied).
 */
import { eq, sql } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { EntityFavoriteActivityModel } from '../../src/models/entity-favorite-activity/entity-favorite-activity.model.ts';
import { EntityInteractionModel } from '../../src/models/entity-interaction/entity-interaction.model.ts';
import { entityFavoriteActivity } from '../../src/schemas/entity-favorite-activity/entity_favorite_activity.dbschema.ts';
import { entityInteractions } from '../../src/schemas/entity-interaction/entity_interaction.dbschema.ts';
import { entityInteractionMonthlyRollups } from '../../src/schemas/entity-interaction/entity_interaction_monthly_rollup.dbschema.ts';
import { closeTestPool, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const interactions = new EntityInteractionModel();
const favorites = new EntityFavoriteActivityModel();
/** 2026-08-14 15:00 in Argentina (UTC-3). */
const NOW = new Date('2026-08-14T18:00:00.000Z');

describe('EntityInteractionModel.getEngagementClickRows (HOS-2187)', () => {
    it('counts one attempt per (kind, visitor, 30-minute bucket) and drops the day before the window', async () => {
        await withTestTransaction(async (tx) => {
            const entityId = crypto.randomUUID();
            await tx.insert(entityInteractions).values([
                // two taps in one bucket -> one attempt
                {
                    entityType: 'ACCOMMODATION',
                    entityId,
                    kind: 'PHONE_CLICK',
                    visitorHash: 'a',
                    occurredAt: new Date('2026-08-14T15:01:00.000Z')
                },
                {
                    entityType: 'ACCOMMODATION',
                    entityId,
                    kind: 'PHONE_CLICK',
                    visitorHash: 'a',
                    occurredAt: new Date('2026-08-14T15:05:00.000Z')
                },
                {
                    entityType: 'ACCOMMODATION',
                    entityId,
                    kind: 'WHATSAPP_CLICK',
                    visitorHash: 'b',
                    occurredAt: new Date('2026-08-14T16:01:00.000Z')
                },
                // 02:59 UTC on the 14th is still the 13th in Argentina: outside a 1d window
                {
                    entityType: 'ACCOMMODATION',
                    entityId,
                    kind: 'PHONE_CLICK',
                    visitorHash: 'c',
                    occurredAt: new Date('2026-08-14T02:59:00.000Z')
                }
            ]);

            const rows = await interactions.getEngagementClickRows(
                { entityType: 'ACCOMMODATION', entityId, windowDays: 1, now: NOW },
                tx
            );

            const phone = rows.byKind.find((r) => r.kind === 'PHONE_CLICK');
            expect(phone?.total).toBe(1);
            expect(rows.byKind.find((r) => r.kind === 'WHATSAPP_CLICK')?.total).toBe(1);
            expect(rows.daily).toEqual([{ date: '2026-08-14', total: 2 }]);
        });
    });
});

describe('EntityInteractionModel.getLifetimeContactTotal (HOS-920)', () => {
    const KIND = 'PROVIDER_CONTACT_CLICK' as const;
    const at = (iso: string) => new Date(iso);
    const row = (entityId: string, visitorHash: string, iso: string) => ({
        entityType: 'HOST_TRADE' as const,
        entityId,
        kind: KIND,
        visitorHash,
        occurredAt: at(iso)
    });

    it('keeps each provider total unchanged across rollup and purge: two providers, a gap month and a provider never rolled up', async () => {
        await withTestTransaction(async (tx) => {
            const a = crypto.randomUUID();
            const b = crypto.randomUUID();
            const c = crypto.randomUUID();
            await tx.insert(entityInteractions).values([
                // A: April and June rolled up, May is a GAP (no rollup run for it), August is open.
                row(a, 'x1', '2026-04-10T15:00:00.000Z'),
                row(a, 'x2', '2026-05-10T15:00:00.000Z'),
                row(a, 'x1', '2026-06-10T15:00:00.000Z'),
                row(a, 'x1', '2026-08-12T15:00:00.000Z'),
                // B: same visitor key as A in the same month (dedup is per provider),
                // rolled up in June only.
                row(b, 'x1', '2026-06-10T15:00:00.000Z'),
                row(b, 'x1', '2026-06-10T15:05:00.000Z'),
                // C: never rolled up at all.
                row(c, 'x9', '2026-04-11T15:00:00.000Z'),
                row(c, 'x9', '2026-08-13T15:00:00.000Z')
            ]);
            await interactions.rollUpMonth(
                { month: at('2026-04-15T12:00:00.000Z'), now: at('2026-08-14T18:00:00.000Z') },
                tx
            );
            // Roll up April for everybody, then remove C's rollup row and A's: only A's April
            // and June, B's June remain; C has none.
            await tx.execute(sql`
                DELETE FROM entity_interaction_monthly_rollups WHERE entity_id = ${c}::uuid
            `);
            await interactions.rollUpMonth(
                { month: at('2026-06-15T12:00:00.000Z'), now: at('2026-08-14T18:00:00.000Z') },
                tx
            );
            await tx.execute(sql`
                DELETE FROM entity_interaction_monthly_rollups WHERE entity_id = ${c}::uuid
            `);
            const now = at('2026-08-14T18:00:00.000Z');
            const read = (ids: string[]) =>
                interactions.getLifetimeContactTotal(
                    { entityType: 'HOST_TRADE', kind: KIND, entityIds: ids, now },
                    tx
                );

            const before = {
                a: await read([a]),
                b: await read([b]),
                c: await read([c]),
                all: await read([a, b, c])
            };
            // Purge everything older than 40 days relative to the SAME fixed clock.
            await interactions.purgeOlderThan({ days: 40, now }, tx);
            const after = {
                a: await read([a]),
                b: await read([b]),
                c: await read([c]),
                all: await read([a, b, c])
            };

            expect(before).toEqual({ a: 4, b: 1, c: 2, all: 7 });
            expect(after).toEqual(before);
        });
    });

    it('purge keeps raw rows of a month that has no rollup, and of the open month, whatever their age', async () => {
        await withTestTransaction(async (tx) => {
            const p = crypto.randomUUID();
            await tx.insert(entityInteractions).values([
                row(p, 'k1', '2026-03-10T15:00:00.000Z'), // never rolled up
                row(p, 'k2', '2026-04-10T15:00:00.000Z') // rolled up below
            ]);
            await interactions.rollUpMonth(
                { month: at('2026-04-15T12:00:00.000Z'), now: at('2026-08-14T18:00:00.000Z') },
                tx
            );

            await interactions.purgeOlderThan(
                { days: 10, now: at('2026-08-14T18:00:00.000Z') },
                tx
            );

            const left = await tx
                .select()
                .from(entityInteractions)
                .where(eq(entityInteractions.entityId, p));
            expect(left.map((r) => r.visitorHash)).toEqual(['k1']);
        });
    });
});

describe('rollup finality (HOS-2187)', () => {
    const KIND = 'PROVIDER_CONTACT_CLICK' as const;
    const row = (entityId: string, visitorHash: string, iso: string) => ({
        entityType: 'HOST_TRADE' as const,
        entityId,
        kind: KIND,
        visitorHash,
        occurredAt: new Date(iso)
    });
    const read = (
        provider: string,
        nowIso: string,
        tx: Parameters<typeof interactions.getLifetimeContactTotal>[1]
    ) =>
        interactions.getLifetimeContactTotal(
            {
                entityType: 'HOST_TRADE',
                kind: KIND,
                entityIds: [provider],
                now: new Date(nowIso)
            },
            tx
        );

    it('does not switch to a month-to-date snapshot when the month closes, and the purge cannot make it permanent', async () => {
        await withTestTransaction(async (tx) => {
            const provider = crypto.randomUUID();
            await tx
                .insert(entityInteractions)
                .values([
                    row(provider, 'a', '2026-08-10T15:00:00.000Z'),
                    row(provider, 'b', '2026-08-20T15:00:00.000Z')
                ]);
            // The daily cron wrote a month-to-date snapshot on the 28th: 2 events so far.
            await interactions.rollUpMonth(
                {
                    month: new Date('2026-08-15T12:00:00.000Z'),
                    now: new Date('2026-08-28T07:10:00.000Z')
                },
                tx
            );
            // The third event arrives AFTER the snapshot was taken: only raw has it.
            await tx
                .insert(entityInteractions)
                .values(row(provider, 'c', '2026-08-30T15:00:00.000Z'));
            const snapshots = await tx
                .select({
                    total: entityInteractionMonthlyRollups.total,
                    finalizedAt: entityInteractionMonthlyRollups.finalizedAt
                })
                .from(entityInteractionMonthlyRollups)
                .where(eq(entityInteractionMonthlyRollups.entityId, provider));
            expect(snapshots).toEqual([{ total: 2, finalizedAt: null }]);

            // Just after midnight on September 1st (Argentina) the month is closed.
            const rollover = '2026-09-01T03:30:00.000Z';
            const total = await read(provider, rollover, tx);
            await interactions.purgeOlderThan({ days: 1, now: new Date(rollover) }, tx);
            const afterPurge = await read(provider, rollover, tx);

            // Raw has the real 3; the 2 of the snapshot would be an undercount.
            expect(total).toBe(3);
            expect(afterPurge).toBe(3);
            const left = await tx
                .select()
                .from(entityInteractions)
                .where(eq(entityInteractions.entityId, provider));
            expect(left).toHaveLength(3);
        });
    });

    it('finalizes the closed month on the next run and only then lets the purge delete its raw rows', async () => {
        await withTestTransaction(async (tx) => {
            const provider = crypto.randomUUID();
            await tx
                .insert(entityInteractions)
                .values(row(provider, 'a', '2026-08-10T15:00:00.000Z'));
            await interactions.rollUpMonth(
                {
                    month: new Date('2026-08-15T12:00:00.000Z'),
                    now: new Date('2026-08-28T07:10:00.000Z')
                },
                tx
            );
            await tx
                .insert(entityInteractions)
                .values(row(provider, 'c', '2026-08-30T15:00:00.000Z'));
            const now = new Date('2026-09-02T07:10:00.000Z');

            // The method returns the 1st of the month (noon UTC), not a mid-month anchor.
            const august = new Date('2026-08-01T12:00:00.000Z');
            const months = await interactions.listUnfinalizedClosedMonths({ now }, tx);
            expect(months).toContainEqual(august);
            for (const month of months) await interactions.rollUpMonth({ month, now }, tx);
            expect(await interactions.listUnfinalizedClosedMonths({ now }, tx)).not.toContainEqual(
                august
            );
            await interactions.purgeOlderThan({ days: 1, now }, tx);

            const left = await tx
                .select()
                .from(entityInteractions)
                .where(eq(entityInteractions.entityId, provider));
            expect(left).toHaveLength(0);
            expect(await read(provider, '2026-09-02T07:10:00.000Z', tx)).toBe(2);
        });
    });

    it('a finalized month is never shrunk by a later run over partially purged raw', async () => {
        await withTestTransaction(async (tx) => {
            const a = crypto.randomUUID();
            const b = crypto.randomUUID();
            await tx
                .insert(entityInteractions)
                .values([
                    row(a, 'x', '2026-07-10T15:00:00.000Z'),
                    row(b, 'y', '2026-07-11T15:00:00.000Z')
                ]);
            const closed = new Date('2026-08-05T07:10:00.000Z');
            await interactions.rollUpMonth(
                { month: new Date('2026-07-15T12:00:00.000Z'), now: closed },
                tx
            );
            await interactions.purgeOlderThan({ days: 1, now: closed }, tx);
            // B gets a late straggler row for July that is not rolled up yet.
            await tx.insert(entityInteractions).values(row(b, 'z', '2026-07-12T15:00:00.000Z'));

            await interactions.rollUpMonth(
                { month: new Date('2026-07-15T12:00:00.000Z'), now: closed },
                tx
            );

            // A kept its finalized 1 although its raw is gone.
            expect(await read(a, '2026-08-05T07:10:00.000Z', tx)).toBe(1);
        });
    });

    it('the retention ceiling deletes rows no rollup could cover and reports how many', async () => {
        await withTestTransaction(async (tx) => {
            const provider = crypto.randomUUID();
            await tx
                .insert(entityInteractions)
                .values([
                    row(provider, 'old', '2026-01-10T15:00:00.000Z'),
                    row(provider, 'fresh', '2026-08-10T15:00:00.000Z')
                ]);
            const now = new Date('2026-08-14T18:00:00.000Z');

            const deleted = await interactions.purgeExpiredUnrolled({ days: 120, now }, tx);

            expect(deleted).toBe(1);
            const left = await tx
                .select()
                .from(entityInteractions)
                .where(eq(entityInteractions.entityId, provider));
            expect(left.map((r) => r.visitorHash)).toEqual(['fresh']);
        });
    });
});

describe('measured since is the first observed event (HOS-2187)', () => {
    it('keeps the first event instant, not the first day of its month, after rollup and purge', async () => {
        await withTestTransaction(async (tx) => {
            // The vertical-wide MIN is isolated by a unique entity type use: HOST_TRADE rows of
            // this transaction only, because the test transaction rolls back.
            await tx.execute(sql`DELETE FROM entity_interactions WHERE entity_type = 'HOST_TRADE'`);
            await tx.execute(
                sql`DELETE FROM entity_interaction_monthly_rollups WHERE entity_type = 'HOST_TRADE'`
            );
            const provider = crypto.randomUUID();
            const first = new Date('2026-06-17T13:41:00.000Z');
            await tx.insert(entityInteractions).values({
                entityType: 'HOST_TRADE',
                entityId: provider,
                kind: 'PROVIDER_CONTACT_CLICK',
                visitorHash: 'k',
                occurredAt: first
            });
            await interactions.rollUpMonth(
                { month: first, now: new Date('2026-08-14T18:00:00.000Z') },
                tx
            );
            await interactions.purgeOlderThan(
                { days: 10, now: new Date('2026-08-14T18:00:00.000Z') },
                tx
            );

            const start = await interactions.getMeasurementStart(
                { entityType: 'HOST_TRADE', kind: 'PROVIDER_CONTACT_CLICK' },
                tx
            );

            // Raw row purged: only the rollup is left, and it remembers the event.
            expect(start?.toISOString()).toBe(first.toISOString());
        });
    });

    it('does the same for favorites', async () => {
        await withTestTransaction(async (tx) => {
            // Isolate the vertical-wide MIN: this transaction rolls back, so wiping the
            // vertical here touches nothing outside it.
            await tx.execute(
                sql`DELETE FROM entity_favorite_activity WHERE entity_type = 'EXPERIENCE'`
            );
            await tx.execute(
                sql`DELETE FROM entity_favorite_activity_monthly_rollups WHERE entity_type = 'EXPERIENCE'`
            );
            const listing = crypto.randomUUID();
            const first = new Date('2026-06-17T13:41:00.000Z');
            await tx.insert(entityFavoriteActivity).values({
                entityType: 'EXPERIENCE',
                entityId: listing,
                accountKey: 'k',
                occurredAt: first
            });
            await favorites.rollUpMonth({ month: first }, tx);
            await tx
                .delete(entityFavoriteActivity)
                .where(eq(entityFavoriteActivity.entityId, listing));
            // The raw row is really gone, so the value below can only come from the rollup.
            const raw = await tx
                .select()
                .from(entityFavoriteActivity)
                .where(eq(entityFavoriteActivity.entityId, listing));
            expect(raw).toHaveLength(0);

            const start = await favorites.getMeasurementStart({ entityType: 'EXPERIENCE' }, tx);

            // Raw row deleted: only the rollup is left, and it remembers the exact first event.
            expect(start?.toISOString()).toBe(first.toISOString());
        });
    });
});

describe('EntityFavoriteActivityModel (HOS-2187)', () => {
    it('counts an account once per window even when it saved on two days', async () => {
        await withTestTransaction(async (tx) => {
            const entityId = crypto.randomUUID();
            await tx.insert(entityFavoriteActivity).values([
                {
                    entityType: 'VENUE',
                    entityId,
                    accountKey: 'k1',
                    occurredAt: new Date('2026-08-13T15:00:00.000Z')
                },
                {
                    entityType: 'VENUE',
                    entityId,
                    accountKey: 'k1',
                    occurredAt: new Date('2026-08-14T15:00:00.000Z')
                },
                {
                    entityType: 'VENUE',
                    entityId,
                    accountKey: 'k2',
                    occurredAt: new Date('2026-08-14T16:00:00.000Z')
                }
            ]);

            const stats = await favorites.getWindowStats(
                { entityType: 'VENUE', entityId, windowDays: 7, now: NOW },
                tx
            );

            expect(stats.periodSaves).toBe(2);
            expect(stats.daily).toEqual([
                { date: '2026-08-13', total: 1 },
                { date: '2026-08-14', total: 2 }
            ]);
        });
    });
});
