/**
 * HOS-2983 AC-4 against PostgreSQL: an expiry, a reopen (T9) and a second expiry of the
 * same trial, captured as real facts and translated by the production translator, are
 * written by `insertIntegrationEvents` as two `trial.ended` rows and one
 * `trial.reopened` row. Replaying the same facts writes nothing.
 *
 * Before the fix the second expiry reused `trial.ended:<trialId>` and was dropped by
 * `integration_event_natural_key_unique`, and the reopen emitted nothing.
 *
 * One rolled-back transaction per test.
 */
import { integrationEvents, sql } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { insertIntegrationEvents } from '../../../src/services/integration';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';
import { expectValid, insertPlan, insertUser, translate } from './integration-translators.kit';

afterAll(closeServiceTestPool);

describe('HOS-2983 AC-4: a reopened trial emits one event per cycle', () => {
    it('writes two trial.ended and one trial.reopened, and a replay writes none', async () => {
        await withServiceTestTransaction(async (tx) => {
            // Arrange: an active trial, expired, reopened (T9), then expired again.
            const userId = await insertUser(tx, 'itr-reopen');
            const { planId, planVersionId } = await insertPlan(tx);
            const inserted = await tx.execute<{ id: string }>(
                sql`INSERT INTO trial (user_id, vertical, status, trial_plan_id, floor_entitlements_version_id,
                        floor_limits_version_id, floor_trial_plan_version_id, started_at, ends_at,
                        email_pseudonym, deadlines_version)
                    VALUES (${userId}, 'accommodation', 'TRIAL_ACTIVE', ${planId}, ${planVersionId},
                        ${planVersionId}, ${planVersionId}, '2026-12-03T09:00:00Z', '2027-01-02T09:00:00Z',
                        ${'c'.repeat(64)}, 1)
                    RETURNING id`
            );
            const trialId = String(inserted.rows[0]?.id);
            await tx.execute(sql`UPDATE trial SET status = 'TRIAL_EXPIRED' WHERE id = ${trialId}`);
            await tx.execute(
                sql`UPDATE trial SET status = 'TRIAL_ACTIVE', ends_at = '2027-02-01T09:00:00Z' WHERE id = ${trialId}`
            );
            await tx.execute(sql`UPDATE trial SET status = 'TRIAL_EXPIRED' WHERE id = ${trialId}`);

            const drafts = await translate({ tx, table: 'trial', rowId: trialId });
            expectValid(drafts);
            expect(drafts.map((draft) => draft.type)).toEqual([
                'trial.started',
                'trial.ended',
                'trial.reopened',
                'trial.ended'
            ]);

            // Act
            const first = await insertIntegrationEvents({ tx, drafts });
            const replay = await insertIntegrationEvents({ tx, drafts });
            const stored = await tx
                .select({ type: integrationEvents.type, naturalKey: integrationEvents.naturalKey })
                .from(integrationEvents)
                .where(sql`${integrationEvents.naturalKey} LIKE ${`%${trialId}%`}`);

            // Assert
            expect(first.inserted).toBe(4);
            expect(first.skipped).toBe(0);
            expect(replay.inserted).toBe(0);
            expect(replay.skipped).toBe(4);
            expect(stored.filter((row) => row.type === 'trial.ended')).toHaveLength(2);
            expect(stored.filter((row) => row.type === 'trial.reopened')).toHaveLength(1);
            expect(stored.map((row) => row.naturalKey).sort()).toEqual(
                [
                    `trial.started:${trialId}`,
                    `trial.ended:${trialId}:2027-01-02T09:00:00.000Z`,
                    `trial.reopened:${trialId}:2027-02-01T09:00:00.000Z`,
                    `trial.ended:${trialId}:2027-02-01T09:00:00.000Z`
                ].sort()
            );
        });
    });
});
