/**
 * @file auth-base-options.test.ts
 * @description Unit tests for the Better Auth options shared by every surface
 * (HOS-2766 T-006). The web values must equal what `auth.ts` used to inline.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const adapter = vi.hoisted(() => ({ drizzleAdapter: vi.fn(() => ({ id: 'adapter' })) }));

vi.mock('better-auth/adapters/drizzle', () => adapter);
vi.mock('@repo/db', () => ({
    getDb: () => ({}),
    users: { t: 'users' },
    sessions: { t: 'sessions' },
    accounts: { t: 'accounts' },
    verifications: { t: 'verifications' },
    eq: vi.fn(),
    asc: vi.fn(),
    userRole: {},
    conversations: {},
    and: vi.fn(),
    isNull: vi.fn()
}));

import { buildBaseAuthOptions } from '../../src/lib/auth-base-options';
import { WEB_SESSION_POLICY } from '../../src/lib/auth-session-policy';
import { userCreateAfter, userCreateBefore } from '../../src/lib/auth-user-hooks';

const webInput = {
    surface: 'web',
    secret: 'a-secret-with-at-least-thirty-two-chars',
    basePath: '/api/auth',
    cookiePrefix: 'better-auth',
    accountLifecycle: true,
    sessionPolicy: WEB_SESSION_POLICY
} as const;

describe('buildBaseAuthOptions', () => {
    beforeEach(() => {
        adapter.drizzleAdapter.mockClear();
    });

    it('passes secret and basePath through', () => {
        // Arrange / Act
        const options = buildBaseAuthOptions(webInput);

        // Assert
        expect(options.secret).toBe(webInput.secret);
        expect(options.basePath).toBe('/api/auth');
    });

    it.each([
        'slug',
        'settings',
        'visibility',
        'lifecycleState',
        'mustChangePassword'
    ] as const)('keeps %s server-managed and available on session reads', (field) => {
        const { user } = buildBaseAuthOptions(webInput);
        expect(user.additionalFields[field]).toMatchObject({ input: false });
        expect(user.additionalFields[field]).not.toMatchObject({ returned: false });
    });

    it('keeps the web session shape: authMethod field, 7 days, 1 day refresh, 5 min cache', () => {
        // Arrange / Act
        const { session } = buildBaseAuthOptions(webInput);

        // Assert
        expect(session.additionalFields.authMethod).toEqual({
            type: 'string',
            required: false,
            input: false
        });
        // HOS-2766 T-023: clients can never send it; the hook writes the real value.
        expect(session.additionalFields.surface).toEqual({
            type: 'string',
            required: false,
            input: false,
            defaultValue: 'web'
        });
        expect(session.expiresIn).toBe(60 * 60 * 24 * 7);
        expect(session.updateAge).toBe(60 * 60 * 24);
        expect(session.cookieCache).toEqual({ enabled: true, maxAge: 300 });
    });

    it('takes the cookie prefix from the input and keeps the cross-subdomain settings', () => {
        // Arrange / Act
        const { advanced } = buildBaseAuthOptions({ ...webInput, cookiePrefix: 'hospeda-admin' });

        // Assert
        expect(advanced.cookiePrefix).toBe('hospeda-admin');
        expect(advanced.crossSubDomainCookies.enabled).toBe(true);
        expect(advanced.disableCSRFCheck).toBe(false);
        expect(advanced.disableOriginCheck).toBe(false);
    });

    it('installs the shared session and user hooks', () => {
        // Arrange / Act
        const { databaseHooks } = buildBaseAuthOptions(webInput);

        // Assert
        expect(typeof databaseHooks.session.create.before).toBe('function');
        expect(typeof databaseHooks.session.create.after).toBe('function');
        expect(databaseHooks.user.create.before).toBe(userCreateBefore);
        expect(databaseHooks.user.create.after).toBe(userCreateAfter);
    });

    it('adds the reset-password handlers only when accountLifecycle is on', () => {
        // Arrange / Act
        const withLifecycle = buildBaseAuthOptions(webInput).emailAndPassword;
        const without = buildBaseAuthOptions({
            ...webInput,
            accountLifecycle: false
        }).emailAndPassword;

        // Assert
        expect(typeof withLifecycle.sendResetPassword).toBe('function');
        expect(typeof withLifecycle.onPasswordReset).toBe('function');
        expect(withLifecycle.revokeSessionsOnPasswordReset).toBe(true);
        expect(without.revokeSessionsOnPasswordReset).toBeUndefined();
        expect('sendResetPassword' in without).toBe(false);
        expect('onPasswordReset' in without).toBe(false);
        expect(without.enabled).toBe(true);
        expect(without.requireEmailVerification).toBe(true);
    });

    it('hashes and verifies passwords with bcrypt', async () => {
        // Arrange
        const { password } = buildBaseAuthOptions(webInput).emailAndPassword;

        // Act
        const hashed = await password.hash('Sup3r-secret');

        // Assert
        expect(hashed).not.toBe('Sup3r-secret');
        expect(await password.verify({ hash: hashed, password: 'Sup3r-secret' })).toBe(true);
        expect(await password.verify({ hash: hashed, password: 'nope' })).toBe(false);
    });

    it('trusts the Expo deep-link scheme', () => {
        // Arrange / Act
        const { trustedOrigins } = buildBaseAuthOptions(webInput);

        // Assert
        expect(trustedOrigins).toContain('hospeda://');
    });

    it('uses an explicit trustedOrigins list verbatim instead of the default one', () => {
        // Arrange / Act
        const { trustedOrigins } = buildBaseAuthOptions({
            ...webInput,
            trustedOrigins: ['https://admin.example.test']
        });

        // Assert
        expect(trustedOrigins).toEqual(['https://admin.example.test']);
    });

    it('registers the four core tables and merges any extra adapter schema after them', () => {
        // Arrange / Act
        buildBaseAuthOptions({ ...webInput, extraAdapterSchema: { jwks: { t: 'jwks' } } });

        // Assert
        const firstCall = adapter.drizzleAdapter.mock.calls[0] as unknown as [
            unknown,
            { provider: string; schema: Record<string, unknown> }
        ];
        expect(firstCall[1].provider).toBe('pg');
        expect(Object.keys(firstCall[1].schema)).toEqual([
            'user',
            'session',
            'account',
            'verification',
            'jwks'
        ]);
    });

    it('has no return-type annotation, so betterAuth() keeps inferring additionalFields (R-5)', () => {
        // Arrange
        const source = readFileSync(join(__dirname, '../../src/lib/auth-base-options.ts'), 'utf8');

        // Act
        const signature = source.match(/export function buildBaseAuthOptions\([^)]*\)([^{]*)\{/);

        // Assert
        expect(signature).not.toBeNull();
        expect(signature?.[1]?.trim()).toBe('');
    });
});
