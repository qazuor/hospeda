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
    const submittedFields = {
        slug: `submitted-${randomUUID()}`,
        settings: { fixtureMarker: 'submitted' },
        visibility: 'PRIVATE',
        lifecycleState: 'ARCHIVED',
        mustChangePassword: false
    } as const;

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

    function createSignupFixture() {
        return {
            email: `internal-fields-${randomUUID()}@example.test`,
            password: `Aa1!${randomUUID()}`
        };
    }

    function requestSignup({ body }: { readonly body: Readonly<Record<string, unknown>> }) {
        return app.request('/api/auth/sign-up/email', {
            method: 'POST',
            headers,
            body: JSON.stringify({
                name: 'Account Fixture',
                newsletterOptIn: false,
                ...body
            })
        });
    }

    async function register() {
        const credentials = createSignupFixture();
        const signup = await requestSignup({ body: credentials });
        expect(signup.status).toBe(200);
        await forceVerifyEmail({ email: credentials.email });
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
                settings: users.settings,
                visibility: users.visibility,
                lifecycleState: users.lifecycleState,
                mustChangePassword: users.mustChangePassword
            })
            .from(users)
            .where(eq(users.email, email));
        return { account };
    }

    async function requirePasswordChange({ email }: { readonly email: string }) {
        await getDb().update(users).set({ mustChangePassword: true }).where(eq(users.email, email));
    }

    const updateCases = [
        'slug',
        'settings',
        'visibility',
        'lifecycleState',
        'mustChangePassword'
    ] as const;

    it.each(updateCases)('keeps %s unchanged when submitted by itself', async (field) => {
        const credentials = await register();
        await requirePasswordChange(credentials);
        const session = await signIn(credentials);
        const { account: before } = await readAccount(credentials);
        const value = submittedFields[field];
        expect(before).toBeDefined();
        expect(before?.[field]).not.toEqual(value);

        const response = await app.request('/api/auth/update-user', {
            ...session,
            method: 'POST',
            body: JSON.stringify({ [field]: value })
        });

        const { account: after } = await readAccount(credentials);
        expect(after).toBeDefined();
        expect(after?.[field]).toEqual(before?.[field]);
        expect(response.status).toBe(400);
    });

    it('preserves a required password change when saving an allowed name change', async () => {
        const credentials = await register();
        await requirePasswordChange(credentials);
        const session = await signIn(credentials);
        const name = 'Updated With Password Flag';

        const response = await app.request('/api/auth/update-user', {
            ...session,
            method: 'POST',
            body: JSON.stringify({ name, mustChangePassword: false })
        });

        expect(response.status).toBe(200);
        expect((await readAccount(credentials)).account).toMatchObject({
            name,
            mustChangePassword: true
        });
    });

    it.each([
        { scenario: 'all five fields', fields: { ...submittedFields, mustChangePassword: true } },
        { scenario: 'only the password flag', fields: { mustChangePassword: true } }
    ])('rejects a signup that submits $scenario and creates no account', async ({ fields }) => {
        const credentials = createSignupFixture();
        const response = await requestSignup({ body: { ...credentials, ...fields } });
        const { account } = await readAccount(credentials);

        // Same body as register() plus the fields, so the rejection comes from them.
        expect(response.status).toBe(400);
        expect(account).toBeUndefined();
    });

    it('sets signup defaults, exposes the password flag in the session and clears it after a password change', async () => {
        const credentials = await register();
        const { email, password: currentPassword } = credentials;
        const { account } = await readAccount({ email });
        expect(account).toMatchObject({ visibility: 'PUBLIC', lifecycleState: 'ACTIVE' });
        expect(account?.slug).toMatch(/\S/);

        // Model an account for which the server has mandated a password change.
        await requirePasswordChange({ email });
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
