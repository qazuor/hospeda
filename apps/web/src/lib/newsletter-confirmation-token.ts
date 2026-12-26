/** Tab-local credential key for template opt-out confirmation. */
export const SCHEDULE_OPTOUT_TOKEN_KEY = 'newsletter:pending-schedule-optout';

/** Tab-local credential key for global unsubscribe confirmation. */
export const UNSUBSCRIBE_TOKEN_KEY = 'newsletter:pending-unsubscribe';

/** Tab-local credential key for the direct email opt-out (`correos/baja`). */
export const DIRECT_EMAIL_OPT_OUT_TOKEN_KEY = 'direct-email:pending-opt-out';

/** Recover a credential after a reload of the scrubbed URL. Call only in the browser. */
export function readNewsletterConfirmationToken({ storageKey }: { readonly storageKey: string }) {
    try {
        const [navigation] = window.performance.getEntriesByType(
            'navigation'
        ) as PerformanceNavigationTiming[];
        if (navigation?.type !== 'reload') return '';
        return window.sessionStorage.getItem(storageKey) ?? '';
    } catch {
        return '';
    }
}

/** Clear the confirmed credential without deleting any newer one in the same tab. */
export function clearNewsletterConfirmationToken({
    storageKey,
    token
}: {
    readonly storageKey: string;
    readonly token: string;
}) {
    try {
        if (window.sessionStorage.getItem(storageKey) === token) {
            window.sessionStorage.removeItem(storageKey);
        }
    } catch {
        // Storage may be blocked; the in-page confirmation can still succeed.
    }
}
