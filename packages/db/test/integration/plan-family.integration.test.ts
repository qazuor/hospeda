/**
 * HOS-55 (HOS-4006, AC-19.4, database part): `plan.family` is backfilled to
 * `SINGLE` on the three existing accommodation plans, stays `NULL` on every
 * other plan, and the row trigger of extras 080 makes it immutable.
 *
 * The backfill is checked by replaying 0348 over rows the test owns, never over
 * the migrated catalog: other files of the suite truncate it.
 */
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import type { PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { closeTestPool, getTestPool } from './helpers.ts';

const MIGRATION = new URL('../../src/migrations/0348_hos55_plan_family.sql', import.meta.url);
const CHECK_MIGRATION = new URL(
    '../../src/migrations/0354_hos55_plan_family_check.sql',
    import.meta.url
);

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
    readonly vertical?: string;
}): Promise<string> {
    const { rows } = await input.client.query<{ id: string }>(
        'INSERT INTO plan (vertical, slug, name, family) VALUES ($1, $2, $3, $4) RETURNING id',
        [
            input.vertical ?? 'accommodation',
            `family-${randomUUID()}`,
            'Family fixture',
            input.family
        ]
    );
    const id = rows[0]?.id;
    if (!id) throw new Error('plan fixture missing');
    return id;
}

describe('plan.family backfill (0348)', () => {
    it('sets SINGLE on the three owner plans and leaves every other plan NULL', async () => {
        await inRolledBackTransaction(async (client) => {
            // Arrange: the state right before 0348, with the catalog rows of 0144.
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

describe('plan.family immutability trigger (extras 080)', () => {
    it.each([
        ['another family', 'accommodation', 'SINGLE', 'HOTEL'],
        ['NULL', 'accommodation', 'SINGLE', null],
        // ck_plan_family (0354) forbids a NULL family on an ordinary accommodation
        // plan, so the "fill a NULL family" leg uses a venue plan, where NULL is valid.
        ['a family where there was none', 'venue', null, 'SINGLE']
    ])('rejects changing it to %s', async (_label, vertical, from, to) => {
        await inRolledBackTransaction(async (client) => {
            const id = await insertPlan({ client, vertical, family: from });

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

describe('plan.family CHECK (ck_plan_family, 0354)', () => {
    it.each([
        ['an accommodation plan without a family', 'accommodation', null, null, false],
        ['an accommodation plan as SINGLE', 'accommodation', null, 'SINGLE', true],
        ['an accommodation plan as COMPLEX', 'accommodation', null, 'COMPLEX', true],
        ['an accommodation plan as HOTEL', 'accommodation', null, 'HOTEL', true],
        [
            'an accommodation plan with a value outside the list',
            'accommodation',
            null,
            'CABIN',
            false
        ],
        ['a venue plan without a family', 'venue', null, null, true],
        ['a venue plan with a family', 'venue', null, 'SINGLE', false],
        ['an accommodation trial plan without a family', 'accommodation', 'trial', null, true],
        ['an accommodation trial plan with a family', 'accommodation', 'trial', 'SINGLE', false],
        ['an accommodation floor plan with a family', 'accommodation', 'floor', 'SINGLE', false]
    ])('accepts/rejects %s by vertical and role', async (_label, vertical, role, family, ok) => {
        await inRolledBackTransaction(async (client) => {
            // The migrated catalog already owns every (vertical, role) pair of the role
            // plans, and the partial unique index uq_plan_vertical_role allows only one.
            await client.query('TRUNCATE TABLE plan CASCADE');
            const query = client.query(
                'INSERT INTO plan (vertical, slug, name, role, family) VALUES ($1, $2, $3, $4, $5)',
                [vertical, `ck-${randomUUID()}`, 'CHECK fixture', role, family]
            );
            if (ok) {
                await expect(query).resolves.toBeDefined();
            } else {
                await expect(query).rejects.toMatchObject({
                    code: '23514',
                    message: expect.stringContaining('ck_plan_family')
                });
            }
        });
    });
});

describe('plan.family CHECK migration (0354) over orphan plans', () => {
    it('fails naming every accommodation plan without a family, not with a generic error', async () => {
        await inRolledBackTransaction(async (client) => {
            await client.query('ALTER TABLE plan DROP CONSTRAINT IF EXISTS ck_plan_family');
            const slugs = [`orphan-${randomUUID()}`, `orphan-${randomUUID()}`];
            for (const [index, slug] of slugs.entries()) {
                await client.query(
                    "INSERT INTO plan (vertical, slug, name) VALUES ('accommodation', $1, $2)",
                    [slug, `Orphan fixture ${index + 1}`]
                );
            }

            const statements = readFileSync(CHECK_MIGRATION, 'utf8').split(
                '--> statement-breakpoint'
            );
            let message = '';
            await expect(
                (async () => {
                    try {
                        for (const statement of statements) await client.query(statement);
                    } catch (error) {
                        message = (error as { message: string }).message;
                        throw error;
                    }
                })()
            ).rejects.toMatchObject({ code: 'P0001' });
            for (const slug of slugs) {
                expect(message).toContain(slug);
            }
            expect(message).toContain('trg_plan_family_immutable');
        });
    });

    it('passes once the orphan plan is repaired the way the message says', async () => {
        await inRolledBackTransaction(async (client) => {
            await client.query('ALTER TABLE plan DROP CONSTRAINT IF EXISTS ck_plan_family');
            const slug = `orphan-${randomUUID()}`;
            await client.query(
                "INSERT INTO plan (vertical, slug, name) VALUES ('accommodation', $1, 'Orphan fixture')",
                [slug]
            );

            await client.query('DROP TRIGGER trg_plan_family_immutable ON plan');
            await client.query("UPDATE plan SET family = 'SINGLE' WHERE slug = $1", [slug]);
            for (const statement of readFileSync(CHECK_MIGRATION, 'utf8').split(
                '--> statement-breakpoint'
            )) {
                await client.query(statement);
            }

            const { rows } = await client.query(
                "SELECT convalidated FROM pg_constraint WHERE conname = 'ck_plan_family'"
            );
            expect(rows).toEqual([{ convalidated: true }]);
        });
    });
});
