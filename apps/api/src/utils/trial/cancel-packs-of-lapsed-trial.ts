import { cancelPacksOnTrialLapse } from '@repo/service-core';
import { buildAddonWithdrawalPorts } from '../../routes/billing-addon/withdrawal-ports';
import { apiLogger } from '../logger';

/**
 * HOS-3206: the trial of `(userId, vertical)` just expired. Cancels the owner's packs in that
 * vertical through the existing add-on cancellation flow when no plan holds them, and mails the
 * owner. Never throws: the expiry is already committed, a failure here is reported to the caller
 * and the reconciliation sweep (`ADDON_SIN_APAGAR`) still flags any pack left live.
 *
 * @param input.userId - The owner whose trial expired
 * @param input.vertical - The vertical of the trial
 * @returns `ok: false` when the cancellation failed, so the cron can report it
 */
export async function cancelPacksOfLapsedTrial(input: {
    readonly userId: string;
    readonly vertical: string;
}): Promise<{ readonly ok: boolean; readonly cancelled: number }> {
    try {
        const { cancelled } = await cancelPacksOnTrialLapse(input, buildAddonWithdrawalPorts());
        return { ok: true, cancelled };
    } catch (error) {
        apiLogger.error(
            {
                userId: input.userId,
                vertical: input.vertical,
                error: error instanceof Error ? error.message : String(error)
            },
            'Cancelling the packs of a lapsed trial failed'
        );
        return { ok: false, cancelled: 0 };
    }
}
