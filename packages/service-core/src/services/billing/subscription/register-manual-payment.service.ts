import type { Clock } from '@repo/billing-verticals-contract';
import {
    and,
    billingOptions,
    coveredPeriods,
    type DrizzleClient,
    eq,
    getDb,
    isNull,
    manualPaymentModel,
    manualPayments,
    subscriptionModel,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import {
    BILLING_CYCLE_MONTHS,
    PermissionEnum,
    type RegisterManualPaymentRejection,
    RoleEnum,
    ServiceErrorCode,
    VerticalEnumSchema
} from '@repo/schemas';
import { isAdministrativeActionPermitted, resolveAdministrativeActionStep } from '@repo/verticals';
import { z } from 'zod';
import { type Actor, ServiceError } from '../../../types';
import { extractPostgresErrorCause } from '../../../utils/postgres-error-cause';
import { isSystemActor } from '../../../utils/system-actor';
import { assertNotAgreementChild } from '../agreement/agreement-errors';
import { lockCustomerAndAgreementScopeForPayer } from '../agreement/agreement-scope-lock';
import { assertAgreementStaffAccess } from '../agreement/assert-agreement-staff-access';
import { readAgreementReceiptLines } from '../agreement/read-agreement-receipt-lines';
import {
    activateAgreementRegistration,
    type ManualAgreementActivationPorts,
    planFirstAgreementRegistration,
    planRecurringAgreementRegistration,
    recordFirstInstallmentRedating,
    requireAgreementActivationPorts
} from '../agreement/register-agreement-installment';
import {
    type AgreementFactLines,
    isAgreementChild,
    readAgreementFactLines
} from '../facts/agreement-facts';
import type { BillingFactSink } from '../facts/billing-fact-sink';
import { emitBillingFact } from '../facts/billing-fact-sink';
import { issueReceipt, readReceiptPayer } from '../payment/issue-receipt';
import type { CoverageNotices } from '../payment/payment-ports';
import { buildManualReceiptSnapshot, takeReceiptSnapshot } from '../payment/receipt-snapshot';
import {
    qualifyReferralIsolated,
    type ReferralQualification
} from '../referral/referral-qualification.service';
import { billingPeriodEnd } from './billing-period-end';
import { reactivateFromGrace } from './exit-grace.service';
import { hasOtherLivePrincipal, isLiveSuccessionPredecessor } from './late-payment-conditions';
import { enqueueSignupConfirmedNotice } from './signup-confirmed-notice';
import { retainPaymentForSuccession } from './succession-retained-payment';

const logger = createLogger('register-manual-payment');
const inputSchema = z.strictObject({
    actor: z.object({
        id: z.uuid(),
        roles: z.array(z.enum(RoleEnum)),
        permissions: z.array(z.enum(PermissionEnum))
    }),
    subscriptionId: z.uuid(),
    manualPaymentId: z.uuid(),
    proofRef: z.string().min(1).optional()
});
const COVERAGE_INDEX = 'uq_covered_period_open_subscription_period';

/** One rejected MP1 condition. */
export type { RegisterManualPaymentRejection } from '@repo/schemas';
/** Stable reasons returned by MP1. */
export { REGISTER_MANUAL_PAYMENT_REJECTIONS } from '@repo/schemas';
/** The transition caused by a successful MP1. */
export type ManualPaymentRegistrationEffect = 'S29' | 'S5' | 'S19' | 'NONE';
/** Dependencies of MP1's post-commit work. */
export interface RegisterManualPaymentPorts {
    readonly clock: Clock;
    readonly coverageNotices?: CoverageNotices;
    readonly billingFacts?: BillingFactSink;
    readonly afterActivation?: (input: {
        readonly subscription: {
            readonly id: string;
            readonly userId: string | null;
            readonly vertical: string | null;
            readonly succeedsId: string | null;
        };
    }) => Promise<unknown>;
    /** Required to register the first installment of an agreement, which activates it. */
    readonly agreementActivation?: ManualAgreementActivationPorts;
    /** Isolated referral qualification; defaults to the same production port as card payments. */
    readonly referralQualification?: ReferralQualification;
}

function reject(code: ServiceErrorCode, reason: RegisterManualPaymentRejection): never {
    throw new ServiceError(code, reason, undefined, reason);
}

type Input = {
    readonly actor: Actor;
    readonly subscriptionId: string;
    readonly manualPaymentId: string;
    readonly proofRef?: string;
};
type Checked = {
    readonly subscription: typeof subscriptions.$inferSelect;
    readonly installment: typeof manualPayments.$inferSelect;
    readonly effect: ManualPaymentRegistrationEffect;
    readonly periodStart: Date;
    readonly nextChargeAt: Date;
};

/** The next charge of a subscription of its own: one cycle of its option after the installment. */
async function principalNextChargeAt(input: {
    readonly tx: DrizzleClient;
    readonly subscription: Checked['subscription'];
    readonly installment: Checked['installment'];
}): Promise<Date> {
    const { tx, subscription, installment } = input;
    const [option] = subscription.billingOptionId
        ? await tx
              .select({ cycle: billingOptions.cycle })
              .from(billingOptions)
              .where(eq(billingOptions.id, subscription.billingOptionId))
              .limit(1)
        : [];
    if (!option || !Object.hasOwn(BILLING_CYCLE_MONTHS, option.cycle))
        reject(ServiceErrorCode.INTERNAL_ERROR, 'MANUAL_PAYMENT_CONDITION_FAILED');
    const everyMonths = BILLING_CYCLE_MONTHS[option.cycle as keyof typeof BILLING_CYCLE_MONTHS];
    return billingPeriodEnd({ periodStart: installment.periodStart, everyMonths }).periodEnd;
}

/**
 * MP1's checks and dates.
 *
 * @param act.lock - `false` on the read-only preview, which locks nothing
 * @param act.now - The instant of the act or of the preview; only an agreement's dates read it
 */
async function check(
    input: Input,
    tx: DrizzleClient,
    act: { readonly lock: boolean; readonly now?: Date }
): Promise<Checked> {
    const { lock, now } = act;
    // Lock order is subscription, then installment, including on concurrent MP1 calls. An
    // agreement payer takes its customer, agreement and versions first: the first registration
    // turns children live, so no title may appear between its check and its commit.
    if (lock)
        await lockCustomerAndAgreementScopeForPayer({
            tx,
            payerSubscriptionId: input.subscriptionId
        });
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
    if (installment.status !== 'AWAITING')
        reject(ServiceErrorCode.ALREADY_EXISTS, 'MANUAL_PAYMENT_NOT_AWAITING');
    const first = await manualPaymentModel.isFirstInstallment({
        subscriptionId: subscription.id,
        manualPaymentId: installment.id,
        tx
    });
    if (
        subscription.status !== 'ACTIVE' &&
        subscription.status !== 'GRACE_PERIOD' &&
        !(subscription.status === 'PENDING_AUTHORIZATION' && first)
    )
        reject(ServiceErrorCode.VALIDATION_ERROR, 'MANUAL_PAYMENT_STATE_NOT_ALLOWED');
    let effect: ManualPaymentRegistrationEffect =
        subscription.status === 'PENDING_AUTHORIZATION' ? 'S29' : 'S5';
    // An agreement payer has no succession and no vertical of its own.
    if (subscription.status === 'GRACE_PERIOD' && !isAgreement) {
        if (await isLiveSuccessionPredecessor({ subscriptionId: subscription.id, tx }))
            effect = 'S19';
        else if (subscription.succeededById || (await hasOtherLivePrincipal({ subscription, tx })))
            reject(ServiceErrorCode.ALREADY_EXISTS, 'MANUAL_PAYMENT_CONDITION_FAILED');
    }
    if (subscription.status === 'ACTIVE') effect = 'NONE';
    let period: { readonly periodStart: Date; readonly nextChargeAt: Date };
    if (isAgreement) {
        // Without the clock a preview would have no registration instant to compute from.
        if (!now) reject(ServiceErrorCode.INTERNAL_ERROR, 'MANUAL_PAYMENT_CONDITION_FAILED');
        period =
            effect === 'S29'
                ? await planFirstAgreementRegistration({ tx, payer: subscription, now })
                : await planRecurringAgreementRegistration({
                      tx,
                      payer: subscription,
                      installment
                  });
    } else {
        period = {
            periodStart: installment.periodStart,
            nextChargeAt: await principalNextChargeAt({ tx, subscription, installment })
        };
    }
    if (!lock) {
        const [conflict] = await tx
            .select({ id: coveredPeriods.id })
            .from(coveredPeriods)
            .where(
                and(
                    eq(coveredPeriods.subscriptionId, subscription.id),
                    eq(coveredPeriods.periodStart, period.periodStart),
                    isNull(coveredPeriods.releasedAt)
                )
            )
            .limit(1);
        if (conflict) reject(ServiceErrorCode.ALREADY_EXISTS, 'MANUAL_PAYMENT_COVERAGE_CONFLICT');
    }
    return { subscription, installment, effect, ...period };
}

/** What an agreement payer's registration would activate (AC-12.17). */
export interface ManualAgreementRegistrationPreview {
    /** End of the period that starts at `periodStart`. */
    readonly periodEnd: Date;
    /** The lines the first installment activates; empty on a later installment. */
    readonly lines: readonly { readonly vertical: string; readonly planName: string }[];
}

/** The lines a first registration activates, read from the version the payer is anchored to. */
async function agreementPreviewOf(input: {
    readonly tx: DrizzleClient;
    readonly checked: Checked;
}): Promise<ManualAgreementRegistrationPreview | undefined> {
    const { tx, checked } = input;
    const { subscription, effect, nextChargeAt } = checked;
    if (subscription.class !== 'ACUERDO') return undefined;
    if (effect !== 'S29') return { periodEnd: nextChargeAt, lines: [] };
    const terms = subscription.agreementVersionId
        ? await readAgreementReceiptLines({
              tx,
              agreementVersionId: subscription.agreementVersionId
          })
        : null;
    if (!terms) throw new Error('Agreement payer has no version lines');
    return {
        periodEnd: nextChargeAt,
        lines: terms.agreement.lines.map(({ vertical, planName }) => ({ vertical, planName }))
    };
}

/**
 * Read-only MP1 preview with the same business rejection checks as registration. For an agreement
 * the dates are computed with the clock of the preview and nothing is reserved: the registration
 * computes them again.
 *
 * @param input - Actor, subscription and installment
 * @param ports.clock - Required for an agreement payer
 */
export async function previewManualPaymentRegistration(
    input: Input,
    ports: Partial<Pick<RegisterManualPaymentPorts, 'clock'>> = {}
): Promise<{
    readonly subscriptionId: string;
    readonly manualPaymentId: string;
    readonly periodStart: Date;
    readonly effect: ManualPaymentRegistrationEffect;
    readonly nextChargeAt: Date;
    readonly agreement?: ManualAgreementRegistrationPreview;
}> {
    const parsed = inputSchema.parse(input);
    const now = ports.clock?.now();
    const { checked, agreement } = await getDb().transaction(async (tx) => {
        const result = await check({ ...parsed, actor: input.actor }, tx, { lock: false, now });
        return { checked: result, agreement: await agreementPreviewOf({ tx, checked: result }) };
    });
    return {
        subscriptionId: checked.subscription.id,
        manualPaymentId: checked.installment.id,
        periodStart: checked.periodStart,
        effect: checked.effect,
        nextChargeAt: checked.nextChargeAt,
        ...(agreement ? { agreement } : {})
    };
}

/** MP1 registers an awaiting installment, coverage and receipt atomically. */
export async function registerManualPayment(
    input: Input,
    ports: RegisterManualPaymentPorts
): Promise<{
    readonly outcome: 'REGISTERED';
    readonly effect: ManualPaymentRegistrationEffect;
    readonly receiptId: string;
    readonly receiptNumber: number;
    readonly nextChargeAt: Date;
}> {
    const parsed = inputSchema.parse(input);
    const now = ports.clock.now();
    const committed = await getDb().transaction(async (tx) => {
        const checked = await check({ ...parsed, actor: input.actor }, tx, { lock: true, now });
        const { subscription, installment, effect, periodStart, nextChargeAt } = checked;
        const activationPorts =
            effect === 'S29' && subscription.class === 'ACUERDO'
                ? requireAgreementActivationPorts({ ports: ports.agreementActivation })
                : undefined;
        const redated = periodStart.getTime() !== installment.periodStart.getTime();
        const wrote = await manualPaymentModel.markRegistered({
            manualPaymentId: installment.id,
            registeredBy: input.actor.id,
            registeredAt: now,
            proofRef: parsed.proofRef,
            ...(redated ? { periodStart } : {}),
            tx
        });
        if (!wrote) reject(ServiceErrorCode.ALREADY_EXISTS, 'MANUAL_PAYMENT_NOT_AWAITING');
        if (redated)
            await recordFirstInstallmentRedating({
                tx,
                installment,
                periodStart,
                actorId: input.actor.id
            });
        try {
            await tx.transaction(async (savepoint) => {
                await savepoint.insert(coveredPeriods).values({
                    subscriptionId: subscription.id,
                    periodStart,
                    manualPaymentId: installment.id,
                    creditedAt: now
                });
            });
        } catch (error) {
            const cause = extractPostgresErrorCause(error);
            if (cause?.code === '23505' && cause.constraint === COVERAGE_INDEX)
                reject(ServiceErrorCode.ALREADY_EXISTS, 'MANUAL_PAYMENT_COVERAGE_CONFLICT');
            throw error;
        }
        const { payer } = await readReceiptPayer({ tx, userId: subscription.userId });
        const snapshot = await takeReceiptSnapshot({
            tx,
            context: { manualPaymentId: installment.id },
            build: (savepoint) =>
                buildManualReceiptSnapshot({
                    tx: savepoint,
                    subscription,
                    priceAt: installment.periodStart,
                    periodStart
                })
        });
        const receipt = await issueReceipt({
            tx,
            source: { kind: 'MANUAL_PAYMENT', manualPaymentId: installment.id },
            payer,
            issuedAt: now,
            snapshot
        });
        await tx
            .update(subscriptions)
            .set({ nextChargeAt, updatedAt: now })
            .where(eq(subscriptions.id, subscription.id));
        let agreementAfterCommit: (() => Promise<unknown>) | undefined;
        if (activationPorts) {
            const activation = await activateAgreementRegistration(
                { tx, subscriptionId: subscription.id, now, nextChargeAt },
                {
                    ...activationPorts,
                    clock: ports.clock,
                    coverageNotices: ports.coverageNotices,
                    billingFacts: ports.billingFacts
                }
            );
            agreementAfterCommit = activation.afterCommit;
        } else if (effect === 'S29') {
            const activated = await subscriptionModel.activatePendingAuthorization({
                subscriptionId: subscription.id,
                now,
                tx
            });
            if (!activated) reject(ServiceErrorCode.ALREADY_EXISTS, 'LOST_RACE');
            await enqueueSignupConfirmedNotice({
                tx,
                subscriptionId: subscription.id,
                activatedAt: now
            });
        } else if (effect === 'S19') {
            await retainPaymentForSuccession({
                subscriptionId: subscription.id,
                payment: { source: 'MANUAL_PAYMENT', id: installment.id },
                unpaidSince: subscription.graceStartedAt ?? now,
                now,
                tx
            });
        } else if (subscription.status === 'GRACE_PERIOD') {
            const reactivated = await reactivateFromGrace({
                subscriptionId: subscription.id,
                now,
                tx
            });
            if (!reactivated) reject(ServiceErrorCode.ALREADY_EXISTS, 'LOST_RACE');
        }
        // An agreement payer has no vertical: its recovery reports the lines, read here.
        const agreementLines: AgreementFactLines | undefined =
            subscription.class === 'ACUERDO' && subscription.status === 'GRACE_PERIOD'
                ? await readAgreementFactLines({ tx, payer: subscription })
                : undefined;
        if (subscription.class === 'ACUERDO' && effect === 'S29')
            await qualifyReferralIsolated({
                tx,
                charge: { source: 'MANUAL_PAYMENT', id: installment.id },
                subscription,
                isFirstCharge: true,
                creditedAt: now,
                port: ports.referralQualification
            });
        return {
            result: { outcome: 'REGISTERED' as const, effect, ...receipt, nextChargeAt },
            subscription,
            agreementLines,
            agreementAfterCommit
        };
    });
    if (committed.agreementAfterCommit) await committed.agreementAfterCommit();
    else if (committed.result.effect === 'S29') {
        if (ports.afterActivation)
            await ports.afterActivation({ subscription: committed.subscription });
        else
            logger.warn(
                { subscriptionId: committed.subscription.id },
                'Activation post-commit port is not wired'
            );
    }
    if (
        committed.result.effect === 'S5' &&
        committed.subscription.status === 'GRACE_PERIOD' &&
        committed.subscription.userId
    ) {
        const vertical = VerticalEnumSchema.safeParse(committed.subscription.vertical);
        const subject = committed.agreementLines
            ? { subscriptionClass: 'ACUERDO' as const, ...committed.agreementLines }
            : vertical.success
              ? { subscriptionClass: 'PRINCIPAL' as const, vertical: vertical.data }
              : undefined;
        if (subject && !isAgreementChild(committed.subscription))
            emitBillingFact({
                sink: ports.billingFacts,
                fact: {
                    kind: 'RECOVERED',
                    userId: committed.subscription.userId,
                    ...subject,
                    subscriptionId: committed.subscription.id,
                    actorKind: 'SYSTEM',
                    occurredAt: now,
                    recoveredFrom: 'GRACE_PERIOD',
                    paymentId: input.manualPaymentId
                }
            });
    }
    return committed.result;
}
