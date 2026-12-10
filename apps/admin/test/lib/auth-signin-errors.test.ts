/**
 * Unit tests for the admin sign-in error mapper (HOS-2766 T-063, spec §6.11).
 *
 * One test per row of the §6.11 table, plus the shapes the auth client really
 * produces: Better Auth answers with a flat `{ code, message }`, while the
 * API's lockout answers `{ success, error: { code, message, retryAfter } }`,
 * which the client nests under `error`.
 */

import { describe, expect, it } from 'vitest';
import { resolveAdminSignInError } from '../../src/lib/auth-signin-errors';

const KEY = 'admin-pages.auth.signin.errors';

describe('resolveAdminSignInError — the §6.11 table', () => {
    it('401 INVALID_EMAIL_OR_PASSWORD -> invalidCredentials', () => {
        expect(
            resolveAdminSignInError({
                error: { status: 401, code: 'INVALID_EMAIL_OR_PASSWORD', message: 'Invalid' }
            })
        ).toEqual({ key: `${KEY}.invalidCredentials` });
    });

    it('429 ACCOUNT_LOCKED -> accountLocked with the minutes from retryAfter', () => {
        expect(
            resolveAdminSignInError({
                error: {
                    status: 429,
                    error: { code: 'ACCOUNT_LOCKED', message: 'locked', retryAfter: 601 }
                }
            })
        ).toEqual({ key: `${KEY}.accountLocked`, params: { minutes: 11 } });
    });

    it('429 without a code (Better Auth rate limit) -> rateLimited', () => {
        expect(resolveAdminSignInError({ error: { status: 429, message: 'Too many' } })).toEqual({
            key: `${KEY}.rateLimited`
        });
    });

    it('403 BANNED_USER -> banned', () => {
        expect(resolveAdminSignInError({ error: { status: 403, code: 'BANNED_USER' } })).toEqual({
            key: `${KEY}.banned`
        });
    });

    it('403 EMAIL_NOT_VERIFIED -> emailNotVerified', () => {
        expect(
            resolveAdminSignInError({ error: { status: 403, code: 'EMAIL_NOT_VERIFIED' } })
        ).toEqual({ key: `${KEY}.emailNotVerified` });
    });

    it('403 ACCOUNT_DELETED -> invalidCredentials (reveals nothing)', () => {
        expect(
            resolveAdminSignInError({ error: { status: 403, code: 'ACCOUNT_DELETED' } })
        ).toEqual({ key: `${KEY}.invalidCredentials` });
    });

    it('anything else -> generic', () => {
        expect(resolveAdminSignInError({ error: { status: 500, code: 'BOOM' } })).toEqual({
            key: `${KEY}.generic`
        });
        expect(resolveAdminSignInError({ error: { message: 'Failed to fetch' } })).toEqual({
            key: `${KEY}.generic`
        });
    });
});

describe('resolveAdminSignInError — lockout minutes', () => {
    it('accepts a flat code with a flat retryAfter', () => {
        expect(
            resolveAdminSignInError({
                error: { status: 429, code: 'ACCOUNT_LOCKED', retryAfter: 60 }
            })
        ).toEqual({ key: `${KEY}.accountLocked`, params: { minutes: 1 } });
    });

    it('falls back to the minutes written in the API message', () => {
        expect(
            resolveAdminSignInError({
                error: {
                    status: 429,
                    error: {
                        code: 'ACCOUNT_LOCKED',
                        message:
                            'Too many failed login attempts. Please try again in 14 minutes or use password reset.'
                    }
                }
            })
        ).toEqual({ key: `${KEY}.accountLocked`, params: { minutes: 14 } });
    });

    it('never invents a number: unknown minutes degrade to rateLimited', () => {
        expect(resolveAdminSignInError({ error: { status: 429, code: 'ACCOUNT_LOCKED' } })).toEqual(
            { key: `${KEY}.rateLimited` }
        );
    });

    it('reports at least one minute for a sub-minute remainder', () => {
        expect(
            resolveAdminSignInError({
                error: { status: 429, code: 'ACCOUNT_LOCKED', retryAfter: 5 }
            })
        ).toEqual({ key: `${KEY}.accountLocked`, params: { minutes: 1 } });
    });
});
