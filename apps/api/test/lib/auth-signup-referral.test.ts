/**
 * @file auth-signup-referral.test.ts
 * @description HOS-3056 (AC-5, AC-7): referral attribution from the
 * `hospeda_ref` cookie in the Better Auth `user.create.after` hook. The cookie
 * is read from the hook context for email and OAuth signups alike, and no
 * failure ever escapes into the signup.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockAttributeReferral, mockLogger } = vi.hoisted(() => ({
    mockAttributeReferral: vi.fn(),
    mockLogger: { warn: vi.fn(), info: vi.fn(), error: vi.fn(), debug: vi.fn() }
}));

vi.mock('@repo/service-core', () => ({ attributeReferral: mockAttributeReferral }));

vi.mock('@repo/logger', () => ({ createLogger: () => mockLogger }));

vi.mock('../../src/utils/env', () => ({
    env: { NODE_ENV: 'production', HOSPEDA_DEV_COOKIE_DOMAIN: undefined }
}));

import { attributeSignupReferral } from '../../src/lib/auth-signup-referral';
import { NO_VISITOR_HEADER } from '../../src/utils/visitor-context';

const USER_ID = '22222222-2222-4222-8222-222222222222';

function headersWithCookie(cookie: string): Headers {
    return new Headers({ cookie });
}

describe('attributeSignupReferral', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockAttributeReferral.mockResolvedValue({ outcome: 'ATTRIBUTED', referralId: 'r1' });
    });

    it('reads hospeda_ref from the email signup headers and attributes', async () => {
        const setCookie = vi.fn();

        const result = await attributeSignupReferral({
            userId: USER_ID,
            context: {
                path: '/sign-up/email',
                headers: headersWithCookie('other=1; hospeda_ref=AB3K9X2Q; x=y'),
                setCookie
            }
        });

        expect(result).toEqual({ outcome: 'ATTRIBUTED', skipped: null });
        expect(mockAttributeReferral).toHaveBeenCalledWith({
            refereeUserId: USER_ID,
            code: 'AB3K9X2Q'
        });
    });

    it('reads the cookie from request.headers on the OAuth callback', async () => {
        const result = await attributeSignupReferral({
            userId: USER_ID,
            context: {
                path: '/callback/:id',
                params: { id: 'google' },
                request: { headers: headersWithCookie('hospeda_ref=AB3K9X2Q') }
            }
        });

        expect(result).toEqual({ outcome: 'ATTRIBUTED', skipped: null });
        expect(mockAttributeReferral).toHaveBeenCalledWith({
            refereeUserId: USER_ID,
            code: 'AB3K9X2Q'
        });
    });

    it('clears the cookie on the same domain after a successful attribution', async () => {
        const setCookie = vi.fn();

        await attributeSignupReferral({
            userId: USER_ID,
            context: { headers: headersWithCookie('hospeda_ref=AB3K9X2Q'), setCookie }
        });

        expect(setCookie).toHaveBeenCalledWith('hospeda_ref', '', {
            maxAge: 0,
            httpOnly: true,
            secure: true,
            sameSite: 'Lax',
            path: '/',
            domain: 'hospeda.com.ar'
        });
    });

    it('leaves the cookie when the outcome is not ATTRIBUTED', async () => {
        mockAttributeReferral.mockResolvedValue({ outcome: 'SELF' });
        const setCookie = vi.fn();

        const result = await attributeSignupReferral({
            userId: USER_ID,
            context: { headers: headersWithCookie('hospeda_ref=AB3K9X2Q'), setCookie }
        });

        expect(result).toEqual({ outcome: 'SELF', skipped: null });
        expect(setCookie).not.toHaveBeenCalled();
    });

    it('does nothing without the cookie', async () => {
        const result = await attributeSignupReferral({
            userId: USER_ID,
            context: { headers: headersWithCookie('other=1') }
        });

        expect(result).toEqual({ outcome: null, skipped: 'NO_COOKIE' });
        expect(mockAttributeReferral).not.toHaveBeenCalled();
    });

    it('does nothing with a null context', async () => {
        const result = await attributeSignupReferral({ userId: USER_ID, context: null });

        expect(result).toEqual({ outcome: null, skipped: 'NO_COOKIE' });
        expect(mockAttributeReferral).not.toHaveBeenCalled();
    });

    it.each([
        ['an /admin/* endpoint', '/admin/create-user', false],
        ['the no-visitor marker', '/sign-up/email', true]
    ])('skips a user created by staff via %s', async (_label, path, marked) => {
        const headers = headersWithCookie('hospeda_ref=AB3K9X2Q');
        if (marked) headers.set(NO_VISITOR_HEADER, '1');

        const result = await attributeSignupReferral({
            userId: USER_ID,
            context: { path, headers }
        });

        expect(result).toEqual({ outcome: null, skipped: 'NOT_VISITOR' });
        expect(mockAttributeReferral).not.toHaveBeenCalled();
    });

    it('never throws when the service fails, and logs the error (AC-7)', async () => {
        mockAttributeReferral.mockRejectedValue(new Error('db down'));

        const result = await attributeSignupReferral({
            userId: USER_ID,
            context: { headers: headersWithCookie('hospeda_ref=AB3K9X2Q') }
        });

        expect(result).toEqual({ outcome: null, skipped: 'FAILED' });
        expect(mockLogger.error).toHaveBeenCalledWith(
            expect.objectContaining({ userId: USER_ID, error: 'db down' }),
            expect.stringContaining('non-blocking')
        );
    });

    it('never throws when clearing the cookie fails', async () => {
        const setCookie = vi.fn(() => {
            throw new Error('headers already sent');
        });

        const result = await attributeSignupReferral({
            userId: USER_ID,
            context: { headers: headersWithCookie('hospeda_ref=AB3K9X2Q'), setCookie }
        });

        expect(result).toEqual({ outcome: 'ATTRIBUTED', skipped: null });
        expect(mockLogger.warn).toHaveBeenCalled();
    });
});
