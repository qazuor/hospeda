/**
 * @file use-listing-whatsapp.ts
 * @description The ONE client-side reader of a listing's WhatsApp number (HOS-2709).
 *
 * Any signed-in account (free or VIP) may read the number the owner configured on
 * an accommodation, venue or experience; anonymous visitors never do. The public
 * pages are session-blind and edge-cached, so the number is never in the HTML or
 * in an island prop: this hook asks the per-user protected endpoint after
 * hydration, for the vertical it is given. The inline contact block, the contact
 * panel and the mobile dock all resolve through it, so they obey one rule.
 *
 * Fail-closed and race-safe:
 * - the state is derived from the CURRENT `(vertical, listing, user)` key, so a
 *   result that belongs to another listing or user is never shown, even for a
 *   render before the effect cleans up;
 * - a response that arrives after the listing, the user or the session changed
 *   is dropped;
 * - a sign-out (`AUTH_CLEARED_EVENT`) removes the number at once.
 */

import { useEffect, useState } from 'react';
import { useAccountPermissions } from '@/hooks/use-account-permissions';
import {
    protectedAccommodationsApi,
    protectedExperiencesApi,
    protectedVenuesApi
} from '@/lib/api/endpoints-protected';
import { AUTH_CLEARED_EVENT } from '@/lib/auth-cleared-event';
import { webLogger } from '@/lib/logger';

/** Verticals whose public page may offer a WhatsApp contact. */
export type ListingWhatsappVertical = 'accommodation' | 'venue' | 'experience';

/** Where the viewer's lookup stands. */
export type ListingWhatsappState =
    | { readonly status: 'guest' }
    | { readonly status: 'loading' }
    | { readonly status: 'ready'; readonly number: string }
    | { readonly status: 'none' };

const GUEST: ListingWhatsappState = { status: 'guest' };
const LOADING: ListingWhatsappState = { status: 'loading' };
const NONE: ListingWhatsappState = { status: 'none' };

/** Input of {@link useListingWhatsapp}. */
export interface UseListingWhatsappParams {
    readonly vertical: ListingWhatsappVertical;
    readonly listingId: string;
    /** Skip every lookup (a surface that is not mounted or not visible). */
    readonly enabled?: boolean;
}

/**
 * One protected read per vertical, all answering `{ number }`. Resolved on call,
 * not at module load, so a surface only ever touches the endpoint it needs.
 */
function readNumber({
    vertical,
    id
}: {
    readonly vertical: ListingWhatsappVertical;
    readonly id: string;
}) {
    if (vertical === 'venue') return protectedVenuesApi.getWhatsApp({ id });
    if (vertical === 'experience') return protectedExperiencesApi.getWhatsApp({ id });
    return protectedAccommodationsApi.getWhatsApp({ id });
}

/**
 * Resolves the viewer's WhatsApp access for one listing.
 *
 * @param params - Vertical, listing id and an optional `enabled` switch (RO-RO).
 * @returns `guest` (no session), `loading`, `ready` with the number, or `none`
 *   (no number configured, or any failure).
 */
export function useListingWhatsapp({
    vertical,
    listingId,
    enabled = true
}: UseListingWhatsappParams): ListingWhatsappState {
    // Simple mode (no `initialUser`): `user` starts `null` for everyone, so the
    // server render and the first paint are the guest variant.
    const { user } = useAccountPermissions();
    const userId = user?.id ?? null;
    const [revoked, setRevoked] = useState(false);
    const [result, setResult] = useState<{
        readonly key: string;
        readonly number: string | null;
    } | null>(null);

    const key = userId ? `${vertical}:${listingId}:${userId}` : null;

    useEffect(() => {
        const onCleared = () => setRevoked(true);
        window.addEventListener(AUTH_CLEARED_EVENT, onCleared);
        return () => window.removeEventListener(AUTH_CLEARED_EVENT, onCleared);
    }, []);

    useEffect(() => {
        if (!enabled || !key || revoked) return;
        let cancelled = false;
        void (async () => {
            try {
                const response = await readNumber({ vertical, id: listingId });
                if (cancelled) return;
                setResult({ key, number: response.ok ? (response.data.number ?? null) : null });
            } catch (err) {
                if (cancelled) return;
                setResult({ key, number: null });
                webLogger.error('[useListingWhatsapp] failed to fetch the WhatsApp number', err);
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [enabled, key, revoked, vertical, listingId]);

    if (!userId || revoked) return GUEST;
    if (result && result.key === key) {
        return result.number ? { status: 'ready', number: result.number } : NONE;
    }
    return LOADING;
}
