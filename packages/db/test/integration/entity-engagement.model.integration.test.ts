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
import { afterAll, describe, expect, it } from 'vitest';
import { EntityFavoriteActivityModel } from '../../src/models/entity-favorite-activity/entity-favorite-activity.model.ts';
import { EntityInteractionModel } from '../../src/models/entity-interaction/entity-interaction.model.ts';
import { entityFavoriteActivity } from '../../src/schemas/entity-favorite-activity/entity_favorite_activity.dbschema.ts';
import { entityInteractions } from '../../src/schemas/entity-interaction/entity_interaction.dbschema.ts';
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
    it('keeps the same total before and after the rolled-up rows are purged', async () => {
        await withTestTransaction(async (tx) => {
            const providerId = crypto.randomUUID();
            await tx.insert(entityInteractions).values([
                {
                    entityType: 'HOST_TRADE',
                    entityId: providerId,
                    kind: 'PROVIDER_CONTACT_CLICK',
                    visitorHash: 'acct-1',
                    occurredAt: new Date('2026-06-10T15:00:00.000Z')
                },
                {
                    entityType: 'HOST_TRADE',
                    entityId: providerId,
                    kind: 'PROVIDER_CONTACT_CLICK',
                    visitorHash: 'acct-2',
                    occurredAt: new Date('2026-07-10T15:00:00.000Z')
                },
                {
                    entityType: 'HOST_TRADE',
                    entityId: providerId,
                    kind: 'PROVIDER_CONTACT_CLICK',
                    visitorHash: 'acct-1',
                    occurredAt: new Date('2026-08-12T15:00:00.000Z')
                }
            ]);
            const input = {
                entityType: 'HOST_TRADE' as const,
                kind: 'PROVIDER_CONTACT_CLICK' as const,
                entityIds: [providerId],
                now: NOW
            };

            const beforeRollup = await interactions.getLifetimeContactTotal(input, tx);
            await interactions.rollUpMonth({ month: new Date('2026-06-15T12:00:00.000Z') }, tx);
            await interactions.rollUpMonth({ month: new Date('2026-07-15T12:00:00.000Z') }, tx);
            const afterRollup = await interactions.getLifetimeContactTotal(input, tx);
            await interactions.purgeOlderThan({ days: 40 }, tx);
            const afterPurge = await interactions.getLifetimeContactTotal(input, tx);

            expect(beforeRollup).toBe(3);
            expect(afterRollup).toBe(3);
            expect(afterPurge).toBe(3);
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
