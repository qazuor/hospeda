import type { PricingSituationVertical } from '@repo/schemas';
import { type ReactNode, useEffect, useState } from 'react';
import { loadPricingSituation, resolvePlanCardTrialOffer } from '@/lib/billing/pricing-situation';

/** Render the public trial offer until the account situation replaces it. */
export function PlanCardTrialGate({
    vertical,
    children
}: {
    readonly vertical: PricingSituationVertical | null;
    readonly children: ReactNode;
}) {
    const [showOffer, setShowOffer] = useState(true);

    useEffect(() => {
        setShowOffer(true);
        if (vertical === null) return;
        let active = true;
        void loadPricingSituation({ vertical }).then((result) => {
            if (active) setShowOffer(resolvePlanCardTrialOffer({ result }));
        });
        return () => {
            active = false;
        };
    }, [vertical]);

    return showOffer ? children : null;
}
