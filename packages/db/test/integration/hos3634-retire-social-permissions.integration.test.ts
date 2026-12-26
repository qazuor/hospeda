/**
 * @file hos3634-retire-social-permissions.integration.test.ts
 * @description HOS-3634 (AC-F3-1.8) — migration 0337 over a database that stopped at
 * 0335. Every case applies 0336 and 0337 in journal order, over real grants, inside a
 * transaction that is rolled back.
 */
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runScopedDbName } from '@repo/test-db';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { protectScratchPool } from './support/scratch-database.ts';

const migrationDir = resolve(dirname(fileURLToPath(import.meta.url)), '../../src/migrations');
const dbName = runScopedDbName({ base: 'hos3634_social_permissions', env: process.env });
const baseUrl = process.env.HOSPEDA_TEST_DATABASE_URL;
if (!baseUrl) throw new Error('HOSPEDA_TEST_DATABASE_URL is required');
const adminUrl = new URL(baseUrl);
adminUrl.pathname = '/postgres';
const scratchUrl = new URL(baseUrl);
scratchUrl.pathname = `/${dbName}`;

const PENDING = [
    '0336_hos4145_media_review_columns',
    '0337_hos3634_retire_social_permissions'
] as const;

/** The 24 retired values, spelled out: the enum in code no longer has them. */
const RETIRED = [
    'socialPost.view',
    'socialPost.create',
    'socialPost.update',
    'socialPost.approve',
    'socialPost.schedule',
    'socialPost.pause',
    'socialPost.archive',
    'socialPost.hardDelete',
    'socialPost.viewLogs',
    'socialHashtag.view',
    'socialHashtag.manage',
    'socialHashtagSet.manage',
    'socialFooter.manage',
    'socialCampaign.manage',
    'socialBatch.manage',
    'socialAudience.manage',
    'socialPlatform.manage',
    'socialPlatformFormat.view',
    'socialAsset.view',
    'socialAsset.manage',
    'socialSettings.manage',
    'socialPublishLog.view',
    'socialAuditLog.view',
    'socialDispatch.manage'
] as const;

const ENUM_QUERY = 'SELECT unnest(enum_range(NULL::permission_enum))::text AS value';

let admin: Pool;
let db: Pool;

/** Runs every statement of one committed migration. */
async function apply({
    client,
    tag
}: {
    readonly client: Pool | PoolClient;
    readonly tag: string;
}): Promise<void> {
    const content = readFileSync(join(migrationDir, `${tag}.sql`), 'utf8');
    for (const statement of content.split('--> statement-breakpoint')) {
        if (statement.trim()) await client.query(statement);
    }
}

/** One row of `role_permission`. */
interface RoleGrant {
    readonly role: string;
    readonly permission: string;
}

/** One row of `user_permission`. */
interface UserOverride {
    readonly user_id: string;
    readonly permission: string;
    readonly effect: string;
}

/** Reads the enum in its declared order and every whole row of both permission tables. */
async function readState({ client }: { readonly client: PoolClient }) {
    const values = await client.query<{ value: string }>(ENUM_QUERY);
    const roleGrants = await client.query<RoleGrant>(
        `SELECT role::text, permission::text FROM role_permission
         ORDER BY role::text COLLATE "C", permission::text COLLATE "C"`
    );
    const userOverrides = await client.query<UserOverride>(
        `SELECT user_id::text, permission::text, effect::text FROM user_permission
         ORDER BY user_id, permission::text COLLATE "C"`
    );
    return {
        values: values.rows.map((row) => row.value),
        roleGrants: roleGrants.rows,
        userOverrides: userOverrides.rows
    };
}

/**
 * Gives every permission of the enum, except `skipped`, to a role, to a user as GRANT and
 * to another user as DENY. Applies 0336 and 0337 and returns the state on both sides.
 */
async function migrateWithEveryPermission({ skipped }: { readonly skipped: readonly string[] }) {
    const client = await db.connect();
    try {
        await client.query('BEGIN');
        await client.query('DELETE FROM role_permission');
        await client.query(
            `INSERT INTO role_permission (role, permission)
             SELECT 'ADMIN', value FROM unnest(enum_range(NULL::permission_enum)) AS value
             WHERE value::text <> ALL($1::text[])`,
            [skipped]
        );
        for (const effect of ['grant', 'deny']) {
            const user = await client.query<{ id: string }>(
                'INSERT INTO users (slug, email) VALUES ($1, $2) RETURNING id',
                [`hos3634-${effect}`, `hos3634-${effect}@example.test`]
            );
            await client.query(
                `INSERT INTO user_permission (user_id, permission, effect)
                 SELECT $1, value, $2::permission_effect_enum
                 FROM unnest(enum_range(NULL::permission_enum)) AS value
                 WHERE value::text <> ALL($3::text[])`,
                [user.rows[0]?.id, effect, skipped]
            );
        }

        const before = await readState({ client });
        for (const tag of PENDING) await apply({ client, tag });
        return { before, after: await readState({ client }) };
    } finally {
        await client.query('ROLLBACK');
        client.release();
    }
}

beforeAll(async () => {
    admin = new Pool({ connectionString: adminUrl.toString() });
    await admin.query(`DROP DATABASE IF EXISTS ${dbName}`);
    await admin.query(`CREATE DATABASE ${dbName}`);
    db = new Pool({ connectionString: scratchUrl.toString() });
    protectScratchPool({ pool: db });
    for (const extension of ['uuid-ossp', 'pgcrypto', 'unaccent']) {
        await db.query(`CREATE EXTENSION IF NOT EXISTS "${extension}"`);
    }
    const journal = JSON.parse(readFileSync(join(migrationDir, 'meta/_journal.json'), 'utf8')) as {
        entries: { idx: number; tag: string }[];
    };
    const tags = [...journal.entries].sort((a, b) => a.idx - b.idx).map((entry) => entry.tag);
    const first = tags.indexOf(PENDING[0]);
    expect(tags.slice(first, first + PENDING.length)).toEqual([...PENDING]);
    for (const tag of tags.slice(0, first)) await apply({ client: db, tag });
}, 180_000);

afterAll(async () => {
    await db?.end();
    await admin?.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin?.end();
});

describe('migrations 0336 and 0337 — retire the social permissions', () => {
    it.each([
        { label: 'with social grants', skipped: [], seededRetired: RETIRED.length },
        { label: 'with no social grants', skipped: RETIRED, seededRetired: 0 }
    ])('keeps every other row and value on a database $label', async ({
        skipped,
        seededRetired
    }) => {
        const retired: ReadonlySet<string> = new Set(RETIRED);
        const survives = (row: { readonly permission: string }) => !retired.has(row.permission);

        const { before, after } = await migrateWithEveryPermission({ skipped });

        // The seed itself: every kept value is in both tables, with both effects.
        const kept = before.values.filter((value) => !retired.has(value));
        expect(before.values).toHaveLength(kept.length + RETIRED.length);
        expect(before.roleGrants).toHaveLength(kept.length + seededRetired);
        for (const effect of ['grant', 'deny']) {
            const overrides = before.userOverrides.filter((row) => row.effect === effect);
            expect(overrides).toHaveLength(kept.length + seededRetired);
        }

        expect(after.values).toEqual(kept);
        expect(after.roleGrants).toEqual(before.roleGrants.filter(survives));
        expect(after.userOverrides).toEqual(before.userOverrides.filter(survives));
    });
});
