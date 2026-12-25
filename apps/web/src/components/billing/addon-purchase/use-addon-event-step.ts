import { useCallback, useState } from 'react';
import { apiClient } from '@/lib/api/client';
import { visibleApiMessage } from '@/lib/api-errors';
import {
    type AddonEventChoice,
    type AddonEventRow,
    eligibleAddonEvents
} from '@/lib/billing/addon-featured-event';
import type { AddonPurchaseView } from './use-addon-purchase-back';

/** What the screen hands the hook to move between views. */
interface EventStepScreen {
    readonly loadError: string;
    readonly setError: (value: string | null) => void;
    readonly setView: (value: AddonPurchaseView) => void;
}

/**
 * The "which event" step of a featured event add-on purchase (HOS-2288): reads the venue's
 * agenda through the protected events read, keeps the choosable events and the chosen one.
 *
 * @param input - The screen's translated load error and view setters.
 */
export function useAddonEventStep(input: EventStepScreen) {
    const { loadError, setError, setView } = input;
    const [events, setEvents] = useState<readonly AddonEventChoice[]>([]);
    const [selected, setSelected] = useState<AddonEventChoice | null>(null);
    const [listingId, setListingId] = useState<string | null>(null);

    /** Read the venue's agenda and open the event step; a failed read is shown on the offers. */
    const open = useCallback(
        async (target: { readonly listingId: string }) => {
            setView('LOADING');
            setSelected(null);
            setListingId(target.listingId);
            const result = await apiClient.getProtected<{ readonly events: AddonEventRow[] }>({
                path: `/api/v1/protected/venues/${target.listingId}/events`
            });
            if (!result.ok) {
                setError(visibleApiMessage({ error: result.error }) ?? loadError);
                setView('OFFERS');
                return;
            }
            setEvents(eligibleAddonEvents({ rows: result.data.events }));
            setView('EVENTS');
        },
        [loadError, setError, setView]
    );

    /** Forget the chosen event (and, with `all`, the list and the venue). */
    const reset = useCallback((all = false) => {
        setSelected(null);
        if (all) {
            setEvents([]);
            setListingId(null);
        }
    }, []);

    /** The API said the chosen event already holds a live boost: drop it from the choices. */
    const dropSelected = useCallback(() => {
        setEvents((prev) => prev.filter((event) => event.id !== selected?.id));
        setSelected(null);
    }, [selected]);

    return { events, selected, listingId, open, pick: setSelected, reset, dropSelected };
}
