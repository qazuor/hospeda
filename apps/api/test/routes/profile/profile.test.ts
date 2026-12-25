/**
 * Unit tests for the three protected profile-completion handlers
 * (SPEC-113 T-113-02 / T-113-03).
 *
 * Tests the PURE handlers directly with stubbed services and a minimal
 * Hono-context stub.  No initApp, no real DB, no auth middleware — that
 * wiring will be exercised by the Phase 5 E2E smoke (T-113-10).
 */

import { ServiceErrorCode } from '@repo/schemas';
import { describe, expect, it, vi } from 'vitest';

const canChooseProfileNewsletter = vi.hoisted(() => vi.fn().mockResolvedValue(true));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    NewsletterSubscriberModel: class {
        readonly canChooseProfileNewsletter = canChooseProfileNewsletter;
    }
}));

import {
    type CompleteProfileBody,
    type CompleteProfileDeps,
    type CompleteProfileUserService,
    completeProfileHandler
} from '../../../src/routes/profile/protected/complete';
import {
    type SetPasswordDeps,
    type SetPasswordUserService,
    setPasswordHandler
} from '../../../src/routes/profile/protected/set-password';
import {
    type SkipSetPasswordDeps,
    type SkipSetPasswordUserService,
    skipSetPasswordHandler
} from '../../../src/routes/profile/protected/skip-set-password';
import * as apiEnv from '../../../src/utils/env';
import { getRateLimitConfig } from '../../../src/utils/env';
import { apiLogger } from '../../../src/utils/logger';

// ---------------------------------------------------------------------------
// Shared test infrastructure
// ---------------------------------------------------------------------------

const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

/** Build a minimal actor for context.get('actor'). */
const buildActor = (email = 'user@example.com') => ({
    id: ACTOR_ID,
    email,
    roles: ['USER'] as const,
    permissions: [] as string[]
});

/** Build a minimal Hono context stub. */
const buildCtx = (
    opts: { headers?: Record<string, string>; email?: string; peer?: string } = {}
) => {
    const actor = buildActor(opts.email);
    const headers = opts.headers ?? {};
    return {
        env: { incoming: { socket: { remoteAddress: opts.peer } } },
        get: (key: string) => (key === 'actor' ? actor : undefined),
        req: {
            header: (name: string) => headers[name.toLowerCase()],
            raw: { headers: new Headers(headers) }
        }
    } as unknown as Parameters<typeof completeProfileHandler>[0];
};

// ---------------------------------------------------------------------------
// completeProfileHandler
// ---------------------------------------------------------------------------

describe('completeProfileHandler', () => {
    const makeUserSvc = (
        overrides: Partial<{ profileCompleted: true; requiresSetPassword: boolean }> = {}
    ): CompleteProfileUserService => ({
        completeProfile: vi.fn().mockResolvedValue({
            data: {
                profileCompleted: true,
                requiresSetPassword: false,
                ...overrides
            },
            error: null
        })
    });

    const body: CompleteProfileBody = {
        firstName: 'Test',
        lastName: 'User',
        displayName: 'Test User',
        acceptedTerms: true
    };

    it.each([
        true,
        false
    ])('ignores a stale newsletter choice (%s) when consent is already recorded', async (newsletterOptIn) => {
        canChooseProfileNewsletter.mockResolvedValueOnce(false);
        const userService = makeUserSvc();
        const newsletterService = { recordRefusal: vi.fn(), subscribeOnProfileCompletion: vi.fn() };

        await completeProfileHandler(
            buildCtx(),
            { ...body, newsletterOptIn },
            { userService, newsletterService }
        );

        expect(canChooseProfileNewsletter).toHaveBeenCalledWith({ userId: ACTOR_ID });
        expect(userService.completeProfile).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ newsletterOptIn: undefined })
        );
        expect(newsletterService.recordRefusal).not.toHaveBeenCalled();
        expect(newsletterService.subscribeOnProfileCompletion).not.toHaveBeenCalled();
    });

    it('returns profileCompleted = true and requiresSetPassword = false for credential user', async () => {
        const deps: CompleteProfileDeps = { userService: makeUserSvc() };
        const ctx = buildCtx();
        const result = await completeProfileHandler(ctx, body, deps);
        expect(result.profileCompleted).toBe(true);
        expect(result.requiresSetPassword).toBe(false);
    });

    it('returns requiresSetPassword = true for OAuth-only user', async () => {
        const deps: CompleteProfileDeps = {
            userService: makeUserSvc({ requiresSetPassword: true })
        };
        const ctx = buildCtx();
        const result = await completeProfileHandler(ctx, body, deps);
        expect(result.requiresSetPassword).toBe(true);
    });

    it.each([
        'signup refusal',
        'one-click unsubscribe'
    ])('preserves %s during profile completion', async (history) => {
        let status = 'unsubscribed';
        const newsletterSvc = {
            subscribe: vi.fn(async () => {
                status = 'active';
                return { data: { status }, error: null };
            }),
            subscribeOnProfileCompletion: vi
                .fn()
                .mockResolvedValue({ data: { status: 'skipped_existing' } }),
            recordRefusal: vi.fn()
        };
        const deps: CompleteProfileDeps = {
            userService: makeUserSvc(),
            newsletterService: newsletterSvc
        };
        const ctx = buildCtx({ email: 'me@example.com' });
        await completeProfileHandler(ctx, { ...body, newsletterOptIn: true }, deps);
        expect(status, history).toBe('unsubscribed');
        expect(newsletterSvc.subscribe).not.toHaveBeenCalled();
        expect(newsletterSvc.subscribeOnProfileCompletion).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ id: ACTOR_ID }),
            expect.objectContaining({ userId: ACTOR_ID, email: 'me@example.com' })
        );
    });

    it('records an explicit refusal without subscribing', async () => {
        const newsletterSvc = {
            subscribe: vi.fn(),
            recordRefusal: vi.fn(),
            subscribeOnProfileCompletion: vi.fn()
        };
        const ctx = buildCtx({ email: 'me@example.com' });

        await completeProfileHandler(
            ctx,
            { ...body, newsletterOptIn: false, locale: 'pt' },
            {
                userService: makeUserSvc(),
                newsletterService: newsletterSvc
            }
        );

        expect(newsletterSvc.recordRefusal).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: ACTOR_ID,
                email: 'me@example.com',
                locale: 'pt',
                source: 'account_preferences',
                consent: expect.objectContaining({ version: 'spec-113-v1' })
            })
        );
        expect(newsletterSvc.subscribe).not.toHaveBeenCalled();
        expect(newsletterSvc.subscribeOnProfileCompletion).not.toHaveBeenCalled();
    });

    it('keeps the saved profile refusal authoritative and logs a failed subscriber write safely', async () => {
        const userService = makeUserSvc();
        const recordRefusal = vi.fn().mockResolvedValue({
            data: null,
            error: { code: ServiceErrorCode.INTERNAL_ERROR, message: 'private@example.test' }
        });
        const warn = vi.spyOn(apiLogger, 'warn').mockImplementation(() => {});
        try {
            await expect(
                completeProfileHandler(
                    buildCtx(),
                    { ...body, newsletterOptIn: false },
                    {
                        userService,
                        newsletterService: { recordRefusal, subscribeOnProfileCompletion: vi.fn() }
                    }
                )
            ).resolves.toMatchObject({ profileCompleted: true });
            expect(userService.completeProfile).toHaveBeenCalledWith(
                expect.anything(),
                expect.objectContaining({ newsletterOptIn: false })
            );
            expect(userService.completeProfile).toHaveBeenCalledBefore(recordRefusal);
            expect(warn).toHaveBeenCalledWith(
                { userId: ACTOR_ID, code: ServiceErrorCode.INTERNAL_ERROR },
                'Could not persist profile newsletter consent'
            );
        } finally {
            warn.mockRestore();
        }
    });

    it.each([
        ['10.0.0.5', '203.0.113.5'],
        ['192.0.2.5', undefined],
        [undefined, undefined]
    ] as const)('captures consent IP only behind a trusted proxy (%s)', async (peer, ip) => {
        const config = vi.spyOn(apiEnv, 'getRateLimitConfig');
        config.mockReturnValue({ ...getRateLimitConfig(), trustProxy: true });
        const recordRefusal = vi.fn().mockResolvedValue({ data: { status: 'created' } });
        try {
            await completeProfileHandler(
                buildCtx({
                    peer,
                    headers: { 'cf-connecting-ip': '203.0.113.5', 'user-agent': 'test-agent' }
                }),
                { ...body, newsletterOptIn: false },
                {
                    userService: makeUserSvc(),
                    newsletterService: { recordRefusal, subscribeOnProfileCompletion: vi.fn() }
                }
            );
            expect(recordRefusal).toHaveBeenCalledWith(
                expect.objectContaining({
                    consent: expect.objectContaining({ ip, ua: 'test-agent' })
                })
            );
        } finally {
            config.mockRestore();
        }
    });

    it('does not write newsletter state when newsletterOptIn is absent', async () => {
        const newsletterSvc = {
            subscribe: vi.fn(),
            recordRefusal: vi.fn(),
            subscribeOnProfileCompletion: vi.fn()
        };
        const deps: CompleteProfileDeps = {
            userService: makeUserSvc(),
            newsletterService: newsletterSvc
        };
        const ctx = buildCtx({ email: 'me@example.com' });
        await completeProfileHandler(ctx, body, deps);
        expect(newsletterSvc.subscribe).not.toHaveBeenCalled();
        expect(newsletterSvc.subscribeOnProfileCompletion).not.toHaveBeenCalled();
        expect(newsletterSvc.recordRefusal).not.toHaveBeenCalled();
    });

    it('does NOT fail when newsletter throws (newsletter failure is non-blocking)', async () => {
        const newsletterSvc = {
            recordRefusal: vi.fn(),
            subscribeOnProfileCompletion: vi.fn().mockRejectedValue(new Error('DB down'))
        };
        const deps: CompleteProfileDeps = {
            userService: makeUserSvc(),
            newsletterService: newsletterSvc
        };
        const ctx = buildCtx({ email: 'me@example.com' });
        // Should resolve without throwing even if newsletter fails
        await expect(
            completeProfileHandler(ctx, { ...body, newsletterOptIn: true }, deps)
        ).resolves.toBeDefined();
    });

    it('passes theme through to userService.completeProfile (HOS-313)', async () => {
        const userSvc = makeUserSvc();
        const deps: CompleteProfileDeps = { userService: userSvc };
        const ctx = buildCtx();
        await completeProfileHandler(ctx, { ...body, theme: 'dark' }, deps);
        expect(userSvc.completeProfile).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            expect.objectContaining({ theme: 'dark' })
        );
    });

    it('passes theme = undefined through when the field is omitted (optional)', async () => {
        const userSvc = makeUserSvc();
        const deps: CompleteProfileDeps = { userService: userSvc };
        const ctx = buildCtx();
        await completeProfileHandler(ctx, body, deps);
        const callArgs = (userSvc.completeProfile as ReturnType<typeof vi.fn>).mock.calls[0];
        expect(callArgs?.[1]).toMatchObject({ theme: undefined });
    });

    it('throws ServiceError when userService.completeProfile returns an error', async () => {
        const deps: CompleteProfileDeps = {
            userService: {
                completeProfile: vi.fn().mockResolvedValue({
                    data: null,
                    error: { code: ServiceErrorCode.NOT_FOUND, message: 'User not found' }
                })
            }
        };
        const ctx = buildCtx();
        await expect(completeProfileHandler(ctx, body, deps)).rejects.toThrow(/User not found/);
    });

    it('throws ServiceError when userService.completeProfile returns null data', async () => {
        const deps: CompleteProfileDeps = {
            userService: {
                completeProfile: vi.fn().mockResolvedValue({ data: null, error: null })
            }
        };
        const ctx = buildCtx();
        await expect(completeProfileHandler(ctx, body, deps)).rejects.toThrow(
            /completeProfile returned no data/
        );
    });
});

// ---------------------------------------------------------------------------
// setPasswordHandler
// ---------------------------------------------------------------------------

describe('setPasswordHandler', () => {
    const makeUserSvc = (): SetPasswordUserService => ({
        markSetPasswordDone: vi.fn().mockResolvedValue({
            data: { setPasswordPrompted: true, credentialCreated: true },
            error: null
        })
    });

    const makeAuthApi = (session: object = {}, userId: string = ACTOR_ID) => ({
        getSession: vi.fn().mockResolvedValue({ user: { id: userId }, session }),
        setPassword: vi.fn().mockResolvedValue({ status: 'OK' })
    });

    // HOS-354: Better Auth reads the web cookie, not the session the request came with.
    it.each([
        ['belongs to somebody else', {}, 'another-user'],
        ['is an operator inside the account', { impersonatedBy: 'operator' }, ACTOR_ID]
    ])('refuses when the web session %s', async (_case, session, userId) => {
        const authApi = makeAuthApi(session, userId);
        const deps: SetPasswordDeps = { authApi, userService: makeUserSvc() };

        await expect(
            setPasswordHandler(buildCtx(), { password: 'Secure1234!' }, deps)
        ).rejects.toMatchObject({ code: ServiceErrorCode.FORBIDDEN });
        expect(authApi.setPassword).not.toHaveBeenCalled();
    });

    it('calls Better Auth setPassword and then marks the flag on the user', async () => {
        const authApi = makeAuthApi();
        const userSvc = makeUserSvc();
        const deps: SetPasswordDeps = { authApi, userService: userSvc };
        const ctx = buildCtx();
        const result = await setPasswordHandler(ctx, { password: 'Secure1234!' }, deps);
        expect(authApi.setPassword).toHaveBeenCalledWith({
            body: { newPassword: 'Secure1234!' },
            headers: expect.any(Headers)
        });
        expect(userSvc.markSetPasswordDone).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            { userId: ACTOR_ID }
        );
        expect(result.setPasswordPrompted).toBe(true);
        expect(result.credentialCreated).toBe(true);
    });

    it('throws ServiceError when Better Auth setPassword throws', async () => {
        const authApi = {
            ...makeAuthApi(),
            setPassword: vi.fn().mockRejectedValue(new Error('Invalid password'))
        };
        const deps: SetPasswordDeps = { authApi, userService: makeUserSvc() };
        const ctx = buildCtx();
        await expect(setPasswordHandler(ctx, { password: 'bad' }, deps)).rejects.toThrow(
            /Invalid password/
        );
    });

    it('throws ServiceError when markSetPasswordDone returns an error', async () => {
        const authApi = makeAuthApi();
        const userSvc: SetPasswordUserService = {
            markSetPasswordDone: vi.fn().mockResolvedValue({
                data: null,
                error: { code: ServiceErrorCode.NOT_FOUND, message: 'gone' }
            })
        };
        const deps: SetPasswordDeps = { authApi, userService: userSvc };
        const ctx = buildCtx();
        await expect(setPasswordHandler(ctx, { password: 'Secure1234!' }, deps)).rejects.toThrow(
            /gone/
        );
    });
});

// ---------------------------------------------------------------------------
// skipSetPasswordHandler
// ---------------------------------------------------------------------------

describe('skipSetPasswordHandler', () => {
    const makeUserSvc = (): SkipSetPasswordUserService => ({
        skipSetPassword: vi.fn().mockResolvedValue({
            data: { setPasswordPrompted: true, credentialCreated: false },
            error: null
        })
    });

    it('skips set-password and returns credentialCreated = false', async () => {
        const userSvc = makeUserSvc();
        const deps: SkipSetPasswordDeps = { userService: userSvc };
        const ctx = buildCtx();
        const result = await skipSetPasswordHandler(ctx, {}, deps);
        expect(userSvc.skipSetPassword).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            { userId: ACTOR_ID }
        );
        expect(result.setPasswordPrompted).toBe(true);
        expect(result.credentialCreated).toBe(false);
    });

    it('throws ServiceError when skipSetPassword returns an error', async () => {
        const deps: SkipSetPasswordDeps = {
            userService: {
                skipSetPassword: vi.fn().mockResolvedValue({
                    data: null,
                    error: { code: ServiceErrorCode.FORBIDDEN, message: 'nope' }
                })
            }
        };
        const ctx = buildCtx();
        await expect(skipSetPasswordHandler(ctx, {}, deps)).rejects.toThrow(/nope/);
    });

    it('throws ServiceError when skipSetPassword returns null data', async () => {
        const deps: SkipSetPasswordDeps = {
            userService: {
                skipSetPassword: vi.fn().mockResolvedValue({ data: null, error: null })
            }
        };
        const ctx = buildCtx();
        await expect(skipSetPasswordHandler(ctx, {}, deps)).rejects.toThrow(
            /skipSetPassword returned no data/
        );
    });
});
