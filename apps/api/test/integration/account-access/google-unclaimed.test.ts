/**
 * HOS-3237, HOS-354 AC-29: signing in with Google on an account nobody claimed yet.
 *
 * The whole flow runs through the mounted routes and the real Better Auth instance (state
 * cookie, callback, linking rules, hooks). Only Google's token endpoint is replaced.
 */
import { randomUUID } from 'node:crypto';
import { accountClaimModel, accounts, emailOutbox, eq, getDb, sessions, users } from '@repo/db';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { resetAuth } from '../../../src/lib/auth';
import * as clientAccount from '../../../src/services/account-claim/client-account.service';
import { env, validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createDualInstanceHarness,
    type DualInstanceHarness,
    Jar,
    originOf
} from '../auth/dual-instance.helpers';

const captured = vi.hoisted(() => vi.fn());
vi.mock('../../../src/lib/sentry', async (importOriginal) => {
    const original = await importOriginal<typeof import('../../../src/lib/sentry')>();
    return { ...original, Sentry: { ...original.Sentry, captureMessage: captured } };
});

const ORIGINAL_DISABLE_AUTH = process.env.HOSPEDA_DISABLE_AUTH;
const ORIGINAL_FETCH = globalThis.fetch;
const SITE = originOf({ surface: 'web' });
const SIGN_IN = `${SITE}/es/auth/signin/`;
const DESTINATION = `${SITE}/es/mi-cuenta/`;

let app: ReturnType<typeof initApp>;
let harness: DualInstanceHarness;
let original: Pick<typeof env, 'HOSPEDA_GOOGLE_CLIENT_ID' | 'HOSPEDA_GOOGLE_CLIENT_SECRET'>;
/** What Google says about whoever is signing in. */
let profile: Readonly<Record<string, unknown>> = {};

const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

beforeAll(async () => {
    process.env.HOSPEDA_DISABLE_AUTH = 'false';
    validateApiEnv();
    original = {
        HOSPEDA_GOOGLE_CLIENT_ID: env.HOSPEDA_GOOGLE_CLIENT_ID,
        HOSPEDA_GOOGLE_CLIENT_SECRET: env.HOSPEDA_GOOGLE_CLIENT_SECRET
    };
    Object.assign(env, {
        HOSPEDA_GOOGLE_CLIENT_ID: 'test-client',
        HOSPEDA_GOOGLE_CLIENT_SECRET: randomUUID()
    });
    resetAuth();
    app = initApp();
    harness = createDualInstanceHarness({ app });
    await testDb.setup();
    vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = input instanceof Request ? input.url : String(input);
        if (!url.startsWith('https://oauth2.googleapis.com/token')) {
            return ORIGINAL_FETCH(input, init);
        }
        return Response.json({
            access_token: randomUUID(),
            token_type: 'Bearer',
            expires_in: 3600,
            id_token: [encode({ alg: 'RS256', typ: 'JWT' }), encode(profile), 'x'].join('.')
        });
    });
});
beforeEach(() => {
    vi.restoreAllMocks();
    captured.mockClear();
});
afterAll(async () => {
    vi.unstubAllGlobals();
    Object.assign(env, original);
    resetAuth();
    await testDb.teardown();
    process.env.HOSPEDA_DISABLE_AUTH = ORIGINAL_DISABLE_AUTH;
});

/** A whole Google sign-in, as the browser does it. */
async function signInWithGoogle(input: {
    readonly email: string;
    readonly emailVerified?: boolean;
}) {
    const jar = new Jar();
    profile = {
        sub: `google-${randomUUID()}`,
        email: input.email,
        email_verified: input.emailVerified ?? true,
        name: 'Marta'
    };
    const headers = { 'user-agent': 'vitest', origin: SITE };
    const started = await app.request('/api/auth/sign-in/social', {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({
            provider: 'google',
            callbackURL: DESTINATION,
            errorCallbackURL: SIGN_IN
        })
    });
    expect(started.status).toBe(200);
    jar.absorb({ response: started });
    const { url } = (await started.json()) as { url: string };
    const state = new URL(url).searchParams.get('state') ?? '';

    const response = await app.request(
        `/api/auth/callback/google?${new URLSearchParams({ code: 'code', state })}`,
        { headers: { ...headers, cookie: jar.header() } }
    );
    jar.absorb({ response });
    expect(response.status).toBe(302);
    return { jar, location: new URL(response.headers.get('Location') ?? '') };
}

const newEmail = () => `google-${randomUUID()}@example.com`;
const mailsOf = async (userId: string) =>
    (await getDb().select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, userId))).map(
        ({ template }) => template
    );
const sessionsOf = (userId: string) =>
    getDb().select().from(sessions).where(eq(sessions.userId, userId));
const credentialsOf = (userId: string) =>
    getDb().select().from(accounts).where(eq(accounts.userId, userId));
const accountOf = async (userId: string) =>
    (await getDb().select().from(users).where(eq(users.id, userId)))[0];

async function unclaimed() {
    const operator = await harness.createVerifiedUser({ label: 'op' });
    const email = newEmail();
    const account = await getDb().transaction((tx) =>
        accountClaimModel.createAccount(
            {
                email,
                displayName: 'Marta',
                slug: `marta-${randomUUID()}`,
                provisionedById: operator.userId,
                now: new Date()
            },
            tx
        )
    );
    if (!account) throw new Error('The account was not created');
    return { email, userId: account.id };
}

/**
 * An ordinary account that never verified its email. Written straight to the database: without a
 * mail key, signing up verifies the email in the background and can undo the state set here.
 */
async function unverified() {
    const email = newEmail();
    const [user] = await getDb()
        .insert(users)
        .values({ email, displayName: 'Marta', emailVerified: false, lifecycleState: 'ACTIVE' })
        .returning({ id: users.id });
    if (!user) throw new Error('The account was not created');
    await getDb().insert(accounts).values({
        id: randomUUID(),
        accountId: user.id,
        providerId: 'credential',
        userId: user.id
    });
    return { email, userId: user.id };
}

/** Nothing of the account opened, whatever the answer was. */
async function expectStillClosed(input: { readonly userId: string; readonly jar: Jar }) {
    expect(input.jar.valueOf({ surface: 'web', suffix: 'session_token' })).toBeUndefined();
    expect(await sessionsOf(input.userId)).toEqual([]);
    expect(await accountOf(input.userId)).toMatchObject({ emailVerified: false, claimedAt: null });
}

describe('Google on an account nobody claimed', () => {
    it('opens nothing, sends the claim link and says so', async () => {
        const { email, userId } = await unclaimed();

        const { jar, location } = await signInWithGoogle({ email: email.toUpperCase() });

        expect(await mailsOf(userId)).toEqual(['account.claim-invite']);
        expect(`${location.origin}${location.pathname}`).toBe(SIGN_IN);
        expect(Object.fromEntries(location.searchParams)).toEqual({
            error: 'account_unclaimed',
            provider: 'google'
        });
        await expectStillClosed({ userId, jar });
        expect(await credentialsOf(userId)).toEqual([]);
        expect(captured).not.toHaveBeenCalled();
    });

    it('trying again does not kill the link that was just sent', async () => {
        const { email, userId } = await unclaimed();

        await signInWithGoogle({ email });
        const { location } = await signInWithGoogle({ email });

        expect(location.searchParams.get('error')).toBe('account_unclaimed');
        expect(await mailsOf(userId)).toEqual(['account.claim-invite']);
    });

    it('sends nothing when Google did not verify the email', async () => {
        const { email, userId } = await unclaimed();

        const { jar, location } = await signInWithGoogle({ email, emailVerified: false });

        expect(location.searchParams.get('error')).toBe('account_not_linked');
        expect(await mailsOf(userId)).toEqual([]);
        await expectStillClosed({ userId, jar });
        expect(await credentialsOf(userId)).toEqual([]);
    });

    it('does not say a mail was sent when it could not be', async () => {
        const resend = vi
            .spyOn(clientAccount, 'resendClaimLink')
            .mockRejectedValue(new Error('queue down'));
        const { email, userId } = await unclaimed();

        const { jar, location } = await signInWithGoogle({ email });

        expect(resend).toHaveBeenCalledOnce();
        expect(location.searchParams.get('error')).toBe('account_not_linked');
        expect(captured).toHaveBeenCalledOnce();
        await expectStillClosed({ userId, jar });
    });
});

describe('Google on an ordinary account', () => {
    it('an unverified one is refused as before, with no mail', async () => {
        const { email, userId } = await unverified();
        const credentials = await credentialsOf(userId);

        const { jar, location } = await signInWithGoogle({ email });

        expect(location.searchParams.get('error')).toBe('account_not_linked');
        expect(captured).toHaveBeenCalledOnce();
        expect(await mailsOf(userId)).not.toContain('account.claim-invite');
        await expectStillClosed({ userId, jar });
        expect(await credentialsOf(userId)).toEqual(credentials);
    });

    it('a verified one is linked and enters', async () => {
        const { email, userId } = await harness.createVerifiedUser({ label: 'verified' });

        const { jar, location } = await signInWithGoogle({ email });

        expect(location.href).toBe(DESTINATION);
        expect(jar.valueOf({ surface: 'web', suffix: 'session_token' })).toBeDefined();
        expect((await credentialsOf(userId)).map(({ providerId }) => providerId)).toContain(
            'google'
        );
    });
});
