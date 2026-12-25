import { randomUUID } from 'node:crypto';
import { eq, getDb, newsletterSubscribers, users } from '@repo/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { forceVerifyEmail } from '../../e2e/helpers/auth-helpers';
import { testDb } from '../../e2e/setup/test-database';

const sendWelcome = vi.hoisted(() => vi.fn());
vi.mock('../../../src/lib/newsletter-dispatcher', () => ({
    createNewsletterNotificationDispatcher: () => ({ sendWelcome, sendVerification: vi.fn() })
}));

describe('profile completion newsletter choice', () => {
    let app: ReturnType<typeof initApp>;
    const headers = {
        'content-type': 'application/json',
        'user-agent': 'vitest',
        origin: 'http://localhost:4321'
    };

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_DISABLE_AUTH', 'false');
        vi.stubEnv('HOSPEDA_NEWSLETTER_HMAC_SECRET', 'test-fixture-not-a-real-secret-000000');
        validateApiEnv();
        await testDb.setup();
        app = initApp();
    });

    afterAll(async () => {
        await testDb.teardown();
        vi.unstubAllEnvs();
        validateApiEnv();
    });

    async function signUpRefusingNewsletter({
        pendingGuest = false
    }: {
        readonly pendingGuest?: boolean;
    } = {}) {
        const email = `profile-consent-${randomUUID()}@example.test`;
        const credentials = { email, password: 'FixturePassword123!' };
        if (pendingGuest) {
            await getDb()
                .insert(newsletterSubscribers)
                .values({ email, status: 'pending_verification' });
        }
        const signup = await app.request('/api/auth/sign-up/email', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                ...credentials,
                name: 'Profile Fixture',
                newsletterOptIn: false
            })
        });
        expect(signup.status).toBe(200);
        await forceVerifyEmail({ email });
        const signIn = await app.request('/api/auth/sign-in/email', {
            method: 'POST',
            headers,
            body: JSON.stringify(credentials)
        });
        expect(signIn.status).toBe(200);
        const cookie = signIn.headers.get('set-cookie')?.split(';')[0];
        if (!cookie) throw new Error('Missing session cookie');
        return { email, requestHeaders: { ...headers, cookie } };
    }

    async function readSubscription({ email }: { readonly email: string }) {
        return getDb()
            .select({ status: newsletterSubscribers.status, userId: newsletterSubscribers.userId })
            .from(newsletterSubscribers)
            .where(eq(newsletterSubscribers.email, email));
    }

    it.each([
        'pending guest',
        'missing audit row'
    ])('preserves a signup refusal through profile completion (%s)', async (history) => {
        const pendingGuest = history === 'pending guest';
        const { email, requestHeaders } = await signUpRefusingNewsletter({ pendingGuest });
        if (!pendingGuest) {
            // Preserve the signup snapshot but simulate loss of its best-effort audit row.
            await getDb()
                .delete(newsletterSubscribers)
                .where(eq(newsletterSubscribers.email, email));
        }
        const before = pendingGuest ? [{ status: 'pending_verification', userId: null }] : [];

        const status = await app.request('/api/v1/protected/profile/status', {
            headers: requestHeaders
        });
        expect(status.status).toBe(200);
        expect(await status.json()).toMatchObject({ data: { canChooseNewsletter: false } });
        for (const choice of [{}, { newsletterOptIn: true }]) {
            const response = await app.request('/api/v1/protected/profile/complete', {
                method: 'POST',
                headers: requestHeaders,
                body: JSON.stringify({
                    firstName: 'Profile',
                    lastName: 'Fixture',
                    acceptedTerms: true,
                    ...choice
                })
            });
            expect(response.status).toBe(201);
            expect(await readSubscription({ email })).toEqual(before);
        }
        expect(sendWelcome).not.toHaveBeenCalled();
    });

    it('allows a first newsletter choice and writes an active subscriber for a checked profile', async () => {
        const { email, requestHeaders } = await signUpRefusingNewsletter();
        // Model a legacy account, predating the signup choice and its audit row.
        const [account] = await getDb()
            .update(users)
            .set({ newsletterSignupConsent: null })
            .where(eq(users.email, email))
            .returning({ id: users.id });
        await getDb().delete(newsletterSubscribers).where(eq(newsletterSubscribers.email, email));
        sendWelcome.mockClear();

        const status = await app.request('/api/v1/protected/profile/status', {
            headers: requestHeaders
        });
        expect(status.status).toBe(200);
        expect(await status.json()).toMatchObject({
            data: { canChooseNewsletter: true, termsAccepted: false }
        });
        const response = await app.request('/api/v1/protected/profile/complete', {
            method: 'POST',
            headers: requestHeaders,
            body: JSON.stringify({
                firstName: 'Profile',
                lastName: 'Fixture',
                acceptedTerms: true,
                newsletterOptIn: true
            })
        });

        expect(response.status).toBe(201);
        expect(await readSubscription({ email })).toEqual([
            { status: 'active', userId: account?.id }
        ]);
        expect(sendWelcome).toHaveBeenCalledOnce();
    });
});
