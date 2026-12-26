/**
 * HOS-3438 (AC-15.6, database part; AC-15.7): what the capture trigger records of an
 * agreement payer and of a private plan version.
 */
import { randomUUID } from 'node:crypto';
import { type DrizzleClient, sql } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import type { IntegrationFact } from '../../../src/services/integration/integration-translator.types.js';
import { translatePlanVersionFact } from '../../../src/services/integration/translators/translate-catalog-facts.js';
import { fakeReadPort } from '../../services/integration/translators/translator-test-kit.js';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers.js';

afterAll(closeServiceTestPool);

type FactRow = {
    readonly op: 'INSERT' | 'UPDATE';
    readonly old: Readonly<Record<string, unknown>> | null;
    readonly new: Readonly<Record<string, unknown>>;
};

async function factsOf(tx: DrizzleClient, table: string, rowId: string): Promise<FactRow[]> {
    const { rows } = await tx.execute<FactRow>(
        sql`SELECT op, old, new FROM integration_fact
            WHERE table_name = ${table} AND row_id = ${rowId} ORDER BY id`
    );
    return rows;
}

/** An ACTIVE CARD payer on version 1 of its agreement, with a cheaper version 2. */
async function seedPayer(tx: DrizzleClient) {
    const [userId, agreementId, v1, v2, payerId] = Array.from({ length: 5 }, () => randomUUID());
    await tx.execute(
        sql`INSERT INTO users(id, slug, email) VALUES (${userId}, ${userId}, ${`${userId}@example.test`})`
    );
    await tx.execute(
        sql`INSERT INTO agreement(id, customer_user_id, trade_name, status, created_by)
            VALUES (${agreementId}, ${userId}, 'Hotel Austral', 'OFFERED', ${userId})`
    );
    await tx.execute(
        sql`INSERT INTO agreement_version(id, agreement_id, version_number, payment_method, amount_minor,
                cycle, grace_days, change_kind, status, created_by)
            VALUES (${v1}, ${agreementId}, 1, 'CARD', 987654, 'monthly', 0, 'INITIAL', 'OFFERED', ${userId})`
    );
    await tx.execute(
        sql`INSERT INTO agreement_version(id, agreement_id, version_number, payment_method, amount_minor,
                cycle, grace_days, change_kind, status, closed_at, created_by)
            VALUES (${v2}, ${agreementId}, 2, 'CARD', 876543, 'monthly', 0, 'INITIAL', 'WITHDRAWN', now(), ${userId})`
    );
    await tx.execute(
        sql`INSERT INTO subscription(id, user_id, class, payment_method, status, agreement_version_id)
            VALUES (${payerId}, ${userId}, 'ACUERDO', 'CARD', 'ACTIVE', ${v1})`
    );
    return { v1, v2, payerId: String(payerId) };
}

describe('integration capture of agreements (HOS-3438)', () => {
    it('AC-15.6: moving agreement_version_id leaves one fact with both versions', async () => {
        await withServiceTestTransaction(async (tx) => {
            const { v1, v2, payerId } = await seedPayer(tx);

            await tx.execute(
                sql`UPDATE subscription SET agreement_version_id = ${v2} WHERE id = ${payerId}`
            );
            // The same value again, and a column nobody watches: no further fact.
            await tx.execute(
                sql`UPDATE subscription SET agreement_version_id = ${v2}, updated_at = now() WHERE id = ${payerId}`
            );

            const facts = await factsOf(tx, 'subscription', payerId);
            expect(facts.map(({ op }) => op)).toEqual(['INSERT', 'UPDATE']);
            expect(facts[1]?.old).toMatchObject({ agreement_version_id: v1, status: 'ACTIVE' });
            expect(facts[1]?.new).toMatchObject({ agreement_version_id: v2, status: 'ACTIVE' });
            // Ids only: neither the trade name nor an amount reaches the capture table.
            expect(JSON.stringify(facts)).not.toMatch(/Hotel Austral|987654|876543/);
        });
    });

    it('AC-15.7: publishing and retiring a private version is captured as private and emits nothing', async () => {
        await withServiceTestTransaction(async (tx) => {
            const originId = randomUUID();
            const planId = randomUUID();
            const versionId = randomUUID();
            await tx.execute(
                sql`INSERT INTO plan(id, vertical, slug, name) VALUES (${originId}, 'venue', ${originId}, 'Origin')`
            );
            await tx.execute(
                sql`INSERT INTO plan(id, vertical, slug, name, visibility, origin_plan_id)
                    VALUES (${planId}, 'venue', ${planId}, 'Hotel Austral', 'PRIVATE', ${originId})`
            );
            await tx.execute(
                sql`INSERT INTO plan_version(id, plan_id, visibility, vertical, rank, sellable, current, trial_days, allows_pause)
                    VALUES (${versionId}, ${planId}, 'PRIVATE', 'venue', 0, true, true, 0, false)`
            );
            await tx.execute(sql`UPDATE plan_version SET current = false WHERE id = ${versionId}`);

            const facts = await factsOf(tx, 'plan_version', versionId);
            expect(facts.map(({ op }) => op)).toEqual(['INSERT', 'UPDATE']);
            for (const row of facts) {
                expect(row.new).toMatchObject({ visibility: 'PRIVATE' });
                const fact = {
                    id: '1',
                    txid: '1',
                    capturedAt: new Date(),
                    tableName: 'plan_version',
                    rowId: versionId,
                    ...row
                } as unknown as IntegrationFact;
                expect(await translatePlanVersionFact({ fact, read: fakeReadPort() })).toEqual([]);
            }
            expect(JSON.stringify(facts)).not.toContain('Hotel Austral');
        });
    });
});
