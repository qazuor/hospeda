/**
 * AC-17.8 (HOS-3489): a published PRIVATE plan version may only grow, and only
 * under the additive-grant signal; a PUBLIC one stays immutable with or without it.
 */
import { UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import type { PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { closeTestPool, getTestPool } from './helpers.ts';

afterAll(closeTestPool);

const LIMIT_KEY = 'max_photos_per_venue';
const OTHER_LIMIT_KEY = 'max_photos_per_experience';
const METERED_KEY = 'respond_reviews';
const PLAIN_KEY = 'publish_venue';

type Visibility = 'PUBLIC' | 'PRIVATE';

interface Published {
    readonly client: PoolClient;
    readonly publicVersion: string;
    readonly privateVersion: string;
    readonly otherPrivateVersion: string;
    readonly addonVersion: string;
}

async function setSignal(client: PoolClient, reason: string): Promise<void> {
    await client.query("SELECT set_config('hospeda.catalog_additive_grant', $1, true)", [reason]);
}

/** Inserts one version of `planId` with a limit of 10, a quota of 3 (trial 1) and a plain key. */
async function insertVersion(
    client: PoolClient,
    planId: string,
    visibility: Visibility
): Promise<string> {
    const id = crypto.randomUUID();
    // Not current nor sellable: committed fixtures must not collide on rank.
    await client.query(
        `INSERT INTO plan_version (id, plan_id, visibility, vertical, rank, sellable, current, trial_days, allows_pause)
         VALUES ($1, $2, $3, 'venue', 987654, false, false, 0, false)`,
        [id, planId, visibility]
    );
    await client.query(
        'INSERT INTO plan_version_limit (plan_version_id, key, value) VALUES ($1, $2, 10)',
        [id, LIMIT_KEY]
    );
    await client.query(
        `INSERT INTO plan_version_entitlement (plan_version_id, key, plan_quota, trial_quota)
         VALUES ($1, $2, 3, 1), ($1, $3, NULL, NULL)`,
        [id, METERED_KEY, PLAIN_KEY]
    );
    return id;
}

/**
 * Commits a PUBLIC version and two PRIVATE ones, then runs `body` in a later
 * transaction that is rolled back.
 */
async function withPublished(body: (published: Published) => Promise<void>): Promise<void> {
    const client = await getTestPool().connect();
    try {
        const publicPlan = crypto.randomUUID();
        const privatePlan = crypto.randomUUID();
        const addon = crypto.randomUUID();
        const addonVersion = crypto.randomUUID();
        await client.query('BEGIN');
        await client.query(
            "INSERT INTO plan (id, vertical, slug, name) VALUES ($1::uuid, 'venue', $1::text, 'Public')",
            [publicPlan]
        );
        await client.query(
            `INSERT INTO plan (id, vertical, slug, name, visibility, origin_plan_id)
             VALUES ($1::uuid, 'venue', $1::text, 'Private', 'PRIVATE', $2)`,
            [privatePlan, publicPlan]
        );
        const publicVersion = await insertVersion(client, publicPlan, 'PUBLIC');
        const privateVersion = await insertVersion(client, privatePlan, 'PRIVATE');
        const otherPrivateVersion = await insertVersion(client, privatePlan, 'PRIVATE');
        await client.query(
            "INSERT INTO addon (id, slug, name) VALUES ($1::uuid, $1::text, 'Pack')",
            [addon]
        );
        await client.query(
            `INSERT INTO addon_version (id, addon_id, validity, scope_type)
             VALUES ($1, $2, 'WHILE_SUBSCRIPTION_ALIVE', 'LISTING')`,
            [addonVersion, addon]
        );
        await client.query(
            'INSERT INTO addon_version_limit (addon_version_id, key, value) VALUES ($1, $2, 5)',
            [addonVersion, LIMIT_KEY]
        );
        await client.query(
            'INSERT INTO private_plan_complement (plan_version_id, addon_version_id, quantity) VALUES ($1, $2, 1)',
            [privateVersion, addonVersion]
        );
        await client.query('COMMIT');
        await client.query('BEGIN');
        await body({ client, publicVersion, privateVersion, otherPrivateVersion, addonVersion });
    } finally {
        await client.query('ROLLBACK');
        client.release();
    }
}

/** Runs one statement under a savepoint; answers its SQLSTATE, or the rows it wrote. */
async function attempt(
    client: PoolClient,
    sqlText: string,
    params: readonly unknown[]
): Promise<string | number | null> {
    await client.query('SAVEPOINT attempt');
    try {
        const { rowCount } = await client.query(sqlText, [...params]);
        await client.query('RELEASE SAVEPOINT attempt');
        return rowCount;
    } catch (error) {
        await client.query('ROLLBACK TO SAVEPOINT attempt');
        return (error as { code?: string }).code ?? 'NO_CODE';
    }
}

const limitsOf = async (client: PoolClient, version: string) =>
    (
        await client.query<{ key: string; value: number }>(
            'SELECT key, value FROM plan_version_limit WHERE plan_version_id = $1 ORDER BY key',
            [version]
        )
    ).rows;

const quotasOf = async (client: PoolClient, version: string) =>
    (
        await client.query(
            `SELECT plan_quota, trial_quota FROM plan_version_entitlement
             WHERE plan_version_id = $1 AND key = $2`,
            [version, METERED_KEY]
        )
    ).rows[0];

const LIMIT = 'UPDATE plan_version_limit SET';
const ENTITLEMENT = 'UPDATE plan_version_entitlement SET';
const LIMIT_ROW = `WHERE plan_version_id = $1 AND key = '${LIMIT_KEY}'`;
const METERED_ROW = `WHERE plan_version_id = $1 AND key = '${METERED_KEY}'`;
const PLAIN_ROW = `WHERE plan_version_id = $1 AND key = '${PLAIN_KEY}'`;

/** The only UPDATEs a PRIVATE version admits. */
const RAISES = [
    ['a greater limit', `${LIMIT} value = 11 ${LIMIT_ROW}`],
    ['an unlimited limit', `${LIMIT} value = ${UNLIMITED_LIMIT_VALUE} ${LIMIT_ROW}`],
    ['a greater quota', `${ENTITLEMENT} plan_quota = 4 ${METERED_ROW}`],
    [
        'a quota that becomes unlimited',
        `${ENTITLEMENT} plan_quota = NULL, trial_quota = NULL ${METERED_ROW}`
    ]
] as const;

/** Everything else, refused even under the signal. */
const REFUSED = [
    ['a lower limit', `${LIMIT} value = 9 ${LIMIT_ROW}`],
    ['the same limit', `${LIMIT} value = value ${LIMIT_ROW}`],
    ['a limit key change', `${LIMIT} key = '${OTHER_LIMIT_KEY}' ${LIMIT_ROW}`],
    [
        'a raise that changes the key',
        `${LIMIT} value = 20, key = '${OTHER_LIMIT_KEY}' ${LIMIT_ROW}`
    ],
    ['a raise that changes the row id', `${LIMIT} value = 20, id = gen_random_uuid() ${LIMIT_ROW}`],
    ['a raise that changes created_at', `${LIMIT} value = 20, created_at = now() ${LIMIT_ROW}`],
    ['a deleted limit', `DELETE FROM plan_version_limit ${LIMIT_ROW}`],
    ['a lower quota', `${ENTITLEMENT} plan_quota = 2 ${METERED_ROW}`],
    ['the same quota', `${ENTITLEMENT} plan_quota = plan_quota ${METERED_ROW}`],
    ['a trial quota raise', `${ENTITLEMENT} trial_quota = 2 ${METERED_ROW}`],
    [
        'a raise that changes the trial quota',
        `${ENTITLEMENT} plan_quota = 4, trial_quota = 2 ${METERED_ROW}`
    ],
    ['only half of the unlimited pair', `${ENTITLEMENT} plan_quota = NULL ${METERED_ROW}`],
    [
        'an unlimited pair that changes the key',
        `${ENTITLEMENT} plan_quota = NULL, trial_quota = NULL, key = 'claim_reviews' ${METERED_ROW}`
    ],
    [
        'an unlimited entitlement that gets a quota',
        `${ENTITLEMENT} plan_quota = 100, trial_quota = 0 ${PLAIN_ROW}`
    ],
    ['an entitlement key change', `${ENTITLEMENT} key = 'other' ${PLAIN_ROW}`],
    ['a deleted entitlement', `DELETE FROM plan_version_entitlement ${PLAIN_ROW}`]
] as const;

describe('additive UPDATE of a published plan version (AC-17.8)', () => {
    describe('PRIVATE', () => {
        it.each(RAISES)('admits %s under the signal', async (_name, statement) => {
            await withPublished(async ({ client, privateVersion }) => {
                await setSignal(client, 'private-plans:test');
                expect(await attempt(client, statement, [privateVersion])).toBe(1);
            });
        });

        it.each(RAISES)('refuses %s without the signal', async (_name, statement) => {
            await withPublished(async ({ client, privateVersion }) => {
                expect(await attempt(client, statement, [privateVersion])).toBe('P0001');
                await setSignal(client, '');
                expect(await attempt(client, statement, [privateVersion])).toBe('P0001');
            });
        });

        it.each(REFUSED)('refuses %s with and without the signal', async (_name, statement) => {
            await withPublished(async ({ client, privateVersion }) => {
                expect(await attempt(client, statement, [privateVersion])).toBe('P0001');
                await setSignal(client, 'private-plans:test');
                expect(await attempt(client, statement, [privateVersion])).toBe('P0001');
            });
        });

        it('refuses a limit or an entitlement that moves to another version', async () => {
            await withPublished(async ({ client, privateVersion }) => {
                const target = crypto.randomUUID();
                await client.query(
                    `INSERT INTO plan_version (id, plan_id, visibility, vertical, rank, sellable, current, trial_days, allows_pause)
                     SELECT $2, plan_id, visibility, vertical, rank, false, false, 0, false
                     FROM plan_version WHERE id = $1`,
                    [privateVersion, target]
                );
                await setSignal(client, 'private-plans:test');
                for (const statement of [
                    `${LIMIT} value = 20, plan_version_id = $2 ${LIMIT_ROW}`,
                    `${LIMIT} plan_version_id = $2 ${LIMIT_ROW}`,
                    `${ENTITLEMENT} plan_quota = 9, plan_version_id = $2 ${METERED_ROW}`
                ]) {
                    expect(await attempt(client, statement, [privateVersion, target])).toBe(
                        'P0001'
                    );
                }
            });
        });

        it('never brings an unlimited value back to a number', async () => {
            await withPublished(async ({ client, privateVersion }) => {
                await setSignal(client, 'private-plans:test');
                for (const [, statement] of [RAISES[1], RAISES[3]])
                    expect(await attempt(client, statement, [privateVersion])).toBe(1);
                for (const statement of [
                    `${LIMIT} value = ${UNLIMITED_LIMIT_VALUE - 1} ${LIMIT_ROW}`,
                    `${ENTITLEMENT} plan_quota = 1000, trial_quota = 1000 ${METERED_ROW}`
                ]) {
                    expect(await attempt(client, statement, [privateVersion])).toBe('P0001');
                }
                expect(await quotasOf(client, privateVersion)).toEqual({
                    plan_quota: null,
                    trial_quota: null
                });
            });
        });

        it('adds an absent key but never overwrites one through an upsert', async () => {
            await withPublished(async ({ client, privateVersion }) => {
                const insert =
                    'INSERT INTO plan_version_limit (plan_version_id, key, value) VALUES ($1, $2, 99)';
                expect(await attempt(client, insert, [privateVersion, OTHER_LIMIT_KEY])).toBe(
                    'P0001'
                );
                await setSignal(client, 'private-plans:test');
                expect(await attempt(client, insert, [privateVersion, OTHER_LIMIT_KEY])).toBe(1);
                expect(
                    await attempt(
                        client,
                        `${insert} ON CONFLICT (plan_version_id, key) DO UPDATE SET value = excluded.value`,
                        [privateVersion, LIMIT_KEY]
                    )
                ).toBe('P0001');
                expect(await limitsOf(client, privateVersion)).toEqual([
                    { key: OTHER_LIMIT_KEY, value: 99 },
                    { key: LIMIT_KEY, value: 10 }
                ]);
            });
        });
    });

    describe('PUBLIC', () => {
        it.each([
            ...RAISES,
            ...REFUSED
        ])('refuses %s with and without the signal', async (_name, statement) => {
            await withPublished(async ({ client, publicVersion }) => {
                expect(await attempt(client, statement, [publicVersion])).toBe('P0001');
                await setSignal(client, 'private-plans:test');
                expect(await attempt(client, statement, [publicVersion])).toBe('P0001');
            });
        });

        it('cannot be turned PRIVATE to open the exception (extras 041 and 072)', async () => {
            await withPublished(async ({ client, publicVersion, privateVersion }) => {
                await setSignal(client, 'private-plans:test');
                for (const [version, visibility] of [
                    [publicVersion, 'PRIVATE'],
                    [privateVersion, 'PUBLIC']
                ]) {
                    expect(
                        await attempt(
                            client,
                            'UPDATE plan_version SET visibility = $2 WHERE id = $1',
                            [version, visibility]
                        )
                    ).toBe('P0001');
                }
            });
        });
    });

    it('fails a bulk update as a whole when one row is not a raise', async () => {
        await withPublished(async (p) => {
            await setSignal(p.client, 'private-plans:test');
            const both = [[p.privateVersion, p.otherPrivateVersion]];
            const bulk = `${LIMIT} value = 12 WHERE plan_version_id = ANY ($1) AND key = '${LIMIT_KEY}'`;
            await p.client.query(`${LIMIT} value = 30 ${LIMIT_ROW}`, [p.otherPrivateVersion]);

            expect(await attempt(p.client, bulk, both)).toBe('P0001');
            expect(await limitsOf(p.client, p.privateVersion)).toEqual([
                { key: LIMIT_KEY, value: 10 }
            ]);
            expect(await attempt(p.client, bulk, [[p.privateVersion, p.publicVersion]])).toBe(
                'P0001'
            );
            expect(await attempt(p.client, bulk.replace('= 12', '= value + 1'), both)).toBe(2);
        });
    });

    it('forgets the signal when its transaction or savepoint ends', async () => {
        await withPublished(async ({ client, privateVersion }) => {
            const raise = `${LIMIT} value = value + 1 ${LIMIT_ROW}`;
            await setSignal(client, 'private-plans:test');
            expect(await attempt(client, raise, [privateVersion])).toBe(1);
            await client.query('COMMIT');
            await client.query('BEGIN');
            expect(await attempt(client, raise, [privateVersion])).toBe('P0001');

            await client.query('SAVEPOINT signal');
            await setSignal(client, 'private-plans:test');
            await client.query('ROLLBACK TO SAVEPOINT signal');
            expect(await attempt(client, raise, [privateVersion])).toBe('P0001');
            expect(await limitsOf(client, privateVersion)).toEqual([{ key: LIMIT_KEY, value: 11 }]);
        });
    });

    it('opens nothing for add-on versions nor private plan complements (extras 073)', async () => {
        await withPublished(async ({ client, privateVersion, addonVersion }) => {
            await setSignal(client, 'private-plans:test');
            expect(
                await attempt(
                    client,
                    'UPDATE addon_version_limit SET value = 50 WHERE addon_version_id = $1',
                    [addonVersion]
                )
            ).toBe('P0001');
            for (const statement of [
                'UPDATE private_plan_complement SET quantity = 2 WHERE plan_version_id = $1',
                'DELETE FROM private_plan_complement WHERE plan_version_id = $1'
            ]) {
                expect(await attempt(client, statement, [privateVersion])).toBe('P0001');
            }
        });
    });
});
