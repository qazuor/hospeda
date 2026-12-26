import { VerticalSchema } from '@repo/billing-verticals-contract';
import { agreementModel, and, asc, type DrizzleClient, eq, subscriptions } from '@repo/db';
import { createLogger } from '@repo/logger';
import type { VerticalValue } from '@repo/schemas';
import { recordCoverageLossIfUncovered } from '../coverage/coverage-loss';
import { openReconciliationMark } from '../reconciliation/open-reconciliation-mark.service';
import { childStepFor, type PayerTransition, type SubscriptionStatus } from './payer-transition.ts';

const logger = createLogger('agreement-propagation');

/** Payer writers invoke this within their own transaction after locking/writing the payer. */
export interface PropagatePayerTransitionInput {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
    readonly transition: PayerTransition;
    readonly now: Date;
    readonly onMismatch: 'MARK' | 'FORCE';
    readonly actorId?: string;
}

/** Coverage delivery data, plus the complete child and drift audit lists. */
export interface PayerPropagationResult {
    readonly changedVerticals: readonly VerticalValue[];
    readonly childIds: readonly string[];
    readonly mismatchedChildIds: readonly string[];
    readonly forcedChildIds: readonly string[];
}

/** Mirror S41-S50 with ordered locks and guarded writes; unexpected child states MARK. */
export async function propagatePayerTransition(
    input: PropagatePayerTransitionInput
): Promise<PayerPropagationResult> {
    const { tx, payerSubscriptionId, transition, now } = input;
    if (input.onMismatch === 'FORCE')
        throw new Error('Agreement FORCE propagation is not implemented');
    const [payer] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.id, payerSubscriptionId));
    if (payer?.class !== 'ACUERDO' || !payer.agreementVersionId)
        throw new Error('Agreement payer required');
    if (transition.kind === 'CANCELLED' || transition.kind === 'CHARGE_DECLINED') {
        const agreementId = await agreementModel.findAgreementIdForVersion({
            tx,
            versionId: payer.agreementVersionId
        });
        if (agreementId !== transition.scopeLock.agreementId)
            throw new Error('Agreement scope lock does not match payer');
    }
    const step = childStepFor(transition);
    const children = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.payerSubscriptionId, payerSubscriptionId))
        .orderBy(asc(subscriptions.id))
        .for('update');
    const changedVerticals = new Set<VerticalValue>();
    const mismatchedChildIds: string[] = [];
    for (const child of children) {
        const sameEnd =
            step.to !== 'CANCEL_SCHEDULED' ||
            child.serviceEndsAt?.getTime() === step.columns.serviceEndsAt?.getTime();
        if (child.status === step.to && sameEnd) continue;
        const updated = step.from.includes(child.status as SubscriptionStatus)
            ? await tx
                  .update(subscriptions)
                  .set({ status: step.to, ...step.columns, updatedAt: now })
                  .where(
                      and(eq(subscriptions.id, child.id), eq(subscriptions.status, child.status))
                  )
                  .returning({ id: subscriptions.id })
            : [];
        if (updated.length === 0) {
            mismatchedChildIds.push(child.id);
            await openReconciliationMark({
                tx,
                subject: { kind: 'SUBSCRIPTION', subscriptionId: child.id },
                reason: 'HIJA_DE_ACUERDO_DESALINEADA',
                actor: input.actorId ? { type: 'admin', id: input.actorId } : { type: 'job' },
                correlationId: crypto.randomUUID(),
                detail: [{ field: 'status', old: child.status, new: step.to }]
            });
            // The shared logger capture hook delivers this Error to Sentry (DEC-OBS-001).
            logger.error(
                {
                    error: new Error('Agreement child state mismatch'),
                    childId: child.id,
                    payerSubscriptionId
                },
                'Agreement propagation marked child drift'
            );
            continue;
        }
        const vertical = VerticalSchema.parse(child.vertical);
        if (transition.kind !== 'GRACE_ENTERED' && transition.kind !== 'GRACE_EXITED')
            changedVerticals.add(vertical);
        if (
            transition.kind === 'SUSPENDED' ||
            transition.kind === 'CANCELLED' ||
            transition.kind === 'CHARGE_DECLINED'
        ) {
            if (!child.userId) throw new Error('Agreement child has no user');
            await recordCoverageLossIfUncovered({
                tx,
                userId: child.userId,
                vertical,
                lostAt: now,
                clock: { now: () => now }
            });
        }
    }
    return {
        changedVerticals: [...changedVerticals],
        childIds: children.map((child) => child.id),
        mismatchedChildIds,
        forcedChildIds: []
    };
}
