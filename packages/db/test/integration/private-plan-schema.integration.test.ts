import type { PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { closeTestPool, getTestPool } from './helpers.ts';

afterAll(closeTestPool);

async function rollback(body: (client: PoolClient) => Promise<void>) {
    const client = await getTestPool().connect();
    try {
        await client.query('BEGIN');
        await body(client);
    } finally {
        await client.query('ROLLBACK');
        client.release();
    }
}

async function rejection(client: PoolClient, statement: string, params: unknown[] = []) {
    await client.query('SAVEPOINT rejection');
    try {
        await client.query(statement, params);
        return null;
    } catch (error) {
        return error as { code: string; constraint: string; message: string };
    } finally {
        await client.query('ROLLBACK TO SAVEPOINT rejection');
    }
}

async function fixture(client: PoolClient) {
    const publicId = crypto.randomUUID();
    const privateId = crypto.randomUUID();
    const publicVersion = crypto.randomUUID();
    const privateVersion = crypto.randomUUID();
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
    // A reserved test rank avoids the catalog already installed by migrations.
    for (const [id, plan, visibility] of [
        [publicVersion, publicId, 'PUBLIC'],
        [privateVersion, privateId, 'PRIVATE']
    ]) {
        await client.query(
            "INSERT INTO plan_version(id, plan_id, visibility, vertical, rank, sellable, current, trial_days, allows_pause) VALUES ($1, $2, $3, 'venue', 987654, true, true, 0, false)",
            [id, plan, visibility]
        );
    }
    await client.query(
        "INSERT INTO addon(id, slug, name) VALUES ($1::uuid, $1::text, 'Complement')",
        [addonId]
    );
    await client.query(
        "INSERT INTO addon_version(id, addon_id, validity, scope_type) VALUES ($1, $2, 'WHILE_SUBSCRIPTION_ALIVE', 'LISTING')",
        [addonVersion, addonId]
    );
    return { publicId, privateId, publicVersion, privateVersion, addonVersion };
}

describe('private plan schema (HOS-3520)', () => {
    it('M1: a multi-row insert cannot hide a PRIVATE origin in a later row', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            const first = crypto.randomUUID();
            const later = crypto.randomUUID();
            const error = await rejection(
                client,
                "INSERT INTO plan(id, vertical, slug, name, visibility, origin_plan_id) VALUES ($1::uuid, 'venue', $1::text, 'First', 'PRIVATE', $2::uuid), ($2::uuid, 'venue', $2::text, 'Later', 'PRIVATE', $3::uuid)",
                [first, later, f.publicId]
            );
            expect(error?.code).toBe('23503');
            expect(error?.constraint).toBe('fk_plan_origin');
            expect(
                (
                    await client.query('SELECT id FROM plan WHERE id = ANY($1::uuid[])', [
                        [first, later]
                    ])
                ).rows
            ).toEqual([]);
            // A public origin inserted first is visible to the following private row.
            await client.query(
                "INSERT INTO plan(id, vertical, slug, name, visibility, origin_plan_id) VALUES ($1::uuid, 'venue', $1::text, 'Public', 'PUBLIC', NULL), ($2::uuid, 'venue', $2::text, 'Private', 'PRIVATE', $1::uuid)",
                [first, later]
            );
        });
    });

    it('M2: billing options cannot be repointed to PRIVATE versions', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            const option = crypto.randomUUID();
            await client.query(
                "INSERT INTO billing_option(id, plan_version_id, cycle, amount, currency) VALUES ($1, $2, 'monthly', 1500, 'ARS')",
                [option, f.publicVersion]
            );
            const error = await rejection(
                client,
                'UPDATE billing_option SET plan_version_id = $1 WHERE id = $2',
                [f.privateVersion, option]
            );
            expect(error?.code).toBe('P0001');
            expect(error?.message).toContain('PRIVATE plan version');
            await client.query(
                'UPDATE billing_option SET plan_version_id = $1, amount = 2000 WHERE id = $2',
                [f.publicVersion, option]
            );
            expect(
                (
                    await client.query(
                        'SELECT plan_version_id, amount FROM billing_option WHERE id = $1',
                        [option]
                    )
                ).rows
            ).toEqual([{ plan_version_id: f.publicVersion, amount: 2000 }]);
        });
    });

    it('M4: extras 041 independently rejects version visibility changes', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            await client.query(
                'ALTER TABLE plan_version DISABLE TRIGGER trg_plan_version_visibility_immutable'
            );
            const error = await rejection(
                client,
                "UPDATE plan_version SET visibility = 'PUBLIC' WHERE id = $1",
                [f.privateVersion]
            );
            expect(error?.code).toBe('P0001');
            expect(error?.message).toContain('immutable except current');
        });
    });
    it('AC-2.6: PUBLIC and PRIVATE current sellable versions coexist at the same rank', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            const rows = await client.query(
                'SELECT visibility FROM plan_version WHERE id = ANY($1::uuid[])',
                [[f.publicVersion, f.privateVersion]]
            );
            expect(rows.rows).toHaveLength(2);
            const error = await rejection(
                client,
                "INSERT INTO plan_version(plan_id, visibility, vertical, rank, sellable, current, trial_days, allows_pause) VALUES ($1, 'PUBLIC', 'venue', 987654, true, true, 0, false)",
                [f.publicId]
            );
            expect(error?.code).toBe('23505');
        });
    });

    it('AC-2.3: visibility and origin are immutable while cosmetics and current remain mutable', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            for (const [query, id] of [
                ["UPDATE plan SET visibility = 'PRIVATE' WHERE id = $1", f.publicId],
                ["UPDATE plan SET visibility = 'PUBLIC' WHERE id = $1", f.privateId],
                ['UPDATE plan SET origin_plan_id = NULL WHERE id = $1', f.privateId],
                ["UPDATE plan_version SET visibility = 'PUBLIC' WHERE id = $1", f.privateVersion]
            ])
                expect((await rejection(client, query as string, [id]))?.code).toBe('P0001');
            await client.query("UPDATE plan SET name = 'Renamed' WHERE id = $1", [f.privateId]);
            await client.query('UPDATE plan_version SET current = false WHERE id = $1', [
                f.privateVersion
            ]);
            await client.query(
                "UPDATE plan_version SET payment_methods = ARRAY['CARD','MANUAL'] WHERE id = $1",
                [f.publicVersion]
            );
            expect(
                (
                    await rejection(
                        client,
                        "UPDATE plan_version SET payment_methods = ARRAY['CARD'] WHERE id = $1",
                        [f.publicVersion]
                    )
                )?.code
            ).toBe('P0001');
        });
    });

    it('AC-2.3: extras 070 independently rejects version visibility changes', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            // Isolate the second guard; rollback restores the trigger before leaving this test.
            await client.query(
                'ALTER TABLE plan_version DISABLE TRIGGER trg_plan_version_immutable'
            );
            const error = await rejection(
                client,
                "UPDATE plan_version SET visibility = 'PUBLIC' WHERE id = $1",
                [f.privateVersion]
            );
            expect(error?.code).toBe('P0001');
            expect(error?.message).toContain('visibility is immutable');
        });
    });

    it('AC-2.5: rejects private billing options and permits public ones', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            const insert =
                "INSERT INTO billing_option(plan_version_id, cycle, amount, currency) VALUES ($1, 'monthly', 1500, 'ARS')";
            expect((await rejection(client, insert, [f.privateVersion]))?.code).toBe('P0001');
            await client.query(insert, [f.publicVersion]);
        });
    });

    it('AC-2.11: private origins are mandatory and PUBLIC, public origins are absent', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            const insert =
                "INSERT INTO plan(vertical, slug, name, visibility, origin_plan_id, role) VALUES ('venue', $1, 'Test', $2, $3, $4)";
            for (const [visibility, origin, role, constraint] of [
                ['OTHER', null, null, 'ck_plan_visibility'],
                ['PRIVATE', null, null, 'ck_plan_private_origin'],
                ['PUBLIC', f.publicId, null, 'ck_plan_private_origin'],
                ['PRIVATE', f.publicId, 'trial', 'ck_plan_private_has_no_role']
            ]) {
                expect(
                    (
                        await rejection(client, insert, [
                            crypto.randomUUID(),
                            visibility,
                            origin,
                            role
                        ])
                    )?.constraint
                ).toBe(constraint);
            }
            expect(
                (
                    await rejection(client, insert, [
                        crypto.randomUUID(),
                        'PRIVATE',
                        f.privateId,
                        null
                    ])
                )?.message
            ).toContain('origin must be PUBLIC');
            expect(
                (
                    await rejection(client, insert, [
                        crypto.randomUUID(),
                        'PRIVATE',
                        crypto.randomUUID(),
                        null
                    ])
                )?.code
            ).toBe('23503');
            await client.query(insert, [crypto.randomUUID(), 'PRIVATE', f.publicId, null]);
            const rows = await client.query(
                'SELECT visibility, origin_plan_id FROM plan WHERE id = $1',
                [f.publicId]
            );
            expect(rows.rows).toEqual([{ visibility: 'PUBLIC', origin_plan_id: null }]);
        });
    });

    it('AC-2.11: rejects a private plan naming itself as its public origin', async () => {
        await rollback(async (client) => {
            const error = await rejection(
                client,
                "INSERT INTO plan(id, vertical, slug, name, visibility, origin_plan_id) VALUES ($1::uuid, 'venue', $1::text, 'Self origin', 'PRIVATE', $1::uuid)",
                [crypto.randomUUID()]
            );
            expect(error?.code).toBe('P0001');
            expect(error?.message).toContain('origin must be PUBLIC');
        });
    });

    it('enforces version visibility and complement CHECKs, FKs and uniqueness', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            expect(
                (
                    await rejection(
                        client,
                        "INSERT INTO plan_version(plan_id, visibility, vertical, rank, sellable, current, trial_days, allows_pause) VALUES ($1, 'PUBLIC', 'venue', 0, false, false, 0, false)",
                        [f.privateId]
                    )
                )?.constraint
            ).toBe('fk_plan_version_plan_visibility');
            const insert =
                'INSERT INTO private_plan_complement(plan_version_id, addon_version_id, quantity, plan_visibility) VALUES ($1, $2, $3, $4)';
            for (const [version, addon, quantity, visibility, expected] of [
                [f.privateVersion, f.addonVersion, 0, 'PRIVATE', '23514'],
                [f.privateVersion, f.addonVersion, 1, 'PUBLIC', '23514'],
                [f.publicVersion, f.addonVersion, 1, 'PRIVATE', '23503'],
                [f.privateVersion, crypto.randomUUID(), 1, 'PRIVATE', '23503'],
                [crypto.randomUUID(), f.addonVersion, 1, 'PRIVATE', '23503']
            ])
                expect(
                    (await rejection(client, insert, [version, addon, quantity, visibility]))?.code
                ).toBe(expected);
            await client.query(insert, [f.privateVersion, f.addonVersion, 2, 'PRIVATE']);
            expect(
                (await rejection(client, insert, [f.privateVersion, f.addonVersion, 1, 'PRIVATE']))
                    ?.constraint
            ).toBe('uq_private_plan_complement_version_addon');
            for (const query of [
                'UPDATE private_plan_complement SET quantity = 3 WHERE plan_version_id = $1',
                'DELETE FROM private_plan_complement WHERE plan_version_id = $1'
            ]) {
                expect((await rejection(client, query, [f.privateVersion]))?.code).toBe('P0001');
            }
        });
    });

    it('rejects late complements even with additive grant, without querying a missing key column', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            // The disposable worker database owns this committed fixture.
            await client.query('COMMIT');
            await client.query('BEGIN');
            for (const reason of ['', 'HOS-3520-test']) {
                await client.query(
                    "SELECT set_config('hospeda.catalog_additive_grant', $1, true)",
                    [reason]
                );
                const error = await rejection(
                    client,
                    'INSERT INTO private_plan_complement(plan_version_id, addon_version_id, quantity) VALUES ($1, $2, 1)',
                    [f.privateVersion, f.addonVersion]
                );
                expect(error?.code).toBe('P0001');
                expect(error?.message).toContain('immutable');
                expect(error?.message).not.toContain('column "key"');
            }
        });
    });
});
