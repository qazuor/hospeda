import type { Clock } from '@repo/billing-verticals-contract';
import {
    agreementModel,
    agreements,
    agreementVersions,
    buildEmailDedupKey,
    buildEventOccurrence,
    type DrizzleClient,
    emailOutboxModel,
    eq,
    getDb,
    subscriptionModel,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { PaymentProvider } from '@repo/payments';
import type { VerticalValue } from '@repo/schemas';
import { type AgreementFactLines, readAgreementFactLines } from '../facts/agreement-facts';
import { type BillingFactSink, emitBillingFact } from '../facts/billing-fact-sink';
import type { CoverageNotices } from '../payment/payment-ports';
import {
    cancelInheritedTouristVips,
    type TouristVipInheritancePort
} from '../subscription/cancel-inherited-tourist-vip.service';
import type { BeforeCancelNotice } from '../subscription/start-subscription.service';
import { revokeAgreementLinks } from './agreement-link.service.ts';
import { enqueueAgreementLinkUsed } from './agreement-link-used-notice.ts';
import { readAgreementNoticeSubject } from './agreement-notice-subject.ts';
import { lockAgreementScopeForPayer } from './agreement-scope-lock.ts';
import { emitAgreementCoverageChanges } from './emit-agreement-coverage-changes.ts';
import { propagatePayerTransition } from './propagate-payer-transition.ts';
import {
    cancelRejectedActivation,
    type RejectedActivation,
    rejectActivationOverClosedVersion
} from './reject-activation-over-closed-version.ts';

const logger = createLogger('agreement-activation');

/** Template of the one mail an activated agreement sends (never `billing.signup-confirmed`). */
export const AGREEMENT_CONFIRMED_TEMPLATE = 'billing.agreement-confirmed';

/** What the host app does for the customer of an activated agreement. */
export interface AgreementCustomerActivationPorts {
    /** After the commit, best effort: the claim link of an unclaimed customer (AC-18.5). */
    readonly afterAgreementActivatedForCustomer?: (input: {
        readonly userId: string;
    }) => Promise<void>;
}

/** Ports of the work that runs once the activation has committed. */
export interface AgreementActivationPorts extends AgreementCustomerActivationPorts {
    readonly provider: PaymentProvider;
    readonly clock: Clock;
    readonly beforeCancelNotice: BeforeCancelNotice;
    readonly touristVipInheritance?: TouristVipInheritancePort;
    readonly coverageNotices?: CoverageNotices;
    readonly billingFacts?: BillingFactSink;
}

/** What the after-commit work says, captured inside the activating transaction. */
export interface ActivatedAgreement {
    readonly payerSubscriptionId: string;
    readonly userId: string;
    readonly changedVerticals: readonly VerticalValue[];
    readonly factLines: AgreementFactLines;
    readonly cycle: 'monthly' | 'annual';
    readonly amountMinor: number;
    readonly activatedAt: Date;
}

/**
 * Outcome of an activation attempt. `terminal` tells the caller there is nothing left to retry.
 * `afterCommit` must run once the transaction that activated the payer, or refused to, has
 * committed.
 */
export type ActivateAgreementPayerResult =
    | {
          readonly activated: false;
          readonly terminal: true;
          /** Present only when the offer was closed: cancels the preapproval (AC-5.5). */
          readonly afterCommit?: () => Promise<void>;
      }
    | {
          readonly activated: true;
          readonly afterCommit: () => Promise<{ readonly touristVipCancelled: number }>;
      };

const NOT_ACTIVATED = { activated: false, terminal: true } as const;

/**
 * The consumed link did its job (`ACTIVATED`, answers `USED`); an open one has nothing left to
 * authorize (`VERSION_CLOSED`), AC-4.15.
 */
async function settleAgreementLinksOnActivation(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
    readonly payerSubscriptionId: string;
    readonly now: Date;
}): Promise<void> {
    const { tx, versionId, now } = input;
    await revokeAgreementLinks({
        tx,
        versionId,
        reason: 'VERSION_CLOSED',
        consumedAs: 'ACTIVATED',
        now
    });
}

async function enqueueAgreementConfirmed(input: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
    readonly version: typeof agreementVersions.$inferSelect;
}): Promise<void> {
    const { tx, payerSubscriptionId, version } = input;
    const notice = await readAgreementNoticeSubject({ tx, payerSubscriptionId });
    if (!notice) {
        logger.warn({ payerSubscriptionId }, 'Activated agreement has nobody to notify');
        return;
    }
    await emailOutboxModel.enqueue(
        {
            recipientUserId: notice.recipient.userId,
            recipientEmail: notice.recipient.email,
            template: AGREEMENT_CONFIRMED_TEMPLATE,
            payload: {
                subscriptionId: payerSubscriptionId,
                locale: notice.locale,
                ...notice.subject,
                amountMinor: version.amountMinor,
                cycle: version.cycle,
                paymentMethod: version.paymentMethod
            },
            dedupKey: buildEmailDedupKey({
                recipient: notice.recipient.userId,
                template: AGREEMENT_CONFIRMED_TEMPLATE,
                occurrence: buildEventOccurrence({ eventId: version.id })
            })
        },
        tx
    );
}

async function activateInTransaction(input: {
    readonly tx: DrizzleClient;
    readonly subscriptionId: string;
    readonly now: Date;
    readonly nextChargeAt?: Date | null;
}): Promise<
    { readonly agreement: ActivatedAgreement } | { readonly rejection: RejectedActivation } | null
> {
    const { tx, subscriptionId, now } = input;
    const scope = await lockAgreementScopeForPayer({ tx, payerSubscriptionId: subscriptionId });
    if (!scope) throw new Error('Only an agreement payer activates through this act');
    const [payer] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, subscriptionId))
        .for('update');
    // Pending check first (AC-5.7): past it, the offer guard below would cancel the live
    // preapproval of an agreement another caller has just activated.
    if (payer?.status !== 'PENDING_AUTHORIZATION') return null;
    if (!payer.agreementVersionId || !payer.userId) throw new Error('Agreement payer is malformed');
    const [offer] = await tx
        .select({ version: agreementVersions, agreementStatus: agreements.status })
        .from(agreementVersions)
        .innerJoin(agreements, eq(agreements.id, agreementVersions.agreementId))
        .where(eq(agreementVersions.id, payer.agreementVersionId));
    if (offer?.version.status !== 'OFFERED' || offer.agreementStatus !== 'OFFERED') {
        // No provider authorized a MANUAL payer: its registration is refused and rolls back.
        if (payer.paymentMethod !== 'CARD')
            throw new Error('Agreement offer is closed; the payer cannot activate');
        return {
            rejection: await rejectActivationOverClosedVersion({
                tx,
                payer: { id: payer.id, userId: payer.userId },
                now
            })
        };
    }
    const { version } = offer;
    const wrote = await subscriptionModel.activatePendingAuthorization({
        subscriptionId,
        now,
        nextChargeAt: input.nextChargeAt ?? null,
        tx
    });
    if (!wrote) return null;
    const { changedVerticals } = await propagatePayerTransition({
        tx,
        payerSubscriptionId: subscriptionId,
        payerPreviousStatus: 'PENDING_AUTHORIZATION',
        transition: { kind: 'ACTIVATED' },
        now,
        onMismatch: 'MARK'
    });
    if (
        !(await agreementModel.transitionVersion({
            tx,
            versionId: version.id,
            from: 'OFFERED',
            to: 'ACTIVE',
            now
        }))
    )
        throw new Error('Agreement version changed during activation');
    if (
        !(await agreementModel.transitionAgreement({
            tx,
            agreementId: scope.agreementId,
            from: 'OFFERED',
            to: 'ACTIVE',
            now
        }))
    )
        throw new Error('Agreement changed during activation');
    await settleAgreementLinksOnActivation({
        tx,
        versionId: version.id,
        payerSubscriptionId: subscriptionId,
        now
    });
    await enqueueAgreementConfirmed({ tx, payerSubscriptionId: subscriptionId, version });
    await enqueueAgreementLinkUsed({
        tx,
        versionId: version.id,
        payerSubscriptionId: subscriptionId,
        now
    });
    return {
        agreement: {
            payerSubscriptionId: subscriptionId,
            userId: payer.userId,
            changedVerticals,
            factLines: await readAgreementFactLines({ tx, payer }),
            cycle: version.cycle as ActivatedAgreement['cycle'],
            amountMinor: version.amountMinor,
            activatedAt: now
        }
    };
}

/**
 * Activates a pending agreement in ONE transaction: payer, children (S42), version (AV3),
 * agreement (AG2) and the queued confirmation commit or roll back together (AC-5.1). A payer that
 * is no longer pending under the locks is a resolved no-op, whoever got there first (AC-5.7).
 * A pending CARD payer of a closed offer is abandoned and marked instead (AC-5.5).
 *
 * @param input.subscriptionId - The `ACUERDO` payer
 * @param input.now - The act's instant
 * @param input.nextChargeAt - The provider's next payment date, when the caller read one
 * @param input.tx - The caller's transaction; without one the act opens its own
 * @param ports - Used only by the returned after-commit work
 * @returns Whether it activated, and the work the caller runs after ITS transaction commits
 */
export async function activateAgreementPayer(
    input: {
        readonly subscriptionId: string;
        readonly now: Date;
        readonly nextChargeAt?: Date | null;
        readonly tx?: DrizzleClient;
    },
    ports: AgreementActivationPorts
): Promise<ActivateAgreementPayerResult> {
    const outcome = input.tx
        ? await activateInTransaction({ ...input, tx: input.tx })
        : await getDb().transaction((tx) => activateInTransaction({ ...input, tx }));
    if (!outcome) return NOT_ACTIVATED;
    if ('rejection' in outcome) {
        const { rejection } = outcome;
        return {
            ...NOT_ACTIVATED,
            afterCommit: () => cancelRejectedActivation({ rejection }, ports)
        };
    }
    const { agreement } = outcome;
    return { activated: true, afterCommit: () => afterAgreementActivated({ agreement }, ports) };
}

/**
 * After-commit work of an activation, best effort: one coverage event per child vertical, the
 * payer's single `SUBSCRIPTION_ACTIVATED` fact (AC-11.5) and the inherited Tourist VIP clause.
 *
 * @param input.agreement - What the committed activation captured
 * @param ports - Sinks and the provider of the Tourist VIP clause
 * @returns How many standalone Tourist VIP subscriptions were cancelled
 */
export async function afterAgreementActivated(
    { agreement }: { readonly agreement: ActivatedAgreement },
    ports: AgreementActivationPorts
): Promise<{ readonly touristVipCancelled: number }> {
    const { userId, payerSubscriptionId } = agreement;
    emitBillingFact({
        sink: ports.billingFacts,
        fact: {
            kind: 'SUBSCRIPTION_ACTIVATED',
            userId,
            subscriptionId: payerSubscriptionId,
            subscriptionClass: 'ACUERDO',
            ...agreement.factLines,
            actorKind: 'SYSTEM',
            cycle: agreement.cycle,
            amountMinor: agreement.amountMinor,
            currency: 'ARS',
            occurredAt: agreement.activatedAt
        }
    });
    await emitAgreementCoverageChanges(
        { userId, verticals: agreement.changedVerticals },
        ports.coverageNotices
    );
    try {
        await ports.afterAgreementActivatedForCustomer?.({ userId });
    } catch (error) {
        // Name only: the error may carry the customer's email. The daily sweep retries.
        logger.error(
            { payerSubscriptionId, errorName: error instanceof Error ? error.name : typeof error },
            'Customer follow-up of an activated agreement failed'
        );
    }
    if (!ports.touristVipInheritance) {
        logger.warn({ payerSubscriptionId }, 'Tourist VIP clause not wired; the sweep retries');
        return { touristVipCancelled: 0 };
    }
    try {
        const { cancelled } = await cancelInheritedTouristVips(
            { userId },
            { ...ports, touristVipInheritance: ports.touristVipInheritance }
        );
        return { touristVipCancelled: cancelled };
    } catch (error) {
        logger.error(
            { payerSubscriptionId, error },
            'Inherited Tourist VIP cancellation will be retried'
        );
        return { touristVipCancelled: 0 };
    }
}
