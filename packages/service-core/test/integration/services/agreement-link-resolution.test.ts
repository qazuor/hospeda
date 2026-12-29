/**
 * HOS-3359 (A3.14: AC-4.4, AC-4.8, AC-4.11, AC-4.14): a token resolves to the facts of its own
 * agreement, a dead one answers without revealing anything, and consuming a link records the
 * payer the authorization ended at.
 */
import { agreements, agreementVersions, eq, subscriptions } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { issueAgreementLink } from '../../../src/services/billing/agreement/agreement-link.service.js';
import { decideAgreementLinkState } from '../../../src/services/billing/agreement/agreement-link-precedence.js';
import {
    assertAgreementLinkAlive,
    consumeAgreementLink,
    readAgreementLinkFacts
} from '../../../src/services/billing/agreement/agreement-link-resolution.js';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { waitForLockWaiters } from './support/agreement-lifecycle-fixtures.js';
import {
    APPLIED_CREATION,
    abandonPayer,
    hoursFromNow,
    insertPayer,
    LINK_NOW,
    linkRow,
    offeredAgreement,
    seedCreateKey,
    seedLink,
    seedStaff
} from './support/agreement-link-fixtures.js';

beforeAll(() => {
    getServiceTestDb();
});
afterAll(closeServiceTestPool);

/** What the two public endpoints answer for a token: the refusal, or `null` when it is alive. */
async function refusalOf(token: string, now = LINK_NOW) {
    const { facts } = await readAgreementLinkFacts({ token, now });
    try {
        assertAgreementLinkAlive({ facts, now });
        return null;
    } catch (error) {
        return error as Error & { code: string; reason?: string; details?: unknown };
    }
}
const gone = (cause: string) => ({
    code: 'GONE',
    reason: 'AGREEMENT_LINK_NO_LONGER_VALID',
    details: { cause }
});

const consume = (linkId: string, payerSubscriptionId: string, now = LINK_NOW) =>
    getServiceTestDb().transaction((tx) =>
        consumeAgreementLink({ tx, linkId, payerSubscriptionId, now })
    );

/** Sets the payer's status, and its children's, without running a transition. */
const setPayer = (payerId: string, set: Partial<typeof subscriptions.$inferInsert>) =>
    getServiceTestDb().update(subscriptions).set(set).where(eq(subscriptions.id, payerId));

const withdrawVersion = (versionId: string) =>
    getServiceTestDb()
        .update(agreementVersions)
        .set({ status: 'WITHDRAWN', closedAt: LINK_NOW })
        .where(eq(agreementVersions.id, versionId));

describe('rows 1 to 6 of AC-4.14, over real rows', () => {
    it('row 1: an unknown token answers 404 with nothing else', async () => {
        const { facts, target } = await readAgreementLinkFacts({ token: 'nope', now: LINK_NOW });
        expect(facts.link).toBeNull();
        expect(target).toBeNull();
        const error = await refusalOf('nope');
        expect(error).toMatchObject({ code: 'NOT_FOUND' });
        expect(error?.reason).toBeUndefined();
        expect(error?.details).toBeUndefined();
    });

    it.each([
        ['REGENERATED', 'REPLACED'],
        ['STAFF_REVOKED', 'REVOKED'],
        ['VERSION_CLOSED', 'VERSION_CLOSED'],
        ['ACTIVATED', 'USED']
    ] as const)('row 2: revoked as %s answers %s, before looking at the expiry', async (revoked, cause) => {
        const f = await offeredAgreement();
        const { token } = await seedLink({
            ...f,
            customerUserId: f.userId,
            revoked,
            expiresAt: hoursFromNow(-2)
        });
        expect(await refusalOf(token)).toMatchObject(gone(cause));
    });

    it('row 3: expires at its exact instant', async () => {
        const f = await offeredAgreement();
        const { token } = await seedLink({
            ...f,
            customerUserId: f.userId,
            expiresAt: hoursFromNow(1)
        });
        expect(await refusalOf(token, new Date(hoursFromNow(1).getTime() - 1))).toBeNull();
        expect(await refusalOf(token, hoursFromNow(1))).toMatchObject(gone('EXPIRED'));
    });

    it('row 4: a consumed link whose payer is past pending answers USED', async () => {
        const f = await offeredAgreement();
        const { token } = await seedLink({
            ...f,
            customerUserId: f.userId,
            consumedBy: f.payerId
        });
        expect(await refusalOf(token)).toBeNull();
        await setPayer(f.payerId, { status: 'ACTIVE' });
        expect(await refusalOf(token)).toMatchObject(gone('USED'));
    });

    it('row 5: the version alone, or the agreement alone, stopped being offered', async () => {
        const f = await offeredAgreement();
        const g = await offeredAgreement();
        const versionLink = await seedLink({ ...f, customerUserId: f.userId });
        const agreementLink = await seedLink({ ...g, customerUserId: g.userId });
        await withdrawVersion(f.versionId);
        await getServiceTestDb()
            .update(agreements)
            .set({ status: 'WITHDRAWN', endedAt: LINK_NOW, endReason: 'WITHDRAWN' })
            .where(eq(agreements.id, g.agreementId));
        for (const { token } of [versionLink, agreementLink])
            expect(await refusalOf(token)).toMatchObject(gone('VERSION_CLOSED'));
    });

    it('row 6: a consumed link with no live payer is USED; an open one still authorizes', async () => {
        const f = await offeredAgreement();
        const consumed = await seedLink({
            ...f,
            customerUserId: f.userId,
            consumedBy: f.payerId
        });
        const open = await seedLink({ ...f, customerUserId: f.userId });
        await abandonPayer(f.payerId);
        expect(await refusalOf(consumed.token)).toMatchObject(gone('USED'));
        expect(await refusalOf(open.token)).toBeNull();
        const { facts, target } = await readAgreementLinkFacts({
            token: open.token,
            now: LINK_NOW
        });
        expect(target?.livePayerId).toBeNull();
        expect(decideAgreementLinkState({ facts, blocked: false })).toBe('AUTHORIZABLE');
    });

    it('a refusal names neither the token nor anything of the agreement', async () => {
        const f = await offeredAgreement();
        const { id, token } = await seedLink({
            ...f,
            customerUserId: f.userId,
            revoked: 'STAFF_REVOKED'
        });
        const error = await refusalOf(token);
        const shown = JSON.stringify([error?.message, error?.reason, error?.details, error?.stack]);
        for (const secret of [
            token,
            id,
            f.agreementId,
            f.versionId,
            f.payerId,
            f.userId,
            'Integration agreement'
        ])
            expect(shown).not.toContain(secret);
        expect(error?.details).toEqual({ cause: 'REVOKED' });
    });
});

describe('the facts of a live token', () => {
    it('points at its own agreement and at the live payer of its version', async () => {
        const f = await offeredAgreement();
        await offeredAgreement();
        const { id, token } = await seedLink({ ...f, customerUserId: f.userId });
        const { facts, target } = await readAgreementLinkFacts({ token, now: LINK_NOW });
        expect(target).toEqual({
            linkId: id,
            locale: 'pt',
            customerUserId: f.userId,
            agreementId: f.agreementId,
            versionId: f.versionId,
            livePayerId: f.payerId
        });
        expect(facts).toMatchObject({
            versionStatus: 'OFFERED',
            agreementStatus: 'OFFERED',
            paymentMethod: 'CARD',
            livePayerStatus: 'PENDING_AUTHORIZATION',
            checkoutPending: false
        });
    });

    it('the checkout is pending only with the NEWEST key applied and the window open', async () => {
        const f = await offeredAgreement();
        await setPayer(f.payerId, {
            authorizationWindowDeadlineVersion: 1,
            authorizationWindowEndsAt: hoursFromNow(2)
        });
        const { token } = await seedLink({
            ...f,
            customerUserId: f.userId,
            consumedBy: f.payerId
        });
        const pending = async (now = LINK_NOW) =>
            (await readAgreementLinkFacts({ token, now })).facts.checkoutPending;
        expect(await pending()).toBe(false);
        await seedCreateKey({
            payerId: f.payerId,
            result: APPLIED_CREATION,
            createdAt: hoursFromNow(-3)
        });
        expect(await pending()).toBe(true);
        expect(await pending(hoursFromNow(2))).toBe(false);
        await seedCreateKey({ payerId: f.payerId, result: null, createdAt: hoursFromNow(-2) });
        expect(await pending()).toBe(false);
    });

    it('a MANUAL offer reports its method and never a pending checkout', async () => {
        const f = await offeredAgreement({ paymentMethod: 'MANUAL' });
        const { token } = await seedLink({ ...f, customerUserId: f.userId });
        const { facts } = await readAgreementLinkFacts({ token, now: LINK_NOW });
        expect(facts).toMatchObject({ paymentMethod: 'MANUAL', checkoutPending: false });
        expect(decideAgreementLinkState({ facts, blocked: false })).toBe('MANUAL_PAYMENT_DUE');
    });

    it('reads the writes of the transaction it is given', async () => {
        const f = await offeredAgreement();
        const { token } = await seedLink({ ...f, customerUserId: f.userId });
        await getServiceTestDb().transaction(async (tx) => {
            await tx
                .update(agreementVersions)
                .set({ status: 'WITHDRAWN', closedAt: LINK_NOW })
                .where(eq(agreementVersions.id, f.versionId));
            const inside = await readAgreementLinkFacts({ tx, token, now: LINK_NOW });
            expect(inside.facts.versionStatus).toBe('WITHDRAWN');
        });
    });

    it('after a regeneration the old link is REPLACED and the new one takes the same payer (AC-4.11)', async () => {
        const f = await offeredAgreement();
        const old = await seedLink({ ...f, customerUserId: f.userId, consumedBy: f.payerId });
        const staffId = await seedStaff();
        const { url } = await issueAgreementLink({
            actor: {
                id: staffId,
                roles: [],
                permissions: [PermissionEnum.BILLING_MANAGE_AGREEMENTS]
            },
            agreementId: f.agreementId,
            now: LINK_NOW,
            siteUrl: 'https://example.test'
        });
        const fresh = url.split('#t=')[1] ?? '';

        expect(await refusalOf(old.token)).toMatchObject(gone('REPLACED'));
        expect(await refusalOf(fresh)).toBeNull();
        const { target } = await readAgreementLinkFacts({ token: fresh, now: LINK_NOW });
        await consume(target?.linkId ?? '', f.payerId);
        expect(await linkRow(target?.linkId ?? '')).toMatchObject({
            consumedSubscriptionId: f.payerId,
            consumedAt: LINK_NOW
        });
        expect((await linkRow(old.id)).consumedSubscriptionId).toBe(f.payerId);
    });
});

describe('which payer a link records', () => {
    it('the first consumption writes both columns, and reusing the payer keeps the date', async () => {
        const f = await offeredAgreement();
        const { id } = await seedLink({ ...f, customerUserId: f.userId });
        await consume(id, f.payerId);
        await consume(id, f.payerId, hoursFromNow(3));
        expect(await linkRow(id)).toMatchObject({
            consumedAt: LINK_NOW,
            consumedSubscriptionId: f.payerId,
            revokedAt: null
        });
    });

    it('a replacement moves the payer and never the first date', async () => {
        const f = await offeredAgreement();
        const { id } = await seedLink({ ...f, customerUserId: f.userId });
        await consume(id, f.payerId);
        await abandonPayer(f.payerId);
        const next = await insertPayer(f);
        await consume(id, next, hoursFromNow(5));
        expect(await linkRow(id)).toMatchObject({
            consumedAt: LINK_NOW,
            consumedSubscriptionId: next
        });
    });

    it('two uses at once queue on the agreement and leave one payer, recorded on the link', async () => {
        // Arrange: nobody pressed yet. Each use does what authorize does under its locks.
        const f = await offeredAgreement();
        await abandonPayer(f.payerId);
        const { id, token } = await seedLink({ ...f, customerUserId: f.userId });
        const use = (now: Date) =>
            getServiceTestDb().transaction(async (tx) => {
                await lockAgreementScope({ tx, agreementId: f.agreementId });
                const { facts, target } = await readAgreementLinkFacts({ tx, token, now });
                assertAgreementLinkAlive({ facts, now });
                const payerId = target?.livePayerId ?? (await insertPayer({ ...f, tx }));
                await consumeAgreementLink({ tx, linkId: id, payerSubscriptionId: payerId, now });
                return payerId;
            });
        let racing: Promise<string[]> | undefined;

        // Act
        await getServiceTestDb().transaction(async (tx) => {
            await lockAgreementScope({ tx, agreementId: f.agreementId });
            racing = Promise.all([use(LINK_NOW), use(LINK_NOW)]);
            racing.catch(() => undefined);
            await waitForLockWaiters(2);
        });
        const payers = (await racing) ?? [];

        // Assert
        expect(new Set(payers).size).toBe(1);
        expect(await linkRow(id)).toMatchObject({ consumedSubscriptionId: payers[0] });
        const live = await getServiceTestDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.agreementVersionId, f.versionId));
        expect(live.filter((row) => row.status === 'PENDING_AUTHORIZATION')).toHaveLength(1);
    });

    it('a MANUAL offer is never consumed', async () => {
        const f = await offeredAgreement({ paymentMethod: 'MANUAL' });
        const { id } = await seedLink({ ...f, customerUserId: f.userId });
        await expect(consume(id, f.payerId)).rejects.toMatchObject({
            reason: 'AGREEMENT_NOT_CARD'
        });
        expect((await linkRow(id)).consumedAt).toBeNull();
    });

    it('refuses a revoked link, a closed payer, a child and the payer of another agreement', async () => {
        const f = await offeredAgreement();
        const other = await offeredAgreement();
        const revoked = await seedLink({
            ...f,
            customerUserId: f.userId,
            revoked: 'STAFF_REVOKED'
        });
        const open = await seedLink({ ...f, customerUserId: f.userId });
        const refused = /cannot record this payer/;
        await expect(consume(revoked.id, f.payerId)).rejects.toThrow(refused);
        await expect(consume(open.id, other.payerId)).rejects.toThrow(refused);
        await expect(consume(open.id, f.childIds[0] ?? '')).rejects.toThrow(refused);
        await setPayer(f.payerId, { status: 'ABANDONED' });
        await expect(consume(open.id, f.payerId)).rejects.toThrow(refused);
        for (const { id } of [revoked, open]) expect((await linkRow(id)).consumedAt).toBeNull();
    });
});
