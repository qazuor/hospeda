/**
 * Unit tests for `decideAuthedGuard`.
 *
 * The guard's decision logic is a pure function — this suite covers all the
 * branches without spinning up TanStack Router or mocking `redirect()`.
 *
 * HOS-2766: the admin has its own login (`/auth/signin`) and its own
 * access-denied page (`/auth/forbidden`). No decision points at the web app
 * any more: the guard returns relative, in-admin targets only.
 */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { AuthState } from '@/lib/auth-session';
import { decideAuthedGuard } from '../../src/lib/authed-guard';

const DEFAULT_PATH = '/pendientes';

const baseAuthState = (overrides: Partial<AuthState>): AuthState => ({
    userId: 'user-123',
    isAuthenticated: true,
    roles: ['USER'],
    permissions: [],
    passwordChangeRequired: false,
    displayName: 'Lola Test',
    email: 'lola@example.com',
    avatar: null,
    emailVerified: true,
    languageWeb: null,
    ...overrides
});

const unauthenticated = (): AuthState =>
    baseAuthState({ isAuthenticated: false, userId: null, roles: [] });

describe('decideAuthedGuard — no session (HOS-2766 D-1)', () => {
    it('redirects to the admin signin carrying the requested path', () => {
        // Arrange / Act
        const decision = decideAuthedGuard({
            authState: unauthenticated(),
            pathname: '/catalogo/alojamientos'
        });

        // Assert
        expect(decision).toEqual({
            kind: 'redirect-signin',
            to: '/auth/signin',
            search: { redirect: '/catalogo/alojamientos' }
        });
    });

    it('preserves a deep admin path verbatim and relative', () => {
        const decision = decideAuthedGuard({
            authState: unauthenticated(),
            pathname: '/catalogo/alojamientos/abc-123/edit'
        });

        expect(decision.kind).toBe('redirect-signin');
        if (decision.kind !== 'redirect-signin') return;
        expect(decision.search.redirect).toBe('/catalogo/alojamientos/abc-123/edit');
        expect(decision.search.redirect.startsWith('/')).toBe(true);
    });

    it('never builds a web URL (no origin, no callbackUrl, no locale segment)', () => {
        const decision = decideAuthedGuard({ authState: unauthenticated(), pathname: '/admin' });

        const serialized = JSON.stringify(decision);
        expect(serialized).not.toContain('http');
        expect(serialized).not.toContain('callbackUrl');
        expect(serialized).not.toContain('acceso-denegado');
        expect(decision).not.toHaveProperty('href');
    });

    it('checks the session before panel access (a guest is never sent to forbidden)', () => {
        const decision = decideAuthedGuard({
            authState: baseAuthState({ isAuthenticated: false, userId: null, permissions: [] }),
            pathname: DEFAULT_PATH
        });

        expect(decision.kind).toBe('redirect-signin');
    });
});

describe('decideAuthedGuard — session that could not be read (HOS-4465)', () => {
    it('neither redirects nor lets the request through', () => {
        const decision = decideAuthedGuard({
            authState: { ...unauthenticated(), isUnreadable: true },
            pathname: '/catalogo/alojamientos'
        });

        expect(decision).toEqual({ kind: 'session-unreadable' });
    });

    it('stays closed even if the state also carries a session and the permission', () => {
        const decision = decideAuthedGuard({
            authState: baseAuthState({
                permissions: [PermissionEnum.ACCESS_PANEL_ADMIN],
                isUnreadable: true
            }),
            pathname: DEFAULT_PATH
        });

        expect(decision).toEqual({ kind: 'session-unreadable' });
    });
});

describe('decideAuthedGuard — no ACCESS_PANEL_ADMIN (HOS-2766 D-8)', () => {
    // HOS-609 kept: every non-panel-access role produces the SAME decision,
    // whatever hats the account wears. HOS-2766 only moved the destination
    // from the web's `/acceso-denegado/` to the admin's own `/auth/forbidden`.
    const shapes: ReadonlyArray<{ readonly name: string; readonly roles: readonly string[] }> = [
        { name: 'a tourist (USER only)', roles: ['USER'] },
        { name: 'a HOST', roles: ['HOST'] },
        { name: 'USER + HOST', roles: ['USER', 'HOST'] },
        { name: 'USER + a staff hat', roles: ['USER', 'EDITOR'] },
        { name: 'ADMIN without the permission', roles: ['ADMIN'] },
        { name: 'no roles at all', roles: [] }
    ];

    for (const shape of shapes) {
        it(`sends ${shape.name} to the admin forbidden page`, () => {
            const decision = decideAuthedGuard({
                authState: baseAuthState({ roles: [...shape.roles], permissions: [] }),
                pathname: '/billing/plans'
            });

            expect(decision).toEqual({ kind: 'redirect-forbidden' });
        });
    }

    it('wins over a pending password change', () => {
        const decision = decideAuthedGuard({
            authState: baseAuthState({ permissions: [], passwordChangeRequired: true }),
            pathname: DEFAULT_PATH
        });

        expect(decision).toEqual({ kind: 'redirect-forbidden' });
    });
});

describe('decideAuthedGuard — panel access granted', () => {
    it('redirects to change-password when a password change is required', () => {
        const decision = decideAuthedGuard({
            authState: baseAuthState({
                roles: ['ADMIN'],
                permissions: [PermissionEnum.ACCESS_PANEL_ADMIN],
                passwordChangeRequired: true
            }),
            pathname: DEFAULT_PATH
        });

        expect(decision).toEqual({ kind: 'redirect-change-password' });
    });

    it('allows the request through', () => {
        const authState = baseAuthState({
            roles: ['ADMIN'],
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN]
        });

        const decision = decideAuthedGuard({ authState, pathname: DEFAULT_PATH });

        expect(decision).toEqual({ kind: 'allow', authState });
    });
});
