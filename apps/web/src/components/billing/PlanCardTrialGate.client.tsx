import type { PricingSituationVertical } from '@repo/schemas';
import { type ReactNode, useEffect, useState } from 'react';
import { loadPricingSituation, resolvePlanCardTrialOffer } from '@/lib/billing/pricing-situation';

/** Withhold the trial offer until the account situation confirms it is available. */
export function PlanCardTrialGate({
    vertical,
    children
}: {
    readonly vertical: PricingSituationVertical | null;
    readonly children: ReactNode;
}) {
    const [showOffer, setShowOffer] = useState(vertical === null);

    useEffect(() => {
        if (vertical === null) return;
        let active = true;
        setShowOffer(false);
        void loadPricingSituation({ vertical }).then((result) => {
            if (active) setShowOffer(resolvePlanCardTrialOffer({ result }));
        });
        return () => {
            active = false;
        };
    }, [vertical]);

    return showOffer ? children : null;
}
