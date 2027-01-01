import {
    UNIT_DOWNGRADE_APPLIED_TEMPLATE,
    type UnitChangeFamily,
    type UnitDowngradeAppliedPayload
} from './publication-notices';
import type { PublicationTransaction } from './publication-types';

/**
 * Tells the owner which units stayed shown, which were stored and which came back (HOS-55), in the
 * transaction that moved them. The plan change step, the coverage listener and the reconciler all
 * recalculate after one change: only the run that moved a unit has something to tell, so one change
 * sends one message.
 *
 * @param args.families - The families with a unit that changed. Empty sends nothing
 */
export async function enqueueUnitChangeNotice(args: {
    readonly tx: PublicationTransaction;
    readonly userId: string;
    readonly correlationId: string;
    readonly families: readonly UnitChangeFamily[];
}): Promise<void> {
    if (args.families.length === 0) return;
    const payload: UnitDowngradeAppliedPayload = { families: args.families };
    await args.tx.enqueueListingNotice({
        template: UNIT_DOWNGRADE_APPLIED_TEMPLATE,
        recipientUserId: args.userId,
        payload: { ...payload },
        correlationId: args.correlationId,
        occurrenceKey: 'units'
    });
}
