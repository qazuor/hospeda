import { randomUUID } from 'node:crypto';
import { getDb, partnerApplicationModel, sql } from '@repo/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import * as partnerClaim from '../../../src/services/partner-application/partner-link-claim.service';
import { claimPartnerByLink } from '../../../src/services/partner-application/partner-link-claim.service';
import { issuePartnerClaimSecret } from '../../../src/utils/partner-application/partner-claim-secret';
import { testDb } from '../../e2e/setup/test-database';
import { createOwner } from '../listing-publication/publication-routes.helpers';

const app = initApp();
const claimPartnerByLinkOriginal = claimPartnerByLink;

describe('public Partner claim signup', () => {
    const users: string[] = [];
    const partners: string[] = [];
    const emails: string[] = [];
    beforeAll(async () => testDb.setup());
    afterAll(async () => {
        for (const partnerId of partners.splice(0))
            await getDb().execute(sql`DELETE FROM partners WHERE id = ${partnerId}::uuid`);
        for (const userId of users.splice(0)) {
            await getDb().execute(sql`DELETE FROM user_role_audit WHERE user_id = ${userId}::uuid`);
            await getDb().execute(sql`DELETE FROM user_role WHERE user_id = ${userId}::uuid`);
            await getDb().execute(sql`DELETE FROM account WHERE user_id = ${userId}::uuid`);
            await getDb().execute(sql`DELETE FROM users WHERE id = ${userId}::uuid`);
        }
        for (const email of emails.splice(0))
            await getDb().execute(
                sql`DELETE FROM email_outbox WHERE lower(recipient_email) = lower(${email})`
            );
        await testDb.teardown();
    });

    it('preserves anonymous suppression history when the second claim transaction fails', async () => {
        const creator = await createOwner();
        users.push(creator.id);
        const email = `claim-rollback-${randomUUID()}@example.test`;
        const guestId = randomUUID();
        const inserted = await getDb().execute(sql`
            INSERT INTO partners (slug, name, type, lifecycle_state, created_by_id, updated_by_id)
            VALUES (${`claim-rollback-${randomUUID()}`}, 'Claim rollback', 'business', 'ACTIVE', ${creator.id}::uuid, ${creator.id}::uuid)
            RETURNING id`);
        const partnerId = String(inserted.rows[0]?.id);
        partners.push(partnerId);
        const issued = await issuePartnerClaimSecret({ partnerId, email });
        await getDb().execute(
            sql`INSERT INTO newsletter_subscribers (id, email, status, unsubscribed_at) VALUES (${guestId}, ${email}, 'unsubscribed', now())`
        );
        const claim = vi
            .spyOn(partnerClaim, 'claimPartnerByLink')
            .mockImplementationOnce(async (input) => {
                // Invalidate the original link after account creation but before the real claim.
                await issuePartnerClaimSecret({ partnerId, email });
                return claimPartnerByLinkOriginal(input);
            });
        try {
            const response = await app.request('/api/v1/public/partner-claims/signup', {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
                body: JSON.stringify({
                    partnerId,
                    secret: issued?.secret,
                    password: 'StrongPass123!'
                })
            });
            expect(claim).toHaveBeenCalledOnce();
            expect(response.status, await response.text()).toBe(404);
            expect(
                (await getDb().execute(sql`SELECT id FROM users WHERE email = ${email}`)).rows
            ).toEqual([]);
            expect(
                (
                    await getDb().execute(
                        sql`SELECT user_id, status FROM newsletter_subscribers WHERE id = ${guestId}`
                    )
                ).rows
            ).toEqual([{ user_id: null, status: 'unsubscribed' }]);
        } finally {
            claim.mockRestore();
            await getDb().execute(sql`DELETE FROM newsletter_subscribers WHERE id = ${guestId}`);
        }
    });

    it('looks up a claim mailbox only with a valid token and signs up a verified owner without verification mail', async () => {
        const creator = await createOwner();
        users.push(creator.id);
        const email = `hos2299-${randomUUID()}@example.test`;
        emails.push(email);
        const inserted = await getDb().execute(sql`
            INSERT INTO partners (slug, name, type, lifecycle_state, created_by_id, updated_by_id)
            VALUES (${`hos2299-${randomUUID()}`}, 'HOS-2299 claim', 'business', 'ACTIVE', ${creator.id}::uuid, ${creator.id}::uuid)
            RETURNING id`);
        const partnerId = String(inserted.rows[0]?.id);
        partners.push(partnerId);
        const issued = await issuePartnerClaimSecret({ partnerId, email });
        expect(issued).not.toBeNull();
        const secret = issued?.secret as string;
        const lookup = await app.request('/api/v1/public/partner-claims/lookup', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
            body: JSON.stringify({ partnerId, secret })
        });
        expect(lookup.status, await lookup.clone().text()).toBe(200);
        expect(await lookup.json()).toMatchObject({ data: { email, accountExists: false } });
        const invalid = await app.request('/api/v1/public/partner-claims/lookup', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
            body: JSON.stringify({ partnerId, secret: `${secret}x` })
        });
        expect(invalid.status).toBe(404);
        const invalidSignup = await app.request('/api/v1/public/partner-claims/signup', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
            body: JSON.stringify({ partnerId, secret: `${secret}x`, password: 'StrongPass123!' })
        });
        expect(invalidSignup.status).toBe(404);
        expect(
            (await getDb().execute(sql`SELECT id FROM users WHERE lower(email) = lower(${email})`))
                .rows
        ).toHaveLength(0);

        const signupBody = JSON.stringify({ partnerId, secret, password: 'StrongPass123!' });
        const concurrent = await Promise.all(
            [1, 2].map(() =>
                app.request('/api/v1/public/partner-claims/signup', {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
                    body: signupBody
                })
            )
        );
        const outcomes = await Promise.all(
            concurrent.map(async (response) => ({
                status: response.status,
                body: await response.json()
            }))
        );
        // HOS-3165: exactly one signup wins. The loser's answer depends on when its
        // preflight runs: before the winner's claim commits it reaches account
        // creation or the account check (409 PARTNER_CLAIM_ACCOUNT_EXISTS); after the
        // commit the link is already used and answers the opaque 404 (the replay
        // contract asserted below). Both are correct, so the race is not pinned to one.
        const winners = outcomes.filter((outcome) => outcome.status === 200);
        const losers = outcomes.filter((outcome) => outcome.status !== 200);
        expect(winners).toHaveLength(1);
        expect(losers).toHaveLength(1);
        const loser = losers[0];
        if (loser?.status === 404) {
            expect(loser.body).toEqual(
                expect.objectContaining({
                    error: expect.objectContaining({ code: 'NOT_FOUND' })
                })
            );
        } else {
            expect(loser?.status).toBe(409);
            expect(loser?.body).toEqual(
                expect.objectContaining({
                    error: expect.objectContaining({ reason: 'PARTNER_CLAIM_ACCOUNT_EXISTS' })
                })
            );
        }
        const created = await getDb().execute(sql`
            SELECT u.id, u.email_verified, p.owner_user_id,
                   array_agg(ur.role::text ORDER BY ur.role::text) AS roles
            FROM users u JOIN partners p ON p.owner_user_id = u.id
            LEFT JOIN user_role ur ON ur.user_id = u.id
            WHERE lower(u.email) = lower(${email})
            GROUP BY u.id, u.email_verified, p.owner_user_id`);
        expect(created.rows).toHaveLength(1);
        expect(created.rows[0]).toMatchObject({
            email_verified: true,
            roles: ['PARTNER_OWNER', 'USER']
        });
        const newUserId = String(created.rows[0]?.id);
        expect(created.rows[0]?.owner_user_id).toBe(newUserId);
        users.push(newUserId);
        expect(
            (
                await getDb().execute(
                    sql`SELECT provider_id FROM account WHERE user_id = ${newUserId}::uuid`
                )
            ).rows
        ).toContainEqual({ provider_id: 'credential' });
        expect(
            (
                await getDb().execute(
                    sql`SELECT id FROM email_outbox WHERE lower(recipient_email) = lower(${email}) AND template ILIKE '%verif%'`
                )
            ).rows
        ).toHaveLength(0);
        const event = await getDb().execute(
            sql`SELECT event_type, reason, changes FROM domain_event WHERE entity_id = ${partnerId} AND event_type = 'partner.claimed'`
        );
        expect(event.rows).toHaveLength(1);
        expect(event.rows[0]?.reason).toBe('claim_link');
        expect(event.rows[0]?.changes).toContainEqual({
            field: 'owner_user_id',
            old: null,
            new: newUserId
        });
        const secondPartner = await getDb().execute(sql`
            INSERT INTO partners (slug, name, type, lifecycle_state, created_by_id, updated_by_id)
            VALUES (${`hos2299-${randomUUID()}`}, 'HOS-2299 lookup fixture', 'business', 'ACTIVE', ${creator.id}::uuid, ${creator.id}::uuid)
            RETURNING id`);
        const secondPartnerId = String(secondPartner.rows[0]?.id);
        partners.push(secondPartnerId);
        const secondIssued = await issuePartnerClaimSecret({ partnerId: secondPartnerId, email });
        const existingAccountLookup = await app.request('/api/v1/public/partner-claims/lookup', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
            body: JSON.stringify({ partnerId: secondPartnerId, secret: secondIssued?.secret })
        });
        expect(existingAccountLookup.status).toBe(200);
        expect(await existingAccountLookup.json()).toMatchObject({
            data: { email, accountExists: true }
        });
        const existingAccountSignup = await app.request('/api/v1/public/partner-claims/signup', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
            body: JSON.stringify({
                partnerId: secondPartnerId,
                secret: secondIssued?.secret,
                password: 'AnotherStrong123!'
            })
        });
        expect(existingAccountSignup.status).toBe(409);
        expect(await existingAccountSignup.json()).toMatchObject({
            error: { reason: 'PARTNER_CLAIM_ACCOUNT_EXISTS' }
        });
        const replay = await app.request('/api/v1/public/partner-claims/signup', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
            body: JSON.stringify({ partnerId, secret, password: 'StrongPass123!' })
        });
        expect(replay.status).toBe(404);
        const extraEmail = await app.request('/api/v1/public/partner-claims/signup', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
            body: JSON.stringify({
                partnerId,
                secret,
                password: 'StrongPass123!',
                email: 'attacker@example.test'
            })
        });
        expect(extraEmail.status).toBe(400);
    });

    it('returns account conflict when a concurrent signup reaches preflight during the claim commit', async () => {
        const creator = await createOwner();
        users.push(creator.id);
        const email = `claim-race-${randomUUID()}@example.test`;
        const inserted = await getDb().execute(sql`
            INSERT INTO partners (slug, name, type, lifecycle_state, created_by_id, updated_by_id)
            VALUES (${`claim-race-${randomUUID()}`}, 'Claim race', 'business', 'ACTIVE', ${creator.id}::uuid, ${creator.id}::uuid)
            RETURNING id`);
        const partnerId = String(inserted.rows[0]?.id);
        partners.push(partnerId);
        const issued = await issuePartnerClaimSecret({ partnerId, email });
        const signup = async () =>
            app.request('/api/v1/public/partner-claims/signup', {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
                body: JSON.stringify({
                    partnerId,
                    secret: issued?.secret,
                    password: 'StrongPass123!'
                })
            });
        let signalOwnerWritten!: () => void;
        const ownerWritten = new Promise<void>((resolve) => {
            signalOwnerWritten = resolve;
        });
        let releaseClaim!: () => void;
        const claimGate = new Promise<void>((resolve) => {
            releaseClaim = resolve;
        });
        const setOwner = partnerApplicationModel.setPartnerOwnerIfUnclaimed;
        const ownerWrite = vi
            .spyOn(partnerApplicationModel, 'setPartnerOwnerIfUnclaimed')
            .mockImplementationOnce(async (input) => {
                const written = await setOwner(input);
                users.push(input.userId);
                signalOwnerWritten();
                await claimGate;
                return written;
            });

        const winner = signup();
        let loser: Promise<Response> | undefined;
        let loserFinished = false;
        try {
            await Promise.race([
                ownerWritten,
                winner.then(({ status }) => {
                    throw new Error(`First signup responded ${status} before writing ownership`);
                })
            ]);
            expect(
                (
                    await getDb().execute(
                        sql`SELECT id FROM newsletter_subscribers WHERE email = ${email}`
                    )
                ).rows
            ).toHaveLength(0);
            loser = signup().finally(() => {
                loserFinished = true;
            });
            await vi.waitFor(async () => {
                if (loserFinished) return;
                const blocked = await getDb().execute(sql`
                    SELECT 1 FROM pg_stat_activity
                    WHERE datname = current_database() AND wait_event_type = 'Lock'
                      AND query LIKE '%SELECT p.id AS partner_id%'`);
                expect(blocked.rows).toHaveLength(1);
            });
        } finally {
            releaseClaim();
            await Promise.allSettled([winner, loser]);
            ownerWrite.mockRestore();
        }

        expect((await winner).status).toBe(200);
        const response = await loser;
        expect(response?.status, await response?.clone().text()).toBe(409);
        expect(await response?.json()).toMatchObject({
            error: { reason: 'PARTNER_CLAIM_ACCOUNT_EXISTS' }
        });
        expect(
            (
                await getDb().execute(
                    sql`SELECT status FROM newsletter_subscribers WHERE email = ${email}`
                )
            ).rows
        ).toEqual([{ status: 'active' }]);
        expect((await signup()).status).toBe(404);
    });

    it('returns account conflict when both signups pass the account lookup before either insert', async () => {
        const creator = await createOwner();
        users.push(creator.id);
        const email = `claim-insert-${randomUUID()}@example.test`;
        const inserted = await getDb().execute(sql`
            INSERT INTO partners (slug, name, type, lifecycle_state, created_by_id, updated_by_id)
            VALUES (${`claim-insert-${randomUUID()}`}, 'Claim insert race', 'business', 'ACTIVE', ${creator.id}::uuid, ${creator.id}::uuid)
            RETURNING id`);
        const partnerId = String(inserted.rows[0]?.id);
        partners.push(partnerId);
        const issued = await issuePartnerClaimSecret({ partnerId, email });
        const signup = async () =>
            app.request('/api/v1/public/partner-claims/signup', {
                method: 'POST',
                headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
                body: JSON.stringify({
                    partnerId,
                    secret: issued?.secret,
                    password: 'StrongPass123!'
                })
            });
        const signups: Promise<Response>[] = [];
        try {
            await getDb().transaction(async (tx) => {
                // Allow both existence reads through, but hold their writes at PostgreSQL.
                await tx.execute(sql`LOCK TABLE users IN SHARE MODE`);
                signups.push(signup(), signup());
                await vi.waitFor(
                    async () => {
                        const blocked = await getDb().execute(sql`
                            SELECT 1 FROM pg_stat_activity
                            WHERE datname = current_database() AND wait_event_type = 'Lock'
                              AND query ILIKE 'insert into "users"%'`);
                        expect(blocked.rows).toHaveLength(2);
                    },
                    { timeout: 5000 }
                );
            });
        } finally {
            await Promise.allSettled(signups);
            const accounts = await getDb().execute(
                sql`SELECT id FROM users WHERE email = ${email}`
            );
            users.push(...accounts.rows.map((row) => String(row.id)));
        }

        const responses = await Promise.all(signups);
        expect(responses.map(({ status }) => status).sort()).toEqual([200, 409]);
        const conflict = responses.find(({ status }) => status === 409);
        expect(await conflict?.json()).toMatchObject({
            error: { reason: 'PARTNER_CLAIM_ACCOUNT_EXISTS' }
        });
    });

    it('keeps the HOS-2222 mismatch response when a valid claim link has no claim email', async () => {
        const owner = await createOwner();
        users.push(owner.id);
        const inserted = await getDb().execute(sql`
            INSERT INTO partners (slug, name, type, lifecycle_state, created_by_id, updated_by_id)
            VALUES (${`hos2299-${randomUUID()}`}, 'HOS-2299 missing claim email', 'business', 'ACTIVE', ${owner.id}::uuid, ${owner.id}::uuid)
            RETURNING id`);
        const partnerId = String(inserted.rows[0]?.id);
        partners.push(partnerId);
        const issued = await issuePartnerClaimSecret({
            partnerId,
            email: `hos2299-${randomUUID()}@example.test`
        });
        await getDb().execute(
            sql`UPDATE partners SET claim_email = NULL WHERE id = ${partnerId}::uuid`
        );

        await expect(
            claimPartnerByLink({
                actorUserId: owner.id,
                currentSessionId: null,
                partnerId,
                secret: issued?.secret as string
            })
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            reason: 'PARTNER_CLAIM_EMAIL_MISMATCH'
        });
    });

    it('treats a link for an already claimed Partner as unavailable without creating an account', async () => {
        const owner = await createOwner();
        users.push(owner.id);
        const email = `hos2299-${randomUUID()}@example.test`;
        const inserted = await getDb().execute(sql`
            INSERT INTO partners (slug, name, type, lifecycle_state, created_by_id, updated_by_id)
            VALUES (${`hos2299-${randomUUID()}`}, 'HOS-2299 consumed claim', 'business', 'ACTIVE', ${owner.id}::uuid, ${owner.id}::uuid)
            RETURNING id`);
        const partnerId = String(inserted.rows[0]?.id);
        partners.push(partnerId);
        const issued = await issuePartnerClaimSecret({ partnerId, email });
        await getDb().execute(
            sql`UPDATE partners SET owner_user_id = ${owner.id}::uuid WHERE id = ${partnerId}::uuid`
        );

        const request = { partnerId, secret: issued?.secret };
        const lookup = await app.request('/api/v1/public/partner-claims/lookup', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
            body: JSON.stringify(request)
        });
        const signup = await app.request('/api/v1/public/partner-claims/signup', {
            method: 'POST',
            headers: { 'content-type': 'application/json', 'user-agent': 'vitest' },
            body: JSON.stringify({ ...request, password: 'StrongPass123!' })
        });
        expect([lookup.status, signup.status]).toEqual([404, 404]);
        expect(
            (await getDb().execute(sql`SELECT id FROM users WHERE lower(email) = lower(${email})`))
                .rows
        ).toHaveLength(0);
    });
});
