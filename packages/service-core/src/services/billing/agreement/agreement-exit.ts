/**
 * The durable half of closing an unanswered offer (HOS-4546, AC-19.8): the exit intent on the
 * response state, the preapprovals that can still charge, and their retried cancellation. An exit
 * is complete only when no payer of the agreement has an unconfirmed preapproval.
 *
 * @module services/billing/agreement/agreement-exit
 */
import {
    agreementResponseStates,
    agreementVersions,
    and,
    type DrizzleClient,
    eq,
    getDb,
    inArray,
    isNull,
    payments,
    providerLinks,
    subscriptions
} from '@repo/db';
import { createLogger } from '@repo/logger';
import { ServiceErrorCode } from '@repo/schemas';
import { ServiceError } from '../../../types';
import { cancelOurAuthorization } from '../reconciliation/cancel-our-authorization';
import { providerLinkCancellationSeen } from '../subscription/provider-link-cancellation-seen';
import type { CancellationSeenAnnotator } from '../subscription/subscription-billing-ports';
import type { OfferedCardPayerClosurePorts } from './close-offered-card-payer.ts';
import { readUnresolvedAgreementCreations } from './unresolved-agreement-creations.ts';

const logger = createLogger('agreement-exit');

/** Ports of the exit's provider half. */
export type AgreementExitPorts = OfferedCardPayerClosurePorts & {
    /** Defaults to the provider link annotation. */
    readonly cancellationSeen?: CancellationSeenAnnotator;
};

/** Where an exit stands: `CLOSING` while some authorization may still charge. */
export type AgreementExitStatus = 'WITHDRAWN' | 'CLOSING';

/**
 * The agreement's payers that may still charge: a preapproval not seen cancelled, or an abandoned
 * attempt whose creation is unresolved (`authorizationId` null: nothing to cancel yet).
 */
export async function readUnconfirmedAgreementPayers(input: {
    readonly tx: DrizzleClient;
    readonly agreementId: string;
}): Promise<
    readonly { readonly subscriptionId: string; readonly authorizationId: string | null }[]
> {
    const linked = await input.tx
        .select({ subscriptionId: subscriptions.id, authorizationId: providerLinks.providerId })
        .from(subscriptions)
        .innerJoin(agreementVersions, eq(agreementVersions.id, subscriptions.agreementVersionId))
        .innerJoin(providerLinks, eq(providerLinks.subscriptionId, subscriptions.id))
        .where(
            and(
                eq(agreementVersions.agreementId, input.agreementId),
                eq(subscriptions.class, 'ACUERDO'),
                isNull(providerLinks.cancelledSeenAt)
            )
        );
    const unresolved = await readUnresolvedAgreementCreations(input);
    return [
        ...linked,
        ...unresolved
            .filter((row) => !linked.some((l) => l.subscriptionId === row.subscriptionId))
            .map((row) => ({ subscriptionId: row.subscriptionId, authorizationId: null }))
    ];
}

/**
 * Refuses the exit while the payer holds money that the billing rules have not settled yet: a
 * pending charge, or an approved one whose activation is still to be applied. It is never discarded.
 *
 * @throws {ServiceError} 409 `AGREEMENT_PAYMENT_UNRESOLVED`
 */
export async function assertNoUnresolvedAgreementPayment(input: {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
}): Promise<void> {
    const [held] = await input.tx
        .select({ id: payments.id })
        .from(payments)
        .where(
            and(
                eq(payments.subscriptionId, input.payerSubscriptionId),
                inArray(payments.status, ['PENDING', 'SUCCEEDED'])
            )
        )
        .limit(1);
    if (held)
        throw new ServiceError(
            ServiceErrorCode.ALREADY_EXISTS,
            'A payment of this agreement is still being resolved',
            undefined,
            'AGREEMENT_PAYMENT_UNRESOLVED'
        );
}

/** Writes the exit intent in the closing transaction, so a restart finds it. */
export async function recordAgreementExit(input: {
    readonly tx: DrizzleClient;
    readonly versionId: string;
    readonly requestId: string;
    readonly payerSubscriptionId: string | null;
    readonly kind: 'CUSTOMER' | 'EXPIRY';
    readonly now: Date;
}): Promise<void> {
    const exit = {
        exitRequestId: input.requestId,
        exitRequestedAt: input.now,
        exitPayerId: input.payerSubscriptionId,
        exitKind: input.kind,
        updatedAt: input.now
    };
    await input.tx
        .insert(agreementResponseStates)
        .values({ agreementVersionId: input.versionId, waitingForTitles: false, ...exit })
        .onConflictDoUpdate({ target: agreementResponseStates.agreementVersionId, set: exit });
}

/**
 * Cancels, after the closing commit and without any lock, every preapproval of the agreement that
 * may still charge, and marks the exit complete once none is left. It never throws: a failed or
 * deferred call leaves the exit `CLOSING`, and the billing retry jobs and the next call retry it.
 */
export async function finishAgreementExit(
    input: {
        readonly agreementId: string;
        readonly versionId: string;
        readonly customerUserId: string;
    },
    ports: AgreementExitPorts
): Promise<AgreementExitStatus> {
    const { agreementId, versionId, customerUserId } = input;
    const annotator = ports.cancellationSeen ?? providerLinkCancellationSeen;
    for (const payer of await readUnconfirmedAgreementPayers({ tx: getDb(), agreementId })) {
        const { subscriptionId, authorizationId } = payer;
        // The creations sweep finds, links and cancels these; the exit waits for it.
        if (authorizationId === null) continue;
        try {
            const { outcome } = await cancelOurAuthorization(
                {
                    subscriptionId,
                    authorizationId,
                    userId: customerUserId,
                    kind: 'ATTEMPT_CANCELLED'
                },
                ports
            );
            if (outcome === 'CONFIRMED' || outcome === 'ALREADY_CANCELLED')
                await annotator.annotateCancellationSeen({
                    subscriptionId: payer.subscriptionId,
                    seenAt: ports.clock.now()
                });
        } catch (error) {
            logger.error(
                {
                    subscriptionId: payer.subscriptionId,
                    errorName: error instanceof Error ? error.name : typeof error
                },
                'Agreement exit could not confirm a cancellation; it stays closing'
            );
        }
    }
    const left = await readUnconfirmedAgreementPayers({ tx: getDb(), agreementId });
    if (left.length > 0) return 'CLOSING';
    const now = ports.clock.now();
    await getDb()
        .update(agreementResponseStates)
        .set({ exitCompletedAt: now, updatedAt: now })
        .where(
            and(
                eq(agreementResponseStates.agreementVersionId, versionId),
                isNull(agreementResponseStates.exitCompletedAt)
            )
        );
    return 'WITHDRAWN';
}
