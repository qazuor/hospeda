/**
 * @file record-provider-contact-click.ts
 * @description Fire-and-forget report of a tap on a provider's OUTBOUND contact
 * link (HOS-920, delivered by HOS-2187).
 *
 * Called from the `onClick`/`onAuxClick` of the contact ANCHOR, never from the
 * button that opens the contact dialog: opening a dialog is not a contact
 * attempt. It never blocks or alters the navigation (no `preventDefault`, no
 * await) and never throws; a failed report is simply a tap that was not counted.
 * The server drops the provider's own taps and dedups one count per account,
 * provider and 30-minute bucket, so a double activation is harmless.
 */

import { hostTradesApi } from '@/lib/api/endpoints-protected';

/**
 * Reports one outbound contact tap. Never throws, never waits.
 *
 * @param input.providerId - UUID of the directory provider the link belongs to.
 */
export function recordProviderContactClick({ providerId }: { readonly providerId: string }): void {
    try {
        void hostTradesApi.recordContactClick({ id: providerId }).catch(() => undefined);
    } catch {
        // Telemetry must never break the page.
    }
}

/**
 * Mouse handlers to spread on a provider contact anchor: the primary click (which
 * also fires on keyboard activation) and the middle button (open in a new tab).
 *
 * @param input.providerId - UUID of the directory provider the link belongs to.
 * @returns `onClick` and `onAuxClick` handlers.
 */
export function providerContactClickHandlers({ providerId }: { readonly providerId: string }): {
    readonly onClick: () => void;
    readonly onAuxClick: (event: { readonly button: number }) => void;
} {
    return {
        onClick: () => recordProviderContactClick({ providerId }),
        onAuxClick: (event) => {
            if (event.button === 1) recordProviderContactClick({ providerId });
        }
    };
}
