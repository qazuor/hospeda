import { afterAll, describe, expect, it } from 'vitest';
import {
    agreementFixture,
    agreementRejection as rejection,
    agreementRollback as rollback
} from './agreement-test-helpers.ts';
import { closeTestPool } from './helpers.ts';

afterAll(closeTestPool);

describe('agreement schema (HOS-3531)', () => {
    it.each([
        ["status = 'INVALID'", 'ck_agreement_status'],
        ["status = 'ENDED', ended_at = now(), end_reason = 'INVALID'", 'ck_agreement_end_reason'],
        ["status = 'ENDED'", 'ck_agreement_end_pair'],
        ['ended_at = now()', 'ck_agreement_end_pair'],
        ["end_reason = 'ARREARS'", 'ck_agreement_end_pair']
    ])('rejects agreement %s', async (assignment, constraint) => {
        await rollback(async (client) => {
            const f = await agreementFixture(client);
            expect(
                (
                    await rejection(client, `UPDATE agreement SET ${assignment} WHERE id = $1`, [
                        f.agreementId
                    ])
                )?.constraint
            ).toBe(constraint);
        });
    });

    it.each([
        ['payment_method', 'INVALID', 'ck_agreement_version_payment_method'],
        ['status', 'INVALID', 'ck_agreement_version_status'],
        ['change_kind', 'INVALID', 'ck_agreement_version_change_kind'],
        ['change_kind', 'DECREASE', 'ck_agreement_version_kind_status'],
        ['status', 'APPLYING', 'ck_agreement_version_kind_status'],
        ['status', 'WITHDRAWN', 'ck_agreement_version_closed_at'],
        ['status', 'ACTIVE', 'ck_agreement_version_activated_at'],
        ['amount_minor', 1499, 'ck_agreement_version_amount'],
        ['amount_minor', 200000001, 'ck_agreement_version_amount'],
        ['currency', 'USD', 'ck_agreement_version_currency'],
        ['cycle', 'weekly', 'ck_agreement_version_cycle'],
        ['grace_days', -1, 'ck_agreement_version_grace_days'],
        ['grace_days', null, 'ck_agreement_version_grace_method'],
        ['grace_days', 28, 'ck_agreement_version_grace_below_cycle']
    ])('AC-6.9: checks version %s = %s on insertion', async (column, value, constraint) => {
        await rollback(async (client) => {
            const f = await agreementFixture(client);
            const values: Record<string, unknown> = {
                agreement_id: f.agreementId,
                version_number: 2,
                payment_method: 'CARD',
                amount_minor: 1500,
                currency: 'ARS',
                cycle: 'monthly',
                grace_days: 0,
                change_kind: 'INITIAL',
                status: 'OFFERED',
                created_by: f.userId,
                [column]: value
            };
            if (column === 'payment_method') values.grace_days = null;
            const keys = Object.keys(values);
            const statement = `INSERT INTO agreement_version(${keys.join(',')}) VALUES (${keys.map((_, i) => `$${i + 1}`).join(',')})`;
            expect((await rejection(client, statement, Object.values(values)))?.constraint).toBe(
                constraint
            );
        });
    });

    it('enforces partial version uniques and permits terminal history and MANUAL amount bounds', async () => {
        await rollback(async (client) => {
            const f = await agreementFixture(client);
            const insert =
                "INSERT INTO agreement_version(agreement_id, version_number, payment_method, amount_minor, cycle, change_kind, status, activated_at, closed_at, created_by) VALUES ($1, $2, 'MANUAL', $3, 'annual', $4, $5, $6, $7, $8)";
            expect(
                (
                    await rejection(client, insert, [
                        f.agreementId,
                        2,
                        1,
                        'INITIAL',
                        'OFFERED',
                        null,
                        null,
                        f.userId
                    ])
                )?.constraint
            ).toBe('uq_agreement_version_one_offered');
            const now = new Date();
            for (const [number, kind, status, activated] of [
                [2, 'INITIAL', 'ACTIVE', now],
                [3, 'DECREASE', 'APPLYING', null]
            ] as const) {
                await client.query(insert, [
                    f.agreementId,
                    number,
                    2147483647,
                    kind,
                    status,
                    activated,
                    null,
                    f.userId
                ]);
                expect(
                    (
                        await rejection(client, insert, [
                            f.agreementId,
                            number + 10,
                            1,
                            kind,
                            status,
                            activated,
                            null,
                            f.userId
                        ])
                    )?.constraint
                ).toBe(`uq_agreement_version_one_${status.toLowerCase()}`);
            }
            for (const number of [4, 5])
                await client.query(insert, [
                    f.agreementId,
                    number,
                    1,
                    'INITIAL',
                    'WITHDRAWN',
                    null,
                    now,
                    f.userId
                ]);
            expect(
                (
                    await rejection(client, insert, [
                        f.agreementId,
                        5,
                        1,
                        'INITIAL',
                        'WITHDRAWN',
                        null,
                        now,
                        f.userId
                    ])
                )?.constraint
            ).toBe('uq_agreement_version_number');
            expect(
                (
                    await rejection(client, insert, [
                        f.agreementId,
                        6,
                        0,
                        'INITIAL',
                        'WITHDRAWN',
                        null,
                        now,
                        f.userId
                    ])
                )?.constraint
            ).toBe('ck_agreement_version_amount');
        });
    });

    it('allows one active plus one offered agreement, but no second of either', async () => {
        await rollback(async (client) => {
            const f = await agreementFixture(client);
            const insert =
                "INSERT INTO agreement(customer_user_id, trade_name, status, created_by) VALUES ($1, 'Trade', $2, $1)";
            expect((await rejection(client, insert, [f.userId, 'OFFERED']))?.constraint).toBe(
                'uq_agreement_one_offered_per_customer'
            );
            await client.query(insert, [f.userId, 'ACTIVE']);
            expect((await rejection(client, insert, [f.userId, 'ACTIVE']))?.constraint).toBe(
                'uq_agreement_one_active_per_customer'
            );
        });
    });

    it('AC-12.1: allows lifecycle timestamps only, refuses method changes and DELETE', async () => {
        await rollback(async (client) => {
            const f = await agreementFixture(client);
            await client.query(
                "UPDATE agreement_version SET status = 'ACTIVE', activated_at = now(), updated_at = now() WHERE id = $1",
                [f.versionId]
            );
            await client.query(
                "UPDATE agreement_version SET status = 'ENDED', closed_at = now() WHERE id = $1",
                [f.versionId]
            );
            for (const assignment of [
                "payment_method = 'MANUAL', grace_days = NULL",
                'amount_minor = 2000',
                'version_number = 2',
                "cycle = 'annual'",
                "created_at = now() + interval '1 second'"
            ]) {
                expect(
                    (
                        await rejection(
                            client,
                            `UPDATE agreement_version SET ${assignment} WHERE id = $1`,
                            [f.versionId]
                        )
                    )?.code
                ).toBe('P0001');
            }
            await client.query(
                "INSERT INTO agreement_version(agreement_id, version_number, payment_method, amount_minor, cycle, change_kind, status, created_by) VALUES ($1, 2, 'MANUAL', 1, 'monthly', 'INITIAL', 'OFFERED', $2)",
                [f.agreementId, f.userId]
            );
            expect(
                (
                    await rejection(
                        client,
                        "UPDATE agreement_version SET payment_method = 'CARD', grace_days = 0 WHERE agreement_id = $1 AND version_number = 2",
                        [f.agreementId]
                    )
                )?.code
            ).toBe('P0001');
            expect(
                (
                    await rejection(client, 'DELETE FROM agreement_version WHERE id = $1', [
                        f.versionId
                    ])
                )?.code
            ).toBe('P0001');
        });
    });

    it('AC-14.12: items and lines cannot be updated or deleted', async () => {
        await rollback(async (client) => {
            const f = await agreementFixture(client);
            for (const status of ['OFFERED', 'ACTIVE']) {
                if (status === 'ACTIVE')
                    await client.query(
                        "UPDATE agreement_version SET status = 'ACTIVE', activated_at = now() WHERE id = $1",
                        [f.versionId]
                    );
                for (const table of ['agreement_version_item', 'agreement_version_line']) {
                    for (const operation of [
                        `UPDATE ${table} SET id = id`,
                        `DELETE FROM ${table}`
                    ]) {
                        expect(
                            (
                                await rejection(
                                    client,
                                    `${operation} WHERE agreement_version_id = $1`,
                                    [f.versionId]
                                )
                            )?.code
                        ).toBe('P0001');
                    }
                }
            }
            expect(
                (
                    await rejection(
                        client,
                        "INSERT INTO agreement_version_item(agreement_version_id, position, text) VALUES ($1, 1, 'Duplicate')",
                        [f.versionId]
                    )
                )?.constraint
            ).toBe('uq_agreement_version_item_position');
            expect(
                (
                    await rejection(
                        client,
                        "INSERT INTO agreement_version_line(agreement_version_id, vertical, plan_version_id) VALUES ($1, 'venue', $2)",
                        [f.versionId, f.planVersionId]
                    )
                )?.constraint
            ).toBe('uq_agreement_version_line_vertical');
            expect(
                (
                    await rejection(
                        client,
                        "INSERT INTO agreement_version_line(agreement_version_id, vertical, plan_version_id, plan_visibility) VALUES ($1, 'venue', $2, 'PUBLIC')",
                        [f.versionId, f.planVersionId]
                    )
                )?.constraint
            ).toBe('ck_agreement_line_private');
            expect(
                (
                    await rejection(
                        client,
                        "INSERT INTO agreement_version_line(agreement_version_id, vertical, plan_version_id) VALUES ($1, 'tourist', $2)",
                        [f.versionId, f.planVersionId]
                    )
                )?.constraint
            ).toBe('fk_agreement_line_version_vertical');
        });
    });

    it('rejects a PUBLIC plan version through the visibility FK with default PRIVATE visibility', async () => {
        await rollback(async (client) => {
            const f = await agreementFixture(client);
            const planId = crypto.randomUUID();
            const publicVersionId = crypto.randomUUID();
            await client.query(
                "INSERT INTO plan(id, vertical, slug, name) VALUES ($1::uuid, 'tourist', $1::text, 'Public tourist')",
                [planId]
            );
            await client.query(
                "INSERT INTO plan_version(id, plan_id, vertical, rank, sellable, current, trial_days, allows_pause) VALUES ($1, $2, 'tourist', 0, false, false, 0, false)",
                [publicVersionId, planId]
            );
            // The vertical matches and its slot is empty; only visibility can reject this line.
            const error = await rejection(
                client,
                "INSERT INTO agreement_version_line(agreement_version_id, vertical, plan_version_id) VALUES ($1, 'tourist', $2)",
                [f.versionId, publicVersionId]
            );
            expect(error?.code).toBe('23503');
            expect(error?.constraint).toBe('fk_agreement_line_version_visibility');
        });
    });

    it('stores only a 64-character lowercase hexadecimal link hash, never a raw token', async () => {
        await rollback(async (client) => {
            const f = await agreementFixture(client);
            const insert =
                "INSERT INTO agreement_link(token_hash, customer_user_id, agreement_version_id, expires_at, locale, created_by) VALUES ($1, $2, $3, now(), 'es', $2)";
            for (const value of [
                '',
                'raw-token',
                'A'.repeat(43),
                'a'.repeat(63),
                'A'.repeat(64),
                'g'.repeat(64),
                `${'a'.repeat(63)} `,
                `${'a'.repeat(63)}\n`
            ]) {
                const error = await rejection(client, insert, [value, f.userId, f.versionId]);
                expect(error?.code).toBe('23514');
                expect(error?.constraint).toBe('ck_agreement_link_token_hash');
            }
            const digest = '0123456789abcdef'.repeat(4);
            await client.query(insert, [digest, f.userId, f.versionId]);
            const stored = await client.query<{ token_hash: string }>(
                'SELECT token_hash FROM agreement_link WHERE agreement_version_id = $1',
                [f.versionId]
            );
            expect(stored.rows).toEqual([{ token_hash: digest }]);
        });
    });

    it('checks link pairs, locale, reasons, consumption FK and open uniqueness', async () => {
        await rollback(async (client) => {
            const f = await agreementFixture(client);
            const insert =
                "INSERT INTO agreement_link(token_hash, customer_user_id, agreement_version_id, expires_at, locale, created_by) VALUES ($1, $2, $3, now(), 'es', $2)";
            await client.query(insert, ['a'.repeat(64), f.userId, f.versionId]);
            expect(
                (await rejection(client, insert, ['b'.repeat(64), f.userId, f.versionId]))
                    ?.constraint
            ).toBe('uq_agreement_link_open_agreement_version');
            for (const [assignment, constraint] of [
                ["locale = 'fr'", 'ck_agreement_link_locale'],
                ['consumed_at = now()', 'ck_agreement_link_consumed_pair'],
                ['revoked_at = now()', 'ck_agreement_link_revoked_pair'],
                ["revoked_at = now(), revoke_reason = 'INVALID'", 'ck_agreement_link_revoke_reason']
            ])
                expect(
                    (
                        await rejection(
                            client,
                            `UPDATE agreement_link SET ${assignment} WHERE agreement_version_id = $1`,
                            [f.versionId]
                        )
                    )?.constraint
                ).toBe(constraint);
            expect(
                (
                    await rejection(
                        client,
                        'UPDATE agreement_link SET consumed_at = now(), consumed_subscription_id = $2 WHERE agreement_version_id = $1',
                        [f.versionId, crypto.randomUUID()]
                    )
                )?.code
            ).toBe('23503');
            await client.query(
                "UPDATE agreement_link SET revoked_at = now(), revoke_reason = 'REGENERATED' WHERE agreement_version_id = $1",
                [f.versionId]
            );
            await client.query(insert, ['b'.repeat(64), f.userId, f.versionId]);
            expect(
                (await rejection(client, insert, ['a'.repeat(64), f.userId, f.versionId]))
                    ?.constraint
            ).toBe('agreement_link_token_hash_unique');
        });
    });
});
