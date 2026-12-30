/**
 * @file use-resume-checkout.ts
 * @description «Terminar el pago» asks the API whether Mercado Pago still accepts the stored
 * checkout before going there (HOS-4525): after a rejected card the provider cancels the attempt
 * and its page no longer takes a payment.
 */
import { type MouseEvent, useEffect, useRef, useState } from 'react';
import { billingSubscriptionApi } from '@/lib/api/endpoints-protected';
import { scheduleSubscriptionRefresh } from '@/lib/billing/refresh-subscription-card';

/** Longest wait before going to the checkout anyway. */
const CHECK_TIMEOUT_MS = 8000;

/** State of the resume link; the last three replace the actions with a notice. */
export type ResumeCheckoutState = 'idle' | 'checking' | 'closed' | 'processing' | 'changed';

/**
 * Click handler and state of the link that goes back to a pending attempt's checkout.
 *
 * When the check itself fails, the person goes to the checkout as before: a provider read that
 * did not answer says nothing about the attempt. Opening the link in a new tab skips the check.
 *
 * @param input.subscriptionId - The pending attempt
 * @returns The state and the `onClick` of the link
 */
export function useResumeCheckout({ subscriptionId }: { readonly subscriptionId: string }) {
    const [state, setState] = useState<ResumeCheckoutState>('idle');
    // The site navigates without a full load: a late answer must not pull the person off another page.
    const mounted = useRef(true);
    useEffect(() => {
        mounted.current = true;
        return () => {
            mounted.current = false;
        };
    }, []);

    async function resume(event: MouseEvent<HTMLAnchorElement>) {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
        event.preventDefault();
        if (state === 'checking') return;
        const { href } = event.currentTarget;
        setState('checking');
        let outcome: 'OPEN' | 'CLOSED' | 'PROCESSING' | 'CHANGED' = 'OPEN';
        try {
            const result = await billingSubscriptionApi.checkPendingAttempt({
                subscriptionId,
                timeoutMs: CHECK_TIMEOUT_MS
            });
            if (result.ok) outcome = result.data.outcome;
        } catch {
            outcome = 'OPEN';
        }
        if (!mounted.current) return;
        if (outcome === 'PROCESSING') {
            setState('processing');
            return;
        }
        if (outcome !== 'OPEN') {
            setState(outcome === 'CLOSED' ? 'closed' : 'changed');
            scheduleSubscriptionRefresh({});
            return;
        }
        // Idle again first: the browser may restore this page as it was when the person comes back.
        setState('idle');
        window.location.assign(href);
    }

    return { state, resume };
}
