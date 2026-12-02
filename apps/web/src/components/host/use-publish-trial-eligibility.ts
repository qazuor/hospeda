/**
 * @file use-publish-trial-eligibility.ts
 * @description Client-side read of "would publishing grant this owner a trial?"
 * for the create-property form's trial box (HOS-2747).
 *
 * `/publicar/` must stay session-blind in its cacheable parts, and the form is
 * already a hydrated island, so the per-user answer is read here, in the
 * browser, from `GET /protected/publish/subscribe-destination/accommodation`.
 * The decision is the SAME one the hero callout uses
 * (`shouldShowPublishTrialCallout`): only `PUBLISH` starts a trial, and an
 * unresolved read (signed out, request failed) fails open.
 *
 * The box stays hidden until the read settles, so an ineligible owner never
 * sees the promise flash before it is taken back.
 */

import { useEffect, useState } from 'react';
import { publishApi } from '@/lib/api/endpoints-protected';
import { shouldShowPublishTrialCallout } from '@/lib/host/publish-trial-callout';
import { resolvePublishAffordance, resolveTrialEligibility } from '@/lib/publish/subscribe-button';

/**
 * Whether the trial box should render, once the eligibility read has settled.
 *
 * @returns `false` while the read is in flight, then the shared callout rule.
 */
export function usePublishTrialEligibility(): boolean {
    const [show, setShow] = useState(false);

    useEffect(() => {
        let cancelled = false;
        const read = async (): Promise<boolean | null> => {
            try {
                const result = await publishApi.subscribeDestination({ vertical: 'accommodation' });
                return resolveTrialEligibility({
                    affordance: resolvePublishAffordance({ result })
                });
            } catch {
                return null;
            }
        };
        void read().then((trialEligibility) => {
            if (cancelled) return;
            setShow(shouldShowPublishTrialCallout({ isTrialExpired: false, trialEligibility }));
        });
        return () => {
            cancelled = true;
        };
    }, []);

    return show;
}
