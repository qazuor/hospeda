/**
 * HOS-55 (HOS-4006, AC-19.4, database part): `plan.family` is backfilled to
 * `SINGLE` on the three existing accommodation plans, stays `NULL` on every
 * other plan, and the row trigger of extras 070 makes it immutable.
 *
 * The backfill is checked by replaying 0335 over rows the test owns, never over
 * the migrated catalog: other files of the suite truncate it.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { closeTestPool, getTestPool } from './helpers.ts';

const MIGRATION = new URL('../../src/migrations/0335_hos55_plan_family.sql', import.meta.url);

afterAll(async () => {
    await closeTestPool();
});

/** Runs `body` in a transaction that is always rolled back. */
async function inRolledBackTransaction(body: (client: PoolClient) => Promise<void>): Promise<void> {
    const client = await getTestPool().connect();
    try {
        await client.query('BEGIN');
        await body(client);
    } finally {
        await client.query('ROLLBACK');
        client.release();
    }
}

/** Inserts one plan and returns its id. */
async function insertPlan(input: {
    readonly client: PoolClient;
    readonly family: string | null;
}): Promise<string> {
    const { rows } = await input.client.query<{ id: string }>(
        "INSERT INTO plan (vertical, slug, name, family) VALUES ('accommodation', $1, 'Family fixture', $2) RETURNING id",
        [`family-${randomUUID()}`, input.family]
    );
    const id = rows[0]?.id;
    if (!id) throw new Error('plan fixture missing');
    return id;
}

describe('plan.family backfill (0335)', () => {
    it('sets SINGLE on the three owner plans and leaves every other plan NULL', async () => {
        await inRolledBackTransaction(async (client) => {
            // Arrange: the state right before 0335, with the catalog rows of 0144.
            await client.query('TRUNCATE TABLE plan CASCADE');
            await client.query('ALTER TABLE plan DROP COLUMN family CASCADE');
            await client.query('DROP TRIGGER trg_plan_family_immutable ON plan');
            await client.query(`INSERT INTO plan (vertical, slug, name, role) VALUES
                ('accommodation', 'owner-basico', 'a', NULL),
                ('accommodation', 'owner-pro', 'b', NULL),
                ('accommodation', 'owner-premium', 'c', NULL),
                ('accommodation', 'trial', 'd', 'trial'),
                ('accommodation', 'pre-trial', 'e', 'pre_trial'),
                ('accommodation', 'floor', 'f', 'floor'),
                ('venue', 'venue-basico', 'g', NULL),
                ('experience', 'experience-basico', 'h', NULL)`);

            // Act
            for (const statement of readFileSync(MIGRATION, 'utf8').split(
                '--> statement-breakpoint'
            )) {
                await client.query(statement);
            }

            // Assert
            const { rows } = await client.query<{ slug: string; family: string | null }>(
                'SELECT slug, family FROM plan ORDER BY name'
            );
            expect(rows).toEqual([
                { slug: 'owner-basico', family: 'SINGLE' },
                { slug: 'owner-pro', family: 'SINGLE' },
                { slug: 'owner-premium', family: 'SINGLE' },
                { slug: 'trial', family: null },
                { slug: 'pre-trial', family: null },
                { slug: 'floor', family: null },
                { slug: 'venue-basico', family: null },
                { slug: 'experience-basico', family: null }
            ]);
        });
    });
});

describe('plan.family immutability trigger (extras 070)', () => {
    it.each([
        ['another family', 'SINGLE', 'HOTEL'],
        ['NULL', 'SINGLE', null],
        ['a family where there was none', null, 'SINGLE']
    ])('rejects changing it to %s', async (_label, from, to) => {
        await inRolledBackTransaction(async (client) => {
            const id = await insertPlan({ client, family: from });

            await expect(
                client.query('UPDATE plan SET family = $1 WHERE id = $2', [to, id])
            ).rejects.toMatchObject({
                code: 'P0001',
                message: expect.stringContaining('plan.family is immutable')
            });
        });
    });

    it('lets the cosmetic columns change, even when the UPDATE repeats the family', async () => {
        await inRolledBackTransaction(async (client) => {
            const id = await insertPlan({ client, family: 'COMPLEX' });

            await client.query('UPDATE plan SET name = $1, family = $2 WHERE id = $3', [
                'Renamed',
                'COMPLEX',
                id
            ]);

            const { rows } = await client.query('SELECT name, family FROM plan WHERE id = $1', [
                id
            ]);
            expect(rows).toEqual([{ name: 'Renamed', family: 'COMPLEX' }]);
        });
    });
});
