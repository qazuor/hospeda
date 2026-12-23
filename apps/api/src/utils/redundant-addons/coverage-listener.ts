import { notifyRedundantAddons } from '../../services/billing-addon/redundant-addons-notice';
import { getListingAccessPorts } from '../listing-access/ports';

let unsubscribe: (() => void) | undefined;

/**
 * Subscribes once to coverage changes and re-checks the owner's add-on packs after a change of
 * their SUBSCRIPTION (HOS-3205). Trials, courtesies, grants and add-on changes are not a plan
 * change and are ignored. A renewal or a scheduled change emits the same subscription event as an
 * upgrade, so the notice itself decides from the data whether a recent plan change explains a
 * redundant pack; and its dedup key is the set of packs, so a repeat re-sends nothing.
 *
 * The registry emits after the billing commit, so the check reads committed state.
 *
 * @returns A closure that removes the listener.
 */
export function subscribeRedundantAddonsNotice(): () => void {
    if (unsubscribe) return () => unsubscribe?.();
    unsubscribe = getListingAccessPorts().billing.onCoverageChanged((event) => {
        if (event.sourceType !== 'SUBSCRIPTION') return;
        notifyRedundantAddons({ userId: event.userId, trigger: 'PLAN_CHANGE' });
    });
    return () => {
        unsubscribe?.();
        unsubscribe = undefined;
    };
}
