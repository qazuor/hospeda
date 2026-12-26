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

/** Values that must survive, two of them close to the retired spellings. */
const KEPT = ['campaign.view', 'newsletter.campaign.view', 'user.update.self'] as const;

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

/** Reads the `value` column of a query. */
async function readValues({
    client,
    query
}: {
    readonly client: PoolClient;
    readonly query: string;
}): Promise<string[]> {
    const result = await client.query<{ value: string }>(query);
    return result.rows.map((row) => row.value);
}

/** Grants `permissions` to a role and a user, applies 0336 and 0337, returns what is left. */
async function migrateWithGrants({ permissions }: { readonly permissions: readonly string[] }) {
    const client = await db.connect();
    try {
        await client.query('BEGIN');
        const before = await readValues({ client, query: ENUM_QUERY });
        const user = await client.query<{ id: string }>(
            "INSERT INTO users (slug, email) VALUES ('hos3634', 'hos3634@example.test') RETURNING id"
        );
        await client.query('DELETE FROM role_permission');
        for (const permission of permissions) {
            await client.query(
                "INSERT INTO role_permission (role, permission) VALUES ('ADMIN', $1)",
                [permission]
            );
            await client.query(
                'INSERT INTO user_permission (user_id, permission) VALUES ($1, $2)',
                [user.rows[0]?.id, permission]
            );
        }

        for (const tag of PENDING) await apply({ client, tag });

        const grantsOf = (table: 'role_permission' | 'user_permission') =>
            readValues({
                client,
                query: `SELECT permission::text AS value FROM ${table} ORDER BY permission::text COLLATE "C"`
            });
        return {
            before,
            after: await readValues({ client, query: ENUM_QUERY }),
            roleGrants: await grantsOf('role_permission'),
            userGrants: await grantsOf('user_permission')
        };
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
        { label: 'with social grants', permissions: [...RETIRED, ...KEPT] },
        { label: 'with no social grants', permissions: [...KEPT] }
    ])('keeps every other grant and value on a database $label', async ({ permissions }) => {
        const retired: ReadonlySet<string> = new Set(RETIRED);

        const result = await migrateWithGrants({ permissions });

        expect(result.roleGrants).toEqual([...KEPT]);
        expect(result.userGrants).toEqual([...KEPT]);
        expect(result.before.filter((value) => retired.has(value))).toHaveLength(24);
        expect(result.after).toEqual(result.before.filter((value) => !retired.has(value)));
    });
});
