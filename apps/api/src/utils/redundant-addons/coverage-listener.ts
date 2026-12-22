import { notifyRedundantAddons } from '../../services/billing-addon/redundant-addons-notice';
import { getListingAccessPorts } from '../listing-access/ports';

let unsubscribe: (() => void) | undefined;

/**
 * Subscribes once to coverage changes (a plan upgrade closes a succession and emits one) and
 * re-checks the owner's add-on packs (HOS-3205). Re-checking is idempotent: the mail's dedup key
 * is the set of redundant packs, so a renewal's coverage event re-sends nothing.
 *
 * @returns A closure that removes the listener.
 */
export function subscribeRedundantAddonsNotice(): () => void {
    if (unsubscribe) return () => unsubscribe?.();
    unsubscribe = getListingAccessPorts().billing.onCoverageChanged((event) => {
        notifyRedundantAddons({ userId: event.userId, trigger: 'PLAN_CHANGE' });
    });
    return () => {
        unsubscribe?.();
        unsubscribe = undefined;
    };
}
