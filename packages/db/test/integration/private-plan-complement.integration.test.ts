import type { PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { closeTestPool, getTestPool } from './helpers.ts';

afterAll(closeTestPool);

const COMPLEMENT =
    'INSERT INTO private_plan_complement(plan_version_id, addon_version_id, quantity) VALUES ($1, $2, 1)';
const GRANTS = [
    ['off', ''],
    ['on', 'HOS-3520-test']
] as const;

/** Runs `body` in a transaction; whatever it left uncommitted is rolled back. */
async function transaction(body: (client: PoolClient) => Promise<void>) {
    const client = await getTestPool().connect();
    try {
        await client.query('BEGIN');
        await body(client);
    } finally {
        await client.query('ROLLBACK');
        client.release();
    }
}

/** A private plan and an add-on version, the parents of a complement. */
async function parents(client: PoolClient) {
    const publicId = crypto.randomUUID();
    const privateId = crypto.randomUUID();
    const addonId = crypto.randomUUID();
    const addonVersion = crypto.randomUUID();
    await client.query(
        "INSERT INTO plan(id, vertical, slug, name) VALUES ($1::uuid, 'venue', $1::text, 'Public')",
        [publicId]
    );
    await client.query(
        "INSERT INTO plan(id, vertical, slug, name, visibility, origin_plan_id) VALUES ($1::uuid, 'venue', $1::text, 'Private', 'PRIVATE', $2)",
        [privateId, publicId]
    );
    await client.query(
        "INSERT INTO addon(id, slug, name) VALUES ($1::uuid, $1::text, 'Complement')",
        [addonId]
    );
    await client.query(
        "INSERT INTO addon_version(id, addon_id, validity, scope_type) VALUES ($1, $2, 'WHILE_SUBSCRIPTION_ALIVE', 'LISTING')",
        [addonVersion, addonId]
    );
    return { privateId, addonVersion };
}

// Not current nor sellable: committed fixtures must not collide on rank.
const VERSION =
    "INSERT INTO plan_version(id, plan_id, visibility, vertical, rank, sellable, current, trial_days, allows_pause) VALUES ($1, $2, 'PRIVATE', 'venue', 987655, false, false, 0, false)";

async function privateVersion(client: PoolClient, planId: string, id = crypto.randomUUID()) {
    await client.query(VERSION, [id, planId]);
    return id;
}

/** Commits a private version and opens the later transaction under test. */
async function published(client: PoolClient) {
    const p = await parents(client);
    const version = await privateVersion(client, p.privateId);
    await client.query('COMMIT');
    await client.query('BEGIN');
    return { ...p, version };
}

async function setGrant(client: PoolClient, reason: string) {
    await client.query("SELECT set_config('hospeda.catalog_additive_grant', $1, true)", [reason]);
}

async function expectAccepted(client: PoolClient, version: string, addonVersion: string) {
    await expect(client.query(COMPLEMENT, [version, addonVersion])).resolves.toMatchObject({
        rowCount: 1
    });
}

async function expectLate(client: PoolClient, version: string, addonVersion: string) {
    await client.query('SAVEPOINT late');
    await expect(client.query(COMPLEMENT, [version, addonVersion])).rejects.toMatchObject({
        code: 'P0001',
        message: expect.stringContaining('immutable')
    });
    await client.query('ROLLBACK TO SAVEPOINT late');
}

describe.each(GRANTS)('private plan complements, additive grant %s (HOS-3520)', (_, reason) => {
    it('accepts a complement of a version created by this transaction', async () => {
        await transaction(async (client) => {
            await setGrant(client, reason);
            const p = await parents(client);
            const version = await privateVersion(client, p.privateId);
            await expectAccepted(client, version, p.addonVersion);
        });
    });

    it('refuses a late complement of a committed version', async () => {
        await transaction(async (client) => {
            const f = await published(client);
            await setGrant(client, reason);
            await expectLate(client, f.version, f.addonVersion);
        });
    });

    it('accepts a version created under a released savepoint', async () => {
        await transaction(async (client) => {
            await setGrant(client, reason);
            const p = await parents(client);
            await client.query('SAVEPOINT version');
            const version = await privateVersion(client, p.privateId);
            await client.query('RELEASE SAVEPOINT version');
            await client.query('SAVEPOINT complement');
            await expectAccepted(client, version, p.addonVersion);
        });
    });

    it('forgets a version whose savepoint was rolled back', async () => {
        await transaction(async (client) => {
            const f = await published(client);
            await setGrant(client, reason);
            const id = crypto.randomUUID();
            await client.query('SAVEPOINT version');
            await privateVersion(client, f.privateId, id);
            await client.query('ROLLBACK TO SAVEPOINT version');
            const created = await client.query(
                "SELECT current_setting('hospeda.catalog_versions_created_in_xact', true) AS ids"
            );
            expect(created.rows[0].ids ?? '').not.toContain(id);
            await expectLate(client, f.version, f.addonVersion);
        });
    });

    it('keeps an updated or upserted committed version old', async () => {
        await transaction(async (client) => {
            const f = await published(client);
            await setGrant(client, reason);
            await client.query('UPDATE plan_version SET current = current WHERE id = $1', [
                f.version
            ]);
            await expectLate(client, f.version, f.addonVersion);
            const upsert = await client.query(
                `${VERSION} ON CONFLICT (id) DO UPDATE SET current = false`,
                [f.version, f.privateId]
            );
            expect(upsert.rowCount).toBe(1);
            await expectLate(client, f.version, f.addonVersion);
        });
    });
});
