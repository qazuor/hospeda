import { randomUUID } from 'node:crypto';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDb, setDb } from '../../src/client';
import { NewsletterSubscriberModel } from '../../src/models/newsletter/newsletter-subscriber.model';
import { newsletterFixtureSql } from './newsletter-subscriber.fixture';

const connectionString = process.env.HOSPEDA_TEST_DATABASE_URL;

describe.skipIf(!connectionString)('explicit profile consent in PostgreSQL', () => {
    const schema = `newsletter_profile_${randomUUID().replaceAll('-', '')}`;
    const admin = new Pool({ connectionString });
    const pool = new Pool({
        connectionString,
        options: `-c search_path=${schema} -c statement_timeout=3000`
    });
    const model = new NewsletterSubscriberModel();

    beforeAll(async () => {
        await admin.query(`CREATE SCHEMA ${schema}`);
        await pool.query(newsletterFixtureSql);
        setDb(drizzle(pool) as unknown as Parameters<typeof setDb>[0]);
    });

    afterAll(async () => {
        resetDb();
        await pool.end();
        try {
            await admin.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
        } finally {
            await admin.end();
        }
    });

    async function seedAccount({ verified = true } = {}) {
        const userId = randomUUID();
        const email = `${userId}@example.test`;
        await pool.query('INSERT INTO users (id, email, email_verified) VALUES ($1, $2, $3)', [
            userId,
            email,
            verified
        ]);
        return { userId, email };
    }

    function optIn(account: { readonly userId: string; readonly email: string }) {
        return model.insertAccountConsent({
            explicitProfile: true,
            row: { ...account, channel: 'email', status: 'active', source: 'account_preferences' }
        });
    }

    it.each([
        'none',
        'signup refusal',
        'signup opt-in',
        'profile refusal',
        'guest email',
        'user history'
    ])('offers onboarding consent only without recorded history (%s)', async (history) => {
        const { userId, email } = await seedAccount();
        await pool.query(
            'UPDATE users SET newsletter_profile_refused = $2, newsletter_signup_consent = $3 WHERE id = $1',
            [
                userId,
                history === 'profile refusal',
                history.startsWith('signup')
                    ? { newsletterOptIn: history === 'signup opt-in' }
                    : null
            ]
        );
        if (history === 'guest email') {
            await pool.query('INSERT INTO newsletter_subscribers (email) VALUES ($1)', [
                email.toUpperCase()
            ]);
        } else if (history === 'user history') {
            await pool.query(
                'INSERT INTO newsletter_subscribers (user_id, email, deleted_at) VALUES ($1, $2, now())',
                [userId, `old-${email}`]
            );
        }

        await expect(model.canChooseProfileNewsletter({ userId })).resolves.toBe(
            history === 'none'
        );
        const expected =
            history === 'none'
                ? 'created'
                : history === 'guest email' || history === 'user history'
                  ? 'skipped_existing'
                  : 'skipped_ineligible';
        await expect(optIn({ userId, email })).resolves.toMatchObject({ status: expected });
    });

    it.each([
        { status: 'pending_verification', anonymous: false },
        { status: 'pending_verification', anonymous: true },
        { status: 'unsubscribed', anonymous: true },
        { status: 'bounced', anonymous: true },
        { status: 'complained', anonymous: true },
        { status: 'unsubscribed', anonymous: false },
        { status: 'bounced', anonymous: false },
        { status: 'complained', anonymous: false }
    ])('never changes previous consent ($status; anonymous: $anonymous)', async ({
        status,
        anonymous
    }) => {
        const input = await seedAccount();
        const id = randomUUID();
        const owner = anonymous ? null : input.userId;
        await pool.query(
            'INSERT INTO newsletter_subscribers (id, user_id, email, status) VALUES ($1, $2, $3, $4)',
            [id, owner, input.email, status]
        );
        const results = await Promise.all([optIn(input), optIn(input)]);

        expect(results).toEqual([{ status: 'skipped_existing' }, { status: 'skipped_existing' }]);
        const { rows } = await pool.query(
            'SELECT user_id, source, status, consent_version, consent_ip, consent_ua FROM newsletter_subscribers WHERE id = $1',
            [id]
        );
        expect(rows).toEqual([
            {
                user_id: owner,
                source: 'web_footer',
                status,
                consent_version: null,
                consent_ip: null,
                consent_ua: null
            }
        ]);
    });

    it.each([
        'duplicate',
        'occupied',
        'unverified'
    ])('leaves the guest row alone on %s', async (conflict) => {
        const input = await seedAccount({ verified: conflict !== 'unverified' });
        const id = randomUUID();
        await pool.query('INSERT INTO newsletter_subscribers (id, email) VALUES ($1, $2)', [
            id,
            input.email
        ]);
        if (conflict === 'duplicate') {
            await pool.query(
                "INSERT INTO newsletter_subscribers (email, status) VALUES ($1, 'complained')",
                [input.email]
            );
        } else if (conflict === 'occupied') {
            await pool.query(
                "INSERT INTO newsletter_subscribers (user_id, email, status) VALUES ($1, $2, 'active')",
                [input.userId, `old-${input.email}`]
            );
        }

        await expect(optIn(input)).resolves.toEqual({
            status: conflict === 'unverified' ? 'skipped_ineligible' : 'skipped_existing'
        });

        const { rows } = await pool.query(
            'SELECT user_id, status FROM newsletter_subscribers WHERE id = $1',
            [id]
        );
        expect(rows).toEqual([{ user_id: null, status: 'pending_verification' }]);
    });
});
