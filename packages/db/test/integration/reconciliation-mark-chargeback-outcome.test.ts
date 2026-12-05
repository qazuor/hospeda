/**
 * HOS-2780 D-6 (AC-13b, DB half): `reconciliation_mark.chargeback_outcome`.
 *
 * - The CHECKs: only a `CONTRACARGO` mark carries an outcome, a lifted one always does, and
 *   the value is `UPHELD` or `REVERSED`.
 * - The migration 0264 backfill: lifted `CONTRACARGO` marks written before the column existed
 *   become `UPHELD`, and the backfill runs before the CHECK (otherwise the CHECK would refuse
 *   those rows). Replayed here, inside a rolled-back transaction, after dropping the two CHECKs.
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
        '../../src/migrations/0264_hos2780_chargeback_outcome.sql'
    ),
    'utf8'
);

/** Statements of 0264 without its comment lines, in file order. */
const STATEMENTS = MIGRATION.split('--> statement-breakpoint')
    .map((part) =>
        part
            .split('\n')
            .filter((line) => !line.trimStart().startsWith('--'))
            .join('\n')
            .trim()
    )
    .filter((part) => part.length > 0);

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

async function subject(client: PoolClient): Promise<{ userId: string; subscriptionId: string }> {
    const userId = crypto.randomUUID();
    await client.query('INSERT INTO users (id, slug, email) VALUES ($1, $2, $3)', [
        userId,
        `d6-${userId}`,
        `d6-${userId}@example.test`
    ]);
    const subscription = await client.query<{ id: string }>(
        "INSERT INTO subscription (status, class) VALUES ('CANCELLED', 'LAPIDA') RETURNING id"
    );
    return { userId, subscriptionId: subscription.rows[0]?.id as string };
}

const INSERT = `INSERT INTO reconciliation_mark
    (subscription_id, reason, lifted_at, lifted_by, chargeback_outcome)
    VALUES ($1, $2, $3, $4, $5) RETURNING id`;
const OUTCOME_REASON = 'ck_reconciliation_mark_chargeback_outcome_reason';
const OUTCOME_VALUE = 'ck_reconciliation_mark_chargeback_outcome_value';

describe('HOS-2780 D-6 reconciliation_mark.chargeback_outcome CHECKs', () => {
    it('accepts an open CONTRACARGO mark without outcome and a lifted one with each outcome', async () => {
        await withRollback(async (client) => {
            // Arrange
            const { userId, subscriptionId } = await subject(client);
            const liftedAt = new Date('2026-12-05T12:00:00.000Z');

            // Act
            await client.query(INSERT, [subscriptionId, 'CONTRACARGO', null, null, null]);
            for (const outcome of ['UPHELD', 'REVERSED'])
                await client.query(INSERT, [
                    subscriptionId,
                    'CONTRACARGO',
                    liftedAt,
                    userId,
                    outcome
                ]);
            await client.query(INSERT, [subscriptionId, 'COBRO_DUPLICADO', liftedAt, userId, null]);

            // Assert
            const count = await client.query<{ n: string }>(
                'SELECT count(*)::text AS n FROM reconciliation_mark WHERE subscription_id = $1',
                [subscriptionId]
            );
            expect(count.rows[0]?.n).toBe('4');
        });
    });

    it('refuses a lifted CONTRACARGO mark without an outcome', async () => {
        await withRollback(async (client) => {
            const { userId, subscriptionId } = await subject(client);
            const error = await rejected(client, INSERT, [
                subscriptionId,
                'CONTRACARGO',
                new Date(),
                userId,
                null
            ]);
            expect(error).toMatchObject({ code: '23514', constraint: OUTCOME_REASON });
        });
    });

    it('refuses lifting an open CONTRACARGO mark without writing its outcome', async () => {
        await withRollback(async (client) => {
            const { userId, subscriptionId } = await subject(client);
            const opened = await client.query<{ id: string }>(INSERT, [
                subscriptionId,
                'CONTRACARGO',
                null,
                null,
                null
            ]);
            const error = await rejected(
                client,
                'UPDATE reconciliation_mark SET lifted_at = now(), lifted_by = $1 WHERE id = $2',
                [userId, opened.rows[0]?.id]
            );
            expect(error).toMatchObject({ code: '23514', constraint: OUTCOME_REASON });
        });
    });

    it('refuses an outcome on a mark of another reason, open or lifted', async () => {
        await withRollback(async (client) => {
            const { userId, subscriptionId } = await subject(client);
            for (const [liftedAt, liftedBy] of [
                [null, null],
                [new Date(), userId]
            ])
                expect(
                    await rejected(client, INSERT, [
                        subscriptionId,
                        'DIVERGENCIA_DE_MONTO',
                        liftedAt,
                        liftedBy,
                        'UPHELD'
                    ])
                ).toMatchObject({ code: '23514', constraint: OUTCOME_REASON });
        });
    });

    it('refuses an outcome outside the closed values', async () => {
        await withRollback(async (client) => {
            const { userId, subscriptionId } = await subject(client);
            expect(
                await rejected(client, INSERT, [
                    subscriptionId,
                    'CONTRACARGO',
                    new Date(),
                    userId,
                    'WON'
                ])
            ).toMatchObject({ code: '23514', constraint: OUTCOME_VALUE });
        });
    });
});

describe('HOS-2780 D-6 migration 0264 backfill', () => {
    it('backfills before it constrains', () => {
        const update = STATEMENTS.findIndex((statement) => statement.startsWith('UPDATE'));
        const firstCheck = STATEMENTS.findIndex((statement) => statement.includes('CHECK'));
        expect(update).toBeGreaterThan(0);
        expect(firstCheck).toBeGreaterThan(update);
    });

    it('marks only lifted CONTRACARGO rows as UPHELD and leaves the rest untouched', async () => {
        await withRollback(async (client) => {
            // Arrange: the table as it was before 0264 (column present, no CHECKs yet).
            await client.query(`ALTER TABLE reconciliation_mark DROP CONSTRAINT ${OUTCOME_REASON}`);
            await client.query(`ALTER TABLE reconciliation_mark DROP CONSTRAINT ${OUTCOME_VALUE}`);
            const { userId, subscriptionId } = await subject(client);
            const liftedAt = new Date('2026-11-01T12:00:00.000Z');
            const insert = async (reason: string, lifted: boolean) =>
                (
                    await client.query<{ id: string }>(INSERT, [
                        subscriptionId,
                        reason,
                        lifted ? liftedAt : null,
                        lifted ? userId : null,
                        null
                    ])
                ).rows[0]?.id as string;
            const liftedChargeback = await insert('CONTRACARGO', true);
            const openChargeback = await insert('CONTRACARGO', false);
            const liftedOther = await insert('COBRO_DUPLICADO', true);

            // Act: every statement of 0264 after the ADD COLUMN, in file order.
            for (const statement of STATEMENTS.slice(1)) await client.query(statement);

            // Assert
            const rows = await client.query<{ id: string; chargeback_outcome: string | null }>(
                'SELECT id, chargeback_outcome FROM reconciliation_mark WHERE subscription_id = $1',
                [subscriptionId]
            );
            const outcomeOf = (id: string) =>
                rows.rows.find((row) => row.id === id)?.chargeback_outcome;
            expect(outcomeOf(liftedChargeback)).toBe('UPHELD');
            expect(outcomeOf(openChargeback)).toBeNull();
            expect(outcomeOf(liftedOther)).toBeNull();
            const constraints = await client.query<{ conname: string }>(
                'SELECT conname FROM pg_constraint WHERE conname = ANY($1)',
                [[OUTCOME_REASON, OUTCOME_VALUE]]
            );
            expect(constraints.rows.map((row) => row.conname).sort()).toEqual(
                [OUTCOME_REASON, OUTCOME_VALUE].sort()
            );
        });
    });
});
