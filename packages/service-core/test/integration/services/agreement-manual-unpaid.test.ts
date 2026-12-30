// HOS-3402 (A4b.13): an unpaid MANUAL agreement is suspended with all its verticals, by the clock
// once its term passed or by staff before that (MP2, MP3, S46).
import type { CoverageChangedEvent } from '@repo/billing-verticals-contract';
import { manualPaymentModel, sql } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { lockAgreementScope } from '../../../src/services/billing/agreement/agreement-scope-lock.js';
import {
    declareManualPaymentUnpaid,
    previewManualUnpaidDeclaration
} from '../../../src/services/billing/subscription/declare-manual-unpaid.service.js';
import { expireManualGraces } from '../../../src/services/billing/subscription/expire-manual-grace.service.js';
import { registerLateManualPayment } from '../../../src/services/billing/subscription/register-late-manual-payment.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementState,
    holdTransaction,
    waitForLockWaiters
} from './support/agreement-lifecycle-fixtures.js';
import {
    activeManualAgreement,
    installmentsOfPayer,
    MANUAL_SUSPENDS,
    MANUAL_VERTICALS,
    openInstallmentOf,
    retireManualAgreements,
    staffActor
} from './support/agreement-manual-cycle-fixtures.js';
import { outboxBeforeCancelNotice } from './support/outbox-before-cancel-notice.js';

afterEach(async () => {
    vi.restoreAllMocks();
    await retireManualAgreements();
});
afterAll(closeServiceTestPool);

/** An agreement in grace with its installment open. */
async function inGrace() {
    const f = await activeManualAgreement();
    const { manualPaymentId } = await openInstallmentOf(f);
    const coverage: CoverageChangedEvent[] = [];
    const ports = (at: Date) => ({
        clock: { now: () => at },
        beforeCancelNotice: outboxBeforeCancelNotice({ deliver: true }),
        coverageNotices: {
            emitCoverageChanged: async (event: CoverageChangedEvent) => void coverage.push(event)
        }
    });
    return { f, manualPaymentId, coverage, ports };
}

/** Runs the expiry job over this agreement's payer only. */
async function expire(s: Awaited<ReturnType<typeof inGrace>>, at: Date) {
    const find = manualPaymentModel.findManualGracesDue.bind(manualPaymentModel);
    const spy = vi
        .spyOn(manualPaymentModel, 'findManualGracesDue')
        .mockImplementation(async (query) =>
            (await find({ ...query, limit: 10_000 })).filter((row) => row.userId === s.f.userId)
        );
    const summary = await expireManualGraces({ pageSize: 1000 }, s.ports(at));
    spy.mockRestore();
    return summary;
}

const statuses = (state: Awaited<ReturnType<typeof agreementState>>) => [
    state.payer.status,
    ...state.children.map((child) => child.status)
];
const suspensionMails = (state: Awaited<ReturnType<typeof agreementState>>) =>
    state.mails.filter((mail) => mail.template === 'billing.arrears-suspension');

async function expectSuspendedOnce(s: Awaited<ReturnType<typeof inGrace>>, at: Date) {
    const state = await agreementState(s.f);
    expect(statuses(state)).toEqual(Array(4).fill('SUSPENDED'));
    expect([state.version, state.agreement]).toEqual(['ACTIVE', 'ACTIVE']);
    expect(
        state.losses
            .map(({ vertical, lostAt }) => ({ vertical, lostAt }))
            .sort((a, b) => a.vertical.localeCompare(b.vertical))
    ).toEqual(MANUAL_VERTICALS.map((vertical) => ({ vertical, lostAt: at })));
    expect(s.coverage.map((event) => event.vertical).sort()).toEqual([...MANUAL_VERTICALS]);
    expect(suspensionMails(state).map((mail) => mail.payload)).toEqual([
        expect.objectContaining({
            subscriptionId: s.f.payerId,
            paymentMethod: 'MANUAL',
            agreement: {
                tradeName: 'Integration agreement',
                lines: expect.arrayContaining(
                    MANUAL_VERTICALS.map((vertical) => expect.objectContaining({ vertical }))
                )
            }
        })
    ]);
    expect((await installmentsOfPayer(s.f.payerId)).map((row) => row.status)).toEqual([
        'DECLARED_UNPAID'
    ]);
}

async function expectUntouched(s: Awaited<ReturnType<typeof inGrace>>) {
    const state = await agreementState(s.f);
    expect(statuses(state)).toEqual(Array(4).fill('GRACE_PERIOD'));
    expect(state.losses).toEqual([]);
    expect(suspensionMails(state)).toEqual([]);
    expect(s.coverage).toEqual([]);
    expect((await installmentsOfPayer(s.f.payerId)).map((row) => row.status)).toEqual(['AWAITING']);
}

describe('the expiry job over a MANUAL agreement (MP3)', () => {
    it('waits until 00:00 of the 11th', async () => {
        const s = await inGrace();

        const summary = await expire(s, new Date(MANUAL_SUSPENDS.getTime() - 1));

        expect(summary).toMatchObject({ scanned: 0, suspended: 0, errors: 0 });
        await expectUntouched(s);
    });

    it('suspends payer and children with one loss per child and one mail, once', async () => {
        const s = await inGrace();
        const at = new Date(MANUAL_SUSPENDS.getTime() + 43 * 60_000);

        const summary = await expire(s, at);
        const again = await expire(s, new Date(at.getTime() + 3_600_000));

        expect(summary).toMatchObject({ scanned: 1, suspended: 1, errors: 0 });
        expect(again).toMatchObject({ scanned: 0, suspended: 0, errors: 0 });
        await expectSuspendedOnce(s, at);
    });
});

describe('staff declares the installment of a MANUAL agreement unpaid (MP2)', () => {
    const at = new Date('2027-02-05T12:00:00.000Z');

    it('suspends the whole agreement before its term, and refuses a second time', async () => {
        const s = await inGrace();
        const input = {
            actor: staffActor(),
            subscriptionId: s.f.payerId,
            manualPaymentId: s.manualPaymentId
        };

        await expect(previewManualUnpaidDeclaration(input)).resolves.toMatchObject({
            effect: 'S6'
        });
        const result = await declareManualPaymentUnpaid(input, s.ports(at));

        expect(result).toEqual({ outcome: 'SUSPENDED', notice: 'SENT' });
        await expectSuspendedOnce(s, at);
        await expect(declareManualPaymentUnpaid(input, s.ports(at))).rejects.toMatchObject({
            reason: 'MANUAL_PAYMENT_NOT_AWAITING'
        });
        expect(s.coverage).toHaveLength(3);
    });

    it.each([
        ['without the agreements permission', 'PERMISSION'],
        ['as the customer of the agreement', 'CUSTOMER']
    ] as const)('refuses %s and writes nothing', async (_name, kind) => {
        const s = await inGrace();
        const actor =
            kind === 'PERMISSION'
                ? staffActor({ without: [PermissionEnum.BILLING_MANAGE_AGREEMENTS] })
                : { ...staffActor(), id: s.f.userId };
        const input = {
            actor,
            subscriptionId: s.f.payerId,
            manualPaymentId: s.manualPaymentId
        };
        const refusal = { reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' };

        await expect(previewManualUnpaidDeclaration(input)).rejects.toMatchObject(refusal);
        await expect(declareManualPaymentUnpaid(input, s.ports(at))).rejects.toMatchObject(refusal);
        await expectUntouched(s);
    });

    it('refuses the actor on their own child before redirecting it to the payer', async () => {
        const s = await inGrace();
        const input = {
            actor: { ...staffActor(), id: s.f.userId },
            subscriptionId: s.f.childIds[0] ?? '',
            manualPaymentId: s.manualPaymentId
        };
        const refusal = { reason: 'ADMINISTRATIVE_ACTION_FORBIDDEN' };

        await expect(previewManualUnpaidDeclaration(input)).rejects.toMatchObject(refusal);
        await expect(declareManualPaymentUnpaid(input, s.ports(at))).rejects.toMatchObject(refusal);
        await expectUntouched(s);
    });

    it('sends a child back to its payer', async () => {
        const s = await inGrace();
        const input = {
            actor: staffActor(),
            subscriptionId: s.f.childIds[0] ?? '',
            manualPaymentId: s.manualPaymentId
        };
        const refusal = {
            reason: 'AGREEMENT_CHILD_ACT_ON_PAYER',
            details: { payerSubscriptionId: s.f.payerId }
        };

        await expect(previewManualUnpaidDeclaration(input)).rejects.toMatchObject(refusal);
        await expect(declareManualPaymentUnpaid(input, s.ports(at))).rejects.toMatchObject(refusal);
        await expectUntouched(s);
    });
});

describe('the lock order of the unpaid acts', () => {
    const at = new Date(MANUAL_SUSPENDS.getTime() + 43 * 60_000);

    it.each([
        'job',
        'staff'
    ] as const)('the %s waits for the agreement before it locks the payer', async (who) => {
        const s = await inGrace();
        const held = holdTransaction((tx) =>
            lockAgreementScope({ tx, agreementId: s.f.agreementId })
        );
        await held.ready;
        const act: Promise<unknown> =
            who === 'job'
                ? expire(s, at)
                : declareManualPaymentUnpaid(
                      {
                          actor: staffActor(),
                          subscriptionId: s.f.payerId,
                          manualPaymentId: s.manualPaymentId
                      },
                      s.ports(at)
                  );
        try {
            await waitForLockWaiters();
            await getServiceTestDb().execute(
                sql`SELECT id FROM subscription WHERE id = ${s.f.payerId} FOR UPDATE NOWAIT`
            );
        } finally {
            await held.release();
            await act;
        }
        await expectSuspendedOnce(s, at);
    });
});

// Registering after the suspension is HOS-3411's (A4b.14): until then it must write nothing.
describe('a late registration on a suspended MANUAL agreement', () => {
    it('is refused without writing', async () => {
        const s = await inGrace();
        const at = new Date(MANUAL_SUSPENDS.getTime() + 43 * 60_000);
        await expire(s, at);
        const before = await agreementState(s.f);
        const installments = await installmentsOfPayer(s.f.payerId);

        await expect(
            registerLateManualPayment(
                {
                    actor: staffActor(),
                    subscriptionId: s.f.payerId,
                    manualPaymentId: s.manualPaymentId
                },
                { clock: { now: () => new Date(at.getTime() + 3_600_000) } }
            )
        ).rejects.toMatchObject({ reason: 'MANUAL_PAYMENT_NOT_MANUAL' });

        expect(await agreementState(s.f)).toEqual(before);
        expect(await installmentsOfPayer(s.f.payerId)).toEqual(installments);
    });
});
