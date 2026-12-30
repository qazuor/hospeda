import {
    billingOptions,
    type DrizzleClient,
    eq,
    manualPaymentModel,
    manualPayments,
    type SelectSubscription,
    subscriptions
} from '@repo/db';
import {
    BILLING_CYCLE_MONTHS,
    PermissionEnum,
    type RegisterLateManualPaymentRejection,
    RoleEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { isAdministrativeActionPermitted, resolveAdministrativeActionStep } from '@repo/verticals';
import { z } from 'zod';
import { type Actor, ServiceError } from '../../../types';
import { isSystemActor } from '../../../utils/system-actor';
import { assertNotAgreementChild } from '../agreement/agreement-errors';
import { lockAgreementScopeForPayer } from '../agreement/agreement-scope-lock';
import { assertAgreementStaffAccess } from '../agreement/assert-agreement-staff-access';
import { readAgreementPeriodTerms } from '../agreement/read-agreement-period-terms';

/** Strict shape of an MP4 request. */
export const lateManualPaymentInputSchema = z.strictObject({
    actor: z.object({
        id: z.uuid(),
        roles: z.array(z.enum(RoleEnum)),
        permissions: z.array(z.enum(PermissionEnum))
    }),
    subscriptionId: z.uuid(),
    manualPaymentId: z.uuid(),
    proofRef: z.string().min(1).optional()
});

/** What MP4 and its preview are asked with. */
export type LateManualPaymentInput = {
    readonly actor: Actor;
    readonly subscriptionId: string;
    readonly manualPaymentId: string;
    readonly proofRef?: string;
};

/** Refuses MP4 with one of its stable reasons. */
export function reject(code: ServiceErrorCode, reason: RegisterLateManualPaymentRejection): never {
    throw new ServiceError(code, reason, undefined, reason);
}

/** What MP4's checks read. */
export type CheckedLateManualPayment = {
    readonly subscription: SelectSubscription;
    readonly installment: typeof manualPayments.$inferSelect;
    readonly everyMonths: number;
    readonly amount: { readonly amountMinor: number; readonly currency: string };
};

/** The four late-payment conditions, asked of a manual installment. */
export function lateConditionsInput(checked: CheckedLateManualPayment, tx: DrizzleClient) {
    return {
        source: 'manual' as const,
        subscription: checked.subscription,
        manualPaymentId: checked.installment.id,
        paymentAmount: checked.amount,
        expectedAmount: checked.amount,
        admittedStatuses: ['SUSPENDED'],
        tx
    };
}

/** The cycle and the price of a subscription of its own, or of an agreement payer's version. */
async function readTerms(
    subscription: SelectSubscription,
    tx: DrizzleClient
): Promise<Pick<CheckedLateManualPayment, 'everyMonths' | 'amount'>> {
    if (subscription.class === 'ACUERDO') {
        if (!subscription.agreementVersionId) throw new Error('Agreement payer has no version');
        const terms = await readAgreementPeriodTerms({
            tx,
            agreementVersionId: subscription.agreementVersionId
        });
        return {
            everyMonths: terms.cycleMonths,
            amount: { amountMinor: terms.amountMinor, currency: terms.currency }
        };
    }
    const [option] = subscription.billingOptionId
        ? await tx
              .select({
                  cycle: billingOptions.cycle,
                  amount: billingOptions.amount,
                  currency: billingOptions.currency
              })
              .from(billingOptions)
              .where(eq(billingOptions.id, subscription.billingOptionId))
              .limit(1)
        : [];
    if (!option || !Object.hasOwn(BILLING_CYCLE_MONTHS, option.cycle))
        reject(ServiceErrorCode.INTERNAL_ERROR, 'MANUAL_PAYMENT_CONDITION_FAILED');
    const everyMonths = BILLING_CYCLE_MONTHS[option.cycle as keyof typeof BILLING_CYCLE_MONTHS];
    return { everyMonths, amount: { amountMinor: option.amount, currency: option.currency } };
}

/**
 * MP4's checks, shared by the registration and its preview.
 *
 * @param input - Actor, subscription and installment
 * @param tx - The act's transaction
 * @param lock - Whether to lock the rows (the registration) or only read them (the preview)
 * @returns The rows and terms MP4 acts on
 */
export async function checkLateManualPayment(
    input: LateManualPaymentInput,
    tx: DrizzleClient,
    lock: boolean
): Promise<CheckedLateManualPayment> {
    // Lock order: an agreement payer takes its agreement and versions before its own row.
    if (lock) await lockAgreementScopeForPayer({ tx, payerSubscriptionId: input.subscriptionId });
    const query = tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, input.subscriptionId))
        .limit(1);
    const [subscription] = lock ? await query.for('update') : await query;
    if (!subscription) reject(ServiceErrorCode.NOT_FOUND, 'SUBSCRIPTION_NOT_FOUND');
    assertAgreementStaffAccess({ actor: input.actor, subject: subscription });
    // Actor and subject come first (403): the child redirect must not precede that rule.
    const permitted = isAdministrativeActionPermitted({
        action: 'ACC_3',
        actorPermissions: input.actor.permissions
    });
    const step = resolveAdministrativeActionStep({
        action: 'ACC_3',
        actorId: input.actor.id,
        subjectId: subscription.userId,
        permitted,
        isSystemActor: isSystemActor(input.actor)
    });
    if (!step.allowed) reject(ServiceErrorCode.FORBIDDEN, 'ADMINISTRATIVE_ACTION_FORBIDDEN');
    // A child has no installment, so it is redirected to its payer before looking for one.
    assertNotAgreementChild(subscription);
    const [installment] = lock
        ? [await manualPaymentModel.lockInstallment({ manualPaymentId: input.manualPaymentId, tx })]
        : await tx
              .select()
              .from(manualPayments)
              .where(eq(manualPayments.id, input.manualPaymentId))
              .limit(1);
    if (!installment || installment.subscriptionId !== subscription.id)
        reject(ServiceErrorCode.NOT_FOUND, 'MANUAL_PAYMENT_NOT_FOUND');
    const isAgreement = subscription.class === 'ACUERDO';
    if (
        subscription.paymentMethod !== 'MANUAL' ||
        (subscription.class !== 'PRINCIPAL' && !isAgreement)
    )
        reject(ServiceErrorCode.VALIDATION_ERROR, 'MANUAL_PAYMENT_NOT_MANUAL');
    // The preview of an agreement is A4b.15 (HOS-3412): until then it is refused.
    if (isAgreement && !lock)
        reject(ServiceErrorCode.VALIDATION_ERROR, 'MANUAL_PAYMENT_NOT_MANUAL');
    if (installment.status !== 'DECLARED_UNPAID')
        reject(ServiceErrorCode.ALREADY_EXISTS, 'MANUAL_PAYMENT_NOT_DECLARED_UNPAID');
    if (subscription.status !== 'SUSPENDED')
        reject(ServiceErrorCode.VALIDATION_ERROR, 'MANUAL_PAYMENT_NOT_SUSPENDED');
    return { subscription, installment, ...(await readTerms(subscription, tx)) };
}
