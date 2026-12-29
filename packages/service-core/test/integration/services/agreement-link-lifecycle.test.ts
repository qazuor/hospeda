/**
 * HOS-3352 (A3.15: AC-4.7, AC-4.15): activating an agreement or ending it revokes every link that
 * was still alive, in the same transaction, and no act that changes nothing touches a link.
 */
import * as db from '@repo/db';
import type { NoticeDelivery } from '@repo/payments';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer.js';
import {
    assertAgreementLinkAlive,
    readAgreementLinkFacts
} from '../../../src/services/billing/agreement/agreement-link-resolution.js';
import { lockAgreementScopeForPayer } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import { propagatePayerTransition } from '../../../src/services/billing/agreement/propagate-payer-transition.js';
import { processProviderNotice } from '../../../src/services/billing/notice/process-provider-notice.service.js';
import { createProviderNoticeMirrorDelegates } from '../../../src/services/billing/notice/provider-notice-delegates.js';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger.js';
import { activateSubscription } from '../../../src/services/billing/subscription/activate-subscription.service.js';
import { activateCreditedPendingAuthorizations } from '../../../src/services/billing/subscription/expire-authorization-windows.service.js';
import { serviceEndS12ForPayer } from '../../../src/services/billing/subscription/service-end-s12-agreement.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { endableAgreement } from './support/agreement-cancel-fixtures.js';
import {
    creditedCharge,
    linkedAgreement,
    recordingPorts,
    retireAgreements
} from './support/agreement-lifecycle-fixtures.js';
import {
    DAY_MS,
    hoursFromNow,
    LINK_NOW,
    linkRow,
    linksOf,
    offeredAgreement,
    seedLink
} from './support/agreement-link-fixtures.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});
afterAll(closeServiceTestPool);

/** An open and a consumed link: `issue` never leaves both, so the test seeds them directly. */
async function bothLinks(f: {
    readonly versionId: string;
    readonly userId: string;
    readonly payerId: string;
}) {
    const base = { versionId: f.versionId, customerUserId: f.userId };
    return {
        open: await seedLink(base),
        consumed: await seedLink({ ...base, consumedBy: f.payerId })
    };
}
type Links = Awaited<ReturnType<typeof bothLinks>>;

const reasonsOf = async (links: Links) => ({
    open: (await linkRow(links.open.id)).revokeReason,
    consumed: (await linkRow(links.consumed.id)).revokeReason
});
const ALIVE = { open: null, consumed: null };

/** The cause a token answers on both public endpoints, or `null` when it reaches a live row. */
async function causeOf(token: string) {
    const { facts } = await readAgreementLinkFacts({ token, now: LINK_NOW });
    try {
        assertAgreementLinkAlive({ facts, now: LINK_NOW });
        return null;
    } catch (error) {
        return (error as { details: { cause: string } }).details.cause;
    }
}

describe('AC-4.15 the activation closes both links', () => {
    it.each(['notice', 'read', 'sweep'] as const)('through the %s', async (site) => {
        // Arrange
        const f = await linkedAgreement({ state: 'PENDING', approved: true, promptNotices: true });
        const ports = { ...recordingPorts(f).ports, payments: creditedPaymentsFromLedger };
        const links = await bothLinks(f);
        let authorized: NoticeDelivery | undefined;
        for (const candidate of f.provider.takeDeliveries().deliveries)
            if ((await f.provider.decodeNotice(candidate)).resourceKind === 'authorization')
                authorized = candidate;
        if (site === 'sweep') await creditedCharge(f, ports);
        const original = db.findCreditedPendingAuthorizations;
        vi.spyOn(db, 'findCreditedPendingAuthorizations').mockImplementation(async (query) =>
            (await original(query)).filter((row) => row.subscription.userId === f.userId)
        );

        // Act
        if (site === 'notice' && authorized)
            await processProviderNotice(
                { channel: 'WEBHOOKS', delivery: authorized },
                { ...ports, delegates: createProviderNoticeMirrorDelegates(ports) }
            );
        if (site === 'read') await activateSubscription(f.payerId, ports);
        if (site === 'sweep') await activateCreditedPendingAuthorizations(100, ports);

        // Assert
        expect(await reasonsOf(links)).toEqual({ open: 'VERSION_CLOSED', consumed: 'ACTIVATED' });
        expect(await causeOf(links.open.token)).toBe('VERSION_CLOSED');
        expect(await causeOf(links.consumed.token)).toBe('USED');
        // The mail decision reads the recorded payer, which the revocation leaves alone.
        expect((await linkRow(links.consumed.id)).consumedSubscriptionId).toBe(f.payerId);
    });

    it('a MANUAL agreement closes its open link as VERSION_CLOSED', async () => {
        const f = await offeredAgreement({ paymentMethod: 'MANUAL' });
        const link = await seedLink({ ...f, customerUserId: f.userId });
        const activation = await getServiceTestDb().transaction((tx) =>
            activateAgreementPayer(
                { subscriptionId: f.payerId, now: LINK_NOW, tx },
                {
                    provider: f.provider,
                    clock: { now: () => LINK_NOW },
                    beforeCancelNotice: { beforeCancel: async () => 'SENT' }
                }
            )
        );
        expect(activation.activated).toBe(true);
        expect(await linkRow(link.id)).toMatchObject({
            revokeReason: 'VERSION_CLOSED',
            revokedAt: LINK_NOW,
            consumedAt: null
        });
    });

    it('rolls back with the activation', async () => {
        const f = await linkedAgreement({ state: 'PENDING', approved: true });
        const links = await bothLinks(f);
        await expect(
            getServiceTestDb().transaction(async (tx) => {
                await activateAgreementPayer(
                    { subscriptionId: f.payerId, now: LINK_NOW, tx },
                    recordingPorts(f).ports
                );
                throw new Error('later step failed');
            })
        ).rejects.toThrow('later step failed');
        expect(await reasonsOf(links)).toEqual(ALIVE);
    });

    it('a payer that is no longer pending activates nothing and revokes nothing', async () => {
        const f = await linkedAgreement({ state: 'PENDING', approved: true });
        const links = await bothLinks(f);
        await getServiceTestDb()
            .update(db.subscriptions)
            .set({ status: 'ABANDONED' })
            .where(db.eq(db.subscriptions.id, f.payerId));
        expect(
            await activateAgreementPayer(
                { subscriptionId: f.payerId, now: LINK_NOW },
                recordingPorts(f).ports
            )
        ).toEqual({ activated: false, terminal: true });
        expect(await reasonsOf(links)).toEqual(ALIVE);
    });

    it('leaves the links of another agreement, and the reason of a link revoked before', async () => {
        const f = await linkedAgreement({ state: 'PENDING', approved: true });
        const other = await linkedAgreement({ state: 'PENDING' });
        const others = await bothLinks(other);
        const replaced = await seedLink({
            ...f,
            customerUserId: f.userId,
            consumedBy: f.payerId,
            revoked: 'REGENERATED'
        });
        await activateAgreementPayer(
            { subscriptionId: f.payerId, now: LINK_NOW },
            recordingPorts(f).ports
        );
        expect(await reasonsOf(others)).toEqual(ALIVE);
        expect(await linkRow(replaced.id)).toMatchObject({
            revokeReason: 'REGENERATED',
            revokedAt: hoursFromNow(-1)
        });
    });
});

/** S12 over one payer, by id: a run of the clock would also end what other files left due. */
async function endService(f: { readonly payerId: string; readonly clock: { now(): Date } }) {
    const result = await getServiceTestDb().transaction((tx) =>
        serviceEndS12ForPayer({ tx, subscriptionId: f.payerId, now: f.clock.now() })
    );
    return result.outcome;
}

describe('AC-4.7 the end of the agreement closes what is left (AG4)', () => {
    /** A second, already closed version of the same agreement. */
    async function closedVersion(f: { readonly agreementId: string; readonly userId: string }) {
        const id = crypto.randomUUID();
        await getServiceTestDb().insert(db.agreementVersions).values({
            id,
            agreementId: f.agreementId,
            versionNumber: 2,
            paymentMethod: 'CARD',
            amountMinor: 1500,
            cycle: 'monthly',
            graceDays: 7,
            changeKind: 'INITIAL',
            status: 'WITHDRAWN',
            closedAt: LINK_NOW,
            createdBy: f.userId
        });
        return id;
    }

    it('S12 revokes the links of every version as VERSION_CLOSED', async () => {
        // Arrange
        const a = await endableAgreement({ state: 'CANCEL_SCHEDULED' });
        const links = await bothLinks(a.f);
        const versionId = await closedVersion(a.f);
        const older = await seedLink({ versionId, customerUserId: a.f.userId });
        a.f.clock.advance({ ms: 2 * DAY_MS });

        // Act
        expect(await endService(a.f)).toBe('CANCELLED');

        // Assert
        const [agreement] = await getServiceTestDb()
            .select()
            .from(db.agreements)
            .where(db.eq(db.agreements.id, a.f.agreementId));
        expect(agreement?.status).toBe('ENDED');
        expect(await reasonsOf(links)).toEqual({
            open: 'VERSION_CLOSED',
            consumed: 'VERSION_CLOSED'
        });
        expect((await linkRow(older.id)).revokeReason).toBe('VERSION_CLOSED');
        for (const { token } of [links.open, links.consumed, older])
            expect(await causeOf(token)).toBe('VERSION_CLOSED');
        expect((await linksOf(a.f.versionId)).every((row) => row.revokedAt !== null)).toBe(true);
    });

    it('a first charge declined on an offer that never activated keeps its links (no AG4)', async () => {
        const f = await offeredAgreement();
        const links = await bothLinks(f);
        await getServiceTestDb().transaction(async (tx) => {
            const scopeLock = await lockAgreementScopeForPayer({
                tx,
                payerSubscriptionId: f.payerId
            });
            if (!scopeLock) throw new Error('No scope');
            await tx
                .update(db.subscriptions)
                .set({ status: 'CHARGE_DECLINED' })
                .where(db.eq(db.subscriptions.id, f.payerId));
            await propagatePayerTransition({
                tx,
                payerSubscriptionId: f.payerId,
                payerPreviousStatus: 'PENDING_AUTHORIZATION',
                transition: { kind: 'CHARGE_DECLINED', scopeLock },
                now: LINK_NOW,
                onMismatch: 'MARK'
            });
        });
        expect(await reasonsOf(links)).toEqual(ALIVE);
        // The customer may still try again with the open link; the consumed one is spent.
        expect(await causeOf(links.open.token)).toBeNull();
        expect(await causeOf(links.consumed.token)).toBe('USED');
    });

    it('leaves the links of another agreement and the ones revoked before', async () => {
        const a = await endableAgreement({ state: 'CANCEL_SCHEDULED' });
        const other = await linkedAgreement({ state: 'PENDING' });
        const others = await bothLinks(other);
        const used = await seedLink({
            ...a.f,
            customerUserId: a.f.userId,
            consumedBy: a.f.payerId,
            revoked: 'ACTIVATED'
        });
        a.f.clock.advance({ ms: 2 * DAY_MS });
        expect(await endService(a.f)).toBe('CANCELLED');
        expect(await reasonsOf(others)).toEqual(ALIVE);
        expect(await linkRow(used.id)).toMatchObject({
            revokeReason: 'ACTIVATED',
            revokedAt: hoursFromNow(-1)
        });
    });
});
