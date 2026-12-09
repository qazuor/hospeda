import { getDb, partnerApplicationModel } from '@repo/db';
import * as newsletterCore from '@repo/service-core';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { admin } from 'better-auth/plugins';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as productionAuth from '../../src/lib/auth';
import '../../src/routes/auth/signup-as-host';
import '../../src/routes/partner-application/public/signup';
import { captureSignupNewsletter, syncSignupNewsletter } from '../../src/lib/auth-newsletter';
import { createClaimAccount } from '../../src/services/partner-application/partner-claim-account';

const calls = vi.hoisted(() => ({
    linkAnonymousSubscribersToUser: vi.fn(),
    ensureDefaultSubscription: vi.fn(),
    recordRefusal: vi.fn(),
    claimPartner: vi.fn(),
    adminRoute: vi.fn(),
    publicRoute: vi.fn()
}));

vi.mock('../../src/lib/auth-signup-baseline-role', () => ({ grantBaselineUserRole: vi.fn() }));
vi.mock('@repo/db', async (original) => {
    const db = await original<typeof import('@repo/db')>();
    const tables = await vi.importActual<typeof import('@repo/db/schemas')>('@repo/db/schemas');
    const client = {
        transaction: vi.fn(),
        select: () => ({
            from: () => ({
                where: () => Object.assign(Promise.resolve([]), { limit: async () => [] })
            })
        }),
        update: () => ({ set: () => ({ where: async () => [] }) })
    };
    return {
        ...db,
        ...tables,
        getDb: () => client,
        grantRole: async () => ({})
    };
});
vi.mock('../../src/services/partner-application/partner-link-claim.service', () => ({
    verifyPartnerClaimLink: vi.fn(async () => ({ claimEmail: 'newsletter@example.test' })),
    claimPartnerByLink: calls.claimPartner
}));
vi.mock('../../src/utils/route-factory', async (original) => ({
    ...(await original<typeof import('../../src/utils/route-factory')>()),
    createAdminRoute: calls.adminRoute
}));
vi.mock('../../src/utils/route-factory-tiered', async (original) => ({
    ...(await original<typeof import('../../src/utils/route-factory-tiered')>()),
    createPublicRoute: calls.publicRoute
}));

vi.mock('../../src/routes/newsletter/protected/_singletons', () => ({
    getDefaultNewsletterService: () => calls,
    getNewsletterConsentWriter: () => calls
}));

const account = { id: 'user-id', email: 'newsletter@example.test', emailVerified: true };
const snapshot = captureSignupNewsletter({ choice: true, locale: 'pt' });
const hostHandler = calls.adminRoute.mock.calls.find(
    ([route]) => route.path === '/signup-as-host'
)?.[0].handler;
const partnerHandler = calls.publicRoute.mock.calls.find(
    ([route]) => route.summary === 'Sign up and claim a Partner'
)?.[0].handler;

function storedConsent(user?: Record<string, unknown>) {
    const raw = user?.newsletterSignupConsent;
    return (typeof raw === 'string' ? JSON.parse(raw) : raw) as
        | { newsletterOptIn?: boolean }
        | undefined;
}

function harness() {
    const { databaseHooks, user, emailVerification } = productionAuth.getAuth().options;
    const store = {
        user: [] as Record<string, unknown>[],
        session: [],
        account: [],
        verification: []
    };
    let token = '';
    const auth = betterAuth({
        baseURL: 'http://localhost:3001',
        secret: 'test-only-secret-at-least-32-characters',
        database: memoryAdapter(store),
        user,
        databaseHooks: { user: databaseHooks.user },
        plugins: [admin()],
        emailAndPassword: { enabled: true, requireEmailVerification: true },
        emailVerification: {
            ...emailVerification,
            sendOnSignUp: true,
            sendVerificationEmail: async (data) => {
                token = data.token;
            }
        },
        socialProviders: { google: { clientId: 'test-client', clientSecret: 'test-secret' } }
    });
    return { auth, store, verificationToken: () => token };
}

describe('auth newsletter consent', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        calls.linkAnonymousSubscribersToUser.mockResolvedValue({ data: { linkedCount: 0 } });
        calls.ensureDefaultSubscription.mockResolvedValue({ data: { status: 'created' } });
        calls.recordRefusal.mockResolvedValue({ data: { status: 'created' } });
    });
    afterEach(() => vi.restoreAllMocks());

    it('subscribes verified new accounts without invoking the legacy guest linker', async () => {
        await syncSignupNewsletter({
            user: { ...account, newsletterSignupConsent: snapshot },
            linkGuest: true
        });

        expect(calls.linkAnonymousSubscribersToUser).not.toHaveBeenCalled();
        expect(calls.ensureDefaultSubscription).toHaveBeenCalledWith(
            expect.objectContaining({
                userId: account.id,
                source: 'signup_default',
                locale: 'pt'
            })
        );
    });

    it.each([
        true,
        false
    ])('settles signup retries without linking duplicate guests or an occupied slot (choice %s)', async (newsletterOptIn) => {
        calls.linkAnonymousSubscribersToUser.mockResolvedValue({
            error: { code: 'DATABASE_ERROR' }
        });
        const writer = newsletterOptIn ? calls.ensureDefaultSubscription : calls.recordRefusal;
        writer.mockResolvedValue({ data: { status: 'skipped_existing' } });
        const user = { ...account, newsletterSignupConsent: { ...snapshot, newsletterOptIn } };
        const list = async () => [user];

        await expect(
            newsletterCore.retrySignupNewsletter({ list, service: calls })
        ).resolves.toEqual({
            processed: 1,
            errors: 0
        });
        expect(writer).toHaveBeenCalledOnce();
        expect(calls.linkAnonymousSubscribersToUser).not.toHaveBeenCalled();
    });

    it('writes no subscriber history for an unverified refusal, then syncs it after verification', async () => {
        const refusing = {
            ...account,
            newsletterSignupConsent: { ...snapshot, newsletterOptIn: false }
        };
        await syncSignupNewsletter({
            user: { ...refusing, emailVerified: false },
            linkGuest: true
        });
        expect(calls.recordRefusal).not.toHaveBeenCalled();
        expect(calls.ensureDefaultSubscription).not.toHaveBeenCalled();
        expect(calls.linkAnonymousSubscribersToUser).not.toHaveBeenCalled();

        await syncSignupNewsletter({ user: { ...refusing, emailVerified: true } });
        expect(calls.recordRefusal).toHaveBeenCalledOnce();
        expect(calls.ensureDefaultSubscription).not.toHaveBeenCalled();
    });

    it('leaves a pending guest anonymous when a verified signup refuses', async () => {
        const subscriber = {
            id: 'guest-id',
            userId: null as string | null,
            status: 'pending_verification'
        };
        calls.linkAnonymousSubscribersToUser.mockImplementation(
            async ({ userId, accountEmailVerified }) => {
                subscriber.userId = userId;
                if (accountEmailVerified) subscriber.status = 'active';
                return { data: { linkedCount: 1 } };
            }
        );
        calls.recordRefusal.mockImplementation(async () => {
            return { data: { status: 'skipped_existing' } };
        });

        await syncSignupNewsletter({
            user: { ...account, newsletterSignupConsent: { ...snapshot, newsletterOptIn: false } },
            linkGuest: true
        });

        expect(subscriber).toEqual({
            id: 'guest-id',
            userId: null,
            status: 'pending_verification'
        });
        expect(calls.recordRefusal).toHaveBeenCalledOnce();
    });

    it('never infers consent for an old account verifying its email', async () => {
        await syncSignupNewsletter({ user: account });
        expect(calls.ensureDefaultSubscription).not.toHaveBeenCalled();
    });

    it('retains creation-time legacy linking for an account without a signup snapshot', async () => {
        await syncSignupNewsletter({ user: account, linkGuest: true });
        expect(calls.linkAnonymousSubscribersToUser).toHaveBeenCalledExactlyOnceWith({
            userId: account.id,
            email: account.email,
            accountEmailVerified: account.emailVerified
        });
        expect(calls.ensureDefaultSubscription).not.toHaveBeenCalled();
    });

    it('does not propagate a newsletter failure', async () => {
        calls.ensureDefaultSubscription.mockRejectedValue(new Error('DB unavailable'));
        await expect(
            syncSignupNewsletter({ user: { ...account, newsletterSignupConsent: snapshot } })
        ).resolves.toBeUndefined();
        expect(calls.ensureDefaultSubscription).toHaveBeenCalledOnce();
    });

    it('retries a failed verification write from saved consent without duplicating it', async () => {
        const { auth, store, verificationToken } = harness();
        const rows: unknown[] = [];
        calls.ensureDefaultSubscription.mockRejectedValueOnce(
            new Error('temporary database outage')
        );
        calls.ensureDefaultSubscription.mockImplementation(async (input) => {
            if (rows.length) return { data: { status: 'skipped_existing' } };
            rows.push(input);
            return { data: { status: 'created' } };
        });
        const response = await auth.handler(
            new Request('http://localhost:3001/api/auth/sign-up/email', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify({
                    ...account,
                    name: 'Reader',
                    password: 'test-password',
                    newsletterLocale: 'pt'
                })
            })
        );
        expect(response.ok).toBe(true);
        await auth.api.verifyEmail({ query: { token: verificationToken() } });
        expect(rows).toHaveLength(0);
        const user = store.user[0];
        expect(user?.emailVerified).toBe(true);
        if (!user) throw new Error('Missing stored account');
        const pending = {
            id: String(user.id),
            email: String(user.email),
            emailVerified: true,
            newsletterSignupConsent: user.newsletterSignupConsent
        };
        const list = async ({ after }: { after?: string }) => (after ? [] : [pending]);
        await newsletterCore.retrySignupNewsletter({ list, service: calls });
        await newsletterCore.retrySignupNewsletter({ list, service: calls });
        expect(rows).toEqual([expect.objectContaining({ source: 'signup_default', locale: 'pt' })]);
        expect(calls.linkAnonymousSubscribersToUser).not.toHaveBeenCalled();
    });

    it.each([
        false,
        true
    ])('uses saved consent after Better Auth verifies the email (pending guest: %s)', async (hasGuest) => {
        const { auth, verificationToken } = harness();
        const subscriber = {
            id: 'guest-id',
            userId: null as string | null,
            status: 'pending_verification'
        };
        if (hasGuest) {
            calls.linkAnonymousSubscribersToUser.mockImplementation(
                async ({ userId, accountEmailVerified }) => {
                    if (subscriber.userId) return { data: { linkedCount: 0 } };
                    subscriber.userId = userId;
                    if (accountEmailVerified) subscriber.status = 'active';
                    return { data: { linkedCount: 1 } };
                }
            );
            calls.ensureDefaultSubscription.mockResolvedValue({
                data: { status: 'skipped_existing' }
            });
        }
        const response = await auth.handler(
            new Request('http://localhost:3001/api/auth/sign-up/email', {
                method: 'POST',
                body: JSON.stringify({
                    name: 'Example',
                    email: account.email,
                    password: 'Example!999',
                    newsletterOptIn: true,
                    newsletterLocale: 'en'
                }),
                headers: {
                    'content-type': 'application/json',
                    'user-agent': 'signup-agent',
                    'cf-connecting-ip': '192.0.2.5'
                }
            })
        );
        expect(response.status).toBe(200);
        const signedUp = await response.json();
        expect(signedUp.user).toBeDefined();
        expect(signedUp.user).not.toHaveProperty('newsletterSignupConsent');
        expect(calls.ensureDefaultSubscription).not.toHaveBeenCalled();
        expect(verificationToken()).not.toBe('');
        if (hasGuest)
            expect(subscriber).toMatchObject({
                userId: null,
                status: 'pending_verification'
            });

        await auth.api.verifyEmail({
            query: { token: verificationToken() },
            headers: new Headers({ 'user-agent': 'verification-agent' })
        });

        if (hasGuest) {
            expect(subscriber).toEqual({
                id: 'guest-id',
                userId: null,
                status: 'pending_verification'
            });
        }
        expect(calls.linkAnonymousSubscribersToUser).not.toHaveBeenCalled();
        expect(calls.ensureDefaultSubscription).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                email: account.email,
                locale: 'en',
                source: 'signup_default',
                consent: { ip: undefined, ua: 'signup-agent', version: 'hos-2940-signup-v1' }
            })
        );
    });

    it.each([
        true,
        false
    ])('uses the real OAuth callback state for a new verified account (opt-in %s)', async (newsletterOptIn) => {
        const { auth, store } = harness();
        const context = await auth.$context;
        const google = Array.isArray(context.socialProviders)
            ? context.socialProviders.find(({ id }) => id === 'google')
            : undefined;
        if (!google) throw new Error('Missing Google test provider');
        vi.spyOn(google, 'validateAuthorizationCode').mockResolvedValue({
            accessToken: 'test-access'
        });
        vi.spyOn(google, 'getUserInfo').mockResolvedValue({
            user: { email: account.email, emailVerified: true, name: 'Example' },
            data: { sub: account.id }
        });

        const start = await auth.api.signInSocial({
            body: {
                provider: 'google',
                additionalData: { newsletterOptIn, newsletterLocale: 'pt' }
            },
            asResponse: true
        });
        const { url } = await start.json();
        const state = new URL(url).searchParams.get('state');
        const cookie = start.headers
            .getSetCookie()
            .map((value) => value.split(';')[0])
            .join('; ');
        const callback = await auth.handler(
            new Request(
                `http://localhost:3001/api/auth/callback/google?code=test-code&state=${state}`,
                { headers: { cookie } }
            )
        );

        expect(callback.status).toBe(302);
        expect(store.user).toHaveLength(1);
        const expected = newsletterOptIn ? calls.ensureDefaultSubscription : calls.recordRefusal;
        const unexpected = newsletterOptIn ? calls.recordRefusal : calls.ensureDefaultSubscription;
        expect(expected).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ email: account.email, locale: 'pt' })
        );
        expect(unexpected).not.toHaveBeenCalled();
    });

    it.each([
        'host',
        'partner approval'
    ] as const)('does not capture or replay default consent for %s provisioning', async (caller) => {
        const { auth, store, verificationToken } = harness();
        vi.spyOn(productionAuth, 'getAuth').mockReturnValue(auth as unknown as productionAuth.Auth);
        const headers = new Headers();
        if (caller === 'host') {
            await hostHandler(
                { get: () => ({ id: account.id }), req: { raw: { headers } }, json: vi.fn() },
                {},
                { email: account.email, name: 'Example', password: 'Example!999' }
            );
        } else {
            await createClaimAccount({ email: account.email });
        }
        expect(store.user).toHaveLength(1);
        expect(verificationToken()).not.toBe('');
        await auth.api.verifyEmail({ query: { token: verificationToken() } });

        expect(store.user[0]?.newsletterSignupConsent ?? null).toBeNull();
        expect(calls.ensureDefaultSubscription).not.toHaveBeenCalled();
        expect(calls.recordRefusal).not.toHaveBeenCalled();
    });

    it('forwards a partner signup refusal and persists it before a failed subscriber write and bulk apply', async () => {
        const { auth, store } = harness();
        vi.spyOn(productionAuth, 'getAuth').mockReturnValue(auth as unknown as productionAuth.Auth);
        vi.spyOn(partnerApplicationModel, 'findAccountIdByEmail').mockResolvedValue(null);
        const db = getDb();
        vi.spyOn(db, 'transaction').mockImplementation(async (run) => run(db as never));
        calls.recordRefusal.mockResolvedValue({ error: { code: 'INTERNAL_ERROR' } });
        let savedAtClaim: unknown;
        calls.claimPartner.mockImplementation(async () => {
            savedAtClaim = storedConsent(store.user[0]);
        });

        const claimed = await partnerHandler(
            {
                req: {
                    header: () => undefined,
                    raw: { headers: new Headers({ 'user-agent': 'partner-form' }) }
                }
            },
            {},
            {
                partnerId: '22222222-2222-4222-8222-222222222222',
                secret: 'x'.repeat(64),
                password: 'Example!999',
                newsletterOptIn: false,
                newsletterLocale: 'pt'
            }
        );
        const persisted = storedConsent(store.user[0]);
        const bulkWriter = vi.fn().mockResolvedValue({ data: { status: 'created' } });
        const bulk = await newsletterCore.runNewsletterBulkSubscribe({
            mode: 'apply',
            service: { ensureDefaultSubscription: bulkWriter },
            model: {
                listBulkAccounts: async ({ after }) =>
                    after
                        ? []
                        : [
                              {
                                  userId: account.id,
                                  email: account.email,
                                  locale: 'pt',
                                  hasHistory: false,
                                  refusedAtSignup: persisted?.newsletterOptIn === false
                              }
                          ]
            }
        });

        expect(claimed.claimed).toBe(true);
        expect(calls.recordRefusal).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({
                email: account.email,
                locale: 'pt',
                consent: expect.objectContaining({ ua: 'partner-form' })
            })
        );
        expect(savedAtClaim).toMatchObject({ newsletterOptIn: false, locale: 'pt' });
        expect(bulk).toMatchObject({ skipped: 1, created: 0 });
        expect(bulkWriter).not.toHaveBeenCalled();
    });
});
