/**
 * HOS-3055: the referral tables enforce spec §8 in the database itself, so no
 * writer (HOS-3056/3057/3060/3059) can store a row the model forbids.
 */
import type { PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import { closeTestPool, getTestPool } from './helpers.ts';

afterAll(closeTestPool);

interface PgError {
    code?: string;
    constraint?: string;
}

async function withRollback(body: (client: PoolClient) => Promise<void>): Promise<void> {
    const client = await getTestPool().connect();
    try {
        await client.query('BEGIN');
        await body(client);
    } finally {
        await client.query('ROLLBACK');
        client.release();
    }
}

async function rejected(
    client: PoolClient,
    statement: string,
    params: unknown[]
): Promise<PgError | null> {
    await client.query('SAVEPOINT expected_rejection');
    try {
        await client.query(statement, params);
        return null;
    } catch (error) {
        return error as PgError;
    } finally {
        await client.query('ROLLBACK TO SAVEPOINT expected_rejection');
    }
}

async function insertUser(client: PoolClient): Promise<string> {
    const id = crypto.randomUUID();
    await client.query('INSERT INTO users (id, slug, email) VALUES ($1, $2, $3)', [
        id,
        `hos3055-${id}`,
        `hos3055-${id}@example.test`
    ]);
    return id;
}

const INSERT_REFERRAL =
    'INSERT INTO referral (referrer_user_id, referee_user_id, code, status, voided_at, voided_reason) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id';

const INSERT_PROGRAM =
    'INSERT INTO referral_program (id, reward_months, hold_days, annual_cap_months, cookie_days, enabled) VALUES ($1, $2, $3, $4, $5, $6)';

describe('HOS-3055 referral_program', () => {
    it('holds a single row with positive values', async () => {
        await withRollback(async (client) => {
            // Arrange: the integration template may already carry the seeded row.
            await client.query('DELETE FROM referral_program');

            // Act
            await client.query(INSERT_PROGRAM, [1, 1, 0, 6, 30, true]);

            // Assert
            expect(await rejected(client, INSERT_PROGRAM, [2, 1, 30, 6, 30, true])).toMatchObject({
                constraint: 'ck_referral_program_single_row'
            });
            expect(await rejected(client, INSERT_PROGRAM, [1, 1, 30, 6, 30, true])).toMatchObject({
                code: '23505'
            });
            await client.query('DELETE FROM referral_program');
            expect(await rejected(client, INSERT_PROGRAM, [1, 0, 30, 6, 30, true])).toMatchObject({
                constraint: 'ck_referral_program_reward_months'
            });
            expect(await rejected(client, INSERT_PROGRAM, [1, 1, -1, 6, 30, true])).toMatchObject({
                constraint: 'ck_referral_program_hold_days'
            });
            expect(await rejected(client, INSERT_PROGRAM, [1, 1, 30, 0, 30, true])).toMatchObject({
                constraint: 'ck_referral_program_annual_cap_months'
            });
            expect(await rejected(client, INSERT_PROGRAM, [1, 1, 30, 6, 0, true])).toMatchObject({
                constraint: 'ck_referral_program_cookie_days'
            });
        });
    });

    it('has no column defaults for the program values (G7)', async () => {
        await withRollback(async (client) => {
            // Act
            const { rows } = await client.query<{ column_name: string; column_default: string }>(
                `SELECT column_name, column_default FROM information_schema.columns
                 WHERE table_name = 'referral_program'
                   AND column_name IN ('reward_months', 'hold_days', 'annual_cap_months', 'cookie_days', 'enabled')`
            );

            // Assert
            expect(rows).toHaveLength(5);
            expect(rows.every((row) => row.column_default === null)).toBe(true);
        });
    });
});

describe('HOS-3055 referral_code', () => {
    it('allows one code per user and one user per code', async () => {
        await withRollback(async (client) => {
            // Arrange
            const userA = await insertUser(client);
            const userB = await insertUser(client);
            const insert = 'INSERT INTO referral_code (user_id, code) VALUES ($1, $2)';
            await client.query(insert, [userA, 'AAAA2222']);

            // Act / Assert
            expect(await rejected(client, insert, [userA, 'BBBB3333'])).toMatchObject({
                constraint: 'uq_referral_code_user_id'
            });
            expect(await rejected(client, insert, [userB, 'AAAA2222'])).toMatchObject({
                constraint: 'uq_referral_code_code'
            });
        });
    });
});

describe('HOS-3055 referral', () => {
    it('refuses a self-referral', async () => {
        await withRollback(async (client) => {
            // Arrange
            const user = await insertUser(client);

            // Act
            const error = await rejected(client, INSERT_REFERRAL, [
                user,
                user,
                'AAAA2222',
                'SIGNED_UP',
                null,
                null
            ]);

            // Assert
            expect(error).toMatchObject({ constraint: 'ck_referral_not_self' });
        });
    });

    it('allows one referral per referee', async () => {
        await withRollback(async (client) => {
            // Arrange
            const referrerA = await insertUser(client);
            const referrerB = await insertUser(client);
            const referee = await insertUser(client);
            await client.query(INSERT_REFERRAL, [
                referrerA,
                referee,
                'AAAA2222',
                'SIGNED_UP',
                null,
                null
            ]);

            // Act
            const error = await rejected(client, INSERT_REFERRAL, [
                referrerB,
                referee,
                'BBBB3333',
                'SIGNED_UP',
                null,
                null
            ]);

            // Assert
            expect(error).toMatchObject({ constraint: 'uq_referral_referee_user_id' });
        });
    });

    it('accepts only the declared status and void reason, voided as a whole', async () => {
        await withRollback(async (client) => {
            // Arrange
            const referrer = await insertUser(client);
            const referee = await insertUser(client);
            const row = (status: string, voidedAt: Date | null, reason: string | null) => [
                referrer,
                referee,
                'AAAA2222',
                status,
                voidedAt,
                reason
            ];
            const now = new Date();

            // Act / Assert
            expect(await rejected(client, INSERT_REFERRAL, row('PAID', null, null))).toMatchObject({
                constraint: 'ck_referral_status'
            });
            expect(
                await rejected(client, INSERT_REFERRAL, row('VOIDED', now, 'FRAUD'))
            ).toMatchObject({ constraint: 'ck_referral_voided_reason' });
            expect(
                await rejected(client, INSERT_REFERRAL, row('VOIDED', null, null))
            ).toMatchObject({ constraint: 'ck_referral_voided_together' });
            expect(await rejected(client, INSERT_REFERRAL, row('VOIDED', now, null))).toMatchObject(
                { constraint: 'ck_referral_voided_together' }
            );
            expect(
                await rejected(client, INSERT_REFERRAL, row('QUALIFIED', now, 'ADMIN'))
            ).toMatchObject({ constraint: 'ck_referral_voided_together' });
            expect(
                await rejected(client, INSERT_REFERRAL, row('VOIDED', now, 'PRIOR_SUBSCRIBER'))
            ).toBeNull();
        });
    });
});

describe('HOS-3055 referral_reward', () => {
    it('allows one reward per referral within the declared vocabulary', async () => {
        await withRollback(async (client) => {
            // Arrange
            const referrer = await insertUser(client);
            const referee = await insertUser(client);
            const referral = await client.query<{ id: string }>(INSERT_REFERRAL, [
                referrer,
                referee,
                'AAAA2222',
                'REWARDED',
                null,
                null
            ]);
            const referralId = referral.rows[0]?.id;
            const insert =
                'INSERT INTO referral_reward (referral_id, referrer_user_id, kind, status, months, voided_at) VALUES ($1, $2, $3, $4, $5, $6)';

            // Act / Assert
            expect(
                await rejected(client, insert, [referralId, referrer, 'CASH', 'APPLIED', 1, null])
            ).toMatchObject({ constraint: 'ck_referral_reward_kind' });
            expect(
                await rejected(client, insert, [
                    referralId,
                    referrer,
                    'BANKED_MONTH',
                    'DONE',
                    1,
                    null
                ])
            ).toMatchObject({ constraint: 'ck_referral_reward_status' });
            expect(
                await rejected(client, insert, [
                    referralId,
                    referrer,
                    'BANKED_MONTH',
                    'PENDING_APPLICATION',
                    0,
                    null
                ])
            ).toMatchObject({ constraint: 'ck_referral_reward_months' });
            expect(
                await rejected(client, insert, [
                    referralId,
                    referrer,
                    'BANKED_MONTH',
                    'VOIDED',
                    1,
                    null
                ])
            ).toMatchObject({ constraint: 'ck_referral_reward_voided_together' });

            await client.query(insert, [
                referralId,
                referrer,
                'BANKED_MONTH',
                'PENDING_APPLICATION',
                1,
                null
            ]);
            expect(
                await rejected(client, insert, [
                    referralId,
                    referrer,
                    'COURTESY_MONTH',
                    'APPLIED',
                    1,
                    null
                ])
            ).toMatchObject({ constraint: 'uq_referral_reward_referral_id' });
        });
    });
});

describe('HOS-3055 allowed transitions (UPDATE walk)', () => {
    const UPDATE_STATUS = 'UPDATE referral SET status = $2, updated_at = now() WHERE id = $1';
    const VOID =
        "UPDATE referral SET status = 'VOIDED', voided_at = now(), voided_reason = $2 WHERE id = $1";

    async function newReferral(client: PoolClient, status: string): Promise<string> {
        const referrer = await insertUser(client);
        const referee = await insertUser(client);
        const { rows } = await client.query<{ id: string }>(INSERT_REFERRAL, [
            referrer,
            referee,
            'AAAA2222',
            status,
            null,
            null
        ]);
        return rows[0]?.id as string;
    }

    it('walks the referral lifecycle and voids from every voidable state', async () => {
        await withRollback(async (client) => {
            // Arrange
            const walked = await newReferral(client, 'SIGNED_UP');

            // Act: SIGNED_UP -> QUALIFYING -> QUALIFIED -> REWARDED
            for (const status of ['QUALIFYING', 'QUALIFIED', 'REWARDED']) {
                await client.query(UPDATE_STATUS, [walked, status]);
            }

            // Assert
            const { rows } = await client.query<{ status: string }>(
                'SELECT status FROM referral WHERE id = $1',
                [walked]
            );
            expect(rows[0]?.status).toBe('REWARDED');

            for (const [from, reason] of [
                ['SIGNED_UP', 'ADMIN'],
                ['QUALIFYING', 'REFUNDED'],
                ['QUALIFIED', 'CHARGEBACK']
            ] as const) {
                const id = await newReferral(client, from);
                await client.query(VOID, [id, reason]);
                const voided = await client.query<{
                    status: string;
                    voided_reason: string;
                    voided_at: Date | null;
                }>('SELECT status, voided_reason, voided_at FROM referral WHERE id = $1', [id]);
                expect(voided.rows[0]).toMatchObject({ status: 'VOIDED', voided_reason: reason });
                expect(voided.rows[0]?.voided_at).toBeInstanceOf(Date);
            }
            const bare = await newReferral(client, 'QUALIFIED');
            expect(
                await rejected(client, "UPDATE referral SET status = 'VOIDED' WHERE id = $1", [
                    bare
                ])
            ).toMatchObject({ constraint: 'ck_referral_voided_together' });
        });
    });

    it('walks a reward from banked to applied, voids one, and pins the referrer', async () => {
        await withRollback(async (client) => {
            // Arrange
            const referralA = await newReferral(client, 'REWARDED');
            const referralB = await newReferral(client, 'REWARDED');
            const owner = async (id: string) =>
                (
                    await client.query<{ referrer_user_id: string }>(
                        'SELECT referrer_user_id FROM referral WHERE id = $1',
                        [id]
                    )
                ).rows[0]?.referrer_user_id as string;
            const insert =
                "INSERT INTO referral_reward (referral_id, referrer_user_id, kind, status, months) VALUES ($1, $2, $3, 'PENDING_APPLICATION', 1) RETURNING id";

            // Act / Assert: the composite FK rejects another user's referral
            expect(
                await rejected(client, insert, [referralA, await owner(referralB), 'BANKED_MONTH'])
            ).toMatchObject({ constraint: 'fk_referral_reward_referral_referrer' });

            const banked = await client.query<{ id: string }>(insert, [
                referralA,
                await owner(referralA),
                'BANKED_MONTH'
            ]);
            const bankedId = banked.rows[0]?.id;
            expect(
                await rejected(
                    client,
                    "UPDATE referral_reward SET status = 'APPLIED', kind = 'COURTESY_MONTH', applied_at = now() WHERE id = $1",
                    [bankedId]
                )
            ).toBeNull();

            const pending = await client.query<{ id: string }>(insert, [
                referralB,
                await owner(referralB),
                'BANKED_MONTH'
            ]);
            expect(
                await rejected(
                    client,
                    "UPDATE referral_reward SET status = 'VOIDED', voided_at = now() WHERE id = $1",
                    [pending.rows[0]?.id]
                )
            ).toBeNull();
            expect(
                await rejected(
                    client,
                    'UPDATE referral_reward SET referrer_user_id = $2 WHERE id = $1',
                    [bankedId, await owner(referralB)]
                )
            ).toMatchObject({ constraint: 'fk_referral_reward_referral_referrer' });
        });
    });

    it('accepts a zero-day hold on the singleton and refuses another id', async () => {
        await withRollback(async (client) => {
            // Arrange
            await client.query('DELETE FROM referral_program');
            await client.query(INSERT_PROGRAM, [1, 1, 30, 6, 30, true]);

            // Act / Assert
            expect(
                await rejected(client, 'UPDATE referral_program SET hold_days = 0 WHERE id = 1', [])
            ).toBeNull();
            expect(
                await rejected(client, 'UPDATE referral_program SET id = 2 WHERE id = 1', [])
            ).toMatchObject({ constraint: 'ck_referral_program_single_row' });
        });
    });

    it('lets a payment be the first charge of at most one referee', async () => {
        await withRollback(async (client) => {
            // Arrange
            const subscription = await client.query<{ id: string }>(
                "INSERT INTO subscription (status, class) VALUES ('CANCELLED', 'LAPIDA') RETURNING id"
            );
            const payment = await client.query<{ id: string }>(
                "INSERT INTO payment (subscription_id, amount, currency, status, provider, provider_fact_id, fact_at) VALUES ($1, 100, 'ARS', 'SUCCEEDED', 'TEST', $2, now()) RETURNING id",
                [subscription.rows[0]?.id, crypto.randomUUID()]
            );
            const paymentId = payment.rows[0]?.id;
            const first = await newReferral(client, 'SIGNED_UP');
            const second = await newReferral(client, 'SIGNED_UP');
            const setFirstCharge =
                "UPDATE referral SET status = 'QUALIFYING', first_charge_payment_id = $2, first_charge_at = now() WHERE id = $1";

            // Act / Assert
            expect(await rejected(client, setFirstCharge, [first, paymentId])).toBeNull();
            await client.query(setFirstCharge, [first, paymentId]);
            expect(await rejected(client, setFirstCharge, [second, paymentId])).toMatchObject({
                constraint: 'idx_referral_first_charge_payment_id'
            });
        });
    });
});
