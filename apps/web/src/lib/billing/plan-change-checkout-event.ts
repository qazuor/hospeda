import type { PricingSituationVertical } from '@repo/schemas';
import { useCallback, useEffect, useState } from 'react';

const PLAN_CHANGE_CHECKOUT_EVENT = 'hospeda:plan-change-checkout';

/**
 * Shares between the plan cards of one page, each its own island, that a plan change of the
 * vertical already waits for its authorization: the server would refuse a second one.
 *
 * @param input.vertical - The vertical whose plans the card sells
 * @returns Whether some card announced one, and how to announce it
 */
export function usePlanChangeCheckoutOnPage({
    vertical
}: {
    readonly vertical: PricingSituationVertical;
}): { readonly isAnnounced: boolean; readonly announce: () => void } {
    const [isAnnounced, setIsAnnounced] = useState(false);
    useEffect(() => {
        const handle = (event: Event) => {
            if (event instanceof CustomEvent && event.detail?.vertical === vertical)
                setIsAnnounced(true);
        };
        window.addEventListener(PLAN_CHANGE_CHECKOUT_EVENT, handle);
        return () => window.removeEventListener(PLAN_CHANGE_CHECKOUT_EVENT, handle);
    }, [vertical]);
    const announce = useCallback(() => {
        window.dispatchEvent(new CustomEvent(PLAN_CHANGE_CHECKOUT_EVENT, { detail: { vertical } }));
    }, [vertical]);
    return { isAnnounced, announce };
}
