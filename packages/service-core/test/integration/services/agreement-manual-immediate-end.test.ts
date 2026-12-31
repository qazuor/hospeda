// HOS-3416 (A4b.24): ending a MANUAL agreement with an open installment cuts the service today and
// closes the installment, with no refund and no provider call (AC-12.34, AC-6.3, AC-8.8).
import { manualPaymentModel, refunds } from '@repo/db';
import { CancellationReasonEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
    endAgreement,
    previewAgreementEndModes
} from '../../../src/services/billing/agreement/end-agreement.service.js';
import { cancelActiveSubscription } from '../../../src/services/billing/subscription/cancel-active-subscription.service.js';
import { cancelDirectSubscription } from '../../../src/services/billing/subscription/cancel-direct-subscription.service.js';
import { expireManualGraces } from '../../../src/services/billing/subscription/expire-manual-grace.service.js';
import { registerUnallocatedManualPayment } from '../../../src/services/billing/subscription/register-unallocated-manual-payment.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    decisionsOf,
    ENDED,
    mailsOf,
    noAddonPorts,
    ownerActor,
    staffActor,
    statusesOf
} from './support/agreement-cancel-fixtures.js';
import { readAgreementEnd } from './support/agreement-end-fixtures.js';
import {
    agreementClock,
    agreementState,
    recordingPorts
} from './support/agreement-lifecycle-fixtures.js';
import {
    activeManualAgreement,
    installmentsOfPayer,
    staffActor as manualStaffActor,
    openInstallmentOf,
    retireManualAgreements
} from './support/agreement-manual-cycle-fixtures.js';
import { paidManualAgreement } from './support/agreement-manual-ending-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireManualAgreements();
});
afterAll(closeServiceTestPool);

/** Within the grace of the February installment. */
const IN_GRACE = new Date('2027-02-05T12:00:00.000Z');
/** After its ten payable days. */
const AFTER_GRACE = new Date('2027-02-11T03:43:00.000Z');

type Agreement = Awaited<ReturnType<typeof activeManualAgreement>>;

/** The ports of an ending act at `at`, with every provider method watched. */
function portsAt(f: Agreement, at: Date) {
    const recording = recordingPorts({
        provider: f.provider,
        clock: agreementClock(at),
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true })
    });
    const calls = [
        vi.spyOn(f.provider, 'cancel'),
        vi.spyOn(f.provider, 'readAuthorization'),
        vi.spyOn(f.provider, 'authorize'),
        vi.spyOn(f.provider, 'changeAmount'),
        vi.spyOn(f.provider, 'searchAuthorizations')
    ];
    return {
        ports: { ...recording.ports, ...noAddonPorts },
        facts: recording.facts,
        coverage: recording.coverage,
        providerCalls: () => calls.reduce((total, spy) => total + spy.mock.calls.length, 0)
    };
}

async function inGrace() {
    const f = await activeManualAgreement();
    await openInstallmentOf(f);
    return f;
}

async function suspended() {
    const f = await inGrace();
    const find = manualPaymentModel.findManualGracesDue.bind(manualPaymentModel);
    const spy = vi
        .spyOn(manualPaymentModel, 'findManualGracesDue')
        .mockImplementation(async (query) =>
            (await find({ ...query, limit: 10_000 })).filter((row) => row.userId === f.userId)
        );
    await expect(
        expireManualGraces(
            { pageSize: 1000 },
            {
                clock: { now: () => AFTER_GRACE },
                beforeCancelNotice: outboxBeforeCancelNotice()
            }
        )
    ).resolves.toMatchObject({ suspended: 1, errors: 0 });
    spy.mockRestore();
    return f;
}

async function scheduled() {
    const paid = await paidManualAgreement();
    await cancelActiveSubscription(
        { actor: paid.actor, subscriptionId: paid.f.payerId },
        paid.ports
    );
    return paid.f;
}

const refundCount = async () => (await getServiceTestDb().select().from(refunds)).length;
const installmentStatuses = async (f: { readonly payerId: string }) =>
    (await installmentsOfPayer(f.payerId)).map((row) => row.status);

describe('S52 on a MANUAL agreement', () => {
    it.each([
        ['ACTIVE', activeManualAgreement, IN_GRACE, []],
        ['GRACE_PERIOD', inGrace, IN_GRACE, ['DECLARED_UNPAID']],
        ['SUSPENDED', suspended, AFTER_GRACE, ['DECLARED_UNPAID']],
        ['CANCEL_SCHEDULED', scheduled, new Date('2027-04-02T12:00:00.000Z'), ['REGISTERED']]
    ] as const)('from %s ends today, closes what is open and calls nothing', async (from, arrange, at, installments) => {
        const f = await arrange();
        expect((await agreementState(f)).payer.status).toBe(from);
        const actor = await staffActor();
        const { ports, facts, providerCalls } = portsAt(f, at);
        const before = await refundCount();

        const result = await endAgreement(
            { actor, agreementId: f.agreementId, mode: 'IMMEDIATE' },
            ports
        );

        expect(result).toEqual({
            mode: 'IMMEDIATE',
            subscriptionId: f.payerId,
            cancelCall: 'NOT_APPLICABLE'
        });
        expect(await statusesOf(f)).toEqual(ENDED);
        const end = await readAgreementEnd(getServiceTestDb(), f);
        expect(end.agreement).toMatchObject({ endReason: 'STAFF_CANCELLED' });
        expect(end.payer.serviceEndsAt).toEqual(at);
        expect(await installmentStatuses(f)).toEqual(installments);
        expect(providerCalls()).toBe(0);
        expect(await decisionsOf({ payerId: f.payerId, reason: 'S52' })).toEqual([]);
        expect(await refundCount()).toBe(before);
        expect(facts).toEqual([
            expect.objectContaining({ path: 'AGREEMENT_ENDED', cancelledBy: 'ADMIN' })
        ]);
        expect(
            await mailsOf({ userId: f.userId, template: 'billing.direct-cancellation' })
        ).toHaveLength(1);
    });

    it('offers only IMMEDIATE in grace, both on a paid ACTIVE one', async () => {
        const actor = await staffActor();
        const grace = await inGrace();
        const active = await activeManualAgreement();

        expect(await previewAgreementEndModes({ actor, agreementId: grace.agreementId })).toEqual({
            allowedModes: ['IMMEDIATE']
        });
        expect(await previewAgreementEndModes({ actor, agreementId: active.agreementId })).toEqual({
            allowedModes: ['SCHEDULED', 'IMMEDIATE']
        });
    });

    it('a transfer arriving afterwards is unallocated and marked, and revives nothing', async () => {
        const f = await inGrace();
        const actor = await staffActor();
        await endAgreement(
            { actor, agreementId: f.agreementId, mode: 'IMMEDIATE' },
            portsAt(f, IN_GRACE).ports
        );

        // MP6 needs the manual payment permissions on top of the ending ones.
        const treasurer = { ...manualStaffActor(), id: actor.id };
        const result = await registerUnallocatedManualPayment(
            { actor: treasurer, subscriptionId: f.payerId },
            { clock: { now: () => AFTER_GRACE } }
        );

        expect(result).toMatchObject({ mark: 'COBRO_POSTERIOR_A_LA_BAJA', outcome: 'OPENED' });
        expect(await statusesOf(f)).toEqual(ENDED);
    });
});

describe('the customer cancelling a MANUAL agreement in grace', () => {
    it('ends the service that day, closes the installment and calls nothing', async () => {
        const f = await inGrace();
        const { ports, providerCalls } = portsAt(f, IN_GRACE);
        const before = await refundCount();

        const result = await cancelDirectSubscription(
            {
                actor: ownerActor(f.userId),
                subscriptionId: f.payerId,
                reason: CancellationReasonEnum.TOO_EXPENSIVE
            },
            ports
        );

        expect(result).toMatchObject({
            outcome: 'CANCELLED',
            origin: 'GRACE_PERIOD',
            serviceEndedAt: IN_GRACE,
            cancelCall: 'NOT_APPLICABLE'
        });
        expect(await statusesOf(f)).toEqual(ENDED);
        expect(await installmentStatuses(f)).toEqual(['DECLARED_UNPAID']);
        expect(providerCalls()).toBe(0);
        expect(await refundCount()).toBe(before);
    });
});
