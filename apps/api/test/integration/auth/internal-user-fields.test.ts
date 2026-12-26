import { randomUUID } from 'node:crypto';
import { eq, getDb, users } from '@repo/db';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { forceVerifyEmail } from '../../e2e/helpers/auth-helpers';
import { testDb } from '../../e2e/setup/test-database';

describe('server-managed account fields', () => {
    let app: ReturnType<typeof initApp>;
    const headers = {
        'content-type': 'application/json',
        'user-agent': 'vitest',
        origin: 'http://localhost:4321'
    };

    beforeAll(async () => {
        vi.stubEnv('HOSPEDA_DISABLE_AUTH', 'false');
        vi.stubEnv('HOSPEDA_EMAIL_API_KEY', undefined);
        validateApiEnv();
        await testDb.setup();
        app = initApp();
    });

    afterAll(async () => {
        await testDb.teardown();
        vi.unstubAllEnvs();
        validateApiEnv();
    });

    async function register() {
        const email = `internal-fields-${randomUUID()}@example.test`;
        const credentials = { email, password: 'FixturePassword123!' };
        const signup = await app.request('/api/auth/sign-up/email', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                ...credentials,
                name: 'Account Fixture',
                newsletterOptIn: false
            })
        });
        expect(signup.status).toBe(200);
        await forceVerifyEmail({ email });
        return credentials;
    }

    async function signIn(credentials: { readonly email: string; readonly password: string }) {
        const response = await app.request('/api/auth/sign-in/email', {
            method: 'POST',
            headers,
            body: JSON.stringify(credentials)
        });
        expect(response.status).toBe(200);
        const cookie = response.headers.get('set-cookie')?.split(';')[0];
        if (!cookie) throw new Error('Missing session cookie');
        return { headers: { ...headers, cookie } };
    }

    async function readAccount({ email }: { readonly email: string }) {
        const [account] = await getDb()
            .select({
                name: users.displayName,
                slug: users.slug,
                visibility: users.visibility,
                lifecycleState: users.lifecycleState,
                mustChangePassword: users.mustChangePassword
            })
            .from(users)
            .where(eq(users.email, email));
        return { account };
    }

    it('sets signup defaults, exposes the password flag in the session and clears it after a password change', async () => {
        const credentials = await register();
        const { email, password: currentPassword } = credentials;
        const { account } = await readAccount({ email });
        expect(account).toMatchObject({ visibility: 'PUBLIC', lifecycleState: 'ACTIVE' });
        expect(account?.slug).toMatch(/\S/);

        // Model an account for which the server has mandated a password change.
        await getDb().update(users).set({ mustChangePassword: true }).where(eq(users.email, email));
        const session = await signIn(credentials);
        const sessionResponse = await app.request('/api/auth/get-session', session);
        expect(sessionResponse.status).toBe(200);
        expect(await sessionResponse.json()).toMatchObject({ user: { mustChangePassword: true } });

        const newPassword = `Aa1!${randomUUID()}`;
        const changed = await app.request('/api/v1/protected/auth/change-password', {
            ...session,
            method: 'POST',
            body: JSON.stringify({ currentPassword, newPassword })
        });
        expect(changed.status).toBe(200);
        expect((await readAccount({ email })).account?.mustChangePassword).toBe(false);
        await signIn({ email, password: newPassword });
    });

    it('persists a new name through the profile update endpoint', async () => {
        const credentials = await register();
        const session = await signIn(credentials);
        const name = 'Updated Fixture';

        const response = await app.request('/api/auth/update-user', {
            ...session,
            method: 'POST',
            body: JSON.stringify({ name })
        });

        expect(response.status).toBe(200);
        expect((await readAccount(credentials)).account?.name).toBe(name);
    });
});
