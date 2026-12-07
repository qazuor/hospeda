/**
 * HOS-2783 AC-10 against a real, migrated PostgreSQL database (versioned carril + extras,
 * so the catalog immutability trigger and its additive-grant lane are live). It builds its
 * own scratch database (`hospeda_it_hos2783_trial`, dropped afterwards).
 *
 * Runs data-migration 0207 twice: the first run gives every version of the three trial
 * plans exactly one `max_whatsapp_interactions_per_trial = 50` row, the second inserts
 * nothing, and no other plan receives the key.
 */
import type { DrizzleClient } from '@repo/db';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { up } from '../../src/data-migrations/0207-hos-2783-whatsapp-trial-limit.js';
import { scratchDatabase } from './support/scratch-database.js';

const database = scratchDatabase({ name: 'hospeda_it_hos2783_trial' });
const KEY = 'max_whatsapp_interactions_per_trial';
let pool: Pool;
let db: DrizzleClient;

beforeAll(async () => {
    await database.create();
    await database.migrate();
    pool = new Pool({ connectionString: database.url });
    db = drizzle(pool) as unknown as DrizzleClient;
}, 600_000);

afterAll(async () => {
    await pool?.end();
    await database.drop();
});

const run = () =>
    db.transaction(async (tx) => up({ db: tx } as unknown as Parameters<typeof up>[0]));

/** Rows of the key per plan version, with the plan's vertical and slug. */
async function keyRows() {
    const { rows } = await pool.query<{
        version_id: string;
        vertical: string;
        slug: string;
        rows: string;
        value: number | null;
    }>(
        `SELECT pv.id AS version_id, p.vertical::text AS vertical, p.slug,
                count(l.id)::text AS rows, max(l.value) AS value
           FROM plan_version pv
           JOIN plan p ON p.id = pv.plan_id
      LEFT JOIN plan_version_limit l ON l.plan_version_id = pv.id AND l.key = $1
       GROUP BY pv.id, p.vertical, p.slug`,
        [KEY]
    );
    return rows;
}

describe('0207 — WhatsApp trial limit on a real database (AC-10)', () => {
    it('gives every trial-plan version one row of 50, inserts nothing on the second run, and leaves other plans alone', async () => {
        // Arrange
        const trialVersions = (await keyRows()).filter(
            (row) =>
                row.slug === 'trial' &&
                ['accommodation', 'venue', 'experience'].includes(row.vertical)
        );
        expect(trialVersions.length).toBeGreaterThanOrEqual(3);

        // Act
        const first = await run();
        const second = await run();
        const after = await keyRows();

        // Assert
        const trialAfter = after.filter((row) =>
            trialVersions.some((trial) => trial.version_id === row.version_id)
        );
        expect(trialAfter).toHaveLength(trialVersions.length);
        for (const row of trialAfter) {
            expect(row.rows).toBe('1');
            expect(row.value).toBe(50);
        }
        const others = after.filter(
            (row) => !trialVersions.some((trial) => trial.version_id === row.version_id)
        );
        expect(others.every((row) => row.rows === '0')).toBe(true);
        expect(first.counts).toEqual({ limitsInserted: trialVersions.length });
        expect(second.counts).toEqual({ limitsInserted: 0 });
    });
});
