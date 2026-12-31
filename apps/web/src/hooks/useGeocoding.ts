/**
 * @file useGeocoding.ts
 * @description Fetch-based hooks for the protected geocoding proxy (SPEC-208, Phase C PR2).
 *
 * No TanStack Query — uses native fetch + useState + useEffect, matching
 * the web app's convention for simple data fetching hooks.
 *
 * - useGeocodingSearch: debounced autocomplete search
 * - useGeocodingReverse: reverse geocode after pin drop
 */
import { useEffect, useRef, useState } from 'react';
import { getApiUrl } from '@/lib/env';
import { buildPointKey } from '@/lib/listing-location/pin-point-key';

/** Geocoding suggestion shape — matches the API response. */
export interface GeocodingSuggestion {
    readonly label: string;
    readonly lat: number;
    readonly lng: number;
    readonly street?: string;
    readonly number?: string;
    readonly city?: string;
    readonly state?: string;
    readonly country?: string;
    readonly postcode?: string;
}

/** The last finished search: the text it answers, its suggestions, its error. */
interface SearchAnswer {
    readonly key: string;
    readonly suggestions: readonly GeocodingSuggestion[];
    readonly error: string | null;
}

const EMPTY_SUGGESTIONS: readonly GeocodingSuggestion[] = [];

const AUTOCOMPLETE_DEBOUNCE_MS = 300;
const MIN_QUERY_LENGTH = 3;

/**
 * Debounced geocoding autocomplete search.
 * Returns suggestions as the user types, with a 300ms debounce.
 *
 * @param query - The search string (debounced internally)
 * @param locale - Optional locale for results
 * @returns suggestions, loading state, error, and `searchedQuery`: the trimmed
 *   query the current `suggestions` answer. It is `null` while no search has
 *   finished for the text, so a caller can say "nothing found" only once a
 *   search for exactly that text came back empty (HOS-2203). A failed request
 *   sets `error` and leaves `searchedQuery` null: "the search is down" is never
 *   reported as "nothing found".
 */
export function useGeocodingSearch({
    query,
    locale = 'es'
}: {
    readonly query: string;
    readonly locale?: 'es' | 'en' | 'pt';
}): {
    readonly suggestions: readonly GeocodingSuggestion[];
    readonly isLoading: boolean;
    readonly error: string | null;
    readonly searchedQuery: string | null;
} {
    const [answer, setAnswer] = useState<SearchAnswer | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const abortRef = useRef<AbortController | null>(null);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const trimmed = query.trim();
    const currentKey = `${locale}|${trimmed}`;

    useEffect(() => {
        // Clean up on unmount
        return () => {
            abortRef.current?.abort();
            if (debounceRef.current) clearTimeout(debounceRef.current);
        };
    }, []);

    useEffect(() => {
        // A new text invalidates whatever is in flight right away, so a late
        // answer for older text can never repopulate the list or the error.
        abortRef.current?.abort();
        abortRef.current = null;
        if (debounceRef.current) clearTimeout(debounceRef.current);
        setIsLoading(false);

        const text = query.trim();
        if (text.length < MIN_QUERY_LENGTH) return;
        const key = `${locale}|${text}`;

        debounceRef.current = setTimeout(async () => {
            const controller = new AbortController();
            abortRef.current = controller;
            setIsLoading(true);

            try {
                const params = new URLSearchParams({ q: text, locale });
                const res = await fetch(
                    `${getApiUrl()}/api/v1/protected/geocoding/autocomplete?${params.toString()}`,
                    {
                        credentials: 'include',
                        signal: controller.signal
                    }
                );
                if (!res.ok) {
                    throw new Error(`Geocoding request failed: ${res.status}`);
                }
                const data = (await res.json()) as {
                    data?: { suggestions?: GeocodingSuggestion[] };
                    suggestions?: GeocodingSuggestion[];
                };
                const items = data.data?.suggestions ?? data.suggestions;
                if (!Array.isArray(items)) {
                    throw new Error('Geocoding response without suggestions');
                }
                if (!controller.signal.aborted) {
                    setAnswer({ key, suggestions: items, error: null });
                }
            } catch (err) {
                if (err instanceof DOMException && err.name === 'AbortError') return;
                if (!controller.signal.aborted) {
                    setAnswer({
                        key,
                        suggestions: [],
                        error: err instanceof Error ? err.message : 'Geocoding failed'
                    });
                }
            } finally {
                if (!controller.signal.aborted) {
                    setIsLoading(false);
                }
            }
        }, AUTOCOMPLETE_DEBOUNCE_MS);

        return () => {
            if (debounceRef.current) clearTimeout(debounceRef.current);
        };
    }, [query, locale]);

    // Only an answer for exactly the current text and locale is ever exposed.
    const current = answer !== null && answer.key === currentKey ? answer : null;
    return {
        suggestions: current?.suggestions ?? EMPTY_SUGGESTIONS,
        isLoading,
        error: current?.error ?? null,
        searchedQuery: current !== null && current.error === null ? trimmed : null
    };
}

/**
 * Reverse geocode coordinates to a structured address.
 * Fires once when lat/lng change (not debounced — the caller debounces).
 *
 * @param lat - Latitude (null to skip)
 * @param lng - Longitude (null to skip)
 * @param enabled - Whether to fire the request
 * @returns suggestion, loading state, error, and `answeredKey`: the point key
 *   the current `suggestion` answers, which lags while a newer point loads.
 */
export function useGeocodingReverse({
    lat,
    lng,
    enabled = true
}: {
    readonly lat: number | null;
    readonly lng: number | null;
    readonly enabled?: boolean;
}): {
    readonly suggestion: GeocodingSuggestion | null;
    readonly isLoading: boolean;
    readonly error: string | null;
    readonly answeredKey: string | null;
} {
    const [suggestion, setSuggestion] = useState<GeocodingSuggestion | null>(null);
    const [answeredKey, setAnsweredKey] = useState<string | null>(null);
    const [isLoading, setIsLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const abortRef = useRef<AbortController | null>(null);

    // The effect is keyed on the rounded coordinates, so a sub-metre move
    // neither cancels the pending lookup nor starts a duplicate one.
    const key =
        enabled && lat != null && lng != null && Number.isFinite(lat) && Number.isFinite(lng)
            ? buildPointKey({ lat, lng })
            : null;

    useEffect(() => {
        return () => {
            abortRef.current?.abort();
        };
    }, []);

    useEffect(() => {
        if (key === null) {
            setSuggestion(null);
            setError(null);
            setIsLoading(false);
            return;
        }
        const [latText, lngText] = key.split(',');

        const controller = new AbortController();
        abortRef.current = controller;

        setIsLoading(true);
        setError(null);

        (async () => {
            try {
                const params = new URLSearchParams({ lat: latText ?? '', lng: lngText ?? '' });
                const res = await fetch(
                    `${getApiUrl()}/api/v1/protected/geocoding/reverse?${params.toString()}`,
                    {
                        credentials: 'include',
                        signal: controller.signal
                    }
                );
                if (!res.ok) {
                    throw new Error(`Reverse geocoding failed: ${res.status}`);
                }
                const data = (await res.json()) as {
                    data?: { suggestion?: GeocodingSuggestion | null };
                    suggestion?: GeocodingSuggestion | null;
                };
                const result = data.data?.suggestion ?? data.suggestion ?? null;
                if (!controller.signal.aborted) {
                    setSuggestion(result);
                    setAnsweredKey(key);
                }
            } catch (err) {
                if (err instanceof DOMException && err.name === 'AbortError') return;
                if (!controller.signal.aborted) {
                    setError(err instanceof Error ? err.message : 'Reverse geocoding failed');
                    setSuggestion(null);
                }
            } finally {
                if (!controller.signal.aborted) {
                    setIsLoading(false);
                }
            }
        })();

        return () => {
            controller.abort();
        };
    }, [key]);

    return { suggestion, isLoading, error, answeredKey };
}
