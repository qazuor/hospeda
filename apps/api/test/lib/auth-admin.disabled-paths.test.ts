/**
 * @file auth-admin.disabled-paths.test.ts
 * @description HOS-2766 T-026/T-028 (AC-3, R-6): the admin Better Auth
 * instance serves only {@link ADMIN_AUTH_ALLOWED_PATHS} over HTTP.
 *
 * Blind spot (documented, not testable here): Better Auth matches
 * `disabledPaths` by exact path equality, so the endpoints with a path
 * parameter ({@link ADMIN_AUTH_PARAMETRISED_PATHS}) cannot be switched off.
 * They are inert on the admin instance (no social providers, no reset mail).
 */

import { describe, expect, it } from 'vitest';
import {
    ADMIN_AUTH_ALLOWED_PATHS,
    ADMIN_AUTH_DISABLED_PATHS,
    ADMIN_AUTH_PARAMETRISED_PATHS
} from '../../src/lib/auth-admin';

describe('admin Better Auth path lists', () => {
    it('allows exactly sign-in, sign-out, get-session, ok and error', () => {
        expect([...ADMIN_AUTH_ALLOWED_PATHS].sort()).toEqual(
            ['/error', '/get-session', '/ok', '/sign-in/email', '/sign-out'].sort()
        );
    });

    it('disables every endpoint the spec names, the per-user session ones included', () => {
        // Arrange
        const required = [
            '/sign-up/email',
            '/request-password-reset',
            '/reset-password',
            '/send-verification-email',
            '/verify-email',
            '/sign-in/social',
            '/update-user',
            '/change-email',
            '/change-password',
            '/set-password',
            '/delete-user',
            '/list-sessions',
            '/revoke-session',
            '/revoke-sessions',
            '/revoke-other-sessions',
            '/update-session',
            '/link-social',
            '/unlink-account',
            '/list-accounts',
            '/refresh-token',
            '/get-access-token',
            '/account-info'
        ];

        // Assert
        for (const path of required) {
            expect(ADMIN_AUTH_DISABLED_PATHS, path).toContain(path);
        }
    });

    it('keeps the three lists disjoint and free of duplicates', () => {
        // Arrange
        const all = [
            ...ADMIN_AUTH_ALLOWED_PATHS,
            ...ADMIN_AUTH_DISABLED_PATHS,
            ...ADMIN_AUTH_PARAMETRISED_PATHS
        ];

        // Assert
        expect(new Set(all).size).toBe(all.length);
    });

    it('declares as parametrised only paths with a parameter, and disables none of them', () => {
        for (const path of ADMIN_AUTH_PARAMETRISED_PATHS) {
            expect(path).toContain('/:');
        }
        for (const path of ADMIN_AUTH_DISABLED_PATHS) {
            expect(path).not.toContain(':');
        }
    });
});
