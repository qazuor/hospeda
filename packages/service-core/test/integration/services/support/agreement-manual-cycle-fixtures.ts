import { eq, manualPaymentModel, manualPayments, subscriptions } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { vi } from 'vitest';
import type { SinkFact } from '../../../../src/services/billing/facts/billing-fact-sink.js';
import { creditedPaymentsFromLedger } from '../../../../src/services/billing/payment/payment-ledger.js';
import { openDueManualInstallments } from '../../../../src/services/billing/subscription/open-manual-installment.service.js';
import { seedAgreement } from '../agreement-fixtures.js';
import { getServiceTestDb } from '../helpers.js';
import { threeLines } from './agreement-lifecycle-fixtures.js';

/** 00:00 of February 1 in Argentina: the next installment of the seeded agreement. */
export const MANUAL_DUE = new Date('2027-02-01T03:00:00.000Z');
/** The run of the opening job that opens it, at 00:13 of the 1st. */
export const MANUAL_OPENED = new Date('2027-02-01T03:13:00.000Z');
/** 00:00 of the 11th: the exclusive end of its ten payable days. */
export const MANUAL_SUSPENDS = new Date('2027-02-11T03:00:00.000Z');
/** The three verticals of the seeded agreement, sorted. */
export const MANUAL_VERTICALS = ['accommodation', 'partner', 'venue'] as const;

const seededUsers: string[] = [];

/** Registers an agreement seeded by a test, so it is retired with the others. */
export function trackManualAgreement(agreement: { readonly userId: string }): void {
    seededUsers.push(agreement.userId);
}

/** An `ACTIVE` MANUAL agreement over three verticals whose next installment is due on the 1st. */
export async function activeManualAgreement(
    input: {
        readonly cycle?: 'monthly' | 'annual';
        /** Three verticals when omitted. */
        readonly lines?: Parameters<typeof seedAgreement>[0]['lines'];
    } = {}
) {
    const db = getServiceTestDb();
    const agreement = await db.transaction((tx) =>
        seedAgreement({
            tx,
            paymentMethod: 'MANUAL',
            cycle: input.cycle ?? 'monthly',
            amountMinor: 9_000,
            lines: input.lines ?? threeLines
        })
    );
    trackManualAgreement(agreement);
    await db
        .update(subscriptions)
        .set({ nextChargeAt: MANUAL_DUE })
        .where(eq(subscriptions.id, agreement.payerId));
    vi.spyOn(creditedPaymentsFromLedger, 'hasCreditedPayment').mockResolvedValue(true);
    return agreement;
}

/** Runs the opening job over this agreement's rows only and returns its installment. */
export async function openInstallmentOf(
    agreement: { readonly payerId: string; readonly userId: string },
    at: Date = MANUAL_OPENED
) {
    const find = manualPaymentModel.findDueManualSubscriptions.bind(manualPaymentModel);
    const spy = vi
        .spyOn(manualPaymentModel, 'findDueManualSubscriptions')
        .mockImplementation(async (query) =>
            (await find({ ...query, limit: 10_000 })).filter(
                (row) => row.userId === agreement.userId
            )
        );
    const facts: SinkFact[] = [];
    await openDueManualInstallments(
        { pageSize: 1000 },
        { clock: { now: () => at }, billingFacts: { emit: (fact) => void facts.push(fact) } }
    );
    spy.mockRestore();
    const installment = (await installmentsOfPayer(agreement.payerId)).find(
        (row) => row.status === 'AWAITING'
    );
    if (!installment) throw new Error('No installment was opened');
    return { manualPaymentId: installment.id, facts };
}

/** Every installment hanging from a subscription, oldest first. */
export async function installmentsOfPayer(subscriptionId: string) {
    return getServiceTestDb()
        .select()
        .from(manualPayments)
        .where(eq(manualPayments.subscriptionId, subscriptionId))
        .orderBy(manualPayments.periodStart);
}

/** A staff actor with every billing permission except the ones left out. */
export function staffActor(input: { readonly without?: readonly PermissionEnum[] } = {}) {
    const without = input.without ?? [];
    return {
        id: crypto.randomUUID(),
        roles: [RoleEnum.ADMIN],
        permissions: Object.values(PermissionEnum).filter(
            (permission) => !without.includes(permission)
        )
    };
}

/** Takes the seeded agreements out of every due selector. */
export async function retireManualAgreements(): Promise<void> {
    for (const userId of seededUsers.splice(0))
        await getServiceTestDb()
            .update(subscriptions)
            .set({
                status: 'CANCELLED',
                graceStartedAt: null,
                graceEndsAt: null,
                nextChargeAt: null
            })
            .where(eq(subscriptions.userId, userId));
}
