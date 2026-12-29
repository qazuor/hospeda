import { type RefObject, useEffect, useRef } from 'react';
import type { AddonPurchaseView } from './use-addon-purchase-back';

const STEP_VIEWS: readonly AddonPurchaseView[] = ['TARGETS', 'SUBSCRIPTIONS', 'EVENTS', 'SUMMARY'];

/**
 * P-127: the purchase step sits below «Tus complementos activos», so each new step is
 * scrolled into view. The store itself (OFFERS) never moves the page.
 *
 * @param input.view - The purchase screen view.
 * @returns The ref to put on the purchase root.
 */
export function useAddonStepScroll({
    view
}: {
    readonly view: AddonPurchaseView;
}): RefObject<HTMLDivElement | null> {
    const ref = useRef<HTMLDivElement>(null);
    useEffect(() => {
        if (STEP_VIEWS.includes(view)) ref.current?.scrollIntoView?.({ block: 'start' });
    }, [view]);
    return ref;
}
