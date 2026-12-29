/**
 * HOS-3349 (A3.12): offering an agreement to an email without an account creates the unclaimed
 * account and the agreement together, or neither (AC-18.1, 18.2, 18.3, 18.7).
 *
 * Real rows, real connections and real Better Auth; only Google's token endpoint is replaced.
 */
import { randomUUID } from 'node:crypto';
import { inspect } from 'node:util';
import {
    accountAccessGrants,
    accountClaimInvites,
    accounts,
    agreements,
    emailOutbox,
    eq,
    getDb,
    plans,
    planVersions,
    sql,
    userRole,
    users
} from '@repo/db';
import { type AgreementCreateRequest, PermissionEnum, VerticalEnum } from '@repo/schemas';
import {
    type AgreementOfferPorts,
    createAgreementOffer,
    readOwnAgreements
} from '@repo/service-core';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { resetAuth } from '../../../src/lib/auth';
import { claimTokenOf } from '../../../src/services/account-claim/account-claim-token';
import { buildAgreementOfferPorts } from '../../../src/services/agreement-offer/agreement-offer-ports';
import { env, validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createDualInstanceHarness,
    type DualInstanceHarness,
    Jar,
    originOf
} from '../auth/dual-instance.helpers';

const PASSWORD = ['Mi-clave-propia', '1!'].join('-');
const ORIGINAL_FETCH = globalThis.fetch;
const SITE = originOf({ surface: 'web' });
const HEADERS = { 'content-type': 'application/json', origin: SITE, 'user-agent': 'vitest' };
let app: ReturnType<typeof initApp>;
let harness: DualInstanceHarness;
let original: Pick<typeof env, 'HOSPEDA_GOOGLE_CLIENT_ID' | 'HOSPEDA_GOOGLE_CLIENT_SECRET'>;
let googleProfile: Readonly<Record<string, unknown>> = {};
const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');

beforeAll(async () => {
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
        if (!url.startsWith('https://oauth2.googleapis.com/token'))
            return ORIGINAL_FETCH(input, init);
        return Response.json({
            access_token: randomUUID(),
            token_type: 'Bearer',
            expires_in: 3600,
            id_token: [encode({ alg: 'RS256', typ: 'JWT' }), encode(googleProfile), 'x'].join('.')
        });
    });
});
afterAll(async () => {
    vi.unstubAllGlobals();
    Object.assign(env, original);
    resetAuth();
    await testDb.teardown();
});

/** A staff member who holds the agreements permission and nothing that would imply it. */
async function staff() {
    const { userId } = await harness.createVerifiedUser({ label: 'staff' });
    return { id: userId, roles: [], permissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS] };
}

/** A venue line over a private plan version of its own. */
async function line() {
    const vertical = VerticalEnum.VENUE;
    const originPlanId = randomUUID();
    const planId = randomUUID();
    const planVersionId = randomUUID();
    const db = getDb();
    await db
        .insert(plans)
        .values({ id: originPlanId, vertical, slug: originPlanId, name: 'Public origin' });
    await db.insert(plans).values({
        id: planId,
        vertical,
        slug: planId,
        name: 'Private plan',
        visibility: 'PRIVATE',
        originPlanId
    });
    await db.insert(planVersions).values({
        id: planVersionId,
        planId,
        vertical,
        visibility: 'PRIVATE',
        rank: 0,
        sellable: false,
        current: true,
        trialDays: 0,
        allowsPause: false
    });
    return { vertical, planVersionId };
}

const newEmail = () => `new-customer-${randomUUID()}@example.com`;

async function requestFor(
    email: string,
    overrides: Partial<AgreementCreateRequest> = {}
): Promise<AgreementCreateRequest> {
    return {
        customer: { kind: 'NEW', email, name: 'Marta Gómez', customerAsked: true },
        tradeName: 'Costa Group',
        paymentMethod: 'CARD',
        cycle: 'monthly',
        amountMinor: 50_000,
        graceDays: 5,
        lines: [await line()],
        items: [],
        ...overrides
    };
}

const offer = (
    actor: Awaited<ReturnType<typeof staff>>,
    request: AgreementCreateRequest,
    ports: AgreementOfferPorts = buildAgreementOfferPorts()
) => createAgreementOffer({ actor, request }, ports);

const accountsOf = (email: string) =>
    getDb().select().from(users).where(sql`lower(${users.email}) = lower(${email})`);
const agreementsOf = (userId: string) =>
    getDb().select().from(agreements).where(eq(agreements.customerUserId, userId));
const mailsTo = (email: string) =>
    getDb()
        .select()
        .from(emailOutbox)
        .where(sql`lower(${emailOutbox.recipientEmail}) = lower(${email})`);
const credentialsOf = (userId: string) =>
    getDb().select().from(accounts).where(eq(accounts.userId, userId));

/** Offers to a fresh email and returns the account it created. */
async function offered() {
    const email = newEmail();
    const actor = await staff();
    const result = await offer(actor, await requestFor(email));
    const [account] = await accountsOf(email);
    if (!account) throw new Error('No account was created');
    return { email, actor, account, ...result };
}

/** A promise and the function that settles it. */
function signal() {
    let fire: () => void = () => {};
    const done = new Promise<void>((resolve) => {
        fire = resolve;
    });
    return { done, fire };
}

/** Lets `parties` offers reach the account creation before any of them inserts. */
function barrier(parties: number) {
    let arrived = 0;
    const gate = signal();
    return async () => {
        arrived += 1;
        if (arrived >= parties) gate.fire();
        await gate.done;
    };
}

/** Polls until some backend waits on a lock, so a race is real and not a matter of timing. */
async function waitForLockWaiter() {
    await vi.waitFor(
        async () => {
            const result = await getDb().execute(
                sql`SELECT count(*)::int AS waiting FROM pg_stat_activity
                    WHERE datname = current_database() AND wait_event_type = 'Lock'`
            );
            expect(Number(result.rows[0]?.waiting)).toBeGreaterThan(0);
        },
        { timeout: 15_000, interval: 25 }
    );
}

const signUp = (email: string) =>
    app.request('/api/auth/sign-up/email', {
        method: 'POST',
        headers: HEADERS,
        body: JSON.stringify({ email, password: PASSWORD, name: 'Marta' })
    });

describe('AC-18.1 an email with no account', () => {
    it('creates an unclaimed account and the agreement, and sends no account mail', async () => {
        const email = newEmail();
        const actor = await staff();

        const result = await offer(actor, await requestFor(`  ${email.toUpperCase()} `));

        const rows = await accountsOf(email);
        expect(rows).toHaveLength(1);
        const account = rows[0];
        if (!account) throw new Error('No account');
        expect(account).toMatchObject({
            email,
            displayName: 'Marta Gómez',
            emailVerified: false,
            claimedAt: null,
            provisionedById: actor.id
        });
        expect(account.provisionedAt).toBeInstanceOf(Date);
        const roles = await getDb().select().from(userRole).where(eq(userRole.userId, account.id));
        expect(roles.map(({ role }) => role)).toEqual(['USER']);
        expect(await credentialsOf(account.id)).toEqual([]);
        expect((await agreementsOf(account.id)).map(({ id, status }) => [id, status])).toEqual([
            [result.agreementId, 'OFFERED']
        ]);
        expect(await mailsTo(email)).toEqual([]);
    });

    it('needs only the agreements permission, and refuses without it before creating', async () => {
        const email = newEmail();
        const { userId } = await harness.createVerifiedUser({ label: 'nobody' });
        const nobody = {
            id: userId,
            roles: [],
            permissions: [PermissionEnum.ACCOUNT_ACT_AS_CREATE]
        };

        const real = buildAgreementOfferPorts();
        const createCustomerAccount = vi.fn(real.createCustomerAccount);

        await expect(
            offer(nobody, await requestFor(email), { ...real, createCustomerAccount })
        ).rejects.toMatchObject({ code: 'FORBIDDEN' });
        // Refused before anything runs, not rolled back after creating the account.
        expect(createCustomerAccount).not.toHaveBeenCalled();
        expect(await accountsOf(email)).toEqual([]);
    });

    it('a missing port is an explicit error', async () => {
        const email = newEmail();
        const { createCustomerAccount: _missing, ...rest } = buildAgreementOfferPorts();

        await expect(
            offer(await staff(), await requestFor(email), rest as AgreementOfferPorts)
        ).rejects.toMatchObject({ code: 'CONFIGURATION_ERROR' });
        expect(await accountsOf(email)).toEqual([]);
    });
});

describe('AC-18.2 nothing is left behind', () => {
    it('a line that fails after the account was created leaves no account and no mail', async () => {
        const email = newEmail();
        const actor = await staff();
        const request = await requestFor(email);
        await getDb().execute(sql`CREATE FUNCTION hos3349_fail() RETURNS trigger
            LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'line rejected'; END $$`);
        await getDb().execute(sql`CREATE TRIGGER hos3349_fail BEFORE INSERT
            ON agreement_version_line FOR EACH ROW EXECUTE FUNCTION hos3349_fail()`);

        try {
            await expect(offer(actor, request)).rejects.toThrow();
        } finally {
            await getDb().execute(sql`DROP TRIGGER hos3349_fail ON agreement_version_line`);
            await getDb().execute(sql`DROP FUNCTION hos3349_fail()`);
        }

        expect(await accountsOf(email)).toEqual([]);
        expect(
            await getDb()
                .select()
                .from(accountAccessGrants)
                .where(eq(accountAccessGrants.granteeUserId, actor.id))
        ).toEqual([]);
        expect(await mailsTo(email)).toEqual([]);
    });

    it.each([
        ['CARD', 5],
        ['MANUAL', null]
    ] as const)('a %s offer whose account creation fails in the database names no email', async (paymentMethod, graceDays) => {
        const email = newEmail();
        const request = await requestFor(email, { paymentMethod, graceDays });
        const actor = await staff();
        await getDb().execute(sql`CREATE FUNCTION hos3349_grant_fail() RETURNS trigger
            LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'grant rejected'; END $$`);
        await getDb().execute(sql`CREATE TRIGGER hos3349_grant_fail BEFORE INSERT
            ON account_access_grant FOR EACH ROW EXECUTE FUNCTION hos3349_grant_fail()`);

        let failure: unknown;
        try {
            failure = await offer(actor, request).catch((error: unknown) => error);
        } finally {
            await getDb().execute(sql`DROP TRIGGER hos3349_grant_fail ON account_access_grant`);
            await getDb().execute(sql`DROP FUNCTION hos3349_grant_fail()`);
        }

        expect(failure).toMatchObject({
            code: 'INTERNAL_ERROR',
            reason: 'AGREEMENT_ACCOUNT_WRITE_FAILED',
            message: expect.stringContaining('sqlstate: P0001')
        });
        expect(inspect(failure, { depth: 10 }).toLowerCase()).not.toContain(email);
        expect(await accountsOf(email)).toEqual([]);
    });

    it('a refused offer leaves no account', async () => {
        const email = newEmail();

        await expect(
            offer(await staff(), await requestFor(email, { amountMinor: 1 }))
        ).rejects.toMatchObject({ reason: 'AGREEMENT_AMOUNT_OUT_OF_RANGE' });
        expect(await accountsOf(email)).toEqual([]);
    });
});

describe('AC-18.3 the email already has an account', () => {
    it.each([
        ['stored in lower case, submitted in capitals', (email: string) => email],
        ['stored with capitals', (email: string) => email.replace('new-', 'New-')]
    ])('answers 409 with the id alone and changes nothing: %s', async (_name, stored) => {
        const email = newEmail();
        const [existing] = await getDb()
            .insert(users)
            .values({ email: stored(email), displayName: 'Somebody', emailVerified: true })
            .returning();
        if (!existing) throw new Error('No account');

        const refusal = await offer(await staff(), await requestFor(email.toUpperCase())).catch(
            (error: unknown) => error
        );

        expect(refusal).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_CUSTOMER_EXISTS'
        });
        expect((refusal as { details: unknown }).details).toEqual({ userId: existing.id });
        expect(await accountsOf(email)).toEqual([existing]);
        expect(await agreementsOf(existing.id)).toEqual([]);
    });

    it('two offers for one new email at once leave one account and one agreement', async () => {
        const email = newEmail();
        const actor = await staff();
        const arrive = barrier(2);
        const real = buildAgreementOfferPorts();
        const ports: AgreementOfferPorts = {
            ...real,
            createCustomerAccount: async (input) => {
                await arrive();
                return real.createCustomerAccount(input);
            }
        };
        const [first, second] = [await requestFor(email), await requestFor(email)];

        const results = await Promise.allSettled([
            offer(actor, first, ports),
            offer(actor, second, ports)
        ]);

        const rows = await accountsOf(email);
        expect(rows).toHaveLength(1);
        const userId = rows[0]?.id ?? '';
        expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
        const lost = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
        expect(lost?.reason).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'AGREEMENT_CUSTOMER_EXISTS',
            details: { userId }
        });
        expect(await agreementsOf(userId)).toHaveLength(1);
    });

    it('a sign-up racing the offer leaves one account and answers no 500', async () => {
        const email = newEmail();
        const actor = await staff();
        const real = buildAgreementOfferPorts();
        const inserted = signal();
        const held = signal();
        const offering = offer(actor, await requestFor(email), {
            ...real,
            createCustomerAccount: async (input) => {
                const result = await real.createCustomerAccount(input);
                inserted.fire();
                await held.done;
                return result;
            }
        });
        await inserted.done;

        const signingUp = signUp(email);
        await waitForLockWaiter();
        held.fire();
        const [, response] = await Promise.all([offering, signingUp]);

        expect(response.status).toBeLessThan(500);
        const rows = await accountsOf(email);
        expect(rows).toHaveLength(1);
        expect(rows[0]?.provisionedById).toBe(actor.id);
        expect(await credentialsOf(rows[0]?.id ?? '')).toEqual([]);
    });
});

describe('AC-18.7 the customer signs up later', () => {
    const sendsClaim = (userId: string) =>
        vi.waitFor(async () => {
            const mails = await getDb()
                .select()
                .from(emailOutbox)
                .where(eq(emailOutbox.recipientUserId, userId));
            expect(mails.map(({ template }) => template)).toEqual(['account.claim-invite']);
        }, 10_000);

    it('by password: claim link, no second account, and the agreement once claimed', async () => {
        const { email, account, agreementId } = await offered();

        const response = await signUp(email);

        expect(response.status).toBeLessThan(500);
        await sendsClaim(account.id);
        expect(await accountsOf(email)).toHaveLength(1);
        expect(await credentialsOf(account.id)).toEqual([]);
        const [invite] = await getDb()
            .select()
            .from(accountClaimInvites)
            .where(eq(accountClaimInvites.userId, account.id));
        const claimed = await app.request('/api/v1/public/account-claim', {
            method: 'POST',
            headers: { ...HEADERS, cookie: new Jar().header() },
            body: JSON.stringify({
                token: claimTokenOf({ inviteId: invite?.id ?? '' }),
                password: PASSWORD,
                acceptTerms: true
            })
        });
        expect(claimed.status).toBe(200);
        const mine = await readOwnAgreements({ userId: account.id, now: new Date() });
        expect(JSON.stringify(mine)).toContain(agreementId);
    });

    it('by Google: claim link, nothing linked and no second account', async () => {
        const { email, account } = await offered();
        googleProfile = {
            sub: `google-${randomUUID()}`,
            email: email.toUpperCase(),
            email_verified: true,
            name: 'Marta'
        };
        const jar = new Jar();
        const started = await app.request('/api/auth/sign-in/social', {
            method: 'POST',
            headers: HEADERS,
            body: JSON.stringify({
                provider: 'google',
                callbackURL: `${SITE}/es/mi-cuenta/`,
                errorCallbackURL: `${SITE}/es/auth/signin/`
            })
        });
        jar.absorb({ response: started });
        const { url } = (await started.json()) as { url: string };
        const state = new URL(url).searchParams.get('state') ?? '';

        await app.request(
            `/api/auth/callback/google?${new URLSearchParams({ code: 'code', state })}`,
            { headers: { ...HEADERS, cookie: jar.header() } }
        );

        await sendsClaim(account.id);
        expect(await accountsOf(email)).toHaveLength(1);
        expect(await credentialsOf(account.id)).toEqual([]);
    });
});
