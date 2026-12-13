/**
 * HOS-2780 D-14 (DB half): `subscription.succeeded_at`, the close instant of a succession.
 *
 * - The CHECK `ck_subscription_succeeded_pair`: `succeeded_by_id` and `succeeded_at` are set
 *   together or not at all, so a closed succession always carries its close instant.
 * - The migration 0265 backfill: successions closed before the column existed take their
 *   predecessor's `updated_at` (approximate), and the backfill runs before the CHECK. Replayed
 *   here, inside a rolled-back transaction, after dropping the CHECK.
 *
 * Rows are `LAPIDA` subscriptions: the CHECK is table-wide and a tombstone needs no plan; its
 * provider-link trigger fires only at COMMIT, and every test rolls back. The backfill replay
 * keeps that deferred trigger ENABLED and gives each tombstone its provider link: the pending
 * events it leaves are what made 0265 fail on staging, so the replay must carry them.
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
        '../../src/migrations/0265_hos2780_subscription_succeeded_at.sql'
    ),
    'utf8'
);

/** Statements of 0265 without its comment lines, in file order. */
const STATEMENTS = MIGRATION.split('--> statement-breakpoint')
    .map((part) =>
        part
            .split('\n')
            .filter((line) => !line.trimStart().startsWith('--'))
            .join('\n')
            .trim()
    )
    .filter((part) => part.length > 0);

const PAIR = 'ck_subscription_succeeded_pair';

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

/**
 * Inserts a tombstone, optionally already linked. Linking at INSERT keeps `updated_at` as
 * given: an UPDATE would have it rewritten to `now()` by the `set_updated_at` trigger.
 */
async function tombstone(
    client: PoolClient,
    row: {
        readonly updatedAt?: Date;
        readonly succeededById?: string;
        readonly succeededAt?: Date;
    } = {}
): Promise<string> {
    const inserted = await client.query<{ id: string }>(
        `INSERT INTO subscription (status, class, updated_at, succeeded_by_id, succeeded_at)
         VALUES ('CANCELLED', 'LAPIDA', coalesce($1::timestamptz, now()), $2, $3) RETURNING id`,
        [row.updatedAt ?? null, row.succeededById ?? null, row.succeededAt ?? null]
    );
    return inserted.rows[0]?.id as string;
}

describe('HOS-2780 D-14 subscription.succeeded_at CHECK', () => {
    it('accepts a closed succession that carries both columns and a row with neither', async () => {
        await withRollback(async (client) => {
            // Arrange
            const successor = await tombstone(client);
            const predecessor = await tombstone(client);
            const closedAt = new Date('2026-12-05T12:00:00.000Z');

            // Act
            await client.query(
                'UPDATE subscription SET succeeded_by_id = $1, succeeded_at = $2 WHERE id = $3',
                [successor, closedAt, predecessor]
            );

            // Assert
            const rows = await client.query<{ id: string; succeeded_at: Date | null }>(
                'SELECT id, succeeded_at FROM subscription WHERE id = ANY($1::uuid[])',
                [[predecessor, successor]]
            );
            const at = (id: string) => rows.rows.find((row) => row.id === id)?.succeeded_at;
            expect(at(predecessor)).toEqual(closedAt);
            expect(at(successor)).toBeNull();
        });
    });

    it('refuses a succession link without its close instant', async () => {
        await withRollback(async (client) => {
            const successor = await tombstone(client);
            const predecessor = await tombstone(client);
            const error = await rejected(
                client,
                'UPDATE subscription SET succeeded_by_id = $1 WHERE id = $2',
                [successor, predecessor]
            );
            expect(error).toMatchObject({ code: '23514', constraint: PAIR });
        });
    });

    it('refuses a close instant without a succession link', async () => {
        await withRollback(async (client) => {
            const row = await tombstone(client);
            const error = await rejected(
                client,
                'UPDATE subscription SET succeeded_at = now() WHERE id = $1',
                [row]
            );
            expect(error).toMatchObject({ code: '23514', constraint: PAIR });
        });
    });
});

describe('HOS-2780 D-14 migration 0265 backfill', () => {
    it('backfills before it constrains', () => {
        const update = STATEMENTS.findIndex((statement) => statement.startsWith('UPDATE'));
        const check = STATEMENTS.findIndex((statement) => statement.includes('CHECK'));
        expect(update).toBeGreaterThan(0);
        expect(check).toBeGreaterThan(update);
    });

    it('dates each closed succession with its updated_at once and leaves the rest untouched', async () => {
        await withRollback(async (client) => {
            // Arrange: the table as it was before 0265's CHECK (column present, no CHECK yet).
            await client.query(`ALTER TABLE subscription DROP CONSTRAINT ${PAIR}`);
            // The deferred provider-link trigger stays ENABLED: the events it leaves pending are
            // what refused 0265's ALTER TABLE on staging. Each tombstone gets its provider link so
            // that firing them early (SET CONSTRAINTS ALL IMMEDIATE) passes.
            const lastWrite = new Date('2026-10-01T09:30:00.000Z');
            const keptAt = new Date('2026-09-15T00:00:00.000Z');
            const successor = await tombstone(client);
            const closed = await tombstone(client, {
                updatedAt: lastWrite,
                succeededById: successor
            });
            const alreadyDated = await tombstone(client, {
                updatedAt: lastWrite,
                succeededById: successor,
                succeededAt: keptAt
            });
            for (const subscriptionId of [successor, closed, alreadyDated]) {
                await client.query(
                    "INSERT INTO provider_link (subscription_id, provider, provider_id) VALUES ($1, 'MERCADO_PAGO', $2)",
                    [subscriptionId, `hos2780-0265-${crypto.randomUUID()}`]
                );
            }

            // Act: every statement of 0265 after the ADD COLUMN, in file order.
            for (const statement of STATEMENTS.slice(1)) await client.query(statement);

            // Assert
            const rows = await client.query<{ id: string; succeeded_at: Date | null }>(
                'SELECT id, succeeded_at FROM subscription WHERE id = ANY($1::uuid[])',
                [[successor, closed, alreadyDated]]
            );
            const at = (id: string) => rows.rows.find((row) => row.id === id)?.succeeded_at;
            expect(at(closed)).toEqual(lastWrite);
            expect(at(alreadyDated)).toEqual(keptAt);
            expect(at(successor)).toBeNull();
            const constraint = await client.query<{ conname: string }>(
                'SELECT conname FROM pg_constraint WHERE conname = $1',
                [PAIR]
            );
            expect(constraint.rows).toHaveLength(1);
        });
    });
});
