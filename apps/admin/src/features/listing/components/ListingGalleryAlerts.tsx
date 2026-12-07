/**
 * ListingGalleryAlerts — the operation feedback strip of `ListingGalleryManager`.
 *
 * Shows the current error (if any) and, after a photo was added to a listing
 * the admin does not own (HOS-2785), a notice that the photo is pending
 * approval and will not be visible on the public listing until then.
 */

import type { useTranslations } from '@/hooks/use-translations';

/** Props for {@link ListingGalleryAlerts}. */
export interface ListingGalleryAlertsProps {
    /** Translation function from `useTranslations()`. */
    readonly t: ReturnType<typeof useTranslations>['t'];
    /** The error to show, or `null`/empty for none. */
    readonly errorMessage: string | null;
    /** Whether to show the pending-approval notice. */
    readonly showPendingNotice: boolean;
}

/**
 * Renders the error alert and the pending-approval notice.
 *
 * @param props - See {@link ListingGalleryAlertsProps}.
 */
export function ListingGalleryAlerts({
    t,
    errorMessage,
    showPendingNotice
}: ListingGalleryAlertsProps) {
    return (
        <>
            {errorMessage && (
                <div
                    role="alert"
                    className="rounded-lg border border-destructive/50 bg-destructive/10 p-4"
                >
                    <p className="text-destructive text-sm">{errorMessage}</p>
                </div>
            )}
            {showPendingNotice && (
                <div
                    role="status"
                    className="rounded-lg border bg-muted p-4"
                >
                    <p className="text-sm">{t('admin-pages.gallery.notices.pendingApproval')}</p>
                </div>
            )}
        </>
    );
}
