import { useCallback, useEffect, useState } from 'react';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { billingAddonApi } from '@/lib/api/endpoints-protected-addons';
import {
    type ActiveAddonInstance,
    type AddonSubscriptionTarget,
    eligibleSubscriptionTargets
} from '@/lib/billing/addon-purchase';

/**
 * HOS-2362: what the account already holds, so a bought addon shows as active instead of
 * inviting a purchase the API refuses. Best effort: if the read fails the screen simply
 * behaves as before and the server stays the authority.
 *
 * @returns The active instances, the live subscriptions (when any is active) and a re-read.
 */
export function useActiveAddons() {
    const [activeInstances, setActiveInstances] = useState<readonly ActiveAddonInstance[]>([]);
    const [liveSubscriptions, setLiveSubscriptions] = useState<
        readonly AddonSubscriptionTarget[] | null
    >(null);
    const refreshActive = useCallback(async () => {
        try {
            const result = await billingAddonApi.listRecurringAddons();
            if (!result.ok) return;
            setActiveInstances(result.data.items);
            if (!result.data.items.some((item) => item.status === 'ACTIVE')) return;
            const subs = await billingSubscriptionApi.listMine({});
            if (subs.ok)
                setLiveSubscriptions(
                    eligibleSubscriptionTargets({
                        subscriptions: subs.data.subscriptions,
                        compatibleVerticals: subs.data.subscriptions.map((item) => item.vertical)
                    })
                );
        } catch {
            // Leave the screen on its pre-read behavior.
        }
    }, []);
    useEffect(() => {
        void refreshActive();
    }, [refreshActive]);
    return { activeInstances, liveSubscriptions, refreshActive };
}
