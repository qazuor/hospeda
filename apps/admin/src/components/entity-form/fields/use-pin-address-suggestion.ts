/**
 * @file use-pin-address-suggestion.ts
 * @description Reverse-geocodes a hand-moved pin and offers its address
 * without writing it (HOS-4567: suggest, never overwrite).
 */
import { type PinAddressSuggestion, resolvePinAddressSuggestion } from '@repo/utils';
import * as React from 'react';
import { geocodeReverse, type NominatimReverseResult } from './nominatim-geocoding';

/** Also keeps a burst of moves within Nominatim's one request per second. */
export const PIN_SUGGESTION_DEBOUNCE_MS = 1000;

/** Coordinates are stored with six decimals. */
const pointKey = (lat: number, lng: number): string => `${lat.toFixed(6)},${lng.toFixed(6)}`;

/**
 * @param input.lat - Latitude of the current pin.
 * @param input.lng - Longitude of the current pin.
 * @param input.street - Typed street.
 * @param input.number - Typed number; `undefined` when there is no number field.
 * @returns `suggestion` to show, `onPinMoved` for hand moves, `dismiss` to
 * close it and `reset` for programmatic moves.
 */
export function usePinAddressSuggestion({
    lat,
    lng,
    street,
    number
}: {
    readonly lat: number | null;
    readonly lng: number | null;
    readonly street: string;
    readonly number: string | undefined;
}): {
    readonly suggestion: PinAddressSuggestion | null;
    readonly onPinMoved: (lat: number, lng: number) => void;
    readonly dismiss: () => void;
    readonly reset: () => void;
} {
    const [moved, setMoved] = React.useState<{ readonly lat: number; readonly lng: number } | null>(
        null
    );
    const [answer, setAnswer] = React.useState<{
        readonly key: string;
        readonly found: NominatimReverseResult;
    } | null>(null);

    React.useEffect(() => {
        setAnswer(null);
        if (!moved) return;
        const controller = new AbortController();
        const timer = setTimeout(async () => {
            try {
                const found = await geocodeReverse(moved.lat, moved.lng, {
                    signal: controller.signal
                });
                if (found && !controller.signal.aborted) {
                    setAnswer({ key: pointKey(moved.lat, moved.lng), found });
                }
            } catch {
                // A suggestion is optional: a failed lookup shows nothing.
            }
        }, PIN_SUGGESTION_DEBOUNCE_MS);
        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [moved]);

    const onPinMoved = React.useCallback((nextLat: number, nextLng: number) => {
        setMoved({ lat: nextLat, lng: nextLng });
    }, []);
    const reset = React.useCallback(() => setMoved(null), []);

    const current = lat !== null && lng !== null ? pointKey(lat, lng) : null;
    const suggestion =
        answer && answer.key === current
            ? resolvePinAddressSuggestion({ typed: { street, number }, found: answer.found })
            : null;

    return { suggestion, onPinMoved, dismiss: reset, reset };
}
