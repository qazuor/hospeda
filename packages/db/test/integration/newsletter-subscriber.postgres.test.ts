import { randomUUID } from 'node:crypto';
import { setTimeout } from 'node:timers/promises';
import { drizzle } from 'drizzle-orm/node-postgres';
import { Pool, type PoolClient } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { resetDb, setDb } from '../../src/client';
import { NewsletterSubscriberModel } from '../../src/models/newsletter/newsletter-subscriber.model';
import { newsletterFixtureSql } from './newsletter-subscriber.fixture';

const connectionString = process.env.HOSPEDA_TEST_DATABASE_URL;

describe.skipIf(!connectionString)(
    'newsletter consent with concurrent PostgreSQL connections',
    () => {
        const schema = `newsletter_test_${randomUUID().replaceAll('-', '')}`;
        const admin = new Pool({ connectionString });
        const pool = new Pool({
            connectionString,
            options: `-c search_path=${schema} -c statement_timeout=3000`,
            application_name: schema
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

        async function seedAccount() {
            const userId = randomUUID();
            const email = `${userId}@example.test`;
            await pool.query(
                'INSERT INTO users (id, email, email_verified) VALUES ($1, $2, true)',
                [userId, email]
            );
            return { row: { userId, email, status: 'active' } };
        }

        // Let the account statement reach either a real lock wait or a completed write
        // before committing the other connection. No timing-based assumption about order.
        async function raceWithCommit<T>({
            writer,
            write
        }: {
            writer: PoolClient;
            write: () => Promise<T>;
        }) {
            let settled = false;
            const pending = write().finally(() => {
                settled = true;
            });
            // Attach rejection handling immediately in case the query fails before the poll.
            void pending.catch(() => {});
            for (let tries = 0; tries < 100 && !settled; tries++) {
                const { rowCount } = await admin.query(
                    `SELECT 1 FROM pg_stat_activity WHERE application_name = $1 AND wait_event_type = 'Lock'`,
                    [schema]
                );
                if (rowCount) break;
                await setTimeout(10);
            }
            await writer.query('COMMIT');
            return pending;
        }

        it('keeps a checked signup out of bulk after verification commits and before its hook runs', async () => {
            const { row } = await seedAccount();
            await pool.query(
                `UPDATE users SET email_verified = false, newsletter_signup_consent = '{"newsletterOptIn":true}' WHERE id = $1`,
                [row.userId]
            );
            const writer = await pool.connect();
            try {
                await writer.query('BEGIN');
                await writer.query('UPDATE users SET email_verified = true WHERE id = $1', [
                    row.userId
                ]);
                const bulk = {
                    row: { ...row, source: 'migration', consentVersion: 'hos-2940-bulk-v1' }
                };
                expect(
                    (await model.listBulkAccounts({ limit: 500 })).some(
                        (a) => a.userId === row.userId
                    )
                ).toBe(false);
                await writer.query('COMMIT');
                expect(
                    (await model.listBulkAccounts({ limit: 500 })).some(
                        (a) => a.userId === row.userId
                    )
                ).toBe(false);
                await expect(model.insertAccountConsent(bulk)).resolves.toEqual({
                    status: 'skipped_ineligible'
                });
                await expect(
                    model.insertAccountConsent({ row: { ...row, source: 'signup_default' } })
                ).resolves.toMatchObject({ status: 'created' });
            } finally {
                await writer.query('ROLLBACK');
                writer.release();
            }
        });

        it.each([
            'footer',
            'verification'
        ] as const)('rejects a stale %s transition after a conflicting commit', async (path) => {
            const { row } = await seedAccount();
            const id = randomUUID();
            const now = new Date('2026-12-08T12:00:00Z');
            await pool.query(
                'INSERT INTO newsletter_subscribers (id, email, status, unsubscribed_at) VALUES ($1, $2, $3, $4)',
                [
                    id,
                    row.email,
                    path === 'footer' ? 'unsubscribed' : 'pending_verification',
                    path === 'footer' ? now : null
                ]
            );
            const writer = await pool.connect();
            try {
                await writer.query('BEGIN');
                if (path === 'footer') {
                    await writer.query(
                        'UPDATE newsletter_subscribers SET user_id = $1 WHERE id = $2',
                        [row.userId, id]
                    );
                } else {
                    await writer.query(
                        "UPDATE newsletter_subscribers SET status = 'complained' WHERE id = $1",
                        [id]
                    );
                }
                const result = await raceWithCommit({
                    writer,
                    write: () =>
                        path === 'footer'
                            ? model.refreshGuestSubscription({ id, status: 'unsubscribed', now })
                            : model.activateVerification({
                                  id,
                                  userId: null,
                                  channel: 'email',
                                  now
                              })
                });
                expect(result).toBeUndefined();
                const { rows } = await pool.query(
                    'SELECT status, unsubscribed_at FROM newsletter_subscribers WHERE id = $1',
                    [id]
                );
                expect(rows).toEqual([
                    path === 'footer'
                        ? { status: 'unsubscribed', unsubscribed_at: now }
                        : { status: 'complained', unsubscribed_at: null }
                ]);
            } finally {
                await writer.query('ROLLBACK');
                writer.release();
            }
        });

        it.each([
            'signup_default',
            'account_preferences'
        ])('leaves the existing pending mailbox unchanged on %s refusal', async (source) => {
            const { row } = await seedAccount();
            const id = randomUUID();
            const now = new Date('2026-12-08T12:00:00Z');
            await pool.query(
                'INSERT INTO newsletter_subscribers (id, user_id, email) VALUES ($1, $2, $3)',
                [id, source === 'signup_default' ? row.userId : null, row.email]
            );
            const before = await pool.query('SELECT * FROM newsletter_subscribers WHERE id = $1', [
                id
            ]);
            const result = await model.insertAccountConsent({
                row: {
                    ...row,
                    status: 'unsubscribed',
                    source,
                    unsubscribedAt: now,
                    updatedAt: now,
                    consentVersion: 'refusal-v1',
                    consentIp: '203.0.113.5',
                    consentUa: 'refusal-fixture'
                }
            });
            expect(result).toEqual({ status: 'skipped_existing' });
            expect(
                (
                    await pool.query('SELECT * FROM newsletter_subscribers WHERE email = $1', [
                        row.email
                    ])
                ).rows
            ).toEqual(before.rows);
        });

        it('honors explicit manual verification independently of the onboarding refusal flag', async () => {
            const { row } = await seedAccount();
            const id = randomUUID();
            await pool.query('UPDATE users SET newsletter_profile_refused = true WHERE id = $1', [
                row.userId
            ]);
            await pool.query(
                'INSERT INTO newsletter_subscribers (id, user_id, email) VALUES ($1, $2, $3)',
                [id, row.userId, row.email]
            );
            await expect(
                model.activateVerification({
                    id,
                    userId: row.userId,
                    channel: 'email',
                    now: new Date()
                })
            ).resolves.toMatchObject({ email: row.email });
        });

        it('only retries a partner signup after its claim commits and remembers reconciliation', async () => {
            const { row } = await seedAccount();
            const partnerId = randomUUID();
            const snapshot = { email: row.email, partnerId, newsletterOptIn: true };
            await pool.query('UPDATE users SET newsletter_signup_consent = $1 WHERE id = $2', [
                snapshot,
                row.userId
            ]);
            await pool.query('INSERT INTO partners (id) VALUES ($1)', [partnerId]);
            const pending = async () =>
                (await model.listPendingSignupConsent({ limit: 500 })).find(
                    (user) => user.id === row.userId
                );
            expect(await pending()).toBeUndefined();
            await pool.query('UPDATE partners SET owner_user_id = $1 WHERE id = $2', [
                row.userId,
                partnerId
            ]);
            expect(await pending()).toMatchObject({ newsletterSignupConsent: snapshot });
            await model.markSignupConsentReconciled(row);
            expect(await pending()).toBeUndefined();
            expect(
                (await model.listBulkAccounts({ limit: 500 })).some(
                    (user) => user.userId === row.userId
                )
            ).toBe(false);
        });

        it.each([
            'deleted_at = now()',
            'email_verified = false',
            "email = 'changed@example.test'",
            'newsletter_profile_refused = true'
        ])('rechecks eligibility after an in-flight account change: %s', async (change) => {
            const account = await seedAccount();
            const writer = await pool.connect();
            try {
                await writer.query('BEGIN');
                await writer.query(`UPDATE users SET ${change} WHERE id = $1`, [
                    account.row.userId
                ]);
                const result = await raceWithCommit({
                    writer,
                    write: () => model.insertAccountConsent(account)
                });
                expect(result).toEqual({ status: 'skipped_ineligible' });
            } finally {
                await writer.query('ROLLBACK');
                writer.release();
            }
        });

        it.each([
            'active',
            'unsubscribed'
        ])('preserves a guest insert committed while the %s writer waits on the normalized email', async (status) => {
            const account = await seedAccount();
            const writer = await pool.connect();
            try {
                await writer.query('BEGIN');
                await writer.query(
                    "SELECT pg_advisory_xact_lock(hashtextextended('newsletter:' || $1, 0))",
                    [account.row.email]
                );
                await writer.query('INSERT INTO newsletter_subscribers (email) VALUES ($1)', [
                    ` ${account.row.email.toUpperCase()} `
                ]);
                const result = await raceWithCommit({
                    writer,
                    write: () => model.insertAccountConsent({ row: { ...account.row, status } })
                });
                expect(result).toEqual({ status: 'skipped_existing' });
                expect(
                    (
                        await pool.query(
                            'SELECT user_id, status, consent_version FROM newsletter_subscribers WHERE lower(trim(email)) = $1',
                            [account.row.email]
                        )
                    ).rows
                ).toEqual([
                    { user_id: null, status: 'pending_verification', consent_version: null }
                ]);
            } finally {
                await writer.query('ROLLBACK');
                writer.release();
            }
        });

        it('arbitrates actual account and guest model writers on distinct pooled connections', async () => {
            const account = await seedAccount();
            const [accountResult, guestResult] = await Promise.all([
                model.insertAccountConsent(account),
                model.insertGuestIfMissing({ row: { email: account.row.email.toUpperCase() } })
            ]);
            expect(
                Number(accountResult.status === 'created') + Number(Boolean(guestResult.id))
            ).toBe(1);
            const { rows } = await pool.query(
                'SELECT email FROM newsletter_subscribers WHERE lower(trim(email)) = $1',
                [account.row.email]
            );
            expect(rows).toEqual([{ email: account.row.email }]);
        });

        it('does not expose an active status when the account insert commits ahead of the guest recheck', async () => {
            const account = await seedAccount();
            const writer = await pool.connect();
            try {
                await writer.query('BEGIN');
                await writer.query(
                    "SELECT pg_advisory_xact_lock(hashtextextended('newsletter:' || $1, 0))",
                    [account.row.email]
                );
                await writer.query(
                    "INSERT INTO newsletter_subscribers (user_id, email, status) VALUES ($1, $2, 'active')",
                    [account.row.userId, account.row.email]
                );

                const result = await raceWithCommit({
                    writer,
                    write: () => model.insertGuestIfMissing({ row: { email: account.row.email } })
                });

                expect(result).toEqual({ id: null, status: 'already_pending' });
            } finally {
                await writer.query('ROLLBACK');
                writer.release();
            }
        });

        it.each([
            'pending_verification',
            'active',
            'unsubscribed',
            'bounced',
            'complained'
        ])('leaves existing account history (%s) unchanged during default enrollment', async (status) => {
            const { row } = await seedAccount();
            const id = randomUUID();
            await pool.query(
                'INSERT INTO newsletter_subscribers (id, user_id, email, status) VALUES ($1, $2, $3, $4)',
                [id, row.userId, row.email, status]
            );

            await expect(
                model.insertAccountConsent({ row: { ...row, source: 'signup_default' } })
            ).resolves.toEqual({ status: 'skipped_existing' });
            const { rows } = await pool.query(
                'SELECT id, status, verified_at, source FROM newsletter_subscribers WHERE user_id = $1',
                [row.userId]
            );
            expect(rows).toEqual([
                {
                    id,
                    status,
                    verified_at: null,
                    source: 'web_footer'
                }
            ]);
        });
    }
);
