/**
 * HOS-2780 PR 1: the generic capture trigger and the append-only event table,
 * against a real database with the extras applied.
 *
 * - AC-1: a change in a transaction that rolls back leaves no fact.
 * - AC-3: integration_event rejects UPDATE/DELETE outside the two session flags.
 * - AC-4 (D-10): pg_trigger carries the capture triggers on exactly
 *   INTEGRATION_ACTIVE_CAPTURE_TABLES (every target table since PR 3); the extras' spec list equals
 *   INTEGRATION_CAPTURED_TABLES and its `active` flags equal the active set; and
 *   attaching every target table (inside a rolled-back transaction) yields the
 *   INSERT trigger plus the WHEN-gated UPDATE trigger over exactly the watched
 *   columns.
 * - AC-5: a raw SQL `UPDATE subscription SET status = ...` that no service knows
 *   about still produces a fact.
 *
 * `users` (active since PR 2) and `subscription` (active since PR 3) carry the real
 * triggers the extras attached, so AC-1 and AC-5 use them and never detach them:
 * other suites share this database.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    INTEGRATION_ACTIVE_CAPTURE_TABLES,
    INTEGRATION_CAPTURED_TABLES,
    type IntegrationCapturedTableName
} from '@repo/schemas';
import type { PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeTestPool, getTestPool, testData } from './helpers.ts';

afterAll(closeTestPool);

beforeAll(() => {
    // The setup applies extras non-fatally; this suite IS about the extras, so a
    // failed apply is a red, never a skip.
    expect(process.env.HOSPEDA_TEST_POSTGRES_EXTRAS_APPLIED).toBe('1');
});

/** SQLSTATEs along a pg / Drizzle error's cause chain. */
function sqlStatesOf(error: unknown): readonly string[] {
    const codes: string[] = [];
    let current: unknown = error;
    for (let depth = 0; current !== null && typeof current === 'object' && depth < 10; depth += 1) {
        const wrapped = current as { code?: unknown; cause?: unknown };
        if (typeof wrapped.code === 'string') codes.push(wrapped.code);
        current = wrapped.cause;
    }
    return codes;
}

/** Runs `fn` on one dedicated connection inside a transaction that always rolls back. */
async function inRolledBackTx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await getTestPool().connect();
    try {
        await client.query('BEGIN');
        return await fn(client);
    } finally {
        await client.query('ROLLBACK');
        client.release();
    }
}

/** Attaches the capture triggers to `table` with its declared columns, on `client` or the pool. */
async function attachCapture(input: {
    readonly table: IntegrationCapturedTableName;
    readonly client?: PoolClient;
}): Promise<void> {
    const spec = INTEGRATION_CAPTURED_TABLES[input.table];
    await (input.client ?? getTestPool()).query(
        'SELECT public.integration_capture_attach($1, $2, $3)',
        [input.table, spec.keys.join(','), spec.watched.join(',')]
    );
}

/** Inserts a minimal user through raw SQL and returns its id. */
async function insertUser(client: PoolClient): Promise<string> {
    const user = testData.user();
    await client.query(
        `INSERT INTO users (id, slug, email, display_name, email_verified, lifecycle_state)
         VALUES ($1, $2, $3, $4, true, 'ACTIVE')`,
        [user.id, `user-${user.id}`, user.email, user.displayName]
    );
    return user.id;
}

type FactRow = {
    readonly table_name: string;
    readonly op: string;
    readonly row_id: string;
    readonly old: Record<string, unknown> | null;
    readonly new: Record<string, unknown>;
};

async function factsOf(client: PoolClient, rowId: string): Promise<readonly FactRow[]> {
    const { rows } = await client.query<FactRow>(
        'SELECT table_name, op, row_id, old, new FROM integration_fact WHERE row_id = $1 ORDER BY id',
        [rowId]
    );
    return rows;
}

describe('AC-1 transactional capture', () => {
    beforeAll(() => {
        // Active since PR 2: the extras attached it. Detaching here would strip the
        // trigger from every other suite sharing this database.
        expect(INTEGRATION_ACTIVE_CAPTURE_TABLES).toContain('users');
    });

    it('captures inside the transaction and leaves no fact after a rollback', async () => {
        // Arrange / Act
        const userId = await inRolledBackTx(async (client) => {
            const id = await insertUser(client);
            const inside = await factsOf(client, id);
            // Assert (inside the transaction)
            expect(inside).toHaveLength(1);
            expect(inside[0]?.table_name).toBe('users');
            expect(inside[0]?.op).toBe('INSERT');
            return id;
        });
        // Assert (after the rollback)
        const { rows } = await getTestPool().query(
            'SELECT count(*)::int AS n FROM integration_fact WHERE row_id = $1',
            [userId]
        );
        expect(rows[0]?.n).toBe(0);
    });

    it('copies only the key and watched columns, and records the producing txid', async () => {
        await inRolledBackTx(async (client) => {
            const id = await insertUser(client);
            const [fact] = await factsOf(client, id);
            expect(Object.keys(fact?.new ?? {}).sort()).toEqual(
                [
                    ...INTEGRATION_CAPTURED_TABLES.users.keys,
                    ...INTEGRATION_CAPTURED_TABLES.users.watched
                ].sort()
            );
            expect(fact?.old).toBeNull();
            const { rows } = await client.query<{ same: boolean }>(
                `SELECT bool_and(txid = pg_current_xact_id()) AS same
                 FROM integration_fact WHERE row_id = $1`,
                [id]
            );
            expect(rows[0]?.same).toBe(true);
        });
    });

    it('returns early on an UPDATE that touches no watched column', async () => {
        await inRolledBackTx(async (client) => {
            const id = await insertUser(client);
            await client.query('UPDATE users SET banned = true WHERE id = $1', [id]);
            expect(await factsOf(client, id)).toHaveLength(1);
            await client.query(`UPDATE users SET display_name = 'Renamed' WHERE id = $1`, [id]);
            const facts = await factsOf(client, id);
            expect(facts).toHaveLength(2);
            expect(facts[1]?.op).toBe('UPDATE');
            expect(facts[1]?.old?.display_name).toBe('Test User');
            expect(facts[1]?.new.display_name).toBe('Renamed');
        });
    });

    it('still captures from a session whose search_path does not include public', async () => {
        await inRolledBackTx(async (client) => {
            const id = randomUUID();
            await client.query('SET LOCAL search_path TO pg_catalog');
            await client.query(
                `INSERT INTO public.users (id, slug, email, display_name, email_verified, lifecycle_state)
                 VALUES ($1, $2, $3, 'Path Test', true, 'ACTIVE')`,
                [id, `user-${id}`, `path-${id}@example.com`]
            );
            const { rows } = await client.query<{ n: number }>(
                'SELECT count(*)::int AS n FROM public.integration_fact WHERE row_id = $1',
                [id]
            );
            expect(rows[0]?.n).toBe(1);
        });
    });

    it('skips capture when the session sets app.integration_capture = off', async () => {
        await inRolledBackTx(async (client) => {
            await client.query(`SET LOCAL app.integration_capture = 'off'`);
            const id = await insertUser(client);
            expect(await factsOf(client, id)).toHaveLength(0);
        });
    });
});

describe('AC-5 raw SQL subscription status change', () => {
    beforeAll(() => {
        // Active since PR 3: the extras attached it. Detaching here would strip the
        // trigger from every other suite sharing this database.
        expect(INTEGRATION_ACTIVE_CAPTURE_TABLES).toContain('subscription');
    });

    it('produces a subscription fact with old and new status', async () => {
        await inRolledBackTx(async (client) => {
            // Arrange: a COMPLEMENTO needs an account but no plan or billing option.
            const userId = await insertUser(client);
            const {
                rows: [row]
            } = await client.query<{ id: string }>(
                `INSERT INTO subscription (user_id, vertical, payment_method, status, class)
                 VALUES ($1, 'accommodation', 'MANUAL', 'PENDING_AUTHORIZATION', 'COMPLEMENTO')
                 RETURNING id`,
                [userId]
            );
            const id = row?.id ?? '';
            // Act: a write no service knows about.
            await client.query(`UPDATE subscription SET status = 'ACTIVE' WHERE id = $1`, [id]);
            // Assert
            const facts = await factsOf(client, id);
            expect(facts.map((fact) => fact.op)).toEqual(['INSERT', 'UPDATE']);
            expect(facts[1]?.table_name).toBe('subscription');
            expect(facts[1]?.old?.status).toBe('PENDING_AUTHORIZATION');
            expect(facts[1]?.new.status).toBe('ACTIVE');
            expect(facts[1]?.new.class).toBe('COMPLEMENTO');
            expect(facts[1]?.new.user_id).toBe(userId);
        });
    });
});

/** Parses `pg_trigger.tgargs` (NUL-separated) into its arguments. */
function triggerArgs(raw: Buffer): readonly string[] {
    const parts = raw.toString('utf8').split('\0');
    return parts.slice(0, parts.length - 1);
}

describe('AC-4 trigger attachments match INTEGRATION_ACTIVE_CAPTURE_TABLES (D-10)', () => {
    type Attachment = {
        readonly keys: readonly string[];
        readonly watched: readonly string[];
        readonly def: string;
        readonly enabled: string;
    };

    async function attachments(input: {
        readonly name: string;
        readonly client?: PoolClient;
    }): Promise<Readonly<Record<string, Attachment>>> {
        const { rows } = await (input.client ?? getTestPool()).query<{
            relname: string;
            tgargs: Buffer;
            def: string;
            tgenabled: string;
        }>(
            `SELECT c.relname, t.tgargs, pg_get_triggerdef(t.oid) AS def, t.tgenabled
             FROM pg_trigger t
             JOIN pg_class c ON c.oid = t.tgrelid
             JOIN pg_namespace n ON n.oid = c.relnamespace
             WHERE n.nspname = 'public' AND t.tgname = $1 AND NOT t.tgisinternal`,
            [input.name]
        );
        return Object.fromEntries(
            rows.map((row) => {
                const [keys = '', watched = ''] = triggerArgs(row.tgargs);
                return [
                    row.relname,
                    {
                        keys: keys.split(','),
                        watched: watched === '' ? [] : watched.split(','),
                        def: row.def,
                        enabled: row.tgenabled
                    }
                ];
            })
        );
    }

    /** Asserts the two triggers of `tables` carry exactly their declared columns. */
    function expectAttached(input: {
        readonly tables: readonly IntegrationCapturedTableName[];
        readonly inserts: Readonly<Record<string, Attachment>>;
        readonly updates: Readonly<Record<string, Attachment>>;
    }): void {
        const withWatched = input.tables.filter(
            (table) => INTEGRATION_CAPTURED_TABLES[table].watched.length > 0
        );
        expect(Object.keys(input.inserts).sort()).toEqual([...input.tables].sort());
        expect(Object.keys(input.updates).sort()).toEqual([...withWatched].sort());
        for (const table of input.tables) {
            const spec = INTEGRATION_CAPTURED_TABLES[table];
            expect(input.inserts[table]?.keys, table).toEqual([...spec.keys]);
            expect(input.inserts[table]?.watched, table).toEqual([...spec.watched]);
            expect(input.inserts[table]?.def, table).toContain(
                `AFTER INSERT ON public.${table} FOR EACH ROW EXECUTE FUNCTION integration_capture(`
            );
            expect(input.inserts[table]?.enabled, table).toBe('O');
        }
        for (const table of withWatched) {
            const spec = INTEGRATION_CAPTURED_TABLES[table];
            const def = input.updates[table]?.def ?? '';
            expect(def, table).toContain(`AFTER UPDATE ON public.${table} FOR EACH ROW WHEN (`);
            expect(input.updates[table]?.watched, table).toEqual([...spec.watched]);
            const whenColumns = [...def.matchAll(/\(?old\.(\w+)/g)].map((match) => match[1]);
            expect(whenColumns, table).toEqual([...spec.watched]);
        }
    }

    it('attaches the capture triggers to exactly the active tables (every target table)', async () => {
        const inserts = await attachments({ name: 'integration_capture' });
        const updates = await attachments({ name: 'integration_capture_update' });
        expectAttached({ tables: INTEGRATION_ACTIVE_CAPTURE_TABLES, inserts, updates });
    });

    it('attaching every target table yields the declared columns and WHEN clauses', async () => {
        await inRolledBackTx(async (client) => {
            const all = Object.keys(INTEGRATION_CAPTURED_TABLES) as IntegrationCapturedTableName[];
            for (const table of all) await attachCapture({ table, client });
            expectAttached({
                tables: all,
                inserts: await attachments({ name: 'integration_capture', client }),
                updates: await attachments({ name: 'integration_capture_update', client })
            });
        });
    });

    it('keeps the extras spec list equal to INTEGRATION_CAPTURED_TABLES and its active flags', () => {
        // Arrange: the VALUES rows of the extras' DO block.
        const sql = readFileSync(
            join(
                import.meta.dirname,
                '../../src/migrations/extras/061-hos2780-integration-capture.trigger.sql'
            ),
            'utf8'
        );
        const rows = [
            ...sql.matchAll(/^\s*\('(\w+)', '([\w,]*)', '([\w,]*)', (true|false)\),?$/gm)
        ].map((match) => ({
            table: match[1] ?? '',
            keys: (match[2] ?? '').split(','),
            watched: match[3] ? match[3].split(',') : [],
            active: match[4] === 'true'
        }));

        // Assert
        expect(rows.map((row) => row.table)).toEqual(Object.keys(INTEGRATION_CAPTURED_TABLES));
        for (const row of rows) {
            const spec = INTEGRATION_CAPTURED_TABLES[row.table as IntegrationCapturedTableName];
            expect(row.keys, row.table).toEqual([...spec.keys]);
            expect(row.watched, row.table).toEqual([...spec.watched]);
        }
        expect(rows.filter((row) => row.active).map((row) => row.table)).toEqual([
            ...INTEGRATION_ACTIVE_CAPTURE_TABLES
        ]);
    });

    it('captures every target table since PR 3', () => {
        expect([...INTEGRATION_ACTIVE_CAPTURE_TABLES].sort()).toEqual(
            Object.keys(INTEGRATION_CAPTURED_TABLES).sort()
        );
    });

    it('watches chargeback_outcome on reconciliation_mark (D-6) and copies lifted_at', () => {
        expect(INTEGRATION_CAPTURED_TABLES.reconciliation_mark.watched).toEqual([
            'chargeback_outcome'
        ]);
        expect(INTEGRATION_CAPTURED_TABLES.reconciliation_mark.keys).toContain('lifted_at');
    });

    it('captures reconciliation_mark_payment on INSERT only, with its mark, payment and hung_at', () => {
        expect(INTEGRATION_CAPTURED_TABLES.reconciliation_mark_payment).toEqual({
            keys: ['id', 'mark_id', 'payment_id', 'manual_payment_id', 'hung_at'],
            watched: []
        });
    });

    it('runs the capture function with a pinned search_path', async () => {
        const { rows } = await getTestPool().query<{ config: string[] | null }>(
            `SELECT p.proconfig AS config FROM pg_proc p
             JOIN pg_namespace n ON n.oid = p.pronamespace
             WHERE n.nspname = 'public' AND p.proname = 'integration_capture'`
        );
        expect(rows[0]?.config).toEqual(['search_path=public, pg_temp']);
    });

    it('declares only columns that exist on each table', async () => {
        for (const [table, spec] of Object.entries(INTEGRATION_CAPTURED_TABLES)) {
            const { rows } = await getTestPool().query<{ column_name: string }>(
                `SELECT column_name FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = $1`,
                [table]
            );
            const existing = new Set(rows.map((row) => row.column_name));
            for (const column of [...spec.keys, ...spec.watched]) {
                expect(existing.has(column), `${table}.${column}`).toBe(true);
            }
        }
    });
});

describe('AC-3 integration_event is append-only', () => {
    async function insertEvent(client: PoolClient): Promise<string> {
        const {
            rows: [row]
        } = await client.query<{ id: string }>(
            `INSERT INTO integration_event (seq, type, occurred_at, natural_key, data)
             VALUES (nextval('integration_event_seq'), 'catalog.changed', now(), $1, '{"reason":"price_set"}')
             RETURNING id`,
            [`catalog.changed:test:${randomUUID()}`]
        );
        return row?.id ?? '';
    }

    async function rejection(client: PoolClient, statement: string, id: string): Promise<unknown> {
        await client.query('SAVEPOINT attempt');
        try {
            await client.query(statement, [id]);
            return null;
        } catch (error) {
            return error;
        } finally {
            await client.query('ROLLBACK TO SAVEPOINT attempt');
        }
    }

    it('rejects UPDATE and DELETE with SQLSTATE P0001 when no flag is set', async () => {
        await inRolledBackTx(async (client) => {
            const id = await insertEvent(client);
            const update = await rejection(
                client,
                'UPDATE integration_event SET historical = true WHERE id = $1',
                id
            );
            const del = await rejection(client, 'DELETE FROM integration_event WHERE id = $1', id);
            expect(sqlStatesOf(update)).toContain('P0001');
            expect(sqlStatesOf(del)).toContain('P0001');
        });
    });

    it('allows DELETE under app.integration_retention and UPDATE under app.integration_pseudonymise', async () => {
        await inRolledBackTx(async (client) => {
            const id = await insertEvent(client);
            await client.query(`SET LOCAL app.integration_pseudonymise = 'on'`);
            const updated = await client.query(
                `UPDATE integration_event SET data = '{"reason":"plan_published"}' WHERE id = $1`,
                [id]
            );
            expect(updated.rowCount).toBe(1);
            await client.query(`SET LOCAL app.integration_pseudonymise = 'off'`);
            await client.query(`SET LOCAL app.integration_retention = 'on'`);
            const deleted = await client.query('DELETE FROM integration_event WHERE id = $1', [id]);
            expect(deleted.rowCount).toBe(1);
        });
    });

    it('rejects a pseudonymise UPDATE that changes anything but data, and a pseudonymise DELETE', async () => {
        await inRolledBackTx(async (client) => {
            const id = await insertEvent(client);
            await client.query(`SET LOCAL app.integration_pseudonymise = 'on'`);
            const seq = await rejection(
                client,
                `UPDATE integration_event SET seq = seq + 1000000, data = '{}' WHERE id = $1`,
                id
            );
            const historical = await rejection(
                client,
                'UPDATE integration_event SET historical = true WHERE id = $1',
                id
            );
            const del = await rejection(client, 'DELETE FROM integration_event WHERE id = $1', id);
            expect(sqlStatesOf(seq)).toContain('P0001');
            expect(sqlStatesOf(historical)).toContain('P0001');
            expect(sqlStatesOf(del)).toContain('P0001');
        });
    });

    it('rejects any UPDATE under app.integration_retention (DELETE only)', async () => {
        await inRolledBackTx(async (client) => {
            const id = await insertEvent(client);
            await client.query(`SET LOCAL app.integration_retention = 'on'`);
            const update = await rejection(
                client,
                `UPDATE integration_event SET data = '{"reason":"plan_published"}' WHERE id = $1`,
                id
            );
            expect(sqlStatesOf(update)).toContain('P0001');
        });
    });

    it('refuses a row without an explicit seq', async () => {
        await inRolledBackTx(async (client) => {
            const error = await rejection(
                client,
                `INSERT INTO integration_event (type, occurred_at, natural_key, data)
                 VALUES ('catalog.changed', now(), $1, '{}')`,
                `catalog.changed:test:${randomUUID()}`
            );
            expect(sqlStatesOf(error)).toContain('23502');
        });
    });
});
