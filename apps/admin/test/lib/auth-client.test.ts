/**
 * Unit tests for the admin Better Auth client (HOS-2766 T-058).
 *
 * The admin has its own Better Auth instance, mounted at
 * `ADMIN_AUTH_BASE_PATH`. The client must point there (never at the web's
 * `/api/auth`) and must not register `adminClient()`: the admin plugin's
 * endpoints answer 403 on the admin instance and sit outside its allowlist.
 */

import { ADMIN_AUTH_BASE_PATH, WEB_AUTH_BASE_PATH } from '@repo/config';
import { describe, expect, it, vi } from 'vitest';

// Plain array, not `mock.calls`: the shared setup clears mock history before
// every test, and the client is created once at module load.
const capturedOptions = vi.hoisted((): Record<string, unknown>[] => []);
const createAuthClientMock = vi.hoisted(() => (options: Record<string, unknown>) => {
    capturedOptions.push(options);
    return {
        signIn: { email: () => undefined, social: () => undefined },
        signOut: () => undefined,
        useSession: () => undefined,
        $Infer: { Session: {} }
    };
});

// `test/setup.tsx` mocks `better-auth/react` globally and the module may already
// be cached, so re-import it fresh against this file's own spy.
vi.resetModules();
vi.doMock('better-auth/react', () => ({ createAuthClient: createAuthClientMock }));

const authClientModule = await import('../../src/lib/auth-client');

describe('admin auth client', () => {
    const options = capturedOptions[0] ?? {};

    it('is created exactly once, at module load', () => {
        expect(capturedOptions).toHaveLength(1);
    });

    it('targets the admin Better Auth instance, not the web one', () => {
        expect(options.basePath).toBe(ADMIN_AUTH_BASE_PATH);
        expect(options.basePath).not.toBe(WEB_AUTH_BASE_PATH);
    });

    it('registers no client plugin (adminClient is gone)', () => {
        const plugins = (options.plugins ?? []) as readonly unknown[];
        expect(plugins).toHaveLength(0);
    });

    it('uses the API origin as baseURL', () => {
        expect(typeof options.baseURL).toBe('string');
        expect(options.baseURL).toMatch(/^https?:\/\//);
    });

    it('exposes signIn, signOut and useSession, and no signUp (the admin has no sign-up)', () => {
        expect(authClientModule.signIn).toBeDefined();
        expect(authClientModule.signOut).toBeDefined();
        expect(authClientModule.useSession).toBeDefined();
        expect('signUp' in authClientModule).toBe(false);
    });
});
