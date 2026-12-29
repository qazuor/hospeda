import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runScopedDbName } from '@repo/test-db';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const migrationDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/migrations');
// Namespaced with the run id so two worktrees never drop each other's copy (HOS-2799 F5).
const dbName = runScopedDbName({ base: 'b3_migration_over_data', env: process.env });
const baseUrl = process.env.HOSPEDA_TEST_DATABASE_URL;
if (!baseUrl) throw new Error('HOSPEDA_TEST_DATABASE_URL is required');
const adminUrl = new URL(baseUrl);
adminUrl.pathname = '/postgres';
const testUrl = new URL(baseUrl);
testUrl.pathname = `/${dbName}`;

interface JournalEntry {
    idx: number;
    tag: string;
}
interface Fingerprint {
    count: string;
    digest: string;
}
let admin: Pool;
let db: Pool;
let before: Record<string, Fingerprint>;

async function apply(tag: string): Promise<void> {
    const content = readFileSync(join(migrationDir, `${tag}.sql`), 'utf8');
    for (const chunk of content.split('--> statement-breakpoint')) {
        if (chunk.trim()) await db.query(chunk.trim());
    }
}

async function fingerprints(): Promise<Record<string, Fingerprint>> {
    const result: Record<string, Fingerprint> = {};
    for (const table of [
        'users',
        'plan',
        'plan_version',
        'billing_option',
        'billing_deadline_version'
    ]) {
        // Later migrations may add columns; compare the original row shape. `plan.role` came
        // with the catalog work, and `users.role` is the nullable better-auth placeholder
        // re-added by 0182 (HOS-1932), so both are excluded from the fingerprint. So is
        // `plan_version.payment_methods`, added by 0255 (HOS-2196), and
        // `users.last_successful_payer_email`, added by 0257 (HOS-2616), and
        // `users.is_sandbox_account`, added by 0262 (HOS-2184), and
        // `users.newsletter_signup_consent` / `users.newsletter_profile_refused`,
        // added by 0280 (HOS-2940), and the internal-account trio added by 0293 (HOS-3026),
        // and the created-account trio added by 0329 (HOS-354), and `plan.family`, added by
        // 0344 (HOS-4006).
        const row =
            table === 'users'
                ? "(row_to_json(t)::jsonb - 'role' - 'last_successful_payer_email' - 'is_sandbox_account' - 'newsletter_signup_consent' - 'newsletter_profile_refused' - 'is_internal_account' - 'internal_account_marked_at' - 'internal_account_marked_by_id' - 'provisioned_at' - 'provisioned_by_id' - 'claimed_at')::text"
                : table === 'plan'
                  ? "(row_to_json(t)::jsonb - 'role' - 'family')::text"
                  : table === 'plan_version'
                    ? "(row_to_json(t)::jsonb - 'payment_methods')::text"
                    : 'row_to_json(t)::text';
        const fixtureOnly =
            table === 'plan'
                ? "WHERE t.slug = 'b3-over-data'"
                : table === 'plan_version'
                  ? "WHERE t.plan_id = (SELECT id FROM plan WHERE slug = 'b3-over-data')"
                  : table === 'billing_option'
                    ? // Later catalog migrations (0176) load their own prices; compare the fixture's only.
                      "WHERE t.plan_version_id IN (SELECT id FROM plan_version WHERE plan_id = (SELECT id FROM plan WHERE slug = 'b3-over-data'))"
                    : table === 'billing_deadline_version'
                      ? // Later migrations (0178) publish new deadline versions; compare the preexisting one only.
                        'WHERE t.version = 1'
                      : '';
        const query = await db.query<Fingerprint>(
            `SELECT count(*)::text AS count, md5(coalesce(string_agg(${row}, '|' ORDER BY ${row}), '')) AS digest FROM ${table} t ${fixtureOnly}`
        );
        result[table] = query.rows[0] as Fingerprint;
    }
    return result;
}

beforeAll(async () => {
    admin = new Pool({ connectionString: adminUrl.toString() });
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin.query(`CREATE DATABASE ${dbName}`);
    db = new Pool({ connectionString: testUrl.toString() });
    await db.query('CREATE EXTENSION IF NOT EXISTS "uuid-ossp"');
    await db.query('CREATE EXTENSION IF NOT EXISTS "pgcrypto"');
    await db.query('CREATE EXTENSION IF NOT EXISTS "unaccent"');
    const journal = JSON.parse(readFileSync(join(migrationDir, 'meta/_journal.json'), 'utf8')) as {
        entries: JournalEntry[];
    };
    const target = journal.entries.find((entry) => entry.tag.startsWith('0139_'));
    if (!target) throw new Error('B3 migration absent from journal');
    for (const entry of journal.entries
        .filter((e) => e.idx < target.idx)
        .sort((a, b) => a.idx - b.idx))
        await apply(entry.tag);

    const user = await db.query<{ id: string }>(
        "INSERT INTO users (slug, email) VALUES ('b3-over-data', 'b3-over-data@example.test') RETURNING id"
    );
    // HOS-55 (HOS-4008): the fixture is a venue plan so `ck_plan_family` (0350) accepts its
    // NULL family. An accommodation sellable plan would now need a family, which the fixture
    // cannot carry (it is inserted before 0344 adds the column).
    const plan = await db.query<{ id: string }>(
        "INSERT INTO plan (vertical, slug, name) VALUES ('venue', 'b3-over-data', 'B3 fixture') RETURNING id"
    );
    const version = await db.query<{ id: string }>(
        "INSERT INTO plan_version (plan_id, vertical, rank, sellable, current, trial_days, allows_pause) VALUES ($1, 'venue', 100, true, true, 0, true) RETURNING id",
        [plan.rows[0]?.id]
    );
    await db.query(
        "INSERT INTO billing_option (plan_version_id, cycle, amount, currency) VALUES ($1, 'monthly', 1000, 'ARS')",
        [version.rows[0]?.id]
    );
    expect(user.rows).toHaveLength(1);
    before = await fingerprints();
    for (const entry of journal.entries
        .filter((e) => e.idx >= target.idx)
        .sort((a, b) => a.idx - b.idx))
        await apply(entry.tag);
}, 300_000);

afterAll(async () => {
    if (db) await db.end();
    if (admin) {
        try {
            await admin.query(
                'SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = $1 AND pid <> pg_backend_pid()',
                [dbName]
            );
            await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
        } finally {
            await admin.end();
        }
    }
});

describe('TEST:B3:32 — B3 migration over existing rows', () => {
    it('preserves counts and hashes of all preexisting fixture tables', async () => {
        expect(await fingerprints()).toEqual(before);
        expect(before.users?.count).not.toBe('0');
        expect(before.plan?.count).not.toBe('0');
        expect(before.plan_version?.count).not.toBe('0');
        expect(before.billing_option?.count).not.toBe('0');
        const roles = await db.query<{ role: string | null }>(
            "SELECT role FROM plan WHERE slug = 'b3-over-data'"
        );
        expect(roles.rows).toEqual([{ role: null }]);
        // HOS-2196: the fingerprint compares the original row shape, so the column added by 0255 is
        // checked here instead of being dropped: an existing non-Partner version keeps the
        // card-only default, and nothing but Partner versions is rewritten.
        const methods = await db.query<{ payment_methods: string[] }>(
            `SELECT payment_methods FROM plan_version
             WHERE plan_id = (SELECT id FROM plan WHERE slug = 'b3-over-data')`
        );
        expect(methods.rows).toEqual([{ payment_methods: ['CARD'] }]);
        // HOS-2616: same for the column added by 0257. The migration only adds it, so every
        // preexisting account keeps it NULL: it never touches live data.
        const remembered = await db.query<{ last_successful_payer_email: string | null }>(
            'SELECT last_successful_payer_email FROM users'
        );
        expect(remembered.rows.length).toBeGreaterThan(0);
        expect(remembered.rows.every((row) => row.last_successful_payer_email === null)).toBe(true);
    });

    it('creates both invariant 8 partial indexes', async () => {
        const indexes = await db.query<{ indexname: string; indexdef: string }>(
            "SELECT indexname, indexdef FROM pg_indexes WHERE tablename = 'subscription'"
        );
        expect(
            indexes.rows.find((r) => r.indexname === 'uq_subscription_commitment_origin')?.indexdef
        ).toContain('CREATE UNIQUE INDEX');
        expect(
            indexes.rows.find((r) => r.indexname === 'uq_subscription_commitment_successor')
                ?.indexdef
        ).toContain('CREATE UNIQUE INDEX');
    });
});
