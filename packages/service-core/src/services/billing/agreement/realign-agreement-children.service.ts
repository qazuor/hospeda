import { VerticalSchema } from '@repo/billing-verticals-contract';
import {
    and,
    asc,
    type DrizzleClient,
    eq,
    getDb,
    reconciliationMarkModel,
    type SelectSubscription,
    subscriptions,
    TITLE_EMITTING_STATUSES
} from '@repo/db';
import type { VerticalValue } from '@repo/schemas';
import type { Actor } from '../../../types';
import { recordCoverageLossIfUncovered } from '../coverage/coverage-loss';
import type { CoverageNotices } from '../payment/payment-ports';
import { liftReconciliationMark } from '../reconciliation/lift-reconciliation-mark.service';
import { agreementNoPayer, agreementPayerStateUnsupported } from './agreement-errors';
import { lockAgreementScopeWithCustomer } from './agreement-scope-lock';
import { assertAgreementChildrenCanReturn } from './assert-agreement-children-can-return';
import { assertAgreementStaffAccess, assertNotOwnAgreement } from './assert-agreement-staff-access';
import { emitAgreementCoverageChanges } from './emit-agreement-coverage-changes';
import {
    type AgreementSubscriptionState,
    childDisagrees,
    coverageLostAt,
    isTerminalAgreementStatus,
    mapPayerStatus,
    terminalTargetFor
} from './map-payer-status';
import type { ChildColumns, SubscriptionStatus } from './payer-transition';
import { resolveAgreementPayer } from './resolve-agreement-payer';

/** Why a child was written, and where it went (AC-6.12). */
export interface RealignedChild {
    readonly childId: string;
    readonly from: SubscriptionStatus;
    readonly to: SubscriptionStatus;
}

/** Input of {@link realignAgreementChildren}. */
export interface RealignAgreementChildrenInput {
    readonly actor: Actor;
    readonly agreementId: string;
    readonly now: Date;
    readonly db?: DrizzleClient;
}

/** After-commit dependencies of {@link realignAgreementChildren}. */
export interface RealignAgreementChildrenPorts {
    readonly coverageNotices?: CoverageNotices;
}

/** Result of {@link realignAgreementChildren}. */
export interface RealignAgreementChildrenResult {
    readonly realigned: readonly RealignedChild[];
}

function stateOf(row: SelectSubscription): AgreementSubscriptionState {
    return {
        status: row.status as SubscriptionStatus,
        serviceEndsAt: row.serviceEndsAt,
        graceStartedAt: row.graceStartedAt,
        graceEndsAt: row.graceEndsAt
    };
}

/**
 * The columns to write together with the target status. A terminal target is the consistency
 * check's own write (status only, AC-6.14); a live target copies the payer's compared columns and
 * clears the rest (AC-6.12: `ACTIVE` from `GRACE_PERIOD` clears the grace pair).
 */
function realignTarget(
    payer: AgreementSubscriptionState,
    child: AgreementSubscriptionState
): { readonly status: SubscriptionStatus; readonly columns: ChildColumns } {
    if (isTerminalAgreementStatus(payer.status)) {
        return { status: terminalTargetFor(payer, child), columns: {} };
    }
    const mapping = mapPayerStatus(payer);
    if (!mapping.supported) throw agreementPayerStateUnsupported();
    const cleared: ChildColumns = {
        graceStartedAt: null,
        graceEndsAt: null,
        serviceEndsAt: null
    };
    return { status: mapping.status, columns: { ...cleared, ...mapping.columns } };
}

/**
 * Staff repair of an agreement's drifted children (AC-6.12, AC-6.14): each child that disagrees
 * with its payer is written to `mapPayerStatus(payer)` (or `terminalTargetFor` under a terminal
 * payer), its open MOT:25 is lifted with `liftedBy` = the actor, and a child that lost coverage
 * records it. It never writes the payer, never calls the provider and emits no billing fact.
 *
 * A closed child that would come back is first checked against what the customer bought meanwhile,
 * under the customer's row lock: one conflict refuses the whole act and writes nothing.
 *
 * @param input.actor - The staff member performing the realign (the mark's `liftedBy`)
 * @param input.agreementId - The agreement whose children are realigned
 * @throws ServiceError 404 `NOT_FOUND` for an unknown agreement; 409 `AGREEMENT_NO_PAYER` when the agreement never had a payer, or
 *   `AGREEMENT_PAYER_STATE_UNSUPPORTED` when the payer's status has no mapping (PAUSED); and, for
 *   a child that would come back, the refusals of {@link assertAgreementChildrenCanReturn}
 */
export async function realignAgreementChildren(
    input: RealignAgreementChildrenInput,
    ports: RealignAgreementChildrenPorts = {}
): Promise<RealignAgreementChildrenResult> {
    assertAgreementStaffAccess({
        actor: input.actor,
        subject: { class: 'ACUERDO', payerSubscriptionId: null }
    });
    const db = input.db ?? getDb();
    const now = input.now;
    const clock = { now: () => now };
    const changedVerticals = new Set<VerticalValue>();
    let userId: string | null = null;
    const realigned: RealignedChild[] = [];
    await db.transaction(async (tx) => {
        const { customerUserId } = await lockAgreementScopeWithCustomer({
            tx,
            agreementId: input.agreementId
        });
        assertNotOwnAgreement({ actor: input.actor, customerUserId });
        const payer = await resolveAgreementPayer({ agreementId: input.agreementId, tx });
        if (!payer) throw agreementNoPayer();
        const [lockedPayer] = await tx
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.id, payer.id))
            .for('update');
        if (!lockedPayer) throw agreementNoPayer();
        const payerState = stateOf(lockedPayer);
        // The mapping is resolved once, before any child write, so a PAUSED payer writes nothing.
        const mapping = mapPayerStatus(payerState);
        if (!mapping.supported) throw agreementPayerStateUnsupported();
        userId = lockedPayer.userId;
        const children = await tx
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.payerSubscriptionId, payer.id))
            .orderBy(asc(subscriptions.id))
            .for('update');
        if (!isTerminalAgreementStatus(payerState.status)) {
            if (!lockedPayer.agreementVersionId) throw new Error('Agreement payer has no version');
            await assertAgreementChildrenCanReturn({
                tx,
                userId: customerUserId,
                versionId: lockedPayer.agreementVersionId,
                children: children.filter((child) =>
                    isTerminalAgreementStatus(stateOf(child).status)
                )
            });
        }
        for (const child of children) {
            const childState = stateOf(child);
            if (!childDisagrees({ payer: payerState, child: childState })) continue;
            const target = realignTarget(payerState, childState);
            const written = await tx
                .update(subscriptions)
                .set({ status: target.status, ...target.columns, updatedAt: now })
                .where(
                    and(eq(subscriptions.id, child.id), eq(subscriptions.status, childState.status))
                )
                .returning({ id: subscriptions.id });
            if (written.length === 0) throw new Error('Agreement child changed under its lock');
            realigned.push({ childId: child.id, from: childState.status, to: target.status });
            const mark = await reconciliationMarkModel.findOpen({
                subject: { kind: 'SUBSCRIPTION', subscriptionId: child.id },
                reason: 'HIJA_DE_ACUERDO_DESALINEADA',
                tx
            });
            if (mark)
                await liftReconciliationMark(
                    {
                        tx,
                        markId: mark.id,
                        expectedVersion: mark.version,
                        liftedBy: input.actor.id
                    },
                    { clock }
                );
            const hadCoverage = childState.status !== 'PENDING_AUTHORIZATION';
            const hasCoverage = (TITLE_EMITTING_STATUSES as readonly string[]).includes(
                target.status
            );
            if (!hadCoverage && !hasCoverage) continue;
            const vertical = VerticalSchema.parse(child.vertical);
            if (hadCoverage || hasCoverage) changedVerticals.add(vertical);
            if (hadCoverage && !hasCoverage) {
                if (!child.userId) throw new Error('Agreement child has no user');
                await recordCoverageLossIfUncovered({
                    tx,
                    userId: child.userId,
                    vertical,
                    lostAt: coverageLostAt({ child, now }),
                    clock
                });
            }
        }
    });
    if (userId)
        await emitAgreementCoverageChanges(
            { userId, verticals: [...changedVerticals] },
            ports.coverageNotices
        );
    return { realigned };
}
