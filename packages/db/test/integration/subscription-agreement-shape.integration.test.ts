import type { PoolClient } from 'pg';
import { afterAll, describe, expect, it } from 'vitest';
import {
    agreementFixture,
    agreementRejection as rejection,
    agreementRollback as rollback
} from './agreement-test-helpers.ts';
import { closeTestPool } from './helpers.ts';

afterAll(closeTestPool);

async function fixture(client: PoolClient) {
    const f = await agreementFixture(client);
    const payerId = crypto.randomUUID();
    const childId = crypto.randomUUID();
    await client.query(
        "INSERT INTO subscription(id, user_id, class, payment_method, status, agreement_version_id) VALUES ($1, $2, 'ACUERDO', 'CARD', 'PENDING_AUTHORIZATION', $3)",
        [payerId, f.userId, f.versionId]
    );
    await client.query(
        "INSERT INTO subscription(id, user_id, class, payment_method, status, payer_subscription_id, vertical, plan_version_id) VALUES ($1, $2, 'PRINCIPAL', 'AGREEMENT', 'PENDING_AUTHORIZATION', $3, 'venue', $4)",
        [childId, f.userId, payerId, f.planVersionId]
    );
    return { ...f, payerId, childId };
}

describe('subscription agreement shape (HOS-3522)', () => {
    it('preserves identity and principal anchors for non-agreement subscriptions', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            const insert =
                "INSERT INTO subscription(user_id, vertical, payment_method, class, status) VALUES ($1, $2, $3, 'COMPLEMENTO', 'ACTIVE')";
            for (const values of [
                [null, 'venue', 'CARD'],
                [f.userId, null, 'CARD'],
                [f.userId, 'venue', null]
            ]) {
                expect((await rejection(client, insert, values))?.constraint).toBe(
                    'ck_subscription_identity_not_null'
                );
            }
            expect(
                (
                    await rejection(
                        client,
                        "INSERT INTO subscription(user_id, vertical, payment_method, class, status) VALUES ($1, 'venue', 'CARD', 'PRINCIPAL', 'ACTIVE')",
                        [f.userId]
                    )
                )?.constraint
            ).toBe('ck_subscription_principal_anchor');
            expect(
                (
                    await rejection(
                        client,
                        "INSERT INTO subscription(user_id, vertical, payment_method, payer_subscription_id, class, status) VALUES ($1, 'tourist', 'CARD', $2, 'COMPLEMENTO', 'ACTIVE')",
                        [f.userId, f.payerId]
                    )
                )?.constraint
            ).toBe('ck_subscription_agreement_child');
        });
    });

    it('refuses authorization windows on children and public child versions', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            expect(
                (
                    await rejection(
                        client,
                        'UPDATE subscription SET authorization_window_ends_at = now() WHERE id = $1',
                        [f.childId]
                    )
                )?.constraint
            ).toBe('ck_subscription_agreement_child');
            const publicVersion = crypto.randomUUID();
            await client.query(
                "INSERT INTO plan_version(id, plan_id, vertical, rank, sellable, current, trial_days, allows_pause) VALUES ($1, $2, 'venue', 0, false, false, 0, false)",
                [publicVersion, f.publicPlanId]
            );
            expect(
                (
                    await rejection(
                        client,
                        'UPDATE subscription SET plan_version_id = $2 WHERE id = $1',
                        [f.childId, publicVersion]
                    )
                )?.message
            ).toContain('PRIVATE');
        });
    });

    it('AC-12.2: refuses both directions of payer/version method mismatch', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            expect(
                (
                    await rejection(
                        client,
                        "UPDATE subscription SET payment_method = 'MANUAL' WHERE id = $1",
                        [f.payerId]
                    )
                )?.message
            ).toContain('method must match');
            const version = crypto.randomUUID();
            await client.query(
                "INSERT INTO agreement_version(id, agreement_id, version_number, payment_method, amount_minor, cycle, change_kind, status, closed_at, created_by) VALUES ($1, $2, 2, 'MANUAL', 1, 'monthly', 'INITIAL', 'WITHDRAWN', now(), $3)",
                [version, f.agreementId, f.userId]
            );
            expect(
                (
                    await rejection(
                        client,
                        "INSERT INTO subscription(user_id, class, payment_method, status, agreement_version_id) VALUES ($1, 'ACUERDO', 'CARD', 'ACTIVE', $2)",
                        [f.userId, version]
                    )
                )?.message
            ).toContain('method must match');
            expect(
                (
                    await rejection(
                        client,
                        "INSERT INTO subscription(user_id, class, payment_method, status, agreement_version_id) VALUES ($1, 'ACUERDO', 'MANUAL', 'ACTIVE', $2)",
                        [f.userId, f.versionId]
                    )
                )?.message
            ).toContain('method must match');
        });
    });

    it('AC-6.5: rejects provider links for children and MANUAL payers, allows CARD payers', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            const insert =
                "INSERT INTO provider_link(subscription_id, provider, provider_id) VALUES ($1::uuid, 'TEST', $1::text)";
            expect((await rejection(client, insert, [f.childId]))?.message).toContain(
                'cannot have a provider link'
            );
            await client.query(insert, [f.payerId]);
            const version = crypto.randomUUID();
            const manual = crypto.randomUUID();
            await client.query(
                "INSERT INTO agreement_version(id, agreement_id, version_number, payment_method, amount_minor, cycle, change_kind, status, closed_at, created_by) VALUES ($1, $2, 2, 'MANUAL', 1, 'monthly', 'INITIAL', 'WITHDRAWN', now(), $3)",
                [version, f.agreementId, f.userId]
            );
            await client.query(
                "INSERT INTO subscription(id, user_id, class, payment_method, status, agreement_version_id) VALUES ($1, $2, 'ACUERDO', 'MANUAL', 'ACTIVE', $3)",
                [manual, f.userId, version]
            );
            expect((await rejection(client, insert, [manual]))?.message).toContain(
                'cannot have a provider link'
            );
        });
    });

    it('rejects a COMPLEMENTO payer of the same user independently of the ownership guard', async () => {
        await rollback(async (client) => {
            const f = await agreementFixture(client);
            const payerId = crypto.randomUUID();
            await client.query(
                "INSERT INTO subscription(id, user_id, vertical, class, payment_method, status) VALUES ($1, $2, 'venue', 'COMPLEMENTO', 'CARD', 'ACTIVE')",
                [payerId, f.userId]
            );
            const error = await rejection(
                client,
                "INSERT INTO subscription(user_id, vertical, class, payment_method, status, payer_subscription_id, plan_version_id) VALUES ($1, 'venue', 'PRINCIPAL', 'AGREEMENT', 'PENDING_AUTHORIZATION', $2, $3)",
                [f.userId, payerId, f.planVersionId]
            );
            expect(error?.code).toBe('P0001');
            expect(error?.message).toContain('requires an ACUERDO payer');
        });
    });

    it('requires an existing ACUERDO payer of the same user and a private child plan', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            const tombstone = crypto.randomUUID();
            await client.query(
                "INSERT INTO subscription(id, class, status) VALUES ($1, 'LAPIDA', 'CANCELLED')",
                [tombstone]
            );
            for (const payer of [crypto.randomUUID(), tombstone])
                expect(
                    (
                        await rejection(
                            client,
                            'UPDATE subscription SET payer_subscription_id = $2 WHERE id = $1',
                            [f.childId, payer]
                        )
                    )?.message
                ).toContain('same user');
            expect(
                (
                    await rejection(client, 'UPDATE subscription SET user_id = $2 WHERE id = $1', [
                        f.childId,
                        crypto.randomUUID()
                    ])
                )?.message
            ).toContain('same user');
            expect(
                (
                    await rejection(
                        client,
                        'UPDATE subscription SET plan_version_id = $2 WHERE id = $1',
                        [f.childId, crypto.randomUUID()]
                    )
                )?.message
            ).toContain('PRIVATE');
            expect(
                (
                    await rejection(
                        client,
                        "UPDATE subscription SET payment_method = 'CARD', payer_subscription_id = NULL WHERE id = $1",
                        [f.childId]
                    )
                )?.message
            ).toContain('non-agreement principal');
        });
    });

    it('enforces payer shape, version ownership, live uniqueness and child succession refusal', async () => {
        await rollback(async (client) => {
            const f = await fixture(client);
            for (const assignment of [
                "vertical = 'venue'",
                'plan_version_id = gen_random_uuid()',
                'billing_option_id = gen_random_uuid()',
                'succeeds_id = gen_random_uuid()'
            ]) {
                expect(
                    (
                        await rejection(
                            client,
                            `UPDATE subscription SET ${assignment} WHERE id = $1`,
                            [f.payerId]
                        )
                    )?.constraint
                ).toBe('ck_subscription_payer_shape');
            }
            expect(
                (
                    await rejection(
                        client,
                        'UPDATE subscription SET agreement_version_id = $2 WHERE id = $1',
                        [f.childId, f.versionId]
                    )
                )?.constraint
            ).toBe('ck_subscription_agreement_version_owner');
            for (const assignment of [
                'succeeds_id = gen_random_uuid()',
                'succeeded_by_id = gen_random_uuid(), succeeded_at = now()',
                'billing_option_id = gen_random_uuid()',
                "class = 'COMPLEMENTO'"
            ]) {
                expect(
                    (
                        await rejection(
                            client,
                            `UPDATE subscription SET ${assignment} WHERE id = $1`,
                            [f.childId]
                        )
                    )?.constraint
                ).toBe('ck_subscription_agreement_child');
            }
            const insert =
                "INSERT INTO subscription(user_id, class, payment_method, status, agreement_version_id) VALUES ($1, 'ACUERDO', 'CARD', $2, $3)";
            expect(
                (await rejection(client, insert, [f.userId, 'ACTIVE', f.versionId]))?.constraint
            ).toBe('uq_subscription_live_payer_per_version');
            await client.query(insert, [f.userId, 'ABANDONED', f.versionId]);
            expect(
                (
                    await rejection(
                        client,
                        "INSERT INTO subscription(user_id, class, payment_method, status, payer_subscription_id, vertical, plan_version_id) VALUES ($1, 'PRINCIPAL', 'AGREEMENT', 'ACTIVE', $2, 'venue', $3)",
                        [f.userId, f.payerId, f.planVersionId]
                    )
                )?.constraint
            ).toBe('uq_subscription_commitment_origin');
        });
    });
});
