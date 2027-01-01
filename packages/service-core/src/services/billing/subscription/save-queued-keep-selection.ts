/**
 * Saves which units stay on a downgrade that is already queued (HOS-55). It writes the choice and
 * nothing else: no provider call, no new queue row, no date nor amount. If the change the owner
 * chose for is no longer the queued one, it refuses and writes nothing.
 */
import { eq, getDb, subscriptionScheduledChanges, subscriptions } from '@repo/db';
import type { VerticalEnum } from '@repo/schemas';
import { resolveDowngradeSelection } from './downgrade-selection.js';
import type {
    RequestPlanChangePorts,
    RequestPlanChangeResult
} from './request-plan-change.service.js';
import { readScheduledPlanChange } from './request-plan-change-support.js';
import { resolveScheduledChangeHold } from './scheduled-change-hold.js';

/** The queued change the owner saw, and what they chose to keep on it. */
export interface SaveQueuedKeepSelectionInput {
    readonly userId: string;
    /** Already checked to belong to `userId`. */
    readonly subscriptionId: string;
    readonly billingOptionId: string;
    readonly amountMinor: number;
    readonly vertical: VerticalEnum;
    readonly effectiveAt: Date;
    readonly keepSelection: Record<string, string[]>;
}

type QueuedChange = NonNullable<Awaited<ReturnType<typeof readScheduledPlanChange>>>;

/** Why the queued row cannot take the choice, or `null`. */
function refusalFor({
    queued,
    input,
    now
}: {
    readonly queued: QueuedChange | null;
    readonly input: SaveQueuedKeepSelectionInput;
    readonly now: Date;
}) {
    if (
        !queued ||
        queued.targetBillingOptionId !== input.billingOptionId ||
        queued.effectiveAt.getTime() !== input.effectiveAt.getTime()
    )
        return 'SCHEDULED_CHANGE_GONE' as const;
    return resolveScheduledChangeHold({ change: queued, now });
}

/**
 * Checks the choice as a downgrade would, then stores it under the subscription row lock, the one
 * that serializes a replacement, an undo and the change falling due.
 *
 * @returns The queued downgrade with what it leaves over, or why nothing was saved
 */
export async function saveQueuedKeepSelection(
    input: SaveQueuedKeepSelectionInput,
    ports: RequestPlanChangePorts
): Promise<RequestPlanChangeResult> {
    const seen = await readScheduledPlanChange({ subscriptionId: input.subscriptionId });
    const early = refusalFor({ queued: seen, input, now: ports.clock.now() });
    if (early || !seen) return { path: 'REJECTED', reason: early ?? 'SCHEDULED_CHANGE_GONE' };
    const selection = await resolveDowngradeSelection(
        {
            userId: input.userId,
            vertical: input.vertical,
            targetPlanVersionId: seen.targetPlanVersionId,
            effectiveAt: seen.effectiveAt,
            selection: input.keepSelection,
            isConfirmed: true
        },
        ports
    );
    if (selection.kind === 'INVALID')
        return { path: 'REJECTED', reason: 'KEEP_SELECTION_INVALID', details: selection.details };
    const { keepSelection, surplus, surpluses } = selection;

    const refusal = await getDb().transaction(async (tx) => {
        const [subscription] = await tx
            .select({ status: subscriptions.status })
            .from(subscriptions)
            .where(eq(subscriptions.id, input.subscriptionId))
            .limit(1)
            .for('update');
        if (subscription?.status !== 'ACTIVE') return 'NOT_ACTIVE' as const;
        const [queued] = await tx
            .select()
            .from(subscriptionScheduledChanges)
            .where(eq(subscriptionScheduledChanges.subscriptionId, input.subscriptionId))
            .limit(1);
        const reason = refusalFor({ queued: queued ?? null, input, now: ports.clock.now() });
        if (reason || !queued) return reason ?? ('SCHEDULED_CHANGE_GONE' as const);
        await tx
            .update(subscriptionScheduledChanges)
            .set({ keepSelection: keepSelection ?? null })
            .where(eq(subscriptionScheduledChanges.id, queued.id));
        return null;
    });
    if (refusal) return { path: 'REJECTED', reason: refusal };
    return {
        path: 'DOWNGRADE',
        effectiveAt: seen.effectiveAt,
        amountMinor: input.amountMinor,
        replaced: true,
        surplus,
        surpluses
    };
}
