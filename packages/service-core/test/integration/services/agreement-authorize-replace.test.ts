import {
    and,
    domainEvent,
    eq,
    findPendingAttemptById,
    idempotencyKeys,
    payments,
    providerLinks,
    subscriptions
} from '@repo/db';
import { PaymentProviderError } from '@repo/payments';
import { FakePaymentProvider } from '@repo/payments/fake';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activateAgreementPayer } from '../../../src/services/billing/agreement/activate-agreement-payer';
import { authorizeAgreement } from '../../../src/services/billing/agreement/authorize-agreement.service';
import { claimAgreementAuthorization } from '../../../src/services/billing/agreement/claim-agreement-authorization';
import { readAgreementAttemptToReplace } from '../../../src/services/billing/agreement/read-agreement-attempt-to-replace';
import { creditedPaymentsFromLedger } from '../../../src/services/billing/payment/payment-ledger';
import { recordChargeFact } from '../../../src/services/billing/payment/record-charge-fact.service';
import { runOurCancellationRetry } from '../../../src/services/billing/reconciliation/sweep/our-cancellation-retry';
import { agreementFixtureNow } from './agreement-fixtures';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import {
    resetSeededReconciliationInventory,
    trackSeededReconciliationRow,
    withSeededCancellationRetryInventory
} from './reconciliation-sweep-fixtures';
import { offered } from './support/agreement-dry-run-fixtures';
import { agreementClock, waitForLockWaiters } from './support/agreement-lifecycle-fixtures';

afterAll(closeServiceTestPool);
afterEach(() => vi.restoreAllMocks());
beforeEach(resetSeededReconciliationInventory);

async function fixture(cycle: 'monthly' | 'annual' = 'monthly') {
    const db = getServiceTestDb();
    const offer = await db.transaction((tx) =>
        offered(tx, { cycle, verticals: ['venue', 'partner'] })
    );
    const clock = agreementClock(agreementFixtureNow);
    const provider = new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() });
    const ports = {
        provider,
        clock,
        siteUrl: 'https://example.test',
        beforeCancelNotice: { beforeCancel: vi.fn(async () => 'SENT' as const) }
    };
    const input = {
        agreementId: offer.agreementId,
        versionId: offer.versionId,
        via: { kind: 'SESSION' as const, actorUserId: offer.userId },
        payerEmail: 'First@example.test'
    };
    if (cycle === 'annual')
        await expect(authorizeAgreement(input, ports)).rejects.toMatchObject({
            reason: 'CREATION_NOT_APPLIED'
        });
    else await authorizeAgreement(input, ports);
    const rows = () =>
        db.select().from(subscriptions).where(eq(subscriptions.userId, offer.userId));
    const payer = (await rows()).find((row) => row.class === 'ACUERDO');
    if (!payer) throw new Error('Missing payer');
    const [link] = await db
        .select()
        .from(providerLinks)
        .where(eq(providerLinks.subscriptionId, payer.id));
    if (!link) throw new Error('Missing provider link');
    const replace = () =>
        authorizeAgreement({ ...input, payerEmail: 'Second@example.test' }, ports);
    const decisions = () =>
        db
            .select()
            .from(domainEvent)
            .where(and(eq(domainEvent.entityId, payer.id), eq(domainEvent.reason, 'S39')));
    return { db, ...offer, payer, link, rows, replace, decisions, provider, ports, input };
}

describe('agreement attempt replacement', () => {
    it('AC-3.17 commits S39 and S43 before cancelling and creates a new payer reference', async () => {
        const f = await fixture();
        const realCancel = f.provider.cancel.bind(f.provider);
        const cancel = vi.spyOn(f.provider, 'cancel').mockImplementation(async (input) => {
            expect((await f.rows()).filter(({ status }) => status === 'ABANDONED')).toHaveLength(3);
            expect(await f.decisions()).toHaveLength(1);
            return realCancel(input);
        });
        const create = vi.spyOn(f.provider, 'authorize');
        const result = await f.replace();
        expect(result.payerSubscriptionId).not.toBe(f.payer.id);
        expect(create).toHaveBeenCalledOnce();
        expect(create.mock.calls[0]?.[0]).toMatchObject({
            reference: result.payerSubscriptionId,
            payerEmail: 'Second@example.test'
        });
        expect(cancel).toHaveBeenCalledExactlyOnceWith({ authorizationId: f.link.providerId });
        expect(
            (await f.rows()).filter(({ status }) => status === 'PENDING_AUTHORIZATION')
        ).toHaveLength(3);
        expect(f.ports.beforeCancelNotice.beforeCancel).toHaveBeenCalledWith({
            subscriptionId: f.payer.id,
            userId: f.userId,
            kind: 'ATTEMPT_REPLACED'
        });
    });

    it('AC-3.17 never replaces absent or normalized-equal email', async () => {
        const f = await fixture();
        const read = vi.spyOn(f.provider, 'readAuthorization');
        for (const payerEmail of [undefined, '  first@EXAMPLE.test  ']) {
            expect(await authorizeAgreement({ ...f.input, payerEmail }, f.ports)).toMatchObject({
                payerSubscriptionId: f.payer.id,
                reused: true
            });
        }
        expect(read).not.toHaveBeenCalled();
        expect(await f.rows()).toHaveLength(3);
    });

    it('AC-3.3 replaces a linked unapplied creation instead of re-minting its payer', async () => {
        const f = await fixture('annual');
        await expect(f.replace()).rejects.toMatchObject({ reason: 'CREATION_NOT_APPLIED' });
        expect((await f.rows()).filter(({ status }) => status === 'ABANDONED')).toHaveLength(3);
        expect(
            (await f.provider.readAuthorization({ authorizationId: f.link.providerId })).snapshot
                .status
        ).toBe('cancelled');
        expect(await f.decisions()).toHaveLength(1);
    });

    it.each([
        'active',
        'reference'
    ] as const)('AC-3.17 refuses %s evidence without writing', async (kind) => {
        const f = await fixture();
        if (kind === 'active') await f.provider.approve({ authorizationId: f.link.providerId });
        else {
            const read = f.provider.readAuthorization.bind(f.provider);
            vi.spyOn(f.provider, 'readAuthorization').mockImplementation(async (input) => {
                const result = await read(input);
                return {
                    ...result,
                    snapshot: { ...result.snapshot, reference: crypto.randomUUID() }
                };
            });
        }
        const before = await f.rows();
        await expect(f.replace()).rejects.toMatchObject({ reason: 'COMMITMENT_TAKEN' });
        expect(await f.rows()).toEqual(before);
        expect(await f.decisions()).toEqual([]);
        if (kind === 'active')
            expect(
                await activateAgreementPayer(
                    { subscriptionId: f.payer.id, now: f.ports.clock.now() },
                    f.ports
                )
            ).toMatchObject({ activated: true });
    });

    it.each([
        'key',
        'link',
        'status'
    ] as const)('AC-3.17 revalidates changed %s under the lock', async (kind) => {
        const f = await fixture();
        const read = f.provider.readAuthorization.bind(f.provider);
        vi.spyOn(f.provider, 'readAuthorization').mockImplementationOnce(async (input) => {
            const result = await read(input);
            if (kind === 'key') {
                // A newer COMPLETED key still reads as replaceable: only the key comparison refuses it.
                const [current] = await f.db
                    .select()
                    .from(idempotencyKeys)
                    .where(eq(idempotencyKeys.subjectId, f.payer.id));
                await f.db.insert(idempotencyKeys).values({
                    key: crypto.randomUUID(),
                    subjectId: f.payer.id,
                    operation: 'PREAPPROVAL_CREATE',
                    result: current?.result,
                    completedAt: current?.completedAt,
                    createdAt: new Date(agreementFixtureNow.getTime() + 1)
                });
            }
            if (kind === 'link')
                await f.db
                    .update(providerLinks)
                    .set({ providerId: crypto.randomUUID() })
                    .where(eq(providerLinks.id, f.link.id));
            if (kind === 'status')
                await f.db
                    .update(subscriptions)
                    .set({ status: 'ABANDONED' })
                    .where(eq(subscriptions.userId, f.userId));
            return result;
        });
        await expect(f.replace()).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        expect(await f.rows()).toHaveLength(3);
        expect(await f.decisions()).toEqual([]);
    });

    it.each([
        'outage',
        'transport'
    ] as const)('AC-3.17 writes nothing after a %s read failure', async (kind) => {
        const f = await fixture();
        const error =
            kind === 'outage'
                ? new PaymentProviderError({
                      code: 'UNAVAILABLE',
                      capability: 'read',
                      message: 'Temporary outage'
                  })
                : new Error('Connection lost');
        vi.spyOn(f.provider, 'readAuthorization').mockRejectedValueOnce(error);
        const before = await f.rows();
        await expect(f.replace()).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            capability: 'read'
        });
        expect(await f.rows()).toEqual(before);
        expect(await f.decisions()).toEqual([]);
    });

    it.each([
        'cancel failure',
        'notice failure'
    ] as const)('AC-5.8 persists the retry decision across %s', async (failure) => {
        const f = await fixture();
        if (failure === 'cancel failure')
            vi.spyOn(f.provider, 'cancel').mockRejectedValueOnce(new Error('Cancel failed'));
        else
            f.ports.beforeCancelNotice.beforeCancel.mockRejectedValueOnce(
                new Error('Outbox down after commit')
            );
        // Nothing that fails after the commit loses the new checkout.
        await expect(f.replace()).resolves.toMatchObject({ reused: false });
        const [decision] = await f.decisions();
        const subscription = (await f.rows()).find(({ id }) => id === f.payer.id);
        if (!decision || !subscription) throw new Error('Missing durable decision');
        expect(subscription.status).toBe('ABANDONED');
        trackSeededReconciliationRow(f.payer.id);
        expect(
            await withSeededCancellationRetryInventory(() =>
                runOurCancellationRetry(
                    { correlationId: crypto.randomUUID(), pageSize: 10 },
                    f.ports
                )
            )
        ).toMatchObject({ confirmed: 1, rowsFailed: 0 });
        expect(
            (await f.provider.readAuthorization({ authorizationId: f.link.providerId })).snapshot
                .status
        ).toBe('cancelled');
    });

    it('AC-5.8 keeps a charge after failed replacement cancellation without reviving the old payer', async () => {
        const f = await fixture();
        vi.spyOn(f.provider, 'cancel').mockRejectedValueOnce(new Error('Cancel failed'));
        await f.replace();
        await f.provider.approve({ authorizationId: f.link.providerId });
        const { chargeId } = await f.provider.charge({
            authorizationId: f.link.providerId,
            reference: f.payer.id,
            amount: { amountMinor: 50_000, currency: 'ARS' }
        });
        f.ports.clock.advance({ ms: 2 * 3_600_000 });
        expect(
            await recordChargeFact(
                { chargeId },
                { ...f.ports, payments: creditedPaymentsFromLedger }
            )
        ).toMatchObject({ outcome: 'CREDITED' });
        const rows = await f.db
            .select()
            .from(payments)
            .where(eq(payments.providerFactId, chargeId));
        expect(rows).toMatchObject([{ status: 'SUCCEEDED', subscriptionId: f.payer.id }]);
        expect(
            await activateAgreementPayer(
                { subscriptionId: f.payer.id, now: f.ports.clock.now() },
                f.ports
            )
        ).toMatchObject({ activated: false });
        expect((await f.rows()).filter(({ status }) => status === 'ABANDONED')).toHaveLength(3);
    });

    it('AC-3.17 replaces an already cancelled authorization without cancelling it again', async () => {
        const f = await fixture();
        await f.provider.cancel({ authorizationId: f.link.providerId });
        const cancel = vi.spyOn(f.provider, 'cancel');
        const result = await f.replace();
        expect(result.payerSubscriptionId).not.toBe(f.payer.id);
        expect(cancel).not.toHaveBeenCalled();
        expect(await f.decisions()).toHaveLength(1);
    });

    it('AC-3.17 leaves one live preapproval when the old one is approved after the read', async () => {
        const f = await fixture();
        const read = f.provider.readAuthorization.bind(f.provider);
        vi.spyOn(f.provider, 'readAuthorization').mockImplementationOnce(async (input) => {
            const result = await read(input);
            await f.provider.approve({ authorizationId: f.link.providerId });
            return result;
        });
        const create = vi.spyOn(f.provider, 'authorize');
        await f.replace();
        const created = await create.mock.results[0]?.value;
        const statusOf = async (authorizationId: string) =>
            (await read({ authorizationId })).snapshot.status;
        expect(await statusOf(f.link.providerId)).toBe('cancelled');
        expect(await statusOf(created.authorizationId)).toBe('pending');
    });

    it('AC-3.17 re-mints a rejected creation on the same payer with the new email', async () => {
        const f = await fixture();
        await f.db
            .update(idempotencyKeys)
            .set({ result: { outcome: 'REJECTED_BY_PROVIDER', code: 'REJECTED' } })
            .where(eq(idempotencyKeys.subjectId, f.payer.id));
        // A rejected creation never produced a mandate.
        await f.db.delete(providerLinks).where(eq(providerLinks.id, f.link.id));
        const read = vi.spyOn(f.provider, 'readAuthorization');
        const result = await f.replace();
        expect(result.payerSubscriptionId).toBe(f.payer.id);
        // Only the new creation is read back; there is no previous mandate to inspect.
        expect(read).not.toHaveBeenCalledWith({ authorizationId: f.link.providerId });
        expect((await f.rows()).find(({ id }) => id === f.payer.id)?.declaredPayerEmail).toBe(
            'Second@example.test'
        );
        expect(await f.decisions()).toEqual([]);
    });

    it('AC-3.17 refuses another email while the creation is in flight', async () => {
        const f = await fixture();
        await f.db
            .update(idempotencyKeys)
            .set({ result: null, completedAt: null })
            .where(eq(idempotencyKeys.subjectId, f.payer.id));
        const read = vi.spyOn(f.provider, 'readAuthorization');
        const before = await f.rows();
        await expect(f.replace()).rejects.toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        expect(read).not.toHaveBeenCalled();
        expect(await f.rows()).toEqual(before);
    });

    it('AC-3.17 lets only one of two simultaneous different-email replacements win', async () => {
        const f = await fixture();
        const create = vi.spyOn(f.provider, 'authorize');
        const read = f.provider.readAuthorization.bind(f.provider);
        let release!: () => void;
        let reads = 0;
        const barrier = new Promise<void>((resolve) => {
            release = resolve;
        });
        vi.spyOn(f.provider, 'readAuthorization').mockImplementation(async (input) => {
            const result = await read(input);
            if (reads++ < 2) {
                if (reads === 2) release();
                await barrier;
            }
            return result;
        });
        const results = await Promise.allSettled([
            f.replace(),
            authorizeAgreement({ ...f.input, payerEmail: 'Third@example.test' }, f.ports)
        ]);
        expect(results.filter(({ status }) => status === 'fulfilled')).toHaveLength(1);
        expect(results.find(({ status }) => status === 'rejected')).toMatchObject({
            reason: { reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' }
        });
        expect(
            (await f.rows()).filter(
                (row) => row.class === 'ACUERDO' && row.status === 'PENDING_AUTHORIZATION'
            )
        ).toHaveLength(1);
        expect(await f.decisions()).toHaveLength(1);
        expect(create).toHaveBeenCalledOnce();
        expect((await read({ authorizationId: f.link.providerId })).snapshot.status).toBe(
            'cancelled'
        );
    });

    it('AC-3.17 activation wins on another connection while replacement waits for its locks', async () => {
        const f = await fixture();
        let replacing: Promise<unknown> | undefined;
        await f.db.transaction(async (tx) => {
            await activateAgreementPayer(
                { subscriptionId: f.payer.id, now: f.ports.clock.now(), tx },
                f.ports
            );
            replacing = f.replace().catch((error: unknown) => error);
            await waitForLockWaiters();
        });
        expect(await replacing).toMatchObject({ reason: 'PREVIOUS_ATTEMPT_IN_PROGRESS' });
        expect((await f.rows()).map(({ status }) => status)).toEqual([
            'ACTIVE',
            'ACTIVE',
            'ACTIVE'
        ]);
        expect(await f.decisions()).toEqual([]);
    });

    it('AC-3.17 replacement wins on another connection and the old activation cannot revive it', async () => {
        const f = await fixture();
        const attemptToReplace = await readAgreementAttemptToReplace(
            {
                attempt: await findPendingAttemptById({ subscriptionId: f.payer.id }),
                payerEmail: 'Second@example.test'
            },
            f.ports
        );
        let activating: ReturnType<typeof activateAgreementPayer> | undefined;
        await f.db.transaction(async (tx) => {
            await claimAgreementAuthorization({
                tx,
                ...f.input,
                actorUserId: f.userId,
                payerEmail: 'Second@example.test',
                attemptToReplace,
                confirmedDeclinedIds: [],
                now: f.ports.clock.now()
            });
            activating = activateAgreementPayer(
                { subscriptionId: f.payer.id, now: f.ports.clock.now() },
                f.ports
            );
            await waitForLockWaiters();
        });
        expect(await activating).toMatchObject({ activated: false, terminal: true });
        expect((await f.rows()).filter(({ status }) => status === 'ABANDONED')).toHaveLength(3);
        expect(await f.decisions()).toHaveLength(1);
    });
});
