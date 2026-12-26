import { afterAll, describe, expect, it } from 'vitest';
import { DOMAIN_EVENT_TYPES } from '../../src/schemas/domain-event/domain_event.dbschema.ts';
import {
    agreementFixture,
    agreementRejection as rejection,
    agreementRollback as rollback
} from './agreement-test-helpers.ts';
import { closeTestPool } from './helpers.ts';

afterAll(closeTestPool);

describe('referral first charge sources (HOS-3526)', () => {
    it('allows neither or either source, refuses both, nonexistent installments and reuse', async () => {
        await rollback(async (client) => {
            const f = await agreementFixture(client);
            const referees = [crypto.randomUUID(), crypto.randomUUID()];
            for (const userId of referees) {
                await client.query(
                    "INSERT INTO users(id, slug, email) VALUES ($1::uuid, $1::text, $1::text || '@example.test')",
                    [userId]
                );
                await client.query(
                    "INSERT INTO referral(referrer_user_id, referee_user_id, code, status) VALUES ($1, $2, 'TEST', 'SIGNED_UP')",
                    [f.userId, userId]
                );
            }
            const subscription = crypto.randomUUID();
            const manual = crypto.randomUUID();
            const payment = crypto.randomUUID();
            await client.query(
                "INSERT INTO subscription(id, class, status) VALUES ($1, 'LAPIDA', 'CANCELLED')",
                [subscription]
            );
            await client.query(
                "INSERT INTO manual_payment(id, subscription_id, period_start, status) VALUES ($1, $2, now(), 'AWAITING')",
                [manual, subscription]
            );
            await client.query(
                "INSERT INTO payment(id, subscription_id, amount, currency, status, provider, provider_fact_id, fact_at) VALUES ($1::uuid, $2, 1500, 'ARS', 'SUCCEEDED', 'TEST', $1::text, now())",
                [payment, subscription]
            );
            const setManual =
                'UPDATE referral SET first_charge_manual_payment_id = $2 WHERE referee_user_id = $1';
            expect(
                (await rejection(client, setManual, [referees[0], crypto.randomUUID()]))?.code
            ).toBe('23503');
            await client.query(setManual, [referees[0], manual]);
            expect((await rejection(client, setManual, [referees[1], manual]))?.constraint).toBe(
                'idx_referral_first_charge_manual_payment_id'
            );
            expect(
                (
                    await rejection(
                        client,
                        'UPDATE referral SET first_charge_payment_id = $2 WHERE referee_user_id = $1',
                        [referees[0], payment]
                    )
                )?.constraint
            ).toBe('ck_referral_first_charge_one_source');
            await client.query(
                'UPDATE referral SET first_charge_manual_payment_id = NULL, first_charge_payment_id = $2 WHERE referee_user_id = $1',
                [referees[0], payment]
            );
            expect((await rejection(client, setManual, [referees[0], manual]))?.constraint).toBe(
                'ck_referral_first_charge_one_source'
            );
        });
    });
    it('AC-6.9: accepts agreement_version.failed in the domain-event catalog and database', async () => {
        expect(DOMAIN_EVENT_TYPES).toContain('agreement_version.failed');
        await rollback(async (client) => {
            await client.query(
                "INSERT INTO domain_event(event_type, entity_type, entity_id, actor_type, occurred_at, correlation_id) VALUES ('agreement_version.failed', 'agreement_version', $1, 'job', now(), gen_random_uuid())",
                [crypto.randomUUID()]
            );
        });
    });
});
