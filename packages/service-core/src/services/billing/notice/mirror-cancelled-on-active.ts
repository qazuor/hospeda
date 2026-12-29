import type { Clock } from '@repo/billing-verticals-contract';
import { and, eq, getDb, inArray, LIVE_SUBSCRIPTION_STATUSES, subscriptions } from '@repo/db';
import { createLogger } from '@repo/logger';
import { VerticalEnumSchema } from '@repo/schemas';
import { lockAgreementScopeForPayer } from '../agreement/agreement-scope-lock.ts';
import { emitAgreementCoverageChanges } from '../agreement/emit-agreement-coverage-changes.ts';
import { propagatePayerTransition } from '../agreement/propagate-payer-transition.ts';
import { recordCoverageLossForRow } from '../coverage/coverage-loss.js';
import type { BillingFactSink } from '../facts/billing-fact-sink.js';
import { type CoverageNotices, unwiredCoverageNotices } from '../payment/payment-ports.js';
import type { ComplementPolicyPorts } from '../subscription/complement-ports.js';
import type { SuccessionCloser } from '../subscription/subscription-billing-ports.js';
import { emitComplementProviderCancelledFact } from './complement-provider-cancelled-fact.js';

const logger = createLogger('process-provider-notice');

/** Ports of {@link mirrorProviderCancellationOnActive}. */
export interface MirrorProviderCancellationOnActivePorts {
    readonly clock: Clock;
    readonly successionCloser: SuccessionCloser;
    readonly coverageNotices?: CoverageNotices;
    readonly complements?: ComplementPolicyPorts;
    readonly billingFacts?: BillingFactSink;
}

/**
 * Mirrors a cancellation that the provider (or the person at the provider) made on an `ACTIVE`
 * row: `CANCELLED`, with the service ended at the instant of the read. On an agreement payer the
 * children and the agreement end in the same transaction (S49, AG4: `PROVIDER_CANCELLED`). No
 * `SUBSCRIPTION_CANCELLED` fact exists on this path, for any class.
 *
 * @param input.subscriptionId - The row the provider reports `cancelled`
 * @param input.readAt - The instant of that read
 * @param ports - Clock, S18, coverage notices and the add-on fact's ports
 * @returns `false` when the row was no longer `ACTIVE` and nothing was written
 */
export async function mirrorProviderCancellationOnActive(
    input: { readonly subscriptionId: string; readonly readAt: Date },
    ports: MirrorProviderCancellationOnActivePorts
): Promise<boolean> {
    const { subscriptionId, readAt } = input;
    const cancelled = await getDb().transaction(async (tx) => {
        const cancelledAt = ports.clock.now();
        // The agreement goes before its payer in the global lock order; other rows lock nothing.
        const scopeLock = await lockAgreementScopeForPayer({
            tx,
            payerSubscriptionId: subscriptionId
        });
        const [updated] = await tx
            .update(subscriptions)
            .set({ status: 'CANCELLED', serviceEndsAt: readAt, updatedAt: cancelledAt })
            .where(and(eq(subscriptions.id, subscriptionId), eq(subscriptions.status, 'ACTIVE')))
            .returning();
        if (!updated) return null;
        const [successor] = await tx
            .select({ id: subscriptions.id })
            .from(subscriptions)
            .where(
                and(
                    eq(subscriptions.succeedsId, subscriptionId),
                    eq(subscriptions.class, 'PRINCIPAL'),
                    inArray(subscriptions.status, LIVE_SUBSCRIPTION_STATUSES)
                )
            )
            .limit(1);
        if (successor)
            await ports.successionCloser.closeSuccession({
                predecessorSubscriptionId: subscriptionId,
                tx
            });
        const agreement = scopeLock
            ? await propagatePayerTransition({
                  tx,
                  payerSubscriptionId: subscriptionId,
                  payerPreviousStatus: 'ACTIVE',
                  transition: { kind: 'CANCELLED', cause: 'PROVIDER_CANCELLED', scopeLock },
                  now: cancelledAt,
                  onMismatch: 'MARK'
              })
            : null;
        // coberturaPerdidaEn in the same transaction as the drop (contract §4.1; I-5).
        if (updated.userId)
            await recordCoverageLossForRow({
                tx,
                row: {
                    class: updated.class,
                    userId: updated.userId,
                    vertical: updated.vertical
                },
                now: cancelledAt,
                clock: ports.clock
            });
        return { row: updated, agreement, cancelledAt };
    });
    if (!cancelled) return false;
    // CANCELLED emits no source (03-contrato-de-cobertura.md:474): notice after commit.
    const { row, agreement } = cancelled;
    const vertical = VerticalEnumSchema.safeParse(row.vertical);
    if (row.userId && agreement) {
        await emitAgreementCoverageChanges(
            { userId: row.userId, verticals: agreement.changedVerticals },
            ports.coverageNotices
        );
    } else if (row.userId && vertical.success) {
        try {
            await (ports.coverageNotices ?? unwiredCoverageNotices).emitCoverageChanged({
                userId: row.userId,
                vertical: vertical.data,
                sourceType: 'SUBSCRIPTION',
                change: 'REMOVED'
            });
        } catch (error) {
            logger.error(
                { subscriptionId, error },
                'Coverage changed notice failed after provider cancellation commit'
            );
        }
    } else {
        logger.error(
            { subscriptionId, vertical: row.vertical },
            'Cancelled subscription has no coverage subject to notify'
        );
    }
    // HOS-1883: after the coverage notice, the add-on fact nobody else reports.
    await emitComplementProviderCancelledFact({
        subscriptionClass: row.class,
        subscriptionId,
        cancelledAt: cancelled.cancelledAt,
        billingFacts: ports.billingFacts,
        listing: ports.complements?.listing
    });
    return true;
}
