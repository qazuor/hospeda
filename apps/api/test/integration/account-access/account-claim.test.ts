/**
 * HOS-354 §6.7: accounts an operator creates and their customer claims. Real Better Auth, real
 * cookies and real rows; only the coverage answer of the publication is controlled.
 */
import {
    accommodations,
    accountAccessGrants,
    accountClaimInvites,
    accountClaimListings,
    accountClaimModel,
    accounts,
    agreements,
    agreementVersions,
    emailOutbox,
    eq,
    getDb,
    notificationLog,
    plans,
    planVersions,
    rolePermission,
    subscriptions,
    trials,
    userPermission,
    userRole,
    users,
    withTransaction
} from '@repo/db';
import { PermissionEnum, PublicationStatusEnum, RoleEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { getAuth } from '../../../src/lib/auth';
import { removeUnclaimedAccount } from '../../../src/services/account-claim/account-claim.service';
import { resumeClaimPublication } from '../../../src/services/account-claim/account-claim-publication';
import {
    claimPreviewTokenOf,
    claimTokenOf,
    digestClaimToken
} from '../../../src/services/account-claim/account-claim-token';
import {
    createClientAccountInTx,
    resendClaimLink
} from '../../../src/services/account-claim/client-account.service';
import { sweepUnclaimedAccounts } from '../../../src/services/account-claim/unclaimed-account-sweep';
import {
    bouncedAddressLog,
    fingerprintAddress
} from '../../../src/services/email-outbox/bounced-address-log';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    createDualInstanceHarness,
    type DualInstanceHarness,
    grantRole,
    Jar,
    originOf,
    rebuildAuthInstances
} from '../auth/dual-instance.helpers';
import { seededPermissionsFor } from '../helpers/seeded-role-permissions';
import {
    createListing,
    createVerticalDestination,
    createVerticalListing,
    ensureAccommodationCatalog,
    ensurePublicationCatalog,
    publicationControls,
    resetPublicationControls
} from '../listing-publication/publication-routes.helpers';

vi.mock('../../../src/utils/listing-publication/ports', async (importOriginal) => {
    const { buildMatrixPublicationPorts } = await import(
        '../listing-publication/publication-routes.helpers'
    );
    return buildMatrixPublicationPorts(await importOriginal());
});

const ACCESS = '/api/v1/protected/account-access';
const CLAIM = '/api/v1/public/account-claim';
const PASSWORD = ['Mi-clave-propia', '1!'].join('-');
const DAY = 86_400_000;
let app: ReturnType<typeof initApp>;
let harness: DualInstanceHarness;
let counter = 0;
const ORIGINAL_DISABLE_AUTH = process.env.HOSPEDA_DISABLE_AUTH;

beforeAll(async () => {
    process.env.HOSPEDA_DISABLE_AUTH = 'false';
    validateApiEnv();
    app = initApp();
    harness = createDualInstanceHarness({ app });
    await testDb.setup();
    await ensureAccommodationCatalog();
    // What the first draft gives its owner, read from the production seed.
    await getDb()
        .insert(rolePermission)
        .values(
            seededPermissionsFor({ role: RoleEnum.HOST }).map((permission) => ({
                role: RoleEnum.HOST,
                permission
            }))
        )
        .onConflictDoNothing();
});
beforeEach(() => {
    resetPublicationControls();
    publicationControls.covered = true;
    publicationControls.limit = 5;
});
afterAll(async () => {
    rebuildAuthInstances({ useSecureCookies: false });
    await testDb.teardown();
    process.env.HOSPEDA_DISABLE_AUTH = ORIGINAL_DISABLE_AUTH;
});

async function call(input: {
    readonly jar?: Jar;
    readonly path: string;
    readonly method?: string;
    readonly body?: unknown;
    readonly headers?: Record<string, string>;
}) {
    const { jar = new Jar(), path, method = 'POST', body, headers } = input;
    const response = await app.request(path, {
        method,
        headers: {
            'content-type': 'application/json',
            'user-agent': 'vitest',
            cookie: jar.header(),
            origin: originOf({ surface: 'web' }),
            ...headers
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) })
    });
    jar.absorb({ response });
    const text = await response.text();
    return { status: response.status, body: text ? JSON.parse(text) : null, response };
}

const newEmail = () => {
    counter += 1;
    return `claim-${Date.now()}-${counter}@example.com`;
};
const accountOf = async (id: string) =>
    (await getDb().select().from(users).where(eq(users.id, id)))[0];
const credentialsOf = async (id: string) =>
    getDb().select().from(accounts).where(eq(accounts.userId, id));
const mailsOf = async (userId: string) =>
    getDb().select().from(emailOutbox).where(eq(emailOutbox.recipientUserId, userId));
const templatesOf = async (userId: string) =>
    (await mailsOf(userId)).map(({ template }) => template);
const invitesOf = async (userId: string) =>
    getDb().select().from(accountClaimInvites).where(eq(accountClaimInvites.userId, userId));
const liveTokenOf = async (userId: string) => {
    const live = (await invitesOf(userId)).find((row) => !row.cancelledAt && !row.consumedAt);
    if (!live) throw new Error('No live invite');
    return claimTokenOf({ inviteId: live.id });
};
const listingOf = async (id: string) =>
    (await getDb().select().from(accommodations).where(eq(accommodations.id, id)))[0];

async function operator() {
    const op = await harness.createVerifiedUser({ label: 'op' });
    await grantRole({ userId: op.userId, role: RoleEnum.SUPER_ADMIN });
    const jar = new Jar();
    expect((await harness.signIn({ jar, surface: 'web', email: op.email })).status).toBe(200);
    return { op, jar };
}

/** Seeds a bare agreement for an unclaimed account (HOS-3347, AC-18.6). */
async function seedAgreement(input: {
    readonly userId: string;
    readonly createdBy: string;
    readonly status: 'OFFERED' | 'ACTIVE' | 'ENDED' | 'WITHDRAWN';
    /** When an `ACTIVE` one was activated; now unless said otherwise. */
    readonly activatedAt?: Date;
}): Promise<void> {
    const now = new Date();
    const closed = input.status === 'ENDED' || input.status === 'WITHDRAWN';
    const agreementId = crypto.randomUUID();
    await getDb()
        .insert(agreements)
        .values({
            id: agreementId,
            customerUserId: input.userId,
            tradeName: 'Test agreement',
            status: input.status,
            createdBy: input.createdBy,
            endedAt: closed ? now : null,
            endReason:
                input.status === 'WITHDRAWN'
                    ? 'WITHDRAWN'
                    : input.status === 'ENDED'
                      ? 'STAFF_CANCELLED'
                      : null
        });
    if (input.status !== 'ACTIVE') return;
    await getDb()
        .insert(agreementVersions)
        .values({
            id: crypto.randomUUID(),
            agreementId,
            versionNumber: 1,
            paymentMethod: 'CARD',
            amountMinor: 1500,
            cycle: 'monthly',
            graceDays: 7,
            changeKind: 'INITIAL',
            status: 'ACTIVE',
            activatedAt: input.activatedAt ?? now,
            createdBy: input.createdBy
        });
}

/** An account just created, with one draft. */
async function prepared(options: { readonly complete?: boolean } = {}) {
    const { op, jar } = await operator();
    const email = newEmail();
    const created = await call({
        jar,
        path: `${ACCESS}/accounts`,
        body: { email, name: 'Marta Gómez', customerAsked: true }
    });
    expect(created.body?.error).toBeUndefined();
    expect(created.status).toBe(201);
    const accountId: string = created.body.data.accountId;
    const destinationId = await createVerticalDestination();
    const listingId = await createListing({
        ownerId: accountId,
        destinationId,
        status: PublicationStatusEnum.DRAFT,
        ...options
    });
    return { op, jar, email, accountId, listingId, destinationId };
}

type Prepared = Awaited<ReturnType<typeof prepared>>;
const invite = (input: Prepared, listingIds: readonly string[] = [input.listingId]) =>
    call({
        jar: input.jar,
        path: `${ACCESS}/accounts/${input.accountId}/invite`,
        body: { listings: listingIds.map((id) => ({ vertical: 'accommodation', id })) }
    });

/** An account whose customer already got the link. */
async function invited() {
    const account = await prepared();
    expect((await invite(account)).status).toBe(200);
    return { ...account, token: await liveTokenOf(account.accountId) };
}

const claim = (token: string, jar = new Jar()) =>
    call({ jar, path: CLAIM, body: { token, password: PASSWORD, acceptTerms: true } });

describe('creating the account', () => {
    it('AC-23 has no password, no verified email, no claim and no mail', async () => {
        const { op, accountId } = await prepared();

        const row = await accountOf(accountId);
        expect(row).toMatchObject({
            emailVerified: false,
            claimedAt: null,
            provisionedById: op.userId
        });
        expect(row?.provisionedAt).toBeInstanceOf(Date);
        expect(await credentialsOf(accountId)).toEqual([]);
        expect(await mailsOf(accountId)).toEqual([]);
        const [grant] = await getDb()
            .select()
            .from(accountAccessGrants)
            .where(eq(accountAccessGrants.subjectUserId, accountId));
        expect(grant).toMatchObject({
            granteeUserId: op.userId,
            status: 'APPROVED',
            origin: 'CREATED'
        });
    });

    it('AC-28 a taken email answers 409 and changes nothing', async () => {
        const { jar } = await operator();
        const client = await harness.createVerifiedUser({ label: 'taken' });
        const before = await accountOf(client.userId);

        const response = await call({
            jar,
            path: `${ACCESS}/accounts`,
            body: { email: client.email.toUpperCase(), name: 'Otro', customerAsked: true }
        });

        expect(response.status).toBe(409);
        expect(response.body.error.reason).toBe('ACCOUNT_EXISTS');
        // The sign-up of the fixture may still touch `updatedAt` in the background.
        expect({ ...(await accountOf(client.userId)), updatedAt: null }).toEqual({
            ...before,
            updatedAt: null
        });
    });

    it('needs the permission and the declaration', async () => {
        const { jar } = await operator();
        const plain = await harness.createVerifiedUser({ label: 'plain' });
        const plainJar = new Jar();
        await harness.signIn({ jar: plainJar, surface: 'web', email: plain.email });
        const body = { email: newEmail(), name: 'Marta', customerAsked: true };

        const denied = await call({ jar: plainJar, path: `${ACCESS}/accounts`, body });
        const undeclared = await call({
            jar,
            path: `${ACCESS}/accounts`,
            body: { ...body, customerAsked: false }
        });

        expect(denied.status).toBe(403);
        expect(undeclared.status).toBe(400);
    });

    it('a caller transaction that aborts leaves no user, role or access', async () => {
        const { op } = await operator();
        const email = newEmail();
        let createdUserId: string | null = null;

        await expect(
            withTransaction(async (tx) => {
                const result = await createClientAccountInTx({
                    tx,
                    operatorId: op.userId,
                    data: { email, name: 'Marta Gómez', customerAsked: true },
                    now: new Date()
                });
                if ('conflict' in result) throw new Error('unexpected conflict');
                createdUserId = result.userId;
                throw new Error('abort the caller transaction');
            })
        ).rejects.toThrow('abort the caller transaction');

        expect(createdUserId).not.toBeNull();
        const userId = createdUserId;
        if (userId === null) throw new Error('expected a created user id');
        expect(await getDb().select().from(users).where(eq(users.email, email))).toEqual([]);
        expect(await getDb().select().from(userRole).where(eq(userRole.userId, userId))).toEqual(
            []
        );
        expect(
            await getDb()
                .select()
                .from(accountAccessGrants)
                .where(eq(accountAccessGrants.subjectUserId, userId))
        ).toEqual([]);
    });

    it('a second claim of the same email in the caller transaction returns the existing account', async () => {
        const { op } = await operator();
        const email = newEmail();

        await withTransaction(async (tx) => {
            const first = await createClientAccountInTx({
                tx,
                operatorId: op.userId,
                data: { email, name: 'Marta Gómez', customerAsked: true },
                now: new Date()
            });
            if ('conflict' in first) throw new Error('unexpected conflict on the first claim');
            const second = await createClientAccountInTx({
                tx,
                operatorId: op.userId,
                data: { email, name: 'Otra persona', customerAsked: true },
                now: new Date()
            });
            // The unique index resolves the race inside the transaction without aborting it,
            // and the conflict carries the id the offer publishes as `details.userId`.
            expect(second).toEqual({ conflict: 'ACCOUNT_EXISTS', userId: first.userId });
        });

        const rows = await getDb().select().from(users).where(eq(users.email, email));
        expect(rows).toHaveLength(1);
        expect(
            await getDb()
                .select()
                .from(userRole)
                .where(eq(userRole.userId, rows[0]?.id ?? ''))
        ).toHaveLength(1);
    });

    it('is listed as unclaimed, with when the link was sent', async () => {
        const account = await prepared();
        const mine = async () =>
            (await call({ jar: account.jar, path: `${ACCESS}/mine`, method: 'GET' })).body.data
                .items[0].unclaimed;

        expect(await mine()).toEqual({ accountId: account.accountId, invitedAt: null });
        await invite(account);
        expect((await mine()).invitedAt).not.toBeNull();
        await claim(await liveTokenOf(account.accountId));
        expect(await mine()).toBeNull();
    });
});

describe('preparing it', () => {
    it('AC-24 the operator edits a draft but cannot publish it, even confirming', async () => {
        const { jar, email, accountId, destinationId } = await prepared();
        const entered = await call({
            jar,
            path: `${ACCESS}/sessions`,
            body: { email, reason: 'Pidió que le carguemos la ficha' }
        });
        expect(entered.status).toBe(201);

        // The first draft is what makes the customer a host, whoever types it.
        const draft = await call({
            jar,
            path: '/api/v1/protected/host-onboarding/start',
            body: {
                name: 'Cabañas del Arroyo',
                summary: 'Cuatro cabañas frente al arroyo',
                type: 'CABIN',
                destinationId
            }
        });
        expect(draft.body?.error).toBeUndefined();
        const listingId: string = draft.body.data.accommodationId;
        const edit = await call({
            jar,
            path: `/api/v1/protected/accommodations/${listingId}`,
            method: 'PATCH',
            body: { name: 'Cabañas del Río' }
        });
        const publish = await call({
            jar,
            path: `/api/v1/protected/accommodations/${listingId}/publish`,
            body: {},
            headers: { 'x-act-as-confirm': 'true' }
        });

        expect(edit.body?.error).toBeUndefined();
        expect(edit.status).toBe(200);
        expect(publish.status).toBe(403);
        expect(publish.body.error.reason).toBe('ACCOUNT_UNCLAIMED');
        const listing = await listingOf(listingId);
        expect(listing).toMatchObject({ publicationStatus: 'DRAFT', ownerId: accountId });
        expect((await accountOf(accountId))?.claimedAt).toBeNull();
    });

    it('AC-32 an incomplete listing cannot be chosen, and a foreign one does not exist', async () => {
        const account = await prepared({ complete: false });
        const other = await prepared();

        const listed = await call({
            jar: account.jar,
            path: `${ACCESS}/accounts/${account.accountId}/listings`,
            method: 'GET'
        });
        const incomplete = await invite(account);
        const foreign = await invite(account, [other.listingId]);

        expect(listed.body.data.listings).toMatchObject([
            { id: account.listingId, ready: false, chosen: false }
        ]);
        expect(incomplete.status).toBe(400);
        expect(incomplete.body.error.reason).toBe('LISTING_INCOMPLETE');
        expect(foreign.status).toBe(404);
        expect(await invitesOf(account.accountId)).toEqual([]);
    });

    it('an operator without access to the account gets 404', async () => {
        const account = await prepared();
        const stranger = await harness.createVerifiedUser({ label: 'stranger' });
        await getDb()
            .insert(userPermission)
            .values(
                [PermissionEnum.ACCOUNT_ACT_AS, PermissionEnum.ACCOUNT_ACT_AS_CREATE].map(
                    (permission) => ({ userId: stranger.userId, permission })
                )
            );
        const jar = new Jar();
        await harness.signIn({ jar, surface: 'web', email: stranger.email });

        expect((await invite({ ...account, jar })).status).toBe(404);
    });

    it('the mail queue stores no link', async () => {
        const { accountId, token } = await invited();

        expect(await templatesOf(accountId)).toEqual(['account.claim-invite']);
        expect(JSON.stringify(await mailsOf(accountId))).not.toContain(token);
    });

    it('fixing the email cancels the link, and a taken one is refused', async () => {
        const account = await invited();
        const email = newEmail();
        const path = `${ACCESS}/accounts/${account.accountId}/email`;
        const taken = await call({
            jar: account.jar,
            path,
            method: 'PATCH',
            body: { email: account.op.email }
        });
        const fixed = await call({ jar: account.jar, path, method: 'PATCH', body: { email } });

        expect(taken.status).toBe(409);
        expect(fixed.status).toBe(200);
        expect((await accountOf(account.accountId))?.email).toBe(email);
        expect((await claim(account.token)).status).toBe(404);
    });
});

describe('claiming it', () => {
    it('AC-25 AC-27 AC-30 opening does not use the link; accepting once does everything', async () => {
        const { email, accountId, listingId, token } = await invited();
        const view = () => call({ path: `${CLAIM}/view`, body: { token } });
        await view();
        const seen = await view();
        expect(seen.status).toBe(200);
        expect(seen.response.headers.get('cache-control')).toContain('no-store');
        expect(seen.body.data).toMatchObject({ email, name: 'Marta Gómez' });
        const { previewToken } = seen.body.data.listings[0];
        const [live] = await invitesOf(accountId);
        expect(previewToken).toBe(claimPreviewTokenOf({ inviteId: live?.id ?? '', listingId }));
        expect(seen.body.data.trials[0].days).toBeGreaterThan(0);
        const opened = await call({
            path: '/api/v1/public/listing-preview/view',
            body: { token: previewToken }
        });
        expect(opened.status).toBe(200);
        // The preview token gives nothing else.
        expect((await claim(previewToken)).status).toBe(404);

        const [first, second] = await Promise.all([claim(token), claim(token)]);

        const [won, lost] = first.status === 200 ? [first, second] : [second, first];
        expect([won.status, lost.status]).toEqual([200, 404]);
        expect(won.body.data).toMatchObject({
            signedIn: true,
            listings: [{ id: listingId, state: 'PUBLISHED', reason: null }]
        });
        expect((await listingOf(listingId))?.publicationStatus).toBe('PUBLISHED');
        const row = await accountOf(accountId);
        expect(row?.emailVerified).toBe(true);
        expect(row?.claimedAt).toBeInstanceOf(Date);
        expect(await credentialsOf(accountId)).toHaveLength(1);
    });

    it('the answer of the claim carries the session, and the password is the chosen one', async () => {
        const { email, accountId, token } = await invited();
        const jar = new Jar();

        expect((await claim(token, jar)).status).toBe(200);
        const status = await call({ jar, path: '/api/v1/protected/profile/status', method: 'GET' });
        expect(status.body.data).toMatchObject({ profileCompleted: false, termsAccepted: true });

        expect((await harness.me({ jar, surface: 'web' })).actorId).toBe(accountId);
        const later = new Jar();
        const signedIn = await harness.signIn({
            jar: later,
            surface: 'web',
            email,
            password: PASSWORD
        });
        expect(signedIn.status).toBe(200);
    });

    it('needs the terms and a strong password, and neither attempt uses the link', async () => {
        const { token } = await invited();

        for (const body of [
            { token, password: PASSWORD, acceptTerms: false },
            { token, password: 'corta', acceptTerms: true }
        ]) {
            expect((await call({ path: CLAIM, body })).status).toBe(400);
        }
        expect((await claim(token)).status).toBe(200);
    });

    it('AC-26 every link that is worth nothing answers the same', async () => {
        const replaced = await invited();
        await invite(replaced);
        const expired = await invited();
        await getDb()
            .update(accountClaimInvites)
            .set({
                createdAt: new Date(Date.now() - 2 * DAY),
                expiresAt: new Date(Date.now() - DAY)
            })
            .where(eq(accountClaimInvites.userId, expired.accountId));
        const used = await invited();
        await claim(used.token);
        const unknown = claimTokenOf({ inviteId: 'nope' });

        for (const path of [`${CLAIM}/view`, CLAIM, `${CLAIM}/reject`]) {
            const answers: string[] = [];
            for (const token of [replaced.token, expired.token, used.token, unknown]) {
                const { status, body } = await call({
                    path,
                    body: { token, password: PASSWORD, acceptTerms: true }
                });
                expect(status).toBe(404);
                answers.push(JSON.stringify(body.error));
            }
            expect(new Set(answers).size).toBe(1);
        }
    });

    it('AC-31 a refused listing does not undo the claim, and the operator is told', async () => {
        const account = await prepared();
        const second = await createListing({
            ownerId: account.accountId,
            destinationId: account.destinationId,
            status: PublicationStatusEnum.DRAFT
        });
        await invite(account, [account.listingId, second]);
        const token = await liveTokenOf(account.accountId);
        // The operator emptied one between the invite and the claim.
        await getDb()
            .update(accommodations)
            .set({ extraInfo: null })
            .where(eq(accommodations.id, second));

        const response = await claim(token);

        expect(response.status).toBe(200);
        const states = Object.fromEntries(
            response.body.data.listings.map((item: { id: string; state: string }) => [
                item.id,
                item.state
            ])
        );
        expect(states).toEqual({ [account.listingId]: 'PUBLISHED', [second]: 'FAILED' });
        const refused = response.body.data.listings.find(
            (item: { id: string }) => item.id === second
        );
        expect(refused.reason).toMatch(/^PUBLISH_REQUIREMENTS_MISSING:capacity,/);
        expect(await templatesOf(account.op.userId)).toContain('account.claim-operator');
        expect((await accountOf(account.accountId))?.claimedAt).toBeInstanceOf(Date);
    });

    it('AC-33 signing in completes a claim that was cut before publishing', async () => {
        const { email, accountId, listingId, token } = await invited();
        await claim(token);
        await getDb()
            .update(accommodations)
            .set({ publicationStatus: PublicationStatusEnum.DRAFT })
            .where(eq(accommodations.id, listingId));
        await getDb()
            .update(accountClaimListings)
            .set({ publishedAt: null })
            .where(eq(accountClaimListings.userId, accountId));

        await harness.signIn({ jar: new Jar(), surface: 'web', email, password: PASSWORD });

        await vi.waitFor(
            async () => expect((await listingOf(listingId))?.publicationStatus).toBe('PUBLISHED'),
            10_000
        );
    });

    it('AC-34 the access of the operator survives the claim', async () => {
        const { jar, email, token } = await invited();
        await claim(token);

        const entered = await call({
            jar,
            path: `${ACCESS}/sessions`,
            body: { email, reason: 'Sumar unas fotos' }
        });

        expect(entered.status).toBe(201);
    });
});

describe('a link proves only the mailbox it went to', () => {
    it('is worth nothing once the account has another email, however it changed', async () => {
        const { accountId, token } = await invited();
        // An admin edits the user directly, so nothing cancels the invite.
        await getDb().update(users).set({ email: newEmail() }).where(eq(users.id, accountId));

        expect((await call({ path: `${CLAIM}/view`, body: { token } })).status).toBe(404);
        expect((await claim(token)).status).toBe(404);
        expect((await call({ path: `${CLAIM}/reject`, body: { token } })).status).toBe(404);
        expect(await accountOf(accountId)).toMatchObject({ claimedAt: null, emailVerified: false });
    });

    it('correcting the email while the link is being sent never sends it to the old one', async () => {
        const account = await prepared();
        const corrected = newEmail();

        await Promise.all([
            invite(account),
            call({
                jar: account.jar,
                path: `${ACCESS}/accounts/${account.accountId}/email`,
                method: 'PATCH',
                body: { email: corrected }
            })
        ]);

        const live = (await invitesOf(account.accountId)).filter((row) => !row.cancelledAt);
        expect(live.every(({ email }) => email === corrected)).toBe(true);
    });

    it('the preview of a replaced link stops working', async () => {
        const account = await invited();
        const view = await call({ path: `${CLAIM}/view`, body: { token: account.token } });
        const { previewToken } = view.body.data.listings[0];
        const preview = () =>
            accountClaimModel.findListingByPreviewDigest({
                digest: digestClaimToken({ token: previewToken }),
                now: new Date()
            });
        expect(await preview()).toMatchObject({ listingId: account.listingId });

        await invite(account);

        expect(await preview()).toBeNull();
    });
});

describe('AC-29 every other way to prove the mailbox ends in the claim', () => {
    const sendsClaim = (accountId: string) =>
        vi.waitFor(
            async () => expect(await templatesOf(accountId)).toEqual(['account.claim-invite']),
            10_000
        );

    it('recovering the password sends the claim link', async () => {
        const { email, accountId } = await prepared();

        const response = await call({
            path: '/api/auth/request-password-reset',
            body: { email, redirectTo: 'http://localhost:4321/es/auth/reset-password' }
        });

        expect(response.status).toBe(200);
        await sendsClaim(accountId);
    });

    it('signing up sends the claim link and opens nothing', async () => {
        const { email, accountId } = await prepared();

        const response = await call({
            path: '/api/auth/sign-up/email',
            body: { email, password: PASSWORD, name: 'Marta' }
        });

        expect(response.status).toBeLessThan(500);
        await sendsClaim(accountId);
        expect((await accountOf(accountId))?.claimedAt).toBeNull();
        expect(await credentialsOf(accountId)).toEqual([]);
    });

    it('Google is not linked, and no session opens', async () => {
        const { accountId } = await prepared();
        const { internalAdapter } = await getAuth().$context;

        await expect(
            internalAdapter.linkAccount({
                userId: accountId,
                providerId: 'google',
                accountId: `google-${accountId}`
            })
        ).rejects.toMatchObject({ body: { code: 'ACCOUNT_UNCLAIMED' } });
        await expect(internalAdapter.createSession(accountId)).rejects.toMatchObject({
            body: { code: 'ACCOUNT_UNCLAIMED' }
        });

        await sendsClaim(accountId);
        expect(await credentialsOf(accountId)).toEqual([]);
    });
});

describe('asking again for the link', () => {
    const later = () => new Date(Date.now() + 3_600_000);

    it('repeats the one that works instead of killing it, and at most every few minutes', async () => {
        const { accountId, token } = await invited();
        const now = later();

        expect(await resendClaimLink({ userId: accountId })).toBe(true);
        expect(await mailsOf(accountId)).toHaveLength(1);
        await resendClaimLink({ userId: accountId, now });
        await resendClaimLink({ userId: accountId, now });

        expect(await mailsOf(accountId)).toHaveLength(2);
        expect(await invitesOf(accountId)).toHaveLength(1);
        expect((await claim(token)).status).toBe(200);
    });

    it('sends nothing for an ordinary account', async () => {
        const client = await harness.createVerifiedUser({ label: 'ordinary' });

        expect(await resendClaimLink({ userId: client.userId })).toBe(false);
    });
});

type Invited = Awaited<ReturnType<typeof invited>>;

describe('nobody claims it', () => {
    it('an account invited while the sweep runs is not removed', async () => {
        const { accountId } = await invited();

        const removed = await removeUnclaimedAccount({
            userId: accountId,
            now: new Date(),
            spareLiveInvite: true
        });

        expect(removed).toEqual({ removed: false, blockedBy: null });
        expect((await accountOf(accountId))?.deletedAt).toBeNull();
    });

    it('does not remind a corrected email that was never told', async () => {
        const account = await invited();
        const corrected = newEmail();
        await call({
            jar: account.jar,
            path: `${ACCESS}/accounts/${account.accountId}/email`,
            method: 'PATCH',
            body: { email: corrected }
        });
        await getDb()
            .update(users)
            .set({ provisionedAt: new Date(Date.now() - 31 * DAY) })
            .where(eq(users.id, account.accountId));

        await sweepUnclaimedAccounts({ now: new Date(), dryRun: false });

        const recipients = (await mailsOf(account.accountId)).map((mail) => mail.recipientEmail);
        expect(recipients).not.toContain(corrected);
    });

    it('«I did not ask for this» removes the account and what was prepared', async () => {
        const { jar, email, accountId, listingId, token } = await invited();

        const rejected = await call({ path: `${CLAIM}/reject`, body: { token } });

        expect(rejected.status).toBe(200);
        const row = await accountOf(accountId);
        expect(row?.deletedAt).toBeInstanceOf(Date);
        expect(row?.email).not.toBe(email);
        expect((await listingOf(listingId))?.deletedAt).toBeInstanceOf(Date);
        const [grant] = await getDb()
            .select()
            .from(accountAccessGrants)
            .where(eq(accountAccessGrants.subjectUserId, accountId));
        expect(grant?.status).toBe('REVOKED');
        expect(grant?.requestedEmail).not.toBe(email);
        expect((await claim(token)).status).toBe(404);
        // The mailbox is free again.
        const again = await call({
            jar,
            path: `${ACCESS}/accounts`,
            body: { email, name: 'Marta', customerAsked: true }
        });
        expect(again.status).toBe(201);
    });

    describe('the bounced address of the removed account (HOS-4494)', () => {
        const bounce = (recipient: string, key: string) =>
            bouncedAddressLog.recordProviderHardBounce({
                recipient,
                idempotencyKey: `${key}:${recipient}`,
                provider: 'brevo',
                reason: `550 no mailbox ${recipient}`,
                at: new Date()
            });
        const removals: Record<string, (account: Invited) => Promise<unknown>> = {
            'rejecting the claim': async ({ token }) => {
                const { status } = await call({ path: `${CLAIM}/reject`, body: { token } });
                expect(status).toBe(200);
            },
            'the sweep': async ({ accountId }) => {
                const now = new Date();
                await getDb()
                    .update(users)
                    .set({ provisionedAt: new Date(now.getTime() - 61 * DAY) })
                    .where(eq(users.id, accountId));
                await getDb()
                    .update(accountClaimInvites)
                    .set({ expiresAt: new Date(now.getTime() - DAY) })
                    .where(eq(accountClaimInvites.userId, accountId));
                await sweepUnclaimedAccounts({ now, dryRun: false });
            }
        };
        const logOf = async (email: string) => {
            const rows = await getDb().select().from(notificationLog);
            expect(JSON.stringify(rows)).not.toContain(email);
            const recipientFingerprint = fingerprintAddress({ address: email });
            return rows.filter((row) => row.recipientFingerprint === recipientFingerprint);
        };

        it.each(
            Object.entries(removals)
        )('%s keeps only the fingerprint of a bounce there was', async (_name, remove) => {
            const account = await invited();
            await bounce(account.email, 'before');

            await remove(account);

            expect((await accountOf(account.accountId))?.deletedAt).toBeInstanceOf(Date);
            expect(await logOf(account.email)).toMatchObject([
                { status: 'bounced', recipient: '', errorMessage: null }
            ]);
        });

        it.each(
            Object.entries(removals)
        )('%s makes a later bounce be recorded without the address', async (_name, remove) => {
            const account = await invited();
            await remove(account);

            await bounce(account.email, 'after');

            const statuses = (await logOf(account.email)).map(({ status }) => status);
            expect(statuses.sort()).toEqual(['account_closed', 'bounced']);
        });
    });

    it('reminds at 30 days, removes at 60, and spares a live link', async () => {
        const told = await invited();
        const untold = await prepared();
        const old = await prepared();
        const oldInvited = await invited();
        const claimed = await invited();
        await claim(claimed.token);
        const now = new Date();
        const age = (userId: string, days: number) =>
            getDb()
                .update(users)
                .set({ provisionedAt: new Date(now.getTime() - days * DAY) })
                .where(eq(users.id, userId));
        await age(told.accountId, 31);
        await age(untold.accountId, 31);
        await age(old.accountId, 61);
        await age(oldInvited.accountId, 61);
        await age(claimed.accountId, 61);
        await getDb()
            .update(accountClaimInvites)
            .set({
                createdAt: new Date(now.getTime() - 20 * DAY),
                expiresAt: new Date(now.getTime() - 6 * DAY)
            })
            .where(eq(accountClaimInvites.userId, told.accountId));

        const planned = await sweepUnclaimedAccounts({ now, dryRun: true });
        expect(planned).toEqual({ reminded: 1, removed: 1, failed: 0, activationLinksSent: 0 });
        expect((await accountOf(old.accountId))?.deletedAt).toBeNull();
        await sweepUnclaimedAccounts({ now, dryRun: false });
        const repeated = await sweepUnclaimedAccounts({ now, dryRun: false });

        expect(repeated).toEqual({ reminded: 0, removed: 0, failed: 0, activationLinksSent: 0 });
        expect((await accountOf(old.accountId))?.deletedAt).toBeInstanceOf(Date);
        for (const { accountId } of [told, untold, oldInvited, claimed]) {
            expect((await accountOf(accountId))?.deletedAt).toBeNull();
        }
        const reminders = (await mailsOf(told.accountId)).map(
            ({ payload }) => (payload as { reminder?: boolean }).reminder
        );
        expect(reminders.sort()).toEqual([false, true]);
        expect(await mailsOf(untold.accountId)).toEqual([]);
        for (const { op } of [told, untold]) {
            expect(await templatesOf(op.userId)).toEqual(['account.claim-operator']);
        }
    });
});

describe('an account with an agreement is a paying customer (HOS-3347, AC-18.6)', () => {
    it('is not removed at day 61 for OFFERED, ACTIVE or ENDED, and is removed for WITHDRAWN', async () => {
        const statuses = ['OFFERED', 'ACTIVE', 'ENDED', 'WITHDRAWN'] as const;
        const accounts = [];
        for (const status of statuses) {
            const account = await prepared();
            await seedAgreement({
                userId: account.accountId,
                createdBy: account.op.userId,
                status
            });
            accounts.push({ ...account, status });
        }
        const now = new Date();
        for (const account of accounts) {
            await getDb()
                .update(users)
                .set({ provisionedAt: new Date(now.getTime() - 61 * DAY) })
                .where(eq(users.id, account.accountId));
        }

        await sweepUnclaimedAccounts({ now, dryRun: false });

        for (const account of accounts) {
            const row = await accountOf(account.accountId);
            if (account.status === 'WITHDRAWN') {
                expect(row?.deletedAt).toBeInstanceOf(Date);
            } else {
                expect(row?.deletedAt).toBeNull();
                expect((await listingOf(account.listingId))?.deletedAt).toBeNull();
            }
        }
    });

    it('«I did not ask for this» answers 409, keeps the link and tells the operator', async () => {
        const { op, email, accountId, listingId, token } = await invited();
        await seedAgreement({ userId: accountId, createdBy: op.userId, status: 'OFFERED' });

        const rejected = await call({ path: `${CLAIM}/reject`, body: { token } });

        expect(rejected.status).toBe(409);
        expect(rejected.body.error.reason).toBe('ACCOUNT_HAS_AGREEMENT');
        expect((await accountOf(accountId))?.deletedAt).toBeNull();
        expect((await accountOf(accountId))?.email).toBe(email);
        expect((await listingOf(listingId))?.deletedAt).toBeNull();
        // The link stays usable.
        expect((await call({ path: `${CLAIM}/view`, body: { token } })).status).toBe(200);
        // The operator is told, with the agreement kind.
        const operatorMails = await getDb()
            .select()
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, op.userId));
        expect(
            operatorMails.some(
                (mail) => (mail.payload as { kind?: string }).kind === 'REJECTED_WITH_AGREEMENT'
            )
        ).toBe(true);
    });

    it('gets the 30-day reminder once, and the operator is not told it expires', async () => {
        const { op, accountId } = await invited();
        const now = new Date();
        // The customer paid before the link below left, so that link is the activation's.
        await seedAgreement({
            userId: accountId,
            createdBy: op.userId,
            status: 'ACTIVE',
            activatedAt: new Date(now.getTime() - 25 * DAY)
        });
        await getDb()
            .update(users)
            .set({ provisionedAt: new Date(now.getTime() - 31 * DAY) })
            .where(eq(users.id, accountId));
        await getDb()
            .update(accountClaimInvites)
            .set({
                createdAt: new Date(now.getTime() - 20 * DAY),
                expiresAt: new Date(now.getTime() - 6 * DAY)
            })
            .where(eq(accountClaimInvites.userId, accountId));

        await sweepUnclaimedAccounts({ now, dryRun: false });
        await sweepUnclaimedAccounts({ now, dryRun: false });

        const reminders = (await mailsOf(accountId)).map(
            ({ payload }) => (payload as { reminder?: boolean }).reminder
        );
        expect(reminders.filter(Boolean)).toHaveLength(1);
        const operatorMails = await getDb()
            .select()
            .from(emailOutbox)
            .where(eq(emailOutbox.recipientUserId, op.userId));
        expect(
            operatorMails.some((mail) => (mail.payload as { kind?: string }).kind === 'EXPIRING')
        ).toBe(false);
    });

    it('does not take a place in the batch once past day 60, from its exact instant', async () => {
        const now = new Date();
        const removalDeadline = new Date(now.getTime() - 60 * DAY);
        const agreed = await prepared();
        const plain = await prepared();
        await seedAgreement({
            userId: agreed.accountId,
            createdBy: agreed.op.userId,
            status: 'ACTIVE'
        });
        const provisionedAt = (accountId: string, at: number) =>
            getDb()
                .update(users)
                .set({ provisionedAt: new Date(at) })
                .where(eq(users.id, accountId));
        const list = async (limit: number) =>
            (
                await accountClaimModel.listUnclaimed({
                    provisionedUntil: new Date(now.getTime() - 30 * DAY),
                    removalDeadline,
                    now,
                    limit
                })
            ).map(({ userId }) => userId);

        // Far older than any other row in this database, so both lead the batch.
        await provisionedAt(agreed.accountId, now.getTime() - 9000 * DAY);
        await provisionedAt(plain.accountId, now.getTime() - 8999 * DAY);
        expect(await list(1)).toEqual([plain.accountId]);

        await provisionedAt(agreed.accountId, removalDeadline.getTime());
        expect(await list(10_000)).not.toContain(agreed.accountId);
        await provisionedAt(agreed.accountId, removalDeadline.getTime() + 1);
        expect(await list(10_000)).toContain(agreed.accountId);
    });
});

describe('a vertical its agreement covers has no trial (HOS-3373, AC-18.8)', () => {
    beforeAll(async () => {
        await ensurePublicationCatalog(VerticalEnum.VENUE);
    });

    /** An agreement whose one line is accommodation, with its payer and its child. */
    async function agreementOverAccommodation(input: {
        readonly userId: string;
        readonly staffId: string;
        readonly state: 'ACTIVE' | 'PENDING' | 'SUSPENDED' | 'ENDED';
    }): Promise<void> {
        const { userId, staffId, state } = input;
        const db = getDb();
        const now = new Date();
        const ids = {
            agreement: crypto.randomUUID(),
            version: crypto.randomUUID(),
            payer: crypto.randomUUID(),
            origin: crypto.randomUUID(),
            plan: crypto.randomUUID(),
            planVersion: crypto.randomUUID()
        };
        const offered = {
            ACTIVE: 'ACTIVE',
            PENDING: 'OFFERED',
            SUSPENDED: 'ACTIVE',
            ENDED: 'ENDED'
        }[state];
        const status = {
            ACTIVE: 'ACTIVE',
            PENDING: 'PENDING_AUTHORIZATION',
            SUSPENDED: 'SUSPENDED',
            ENDED: 'CANCELLED'
        }[state];
        const vertical = 'accommodation';
        await db.insert(agreements).values({
            id: ids.agreement,
            customerUserId: userId,
            tradeName: 'Test agreement',
            status: offered,
            createdBy: staffId,
            endedAt: state === 'ENDED' ? now : null,
            endReason: state === 'ENDED' ? 'STAFF_CANCELLED' : null
        });
        await db.insert(agreementVersions).values({
            id: ids.version,
            agreementId: ids.agreement,
            versionNumber: 1,
            paymentMethod: 'CARD',
            amountMinor: 1500,
            cycle: 'monthly',
            graceDays: 7,
            changeKind: 'INITIAL',
            status: offered,
            activatedAt: state === 'PENDING' ? null : now,
            closedAt: state === 'ENDED' ? now : null,
            createdBy: staffId
        });
        await db.insert(plans).values([
            { id: ids.origin, vertical, slug: ids.origin, name: 'Public origin' },
            {
                id: ids.plan,
                vertical,
                slug: ids.plan,
                name: 'Private plan',
                visibility: 'PRIVATE',
                originPlanId: ids.origin
            }
        ]);
        await db.insert(planVersions).values({
            id: ids.planVersion,
            planId: ids.plan,
            vertical,
            visibility: 'PRIVATE',
            rank: 0,
            current: false,
            sellable: false,
            trialDays: 0,
            allowsPause: false
        });
        await db.insert(subscriptions).values({
            id: ids.payer,
            userId,
            class: 'ACUERDO',
            agreementVersionId: ids.version,
            paymentMethod: 'CARD',
            status
        });
        await db.insert(subscriptions).values({
            userId,
            class: 'PRINCIPAL',
            vertical,
            planVersionId: ids.planVersion,
            payerSubscriptionId: ids.payer,
            paymentMethod: 'AGREEMENT',
            status
        });
    }

    /** An invited account with an accommodation and a venue, and maybe an agreement. */
    async function invitedWithBoth(state?: 'ACTIVE' | 'PENDING' | 'SUSPENDED' | 'ENDED') {
        const account = await prepared();
        const { accountId, destinationId, op, jar, listingId } = account;
        const venueId = await createVerticalListing({
            vertical: VerticalEnum.VENUE,
            ownerId: accountId,
            destinationId,
            status: PublicationStatusEnum.DRAFT
        });
        if (state)
            await agreementOverAccommodation({ userId: accountId, staffId: op.userId, state });
        const sent = await call({
            jar,
            path: `${ACCESS}/accounts/${accountId}/invite`,
            body: {
                listings: [
                    { vertical: 'accommodation', id: listingId },
                    { vertical: 'venue', id: venueId }
                ]
            }
        });
        expect(sent.status).toBe(200);
        return { ...account, venueId, token: await liveTokenOf(accountId) };
    }

    const announced = async (token: string): Promise<string[]> => {
        const seen = await call({ path: `${CLAIM}/view`, body: { token } });
        expect(seen.status).toBe(200);
        expect(seen.body.data.listings).toHaveLength(2);
        return seen.body.data.trials.map((trial: { vertical: string }) => trial.vertical).sort();
    };

    it.each([
        ['ACTIVE', ['venue']],
        // An unanswered proposal suppresses every trial (HOS-4558, AC-19.1).
        ['PENDING', []],
        ['SUSPENDED', ['venue']],
        ['ENDED', ['accommodation', 'venue']],
        [undefined, ['accommodation', 'venue']]
    ] as const)('with the agreement %s it announces %j', async (state, expected) => {
        const { token } = await invitedWithBoth(state);
        expect(await announced(token)).toEqual(expected);
    });

    it('publishes the covered listing on the claim and starts no trial for it', async () => {
        publicationControls.realCoverage = true;
        const { accountId, listingId, token } = await invitedWithBoth('ACTIVE');
        expect((await listingOf(listingId))?.publicationStatus).toBe('DRAFT');

        const claimed = await claim(token);

        expect(claimed.status).toBe(200);
        expect((await listingOf(listingId))?.publicationStatus).toBe('PUBLISHED');
        const started = await getDb().select().from(trials).where(eq(trials.userId, accountId));
        expect(started.map(({ vertical }) => vertical)).not.toContain('accommodation');
    });

    it.each([
        'PENDING',
        'SUSPENDED'
    ] as const)('leaves that listing in draft, without a trial, while the agreement is %s', async (state) => {
        // Arrange
        publicationControls.realCoverage = true;
        const { accountId, listingId, venueId, token } = await invitedWithBoth(state);
        const startedTrials = async () =>
            (await getDb().select().from(trials).where(eq(trials.userId, accountId))).map(
                ({ vertical }) => vertical
            );

        // Act
        const claimed = await claim(token);

        // Assert: the claim stands. While the offer is unanswered (PENDING) no uncovered
        // draft publishes, in any vertical (AC-19.1); otherwise only the other vertical does.
        const offered = state === 'PENDING';
        const uncovered = offered ? [] : ['venue'];
        expect(claimed.status).toBe(200);
        const results = claimed.body.data.listings.map(
            (item: { id: string; state: string; reason: string | null }) => [
                item.id,
                item.state,
                item.reason
            ]
        );
        expect(results).toHaveLength(2);
        expect(results).toEqual(
            expect.arrayContaining([
                [listingId, 'PENDING', null],
                [venueId, offered ? 'PENDING' : 'PUBLISHED', null]
            ])
        );
        expect((await listingOf(listingId))?.publicationStatus).toBe('DRAFT');
        expect(await startedTrials()).toEqual(uncovered);

        // Act: signing in again changes nothing while the agreement gives no service.
        await resumeClaimPublication({ userId: accountId });
        expect((await listingOf(listingId))?.publicationStatus).toBe('DRAFT');
        expect(await startedTrials()).toEqual(uncovered);

        // Act: once the agreement is in force, the next sign-in publishes it under the agreement.
        await getDb()
            .update(subscriptions)
            .set({ status: 'ACTIVE' })
            .where(eq(subscriptions.userId, accountId));
        await getDb()
            .update(agreements)
            .set({ status: 'ACTIVE' })
            .where(eq(agreements.customerUserId, accountId));
        await resumeClaimPublication({ userId: accountId });
        expect((await listingOf(listingId))?.publicationStatus).toBe('PUBLISHED');
        expect(await startedTrials()).not.toContain('accommodation');
    });

    it('keeps a concurrent suspension pending without a trial and publishes on the next sign-in', async () => {
        publicationControls.realCoverage = true;
        const { accountId, listingId, venueId, token, email } = await invitedWithBoth('ACTIVE');
        expect(await announced(token)).toEqual(['venue']);
        const { ListingPublicationService } = await import(
            '../../../src/services/listing-publication/listing-publication.service'
        );
        const original = ListingPublicationService.prototype.publish;
        let suspended = false;
        ListingPublicationService.prototype.publish = async function (input) {
            if (input.id === listingId && !suspended) {
                suspended = true;
                await getDb()
                    .update(subscriptions)
                    .set({ status: 'SUSPENDED' })
                    .where(eq(subscriptions.userId, accountId));
            }
            return original.call(this, input);
        };
        const startedTrials = async () =>
            (await getDb().select().from(trials).where(eq(trials.userId, accountId))).map(
                ({ vertical }) => vertical
            );
        try {
            const claimed = await claim(token);
            expect(claimed.status).toBe(200);
            expect(suspended).toBe(true);
            expect(await startedTrials()).toEqual(['venue']);
            expect((await listingOf(listingId))?.publicationStatus).toBe('DRAFT');
            expect(claimed.body.data.listings).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({ id: listingId, state: 'PENDING', reason: null }),
                    expect.objectContaining({ id: venueId, state: 'PUBLISHED', reason: null })
                ])
            );
            expect(
                (
                    await accountClaimModel.listListings({ userId: accountId, onlyPending: true })
                ).map((item) => item.listingId)
            ).toEqual([listingId]);
        } finally {
            ListingPublicationService.prototype.publish = original;
        }

        await getDb()
            .update(subscriptions)
            .set({ status: 'ACTIVE' })
            .where(eq(subscriptions.userId, accountId));
        expect(
            (await harness.signIn({ jar: new Jar(), surface: 'web', email, password: PASSWORD }))
                .status
        ).toBe(200);
        await vi.waitFor(async () => {
            expect((await listingOf(listingId))?.publicationStatus).toBe('PUBLISHED');
            expect(
                await accountClaimModel.listListings({ userId: accountId, onlyPending: true })
            ).toEqual([]);
        }, 10_000);
        expect(await startedTrials()).toEqual(['venue']);
    });

    it('without an agreement the same claim does start that trial', async () => {
        publicationControls.realCoverage = true;
        const { accountId, token } = await invited();
        expect((await claim(token)).status).toBe(200);
        const started = await getDb().select().from(trials).where(eq(trials.userId, accountId));
        expect(started.map(({ vertical }) => vertical)).toEqual(['accommodation']);
    });
});
