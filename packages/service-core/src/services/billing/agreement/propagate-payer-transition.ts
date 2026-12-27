import { VerticalSchema } from '@repo/billing-verticals-contract';
import {
    agreementModel,
    and,
    asc,
    type DrizzleClient,
    eq,
    subscriptions,
    TITLE_EMITTING_STATUSES
} from '@repo/db';
import { createLogger } from '@repo/logger';
import type { VerticalValue } from '@repo/schemas';
import { recordCoverageLossIfUncovered } from '../coverage/coverage-loss';
import { liftReconciliationMark } from '../reconciliation/lift-reconciliation-mark.service';
import { openReconciliationMark } from '../reconciliation/open-reconciliation-mark.service';
import { endAgreementInPropagation } from './end-agreement-in-propagation.ts';
import { coverageLostAt, isTerminalAgreementStatus } from './map-payer-status.ts';
import { childStepFor, type PayerTransition, type SubscriptionStatus } from './payer-transition.ts';

const logger = createLogger('agreement-propagation');

/** Payer writers invoke this within their own transaction after locking/writing the payer. */
export interface PropagatePayerTransitionInput {
    readonly tx: DrizzleClient;
    readonly payerSubscriptionId: string;
    /** State read under the payer lock before the caller wrote its transition. */
    readonly payerPreviousStatus: SubscriptionStatus;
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
    if (
        input.onMismatch === 'FORCE' &&
        (!input.actorId || (transition.kind !== 'CANCELLED' && transition.kind !== 'ABANDONED'))
    ) {
        throw new Error('FORCE requires a terminal staff transition and actorId');
    }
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
    const forcedChildIds: string[] = [];
    for (const child of children) {
        const sameEnd =
            step.to !== 'CANCEL_SCHEDULED' ||
            child.serviceEndsAt?.getTime() === step.columns.serviceEndsAt?.getTime();
        if (child.status === step.to && sameEnd) continue;
        if (
            input.onMismatch === 'FORCE' &&
            isTerminalAgreementStatus(child.status as SubscriptionStatus)
        )
            continue;
        // S49 accepts every live origin, so its origin set alone cannot identify staff repairs.
        const forceDrift =
            input.onMismatch === 'FORCE' && child.status !== input.payerPreviousStatus;
        const updated =
            !forceDrift && step.from.includes(child.status as SubscriptionStatus)
                ? await tx
                      .update(subscriptions)
                      .set({ status: step.to, ...step.columns, updatedAt: now })
                      .where(
                          and(
                              eq(subscriptions.id, child.id),
                              eq(subscriptions.status, child.status)
                          )
                      )
                      .returning({ id: subscriptions.id })
                : [];
        if (updated.length === 0) {
            mismatchedChildIds.push(child.id);
            const { mark } = await openReconciliationMark({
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
                'Agreement propagation marked child drift',
                { capture: true }
            );
            if (input.onMismatch !== 'FORCE') continue;
            const forced = await tx
                .update(subscriptions)
                .set({ status: 'CANCELLED', updatedAt: now })
                .where(and(eq(subscriptions.id, child.id), eq(subscriptions.status, child.status)))
                .returning({ id: subscriptions.id });
            // A zero-row child write remains marked; never claim a repair that did not happen.
            if (forced.length === 0) continue;
            forcedChildIds.push(child.id);
            await liftReconciliationMark(
                {
                    tx,
                    markId: mark.id,
                    expectedVersion: mark.version,
                    liftedBy: input.actorId as string
                },
                { clock: { now: () => now } }
            );
        }
        const vertical = VerticalSchema.parse(child.vertical);
        // Reuse the common-subscription rule: a child had coverage unless it never emitted any
        // (still PENDING_AUTHORIZATION). A SUSPENDED child counts as covered, so its terminal
        // transition records the loss (and advances its clock) exactly like a principal.
        const hadCoverage = child.status !== 'PENDING_AUTHORIZATION';
        const hasCoverage =
            !forcedChildIds.includes(child.id) &&
            (TITLE_EMITTING_STATUSES as readonly string[]).includes(step.to);
        if (
            (hadCoverage || hasCoverage) &&
            transition.kind !== 'GRACE_ENTERED' &&
            transition.kind !== 'GRACE_EXITED'
        )
            changedVerticals.add(vertical);
        if (hadCoverage && !hasCoverage) {
            if (!child.userId) throw new Error('Agreement child has no user');
            await recordCoverageLossIfUncovered({
                tx,
                userId: child.userId,
                vertical,
                lostAt: coverageLostAt({ child, now }),
                clock: { now: () => now }
            });
        }
    }
    if (transition.kind === 'CANCELLED' || transition.kind === 'CHARGE_DECLINED') {
        await endAgreementInPropagation({
            tx,
            payerSubscriptionId,
            versionId: payer.agreementVersionId,
            transition,
            now,
            actorId: input.actorId
        });
    }
    return {
        changedVerticals: [...changedVerticals],
        childIds: children.map((child) => child.id),
        mismatchedChildIds,
        forcedChildIds
    };
}
