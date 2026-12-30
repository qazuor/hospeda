import {
    type DomainEventActorType,
    type DrizzleClient,
    domainEventModel,
    type SelectPayment
} from '@repo/db';
import { claimedRefundAmount } from '../refund/refund-source';
import type { AgreementChargeFacts } from './cancellation-crossing-rule';

const EVENT_TYPE = 'agreement_payment.gave_service';
const ENTITY_TYPE = 'payment';

/**
 * How a payment gave service: credited on an agreement in force, or the transition it caused
 * (S5 out of grace, S7 out of suspension, S51 for a charge that crossed a scheduled end).
 */
export type AgreementServiceSource = 'ACTIVE' | 'S5' | 'S7' | 'S51';

/** Statuses in which a credited charge pays for service with no further act. */
const SERVING_STATUSES = ['ACTIVE', 'PENDING_AUTHORIZATION'];

/**
 * Records that a card payment of an agreement payer paid for service that is given. It is what
 * tells it apart, once the agreement ended, from a charge somebody has to return (AC-5.8). A payer
 * of any other class records nothing.
 *
 * It runs in the transaction of the act that gives the service, with the payer locked: that lock
 * is what keeps one event per payment.
 *
 * @param input.tx - The transaction of the act
 * @param input.subscriptionClass - The class of the payer
 * @param input.paymentId - The credited payment
 * @param input.source - How it gave service
 * @param input.actorType - Who caused the act; the provider by default
 * @param input.now - The instant of the act
 */
export async function recordAgreementServiceGiven(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionClass: string;
    readonly paymentId: string;
    readonly source: AgreementServiceSource;
    readonly actorType?: DomainEventActorType;
    readonly now: Date;
}): Promise<void> {
    const { tx, subscriptionClass, paymentId, source, actorType = 'provider', now } = input;
    if (subscriptionClass !== 'ACUERDO') return;
    if (await gaveService({ tx, paymentId })) return;
    await domainEventModel.insert({
        eventType: EVENT_TYPE,
        entityType: ENTITY_TYPE,
        entityId: paymentId,
        actorType,
        reason: source,
        correlationId: paymentId,
        occurredAt: now,
        tx
    });
}

/**
 * The credit's half of the record: a charge credited on an agreement in force gives service at
 * once. On a pending payer too, because only a payer that was activated can end as `CANCELLED`,
 * the one status in which the record is read. In grace, suspended or with a scheduled end the
 * credit alone gives nothing: S5, S7 or S51 record it if they run.
 *
 * @param input.subscription - The payer as the credit locked it
 */
export async function recordServiceGivenAtCredit(input: {
    readonly tx: DrizzleClient;
    readonly subscription: { readonly class: string; readonly status: string };
    readonly paymentId: string;
    readonly now: Date;
}): Promise<void> {
    const { tx, subscription, paymentId, now } = input;
    if (!SERVING_STATUSES.includes(subscription.status)) return;
    await recordAgreementServiceGiven({
        tx,
        subscriptionClass: subscription.class,
        paymentId,
        source: 'ACTIVE',
        now
    });
}

/**
 * What decides whether a charge on a closed agreement goes back: whether it gave service, and
 * whether refunds that did not fail already return all of it. The payer's lock orders this read
 * with S36, which asks for its refund under that same lock.
 *
 * @param input.tx - The settlement's transaction, with the payer locked
 * @param input.payment - The credited payment
 * @returns The facts {@link classifyCancellationCrossing} reads
 */
export async function readAgreementChargeFacts(input: {
    readonly tx: DrizzleClient;
    readonly payment: Pick<SelectPayment, 'id' | 'amount'>;
}): Promise<AgreementChargeFacts> {
    const { tx, payment } = input;
    const claimed = await claimedRefundAmount({ tx, source: { kind: 'PAYMENT', id: payment.id } });
    return {
        gaveService: await gaveService({ tx, paymentId: payment.id }),
        alreadyReturned: claimed >= payment.amount
    };
}

function gaveService(input: {
    readonly tx: DrizzleClient;
    readonly paymentId: string;
}): Promise<boolean> {
    return domainEventModel.existsByEntity({
        eventType: EVENT_TYPE,
        entityType: ENTITY_TYPE,
        entityId: input.paymentId,
        tx: input.tx
    });
}
