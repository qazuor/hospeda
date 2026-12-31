import {
    agreementModel,
    agreements,
    agreementVersions,
    type DrizzleClient,
    domainEventModel,
    eq,
    type SelectManualPayment,
    type SelectSubscription
} from '@repo/db';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import {
    type AgreementActivationPorts,
    activateAgreementPayer
} from './activate-agreement-payer.ts';
import {
    agreementNotLive,
    agreementPreviousNotEnded,
    agreementVersionNotOffered,
    agreementVerticalBlocked
} from './agreement-errors.ts';
import { readManualActivationBlockers } from './agreement-response-window.ts';
import { agreementPeriodEnd } from './manual-agreement-calendar.ts';
import { readAgreementPeriodTerms } from './read-agreement-period-terms.ts';
import { assertAgreementTermsValid } from './validate-agreement-terms.ts';

/**
 * The MP1 branch of an agreement payer (HOS-2211, D28): what MP1 does differently when the
 * registered installment is the payer's. MP1 calls it inside its own transaction, holding the
 * agreement, its versions, the payer and the installment.
 */

/** What activating an agreement needs besides what MP1 already holds. */
export type ManualAgreementActivationPorts = Pick<
    AgreementActivationPorts,
    | 'provider'
    | 'beforeCancelNotice'
    | 'touristVipInheritance'
    | 'afterAgreementActivatedForCustomer'
>;

/** The dates a registration leaves on a payer. */
export interface AgreementRegistrationPeriod {
    /** Start of the period the payment covers. */
    readonly periodStart: Date;
    /** When the next installment opens. */
    readonly nextChargeAt: Date;
}

/** Refuses the first registration of an offer that is no longer open: MP1 writes nothing. */
async function assertOfferStillOpen(input: {
    readonly tx: DrizzleClient;
    readonly agreementVersionId: string;
}): Promise<void> {
    const [offer] = await input.tx
        .select({ version: agreementVersions.status, agreement: agreements.status })
        .from(agreementVersions)
        .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
        .where(eq(agreementVersions.id, input.agreementVersionId));
    if (offer?.agreement !== 'OFFERED') throw agreementNotLive();
    if (offer.version !== 'OFFERED') throw agreementVersionNotOffered();
}

/** Refuses the activation a term problem, a title, a grant or a previous agreement forbids. */
async function assertActivationUnblocked(input: {
    readonly tx: DrizzleClient;
    readonly agreementVersionId: string;
}): Promise<void> {
    const { tx, agreementVersionId } = input;
    const terms = await agreementModel.findVersionWithLines({ tx, versionId: agreementVersionId });
    if (!terms) throw new Error('Agreement payer version does not exist');
    const { problems, blocking, previousAgreementId } = await readManualActivationBlockers({
        tx,
        terms
    });
    // The 422 term problems come before the 409 blockers, as at the offer.
    assertAgreementTermsValid({ problems, blocking: [] });
    if (blocking.length > 0) throw agreementVerticalBlocked(blocking);
    if (previousAgreementId) throw agreementPreviousNotEnded({ previousAgreementId });
}

/**
 * The period of an agreement payer's FIRST registration. It starts at the registration instant,
 * not at the offer, and ends on the calendar of the version (AC-12.43, AC-12.44, AC-12.50). The
 * payment is the acceptance, so whatever blocks the activation is checked again here (AC-3.7).
 *
 * @param input.tx - MP1's transaction
 * @param input.payer - The pending `ACUERDO` payer
 * @param input.now - The registration instant
 * @returns The period start and the next installment instant
 * @throws ServiceError 422 `AGREEMENT_TOURIST_VIP_REDUNDANT` when a plan bought outside already
 *   includes the tourist line; 409 when the version or the agreement is no longer `OFFERED`, a title
 *   or grant covers a line vertical, or while a previous agreement is still active
 */
export async function planFirstAgreementRegistration(input: {
    readonly tx: DrizzleClient;
    readonly payer: Pick<SelectSubscription, 'agreementVersionId'>;
    readonly now: Date;
}): Promise<AgreementRegistrationPeriod> {
    const { tx, payer, now } = input;
    if (!payer.agreementVersionId) throw new Error('Agreement payer has no version');
    await assertOfferStillOpen({ tx, agreementVersionId: payer.agreementVersionId });
    await assertActivationUnblocked({ tx, agreementVersionId: payer.agreementVersionId });
    const { cycleMonths } = await readAgreementPeriodTerms({
        tx,
        agreementVersionId: payer.agreementVersionId
    });
    const { periodEnd } = agreementPeriodEnd({
        paymentMethod: 'MANUAL',
        cycleMonths,
        periodStart: now
    });
    return { periodStart: now, nextChargeAt: periodEnd };
}

/**
 * The period of a later installment of an agreement: it keeps its 1st as start whatever day it is
 * registered, and the next one opens on the 1st of the following cycle (AC-12.24, AC-12.50).
 *
 * @param input.tx - MP1's transaction
 * @param input.payer - The `ACUERDO` payer
 * @param input.installment - The installment being registered
 * @returns The period start and the next installment instant
 */
export async function planRecurringAgreementRegistration(input: {
    readonly tx: DrizzleClient;
    readonly payer: Pick<SelectSubscription, 'agreementVersionId'>;
    readonly installment: Pick<SelectManualPayment, 'periodStart'>;
}): Promise<AgreementRegistrationPeriod> {
    const { tx, payer, installment } = input;
    if (!payer.agreementVersionId) throw new Error('Agreement payer has no version');
    const { cycleMonths } = await readAgreementPeriodTerms({
        tx,
        agreementVersionId: payer.agreementVersionId
    });
    const { periodEnd } = agreementPeriodEnd({
        paymentMethod: 'MANUAL',
        cycleMonths,
        periodStart: installment.periodStart
    });
    return { periodStart: installment.periodStart, nextChargeAt: periodEnd };
}

/**
 * Records that the first installment moved from the offer instant to the registration instant.
 *
 * @param input.tx - MP1's transaction
 * @param input.installment - The installment as it was before the registration
 * @param input.periodStart - Its new start
 * @param input.actorId - The staff member registering
 */
export async function recordFirstInstallmentRedating(input: {
    readonly tx: DrizzleClient;
    readonly installment: Pick<SelectManualPayment, 'id' | 'periodStart'>;
    readonly periodStart: Date;
    readonly actorId: string;
}): Promise<void> {
    const { tx, installment, periodStart, actorId } = input;
    await domainEventModel.insert({
        eventType: 'manual_payment.reimputed',
        entityType: 'manual_payment',
        entityId: installment.id,
        actorType: 'admin',
        actorId,
        correlationId: crypto.randomUUID(),
        changes: [
            {
                field: 'manual_payment.period_start',
                old: installment.periodStart.toISOString(),
                new: periodStart.toISOString()
            }
        ],
        occurredAt: periodStart,
        tx
    });
}

/**
 * The ports an agreement activation needs, or a refusal before anything is written: activating
 * without them would leave the children's coverage unannounced.
 *
 * @param input.ports - What the composition root wired
 * @returns The same ports
 * @throws ServiceError `INTERNAL_ERROR` when they are not wired
 */
export function requireAgreementActivationPorts(input: {
    readonly ports: ManualAgreementActivationPorts | undefined;
}): ManualAgreementActivationPorts {
    if (input.ports) return input.ports;
    throw new ServiceError(
        ServiceErrorCode.INTERNAL_ERROR,
        'Agreement activation is not wired',
        undefined,
        'AGREEMENT_ACTIVATION_NOT_WIRED'
    );
}

/**
 * Activates the whole agreement in MP1's transaction: payer, children, version and agreement,
 * the links and the one confirmation mail (AC-12.17). No signup mail is enqueued.
 *
 * @param input.tx - MP1's transaction
 * @param input.subscriptionId - The payer
 * @param input.now - The registration instant
 * @param input.nextChargeAt - When the next installment opens
 * @param ports - The activation ports
 * @returns The work MP1 runs after ITS transaction commits
 * @throws When the payer could not be activated, so MP1 rolls back
 */
export async function activateAgreementRegistration(
    input: {
        readonly tx: DrizzleClient;
        readonly subscriptionId: string;
        readonly now: Date;
        readonly nextChargeAt: Date;
    },
    ports: AgreementActivationPorts
): Promise<{ readonly afterCommit: () => Promise<unknown> }> {
    const activation = await activateAgreementPayer(input, ports);
    if (!activation.activated)
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'LOST_RACE',
            undefined,
            'LOST_RACE'
        );
    return { afterCommit: activation.afterCommit };
}
