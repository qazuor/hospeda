// HOS-3404 (A4b.16): a second or late transfer of a MANUAL agreement is recorded on its payer with
// a reconciliation mark and changes nothing else (MP6, AC-12.12, AC-12.28, AC-10.3).
import { eq, manualPaymentModel, reconciliationMarkPayments, users } from '@repo/db';
import { FakePaymentProvider } from '@repo/payments/fake';
import { CancellationReasonEnum, PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import { cancelDirectSubscription } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { registerManualPayment } from '../../../src/services/billing/subscription/register-manual-payment.service.js';
import {
    previewUnallocatedManualPayment,
    registerUnallocatedManualPayment
} from '../../../src/services/billing/subscription/register-unallocated-manual-payment.service.js';
import { seedAgreement } from './agreement-fixtures.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { noAddonPorts, ownerActor } from './support/agreement-cancel-fixtures.js';
import {
    agreementClock,
    agreementState,
    holdTransaction,
    recordingPorts,
    threeLines,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import {
    activeManualAgreement,
    installmentsOfPayer,
    openInstallmentOf,
    retireManualAgreements,
    staffActor,
    trackManualAgreement
} from './support/agreement-manual-cycle-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

const AT = new Date('2027-02-20T12:00:00.000Z');
const clock = { now: () => AT };

afterEach(async () => {
    vi.restoreAllMocks();
    await retireManualAgreements();
});
afterAll(closeServiceTestPool);

/** A staff member that exists, so it can be recorded as who registered. */
async function seededStaff(input: Parameters<typeof staffActor>[0] = {}) {
    const actor = staffActor(input);
    await getServiceTestDb()
        .insert(users)
        .values({ id: actor.id, slug: actor.id, email: `${actor.id}@example.test` });
    return actor;
}

/** An agreement whose February installment was paid: ACTIVE with its period covered. */
async function paidAgreement() {
    const f = await activeManualAgreement();
    const { manualPaymentId } = await openInstallmentOf(f);
    const actor = await seededStaff();
    await registerManualPayment(
        { actor, subscriptionId: f.payerId, manualPaymentId },
        { clock: { now: () => new Date('2027-02-02T12:00:00.000Z') } }
    );
    return { f, actor };
}

/** A first offer that expired unpaid: ABANDONED, its first installment closed unpaid (AC-12.10). */
async function abandonedUnpaid() {
    const db = getServiceTestDb();
    const f = await db.transaction((tx) =>
        seedAgreement({ tx, paymentMethod: 'MANUAL', state: 'ABANDONED', lines: threeLines })
    );
    trackManualAgreement(f);
    await db.transaction(async (tx) => {
        await manualPaymentModel.insertAwaitingInstallment({
            subscriptionId: f.payerId,
            periodStart: AT,
            tx
        });
        await manualPaymentModel.closeAwaitingForSubscription({
            subscriptionId: f.payerId,
            now: AT,
            tx
        });
    });
    return { f, actor: await seededStaff() };
}

/** An agreement its customer cancelled while the installment was open (S24). */
async function cancelledUnpaid() {
    const f = await activeManualAgreement();
    await openInstallmentOf(f);
    const provider = new FakePaymentProvider({ clock, idNamespace: crypto.randomUUID() });
    await cancelDirectSubscription(
        {
            actor: ownerActor(f.userId),
            subscriptionId: f.payerId,
            reason: CancellationReasonEnum.TOO_EXPENSIVE
        },
        {
            ...recordingPorts({
                provider,
                clock: agreementClock(AT),
                beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true })
            }).ports,
            ...noAddonPorts
        }
    );
    return { f, actor: await seededStaff() };
}

/** Everything of the agreement that MP6 must not move. */
async function frozenState(f: Awaited<ReturnType<typeof activeManualAgreement>>) {
    const state = await agreementState(f);
    return {
        rows: [state.payer, ...state.children],
        version: state.version,
        agreement: state.agreement,
        losses: state.losses
    };
}

describe('an unallocated transfer on a MANUAL agreement payer (MP6)', () => {
    it.each([
        ['ABANDONED', abandonedUnpaid],
        ['CANCELLED', cancelledUnpaid]
    ] as const)('on an %s payer opens COBRO_POSTERIOR_A_LA_BAJA and activates nothing', async (status, ended) => {
        const { f, actor } = await ended();
        const before = await frozenState(f);
        expect(before.rows.map((row) => row.status)).toEqual(Array(4).fill(status));

        const result = await registerUnallocatedManualPayment(
            { actor, subscriptionId: f.payerId },
            { clock }
        );

        expect(result).toMatchObject({ mark: 'COBRO_POSTERIOR_A_LA_BAJA', outcome: 'OPENED' });
        expect(await frozenState(f)).toEqual(before);
        const { marks } = await agreementState(f);
        expect(marks).toEqual([
            expect.objectContaining({
                subscriptionId: f.payerId,
                reason: 'COBRO_POSTERIOR_A_LA_BAJA'
            })
        ]);
        const hung = await getServiceTestDb()
            .select()
            .from(reconciliationMarkPayments)
            .where(eq(reconciliationMarkPayments.markId, result.markId));
        expect(hung.map((row) => row.manualPaymentId)).toEqual([result.manualPaymentId]);
    });

    it('on an ACTIVE payer with its period paid opens COBRO_DUPLICADO and changes no state', async () => {
        const { f, actor } = await paidAgreement();
        const before = await frozenState(f);
        await expect(
            previewUnallocatedManualPayment({ actor, subscriptionId: f.payerId })
        ).resolves.toMatchObject({ mark: 'COBRO_DUPLICADO' });

        const result = await registerUnallocatedManualPayment(
            { actor, subscriptionId: f.payerId },
            { clock }
        );

        expect(result).toMatchObject({ mark: 'COBRO_DUPLICADO', outcome: 'OPENED' });
        expect(await frozenState(f)).toEqual(before);
        expect((await agreementState(f)).marks).toEqual([
            expect.objectContaining({ subscriptionId: f.payerId, reason: 'COBRO_DUPLICADO' })
        ]);
    });
});

describe('who may record an unallocated transfer on an agreement', () => {
    async function acts(input: {
        readonly actor: ReturnType<typeof staffActor>;
        readonly subscriptionId: string;
    }) {
        return [
            () => previewUnallocatedManualPayment(input),
            () => registerUnallocatedManualPayment(input, { clock })
        ];
    }

    it('refuses staff without BILLING_MANAGE_AGREEMENTS, on the payer and on a child', async () => {
        const { f } = await paidAgreement();
        const actor = await seededStaff({
            without: [PermissionEnum.BILLING_MANAGE_AGREEMENTS]
        });
        const before = await installmentsOfPayer(f.payerId);

        for (const subscriptionId of [f.payerId, f.childIds[0] ?? ''])
            for (const act of await acts({ actor, subscriptionId }))
                await expect(act()).rejects.toMatchObject({
                    code: 'FORBIDDEN',
                    reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN'
                });

        expect(await installmentsOfPayer(f.payerId)).toEqual(before);
        expect((await agreementState(f)).marks).toEqual([]);
    });

    it('sends a child to its payer before looking at its method', async () => {
        const { f, actor } = await paidAgreement();
        const childId = f.childIds[0] ?? '';

        for (const act of await acts({ actor, subscriptionId: childId }))
            await expect(act()).rejects.toMatchObject({
                reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
                details: { payerSubscriptionId: f.payerId }
            });

        expect(await installmentsOfPayer(childId)).toEqual([]);
        expect((await agreementState(f)).marks).toEqual([]);
    });
});

describe('lock order of MP6 on an agreement', () => {
    it('waits for the agreement lock before touching the payer', async () => {
        const { f, actor } = await paidAgreement();
        const holder = holdTransaction((tx) =>
            lockAgreementScope({ tx, agreementId: f.agreementId })
        );
        await holder.ready;
        let act: ReturnType<typeof registerUnallocatedManualPayment> | undefined;
        try {
            act = registerUnallocatedManualPayment({ actor, subscriptionId: f.payerId }, { clock });
            await waitForLockWaiters(1);
        } finally {
            await holder.release();
        }
        await expect(act).resolves.toMatchObject({ mark: 'COBRO_DUPLICADO' });
    });
});
