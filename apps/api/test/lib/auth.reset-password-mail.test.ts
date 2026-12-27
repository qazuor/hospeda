/**
 * @file auth.reset-password-mail.test.ts
 * @description The password-reset mail link (HOS-2766 T-070, AC-14).
 *
 * `sendResetPassword` builds the link from the `url` Better Auth passes in:
 * when the reset was asked from the admin login, the link carries
 * `callbackUrl={adminUrl}/auth/signin` so the web reset page returns there.
 * With no valid callback the link is exactly what it was before.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

const mail = vi.hoisted(() => ({
    sendClaimLinkInstead: vi.fn(async () => false),
    sendAppEmail: vi.fn(async () => ({ success: true })),
    template: vi.fn((props: { name: string; resetUrl: string }) => props)
}));

vi.mock('better-auth/adapters/drizzle', () => ({ drizzleAdapter: vi.fn(() => ({})) }));
vi.mock('@repo/db', () => ({
    getDb: () => ({}),
    users: {},
    sessions: {},
    accounts: {},
    verifications: {},
    eq: vi.fn(),
    asc: vi.fn(),
    userRole: {},
    conversations: {},
    and: vi.fn(),
    isNull: vi.fn()
}));
vi.mock('@repo/email', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    createEmailClient: vi.fn(() => ({})),
    RESET_PASSWORD_EMAIL_SUBJECT: 'reset',
    ResetPasswordTemplate: mail.template
}));
vi.mock('../../src/lib/auth-unclaimed-guard', () => ({
    accountCreateBefore: vi.fn(),
    assertAccountClaimed: vi.fn(),
    resumeInterruptedClaim: vi.fn(),
    sendClaimLinkInstead: mail.sendClaimLinkInstead
}));
vi.mock('../../src/utils/email-sender', () => ({ sendAppEmail: mail.sendAppEmail }));

const mockEnv = vi.hoisted(
    (): Record<string, unknown> => ({
        NODE_ENV: 'test',
        HOSPEDA_API_URL: 'http://localhost:3001',
        HOSPEDA_EMAIL_API_KEY: 're_test_key',
        HOSPEDA_SITE_URL: 'https://hospeda.com.ar',
        HOSPEDA_ADMIN_URL: 'https://admin.hospeda.com.ar'
    })
);
vi.mock('../../src/utils/env', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    env: mockEnv
}));

import { buildBaseAuthOptions } from '../../src/lib/auth-base-options';
import { WEB_SESSION_POLICY } from '../../src/lib/auth-session-policy';

const SITE = 'https://hospeda.com.ar';
const ADMIN = 'https://admin.hospeda.com.ar';

const webInput = {
    surface: 'web',
    secret: 'a-secret-with-at-least-thirty-two-chars',
    basePath: '/api/auth',
    cookiePrefix: 'better-auth',
    accountLifecycle: true,
    sessionPolicy: WEB_SESSION_POLICY
} as const;

const baUrl = (redirectTo: string): string =>
    `http://localhost:3001/api/auth/reset-password/tok-9?callbackURL=${encodeURIComponent(redirectTo)}`;

/** Runs sendResetPassword and returns the link handed to the mail template. */
const sentLink = async (url: string): Promise<string> => {
    const { sendResetPassword } = buildBaseAuthOptions(webInput).emailAndPassword;
    if (!sendResetPassword) throw new Error('sendResetPassword missing');
    await sendResetPassword({
        user: { id: 'u1', email: 'staff@example.com', name: 'Staff' },
        token: 'tok-9',
        url
    });
    await vi.waitFor(() => expect(mail.template).toHaveBeenCalled());
    const props = mail.template.mock.calls.at(-1)?.[0];
    return props?.resetUrl ?? '';
};

describe('sendResetPassword link (HOS-2766)', () => {
    beforeEach(() => {
        mail.template.mockClear();
        mail.sendAppEmail.mockClear();
    });

    it('carries the admin signin callback when the reset came from the admin', async () => {
        const link = await sentLink(
            baUrl(
                `${SITE}/es/auth/reset-password/?callbackUrl=${encodeURIComponent(`${ADMIN}/auth/signin`)}`
            )
        );

        const parsed = new URL(link);
        expect(`${parsed.origin}${parsed.pathname}`).toBe(`${SITE}/es/auth/reset-password`);
        expect(parsed.searchParams.get('token')).toBe('tok-9');
        expect(parsed.searchParams.get('callbackUrl')).toBe(`${ADMIN}/auth/signin`);
    });

    it('is unchanged when there is no callback', async () => {
        expect(await sentLink(baUrl(`${SITE}/es/auth/reset-password/`))).toBe(
            `${SITE}/es/auth/reset-password?token=tok-9`
        );
    });

    it('HOS-354 AC-29: an account nobody claimed gets its claim link and no reset link', async () => {
        mail.sendClaimLinkInstead.mockResolvedValueOnce(true);
        const { sendResetPassword } = buildBaseAuthOptions(webInput).emailAndPassword;

        await sendResetPassword?.({
            user: { id: 'u1', email: 'marta@example.com', name: 'Marta' },
            token: 'tok-9',
            url: baUrl(`${SITE}/es/auth/reset-password/`)
        });
        await vi.waitFor(() =>
            expect(mail.sendClaimLinkInstead).toHaveBeenLastCalledWith({ userId: 'u1' })
        );
        await new Promise((resolve) => setTimeout(resolve, 0));

        expect(mail.sendAppEmail).not.toHaveBeenCalled();
    });

    it('drops a callback on a foreign origin', async () => {
        const link = await sentLink(
            baUrl(
                `${SITE}/es/auth/reset-password/?callbackUrl=${encodeURIComponent('https://evil.com/x')}`
            )
        );
        expect(link).toBe(`${SITE}/es/auth/reset-password?token=tok-9`);
    });
});
