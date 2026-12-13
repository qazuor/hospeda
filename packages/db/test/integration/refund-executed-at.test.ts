/**
 * HOS-2780 D-14 (DB half): `refund.executed_at`, the instant a refund reached EXECUTED.
 *
 * - The CHECK `ck_refund_executed_at_pair`: an EXECUTED refund always carries `executed_at`,
 *   and no other status does. EXECUTED is terminal (RF5 leaves only REQUESTED/CONFIRMED), so
 *   the pair is never broken by a later transition.
 * - The migration 0266 backfill: refunds executed before the column existed take their
 *   `created_at` (approximate), and the backfill runs before the CHECK. Replayed here, inside a
 *   rolled-back transaction, after dropping the CHECK.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { closeTestPool, getTestPool } from './helpers.ts';

afterAll(closeTestPool);

const MIGRATION = readFileSync(
    join(
        dirname(fileURLToPath(import.meta.url)),
        '../../src/migrations/0266_hos2780_refund_executed_at.sql'
    ),
    'utf8'
);

/** Statements of 0266 without its comment lines, in file order. */
const STATEMENTS = MIGRATION.split('--> statement-breakpoint')
    .map((part) =>
        part
            .split('\n')
            .filter((line) => !line.trimStart().startsWith('--'))
            .join('\n')
            .trim()
    )
    .filter((part) => part.length > 0);

const PAIR = 'ck_refund_executed_at_pair';

const INSERT = `INSERT INTO refund (payment_id, amount, reason, status, executed_via, executed_at, created_at)
    VALUES ($1, 100, 'REVOCATION', $2, $3, $4, coalesce($5::timestamptz, now())) RETURNING id`;

interface DbError {
    readonly code?: string;
    readonly constraint?: string;
}

async function withRollback(body: (client: PoolClient) => Promise<void>): Promise<void> {
    const client = await getTestPool().connect();
    try {
        await client.query('BEGIN');
        await body(client);
    } finally {
        await client.query('ROLLBACK');
        client.release();
    }
}

async function rejected(
    client: PoolClient,
    statement: string,
    params: unknown[]
): Promise<DbError | null> {
    await client.query('SAVEPOINT expected_rejection');
    try {
        await client.query(statement, params);
        return null;
    } catch (error) {
        return error as DbError;
    } finally {
        await client.query('ROLLBACK TO SAVEPOINT expected_rejection');
    }
}

/** A SUCCEEDED payment owned by the test alone (on a tombstone subscription). */
async function payment(client: PoolClient): Promise<string> {
    const subscription = await client.query<{ id: string }>(
        "INSERT INTO subscription (status, class) VALUES ('CANCELLED', 'LAPIDA') RETURNING id"
    );
    const row = await client.query<{ id: string }>(
        `INSERT INTO payment (subscription_id, amount, currency, status, provider, provider_fact_id, fact_at, refunded_amount)
         VALUES ($1, 1000, 'ARS', 'SUCCEEDED', 'TEST', $2, now(), 0) RETURNING id`,
        [subscription.rows[0]?.id, crypto.randomUUID()]
    );
    return row.rows[0]?.id as string;
}

describe('HOS-2780 D-14 refund.executed_at CHECK', () => {
    it('accepts an EXECUTED refund with its instant and an open one without', async () => {
        await withRollback(async (client) => {
            // Arrange
            const paymentId = await payment(client);
            const executedAt = new Date('2026-12-05T12:00:00.000Z');

            // Act
            const executed = await client.query<{ id: string }>(INSERT, [
                paymentId,
                'EXECUTED',
                'PROVIDER',
                executedAt,
                null
            ]);
            await client.query(INSERT, [paymentId, 'REQUESTED', null, null, null]);

            // Assert
            const row = await client.query<{ executed_at: Date }>(
                'SELECT executed_at FROM refund WHERE id = $1',
                [executed.rows[0]?.id]
            );
            expect(row.rows[0]?.executed_at).toEqual(executedAt);
        });
    });

    it('refuses an EXECUTED refund without its instant', async () => {
        await withRollback(async (client) => {
            const paymentId = await payment(client);
            const error = await rejected(client, INSERT, [
                paymentId,
                'EXECUTED',
                'PROVIDER',
                null,
                null
            ]);
            expect(error).toMatchObject({ code: '23514', constraint: PAIR });
        });
    });

    it('refuses an execution instant on a refund that is not EXECUTED', async () => {
        await withRollback(async (client) => {
            const paymentId = await payment(client);
            for (const status of ['REQUESTED', 'CONFIRMED', 'FAILED'])
                expect(
                    await rejected(client, INSERT, [paymentId, status, null, new Date(), null])
                ).toMatchObject({ code: '23514', constraint: PAIR });
        });
    });

    it('refuses moving a refund to EXECUTED without writing its instant', async () => {
        await withRollback(async (client) => {
            const paymentId = await payment(client);
            const confirmed = await client.query<{ id: string }>(INSERT, [
                paymentId,
                'CONFIRMED',
                null,
                null,
                null
            ]);
            const error = await rejected(
                client,
                "UPDATE refund SET status = 'EXECUTED', executed_via = 'PROVIDER' WHERE id = $1",
                [confirmed.rows[0]?.id]
            );
            expect(error).toMatchObject({ code: '23514', constraint: PAIR });
        });
    });
});

describe('HOS-2780 D-14 migration 0266 backfill', () => {
    it('backfills before it constrains', () => {
        const update = STATEMENTS.findIndex((statement) => statement.startsWith('UPDATE'));
        const check = STATEMENTS.findIndex((statement) => statement.includes('CHECK'));
        expect(update).toBeGreaterThan(0);
        expect(check).toBeGreaterThan(update);
    });

    it('dates each EXECUTED refund with its created_at once and leaves the rest untouched', async () => {
        await withRollback(async (client) => {
            // Arrange: the table as it was before 0266's CHECK (column present, no CHECK yet).
            await client.query(`ALTER TABLE refund DROP CONSTRAINT ${PAIR}`);
            const paymentId = await payment(client);
            const requestedAt = new Date('2026-10-01T09:30:00.000Z');
            const keptAt = new Date('2026-10-03T00:00:00.000Z');
            const insert = async (status: string, executedAt: Date | null) =>
                (
                    await client.query<{ id: string }>(INSERT, [
                        paymentId,
                        status,
                        status === 'EXECUTED' ? 'EXTERNAL' : null,
                        executedAt,
                        requestedAt
                    ])
                ).rows[0]?.id as string;
            const executed = await insert('EXECUTED', null);
            const alreadyDated = await insert('EXECUTED', keptAt);
            const open = await insert('REQUESTED', null);
            const failed = await insert('FAILED', null);

            // Act: every statement of 0266 after the ADD COLUMN, in file order.
            for (const statement of STATEMENTS.slice(1)) await client.query(statement);

            // Assert
            const rows = await client.query<{ id: string; executed_at: Date | null }>(
                'SELECT id, executed_at FROM refund WHERE payment_id = $1',
                [paymentId]
            );
            const at = (id: string) => rows.rows.find((row) => row.id === id)?.executed_at;
            expect(at(executed)).toEqual(requestedAt);
            expect(at(alreadyDated)).toEqual(keptAt);
            expect(at(open)).toBeNull();
            expect(at(failed)).toBeNull();
            const constraint = await client.query<{ conname: string }>(
                'SELECT conname FROM pg_constraint WHERE conname = $1',
                [PAIR]
            );
            expect(constraint.rows).toHaveLength(1);
        });
    });
});
