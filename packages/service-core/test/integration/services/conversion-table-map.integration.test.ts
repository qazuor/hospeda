/**
 * HOS-55 U13.11 — every table tied to a listing says what a merge does with it, against the tables
 * PostgreSQL has.
 */
import { type DrizzleClient, sql } from '@repo/db';
import { afterAll, describe, expect, it } from 'vitest';
import { CONVERSION_TABLE_MAP } from '../../../src/services/accommodation-conversion';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

afterAll(closeServiceTestPool);

/** Without a foreign key nothing says a column names a listing: these are the names in use. */
const POLYMORPHIC = ['entity_id', 'listing_entity_id', 'listing_id', 'target_id'];
/** `listing_id` there is the external listing, not ours. */
const NOT_OURS = ['accommodation_external_reputation.listing_id'];

const listed = (result: { rows: unknown[] }) =>
    (result.rows as { name: string }[]).map(({ name }) => name).sort();

/** `table.column` of every foreign key to `accommodations`, also a composite one. */
const foreignKeys = async (tx: DrizzleClient) =>
    listed(
        await tx.execute(sql`
            SELECT c.conrelid::regclass::text || '.' || a.attname AS name
            FROM pg_constraint c
            CROSS JOIN LATERAL unnest(c.conkey, c.confkey) AS k(own, other)
            JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.own
            JOIN pg_attribute o ON o.attrelid = c.confrelid AND o.attnum = k.other
            WHERE c.contype = 'f' AND c.confrelid = 'accommodations'::regclass
              AND o.attname = 'id'`)
    );

/** `table.column` of every column with a name of {@link POLYMORPHIC}, or `accommodation_id`. */
const byName = async (tx: DrizzleClient) =>
    listed(
        await tx.execute(sql`
            SELECT c.table_name || '.' || c.column_name AS name
            FROM information_schema.columns c
            JOIN information_schema.tables t USING (table_schema, table_name)
            WHERE t.table_schema = 'public' AND t.table_type = 'BASE TABLE'
              AND c.column_name = ANY(${sql.param([...POLYMORPHIC, 'accommodation_id'])}::text[])`)
    ).filter((name) => !NOT_OURS.includes(name));

const declared = CONVERSION_TABLE_MAP.flatMap(({ table, columns }) =>
    columns.map((column) => `${table}.${column}`)
).sort();

const undeclared = async (tx: DrizzleClient) =>
    [...new Set([...(await foreignKeys(tx)), ...(await byName(tx))])]
        .filter((name) => !declared.includes(name))
        .sort();

describe('the map of the tables tied to a listing', () => {
    it('declares every one the database has, and none it does not have', async () => {
        const db = getServiceTestDb() as unknown as DrizzleClient;
        const inDatabase = new Set([...(await foreignKeys(db)), ...(await byName(db))]);

        expect(inDatabase.size).toBeGreaterThan(40);
        expect(await undeclared(db)).toEqual([]);
        expect(declared.filter((name) => !inDatabase.has(name))).toEqual([]);
        expect(new Set(declared).size).toBe(declared.length);
    });

    it.each([
        [
            'with a foreign key',
            'lodging uuid REFERENCES accommodations(id)',
            'conversion_new_table.lodging'
        ],
        ['that is polymorphic', 'entity_id uuid', 'conversion_new_table.entity_id']
    ])('misses a new table %s', async (_kind, column, name) => {
        const rollback = new Error('rollback');
        let missing: string[] = [];

        await expect(
            getServiceTestDb().transaction(async (raw) => {
                const tx = raw as DrizzleClient;
                await tx.execute(sql.raw(`CREATE TABLE conversion_new_table (${column})`));
                missing = await undeclared(tx);
                throw rollback;
            })
        ).rejects.toBe(rollback);

        expect(missing).toEqual([name]);
    });
});
