/**
 * @file useSearchChat.ts
 * @description State brain for the SPEC-212 conversational AI search panel.
 *
 * Owns: message history (client echo), accumulated filter set (SearchIntentEntities),
 * conversation id, streamed reply text, per-turn loading state, and accommodation
 * results.
 *
 * Per-turn lifecycle driven by `send(message)`:
 *   1. Append user message to history.
 *   2. Call streamSearchChat (T-008 SSE client).
 *   3. On `filters` event — store accumulated filters AND fire
 *      GET /api/v1/public/accommodations with the params.
 *   4. Accumulate `token` deltas into currentReply (shown live).
 *   5. On `done` — finalize assistant message, store nullable conversationId.
 *
 * Architectural constraint (SPEC-212 D-3): the AI route NEVER searches.
 * This hook is the sole caller of the public accommodations endpoint.
 *
 * @module useSearchChat
 */

import { AnalyticsEvents } from '@repo/analytics';
import type {
    AccommodationPublic,
    AiSearchChatFiltersEvent,
    AttractionLocationConflict,
    NearbyDestinationSummary,
    SearchIntentEntities
} from '@repo/schemas';
import { useCallback, useRef, useState } from 'react';
import { trackEvent } from '@/lib/analytics/umami-client';
import { accommodationsApi } from '@/lib/api/endpoints';
import {
    type SearchChatMessage,
    type SearchChatSseEvent,
    streamSearchChat
} from '@/lib/api/search-chat-stream';
import type { PaginatedResponse } from '@/lib/api/types';
import { visibleApiMessage } from '@/lib/api-errors';
import { canonicalizeFacetValues } from '@/lib/filters/canonical-facet-order';
import { createTranslations } from '@/lib/i18n';

// ─── Public types ──────────────────────────────────────────────────────────────

/**
 * A single chat message in the conversation history.
 */
export interface SearchChatHistoryMessage {
    readonly role: 'user' | 'assistant';
    readonly content: string;
}

/**
 * Parameters accepted by {@link useSearchChat}.
 *
 * @property apiUrl - Base URL of the API server (e.g. `http://localhost:3001`).
 * @property locale - Reply and slot-extraction locale. Defaults to `'es'`.
 */
export interface UseSearchChatParams {
    readonly apiUrl: string;
    readonly locale?: 'es' | 'en' | 'pt';
}

/**
 * Object returned by {@link useSearchChat} (RO-RO pattern).
 *
 * @property messages - Full conversation history (user + assistant turns).
 * @property currentFilters - Accumulated SearchIntentEntities from the last `filters` event.
 *   Rendered as chips by T-011. Echoed back as `currentFilters` on the next turn.
 * @property lastSearchParams - The last server-resolved, URL-ready accommodation
 *   search params (HOS-111 T-006). This is what was ACTUALLY sent to the
 *   accommodations search, as opposed to `currentFilters` which is the raw LLM
 *   intent (may include slots the mapper never forwards, e.g. `maxGuests`).
 *   `ActiveFilterChips` uses this to suppress chips for filters that were
 *   extracted but never applied.
 * @property results - Accommodation results from the last successful search.
 * @property resultsLoading - True while the accommodations GET is in flight.
 * @property hasSearched - True once the FIRST accommodations GET has ever
 *   fired (set the moment a `filters` event triggers `fetchAccommodations`,
 *   before the response arrives). Distinguishes "no search has run yet" from
 *   "a search ran and matched zero results" — the panel uses this to decide
 *   whether to show the empty-results copy instead of just hiding the whole
 *   results section. Reset to `false` by `reset()`.
 * @property typeFallback - HOS-3016: the accommodation type(s) the search asked
 *   for when it matched NOTHING and was retried without them. `null` on every
 *   other turn. When set, `results` are the retry's results and the panel must
 *   say the requested type had no matches (never present them as exact).
 * @property currentReply - Streamed reply text accumulator (shown live while streaming).
 * @property isStreaming - True from `send()` until `done` / `error` arrives.
 * @property conversationId - Server conversation id from the last `done` event (nullable).
 * @property confidence - Model's self-assessed extraction confidence from the last `filters` event (SPEC-265 A1).
 *   `null` when no turn has completed yet. Used internally to trigger the low-confidence
 *   message — no numeric badge is shown to the user.
 * @property nearbyDestinations - Resolved neighbor destinations included in the search
 *   when the last turn expanded to "destinos cercanos" (HOS-111 T-014, G-9). Empty array
 *   when the last turn did not expand (the normal case) — the panel renders the
 *   "incluyendo <name>, <name>, ..." indicator only when this is non-empty.
 * @property error - Surface-level error message from `error` or `stream_error` events.
 * @property send - Send a user message and start a new streaming turn.
 * @property removeFilter - Drop a key from accumulated filters and re-run the accommodations search without a new LLM turn.
 * @property reset - Clear all state back to the initial idle state.
 */
export interface UseSearchChatReturn {
    readonly messages: ReadonlyArray<SearchChatHistoryMessage>;
    readonly currentFilters: SearchIntentEntities | null;
    readonly lastSearchParams: AiSearchChatFiltersEvent['params'] | null;
    readonly results: ReadonlyArray<AccommodationPublic>;
    readonly resultsLoading: boolean;
    readonly hasSearched: boolean;
    readonly typeFallback: ReadonlyArray<string> | null;
    readonly currentReply: string;
    readonly isStreaming: boolean;
    readonly conversationId: string | null;
    readonly confidence: number | null;
    readonly nearbyDestinations: ReadonlyArray<NearbyDestinationSummary>;
    /**
     * HOS-111 T-016: set when the LAST turn asked for both a location and an
     * attraction that share no destination (or the attraction matched nothing).
     * When present the accommodation search is DELIBERATELY skipped (results
     * stay `[]`, `hasSearched` is true) — the panel renders the empty-results
     * state and the streamed reply explains the conflict. `null` on every
     * normal turn. Reset to `null` on each new `filters` event that has no
     * conflict, and by `reset()`.
     */
    readonly attractionLocationConflict: AttractionLocationConflict | null;
    /**
     * Whether the LAST model turn extracted any usable slot (SPEC-265 A2).
     * Snapshotted from the `filters` event — NOT recomputed from
     * `currentFilters`, so removing chips via `removeFilter` does not flip it
     * (that would spuriously trigger the low-confidence notice on a good turn).
     * `false` until the first `filters` event arrives.
     */
    readonly lastTurnHadEntities: boolean;
    readonly error: string | null;
    /**
     * Machine code of the last SSE-level `error` event (e.g. `LIMIT_REACHED`),
     * `null` for every other failure. Lets the UI tell a monthly-quota refusal
     * apart without parsing the message (HOS-2674).
     */
    readonly errorCode: string | null;
    /**
     * HTTP status code from the last `stream_error` event (SPEC-265 C3).
     * `null` when no error occurred, or when the error was an SSE-level
     * `error` event (no HTTP status). `0` = network-level failure.
     * The UI uses this to classify: 429 → rateLimitError, 5xx → serviceError.
     */
    readonly errorStatus: number | null;
    readonly send: (message: string) => void;
    readonly removeFilter: (key: keyof SearchIntentEntities) => void;
    /**
     * Abort the current streaming turn (SPEC-265 C1). Stops the SSE stream
     * via the AbortController and resets `isStreaming` to false. Any partially
     * streamed reply is committed to the conversation thread so the text the
     * user already read is not lost; accumulated filters and results are kept.
     * Safe to call when not streaming (no-op).
     */
    readonly abort: () => void;
    readonly reset: () => void;
}

// ─── Internal state ────────────────────────────────────────────────────────────

interface SearchChatState {
    readonly messages: ReadonlyArray<SearchChatHistoryMessage>;
    readonly currentFilters: SearchIntentEntities | null;
    /**
     * The last server-resolved, URL-ready accommodation search params from the
     * `filters` event. Kept (alongside the human-readable `currentFilters`
     * intent) so `removeFilter` re-runs the search against the CORRECT params —
     * the intent keys/values are not all 1:1 with the search params (e.g.
     * `accommodationType`→`type`, `amenitySlugs`→`amenities` with resolved UUIDs).
     */
    readonly lastSearchParams: AiSearchChatFiltersEvent['params'] | null;
    readonly results: ReadonlyArray<AccommodationPublic>;
    readonly resultsLoading: boolean;
    readonly hasSearched: boolean;
    readonly typeFallback: ReadonlyArray<string> | null;
    readonly currentReply: string;
    readonly isStreaming: boolean;
    readonly conversationId: string | null;
    readonly confidence: number | null;
    readonly nearbyDestinations: ReadonlyArray<NearbyDestinationSummary>;
    readonly attractionLocationConflict: AttractionLocationConflict | null;
    readonly lastTurnHadEntities: boolean;
    readonly error: string | null;
    readonly errorCode: string | null;
    readonly errorStatus: number | null;
}

const INITIAL_STATE: SearchChatState = {
    messages: [],
    currentFilters: null,
    lastSearchParams: null,
    results: [],
    resultsLoading: false,
    hasSearched: false,
    typeFallback: null,
    currentReply: '',
    isStreaming: false,
    conversationId: null,
    confidence: null,
    nearbyDestinations: [],
    attractionLocationConflict: null,
    lastTurnHadEntities: false,
    error: null,
    errorCode: null,
    errorStatus: null
};

/**
 * Whether an extracted intent carries at least one usable slot value.
 * Empty arrays, `null`, `undefined` and `''` do NOT count; `false` and `0` do
 * (they are legitimate slot values, e.g. `hasPool: false`).
 */
function hasAnyEntity(entities: SearchIntentEntities | null): boolean {
    if (!entities) return false;
    return Object.values(entities).some((value) =>
        Array.isArray(value)
            ? value.length > 0
            : value !== undefined && value !== null && value !== ''
    );
}

/**
 * Intent → search-param key map for the keys whose names differ between
 * `SearchIntentEntities` (human-readable, used by the chips) and
 * `AccommodationSearchHttp` (the resolved search params). Keys not listed are
 * identical in both shapes.
 *
 * Exported (HOS-111 T-006) so `ActiveFilterChips` can check whether an
 * intent-derived chip's underlying filter was actually forwarded to the
 * accommodations search, instead of duplicating this map.
 *
 * `city` → `q`: the mapper forwards a city name as the generic keyword
 * param (`mapIntentToSearchParams` in apps/api, priority-3 fallback when the
 * city didn't resolve to a known destination). Without this entry,
 * `removeFilter('city')` would try to delete a non-existent `params.city`
 * key and leave the real `q` filter stuck applied after the chip disappears
 * (HOS-111 follow-up fix).
 */
export const INTENT_TO_PARAM_KEY: Partial<Record<keyof SearchIntentEntities, string>> = {
    accommodationType: 'type',
    amenitySlugs: 'amenities',
    featureSlugs: 'features',
    city: 'q'
};

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Convert an AccommodationSearchHttp params object from the `filters` event
 * into a plain `Record<string, unknown>` suitable for `accommodationsApi.list()`.
 *
 * The `filters.params` shape from the SSE event is `AccommodationSearchHttp`
 * (post-Zod-coercion). The public API client's `list()` accepts the same
 * field names as optional params; we pass the object through directly after
 * stripping `undefined` entries so `serializeParams` in `client.ts` doesn't
 * append empty query string pairs.
 */
function filtersParamsToApiParams(
    params: AiSearchChatFiltersEvent['params']
): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(params)) {
        if (value !== undefined && value !== null) {
            // Date instances from Zod coercion — serialize to ISO date string
            // so `serializeParams` in client.ts forwards them as strings.
            if (value instanceof Date) {
                out[key] = value.toISOString().slice(0, 10);
            } else if (Array.isArray(value)) {
                // amenities/features/types arrays — join as comma-separated
                // string. HOS-524: in canonical order, so two conversations that
                // reach the same filter set hit ONE entry of the SSR fetch cache
                // instead of one per order the model happened to emit.
                if (value.length > 0) {
                    out[key] = canonicalizeFacetValues({
                        values: (value as unknown[]).map(String)
                    }).join(',');
                }
            } else {
                out[key] = value;
            }
        }
    }
    return out;
}

/**
 * Splits the (already comma-joined) `type` search param into its values.
 *
 * @param value - The `type` entry of the serialized search params.
 * @returns The accommodation type enum values, empty when the filter is unset.
 */
function splitTypeParam(value: unknown): ReadonlyArray<string> {
    if (typeof value !== 'string') return [];
    return value
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part !== '');
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

/**
 * State brain for the conversational AI search panel (SPEC-212 T-009).
 *
 * Manages message history, accumulated filters, accommodation results,
 * streamed reply, and conversation id threading across turns.
 *
 * @param params - API URL and optional locale.
 * @returns Typed state + `send`, `removeFilter`, `reset` controls.
 *
 * @example
 * ```tsx
 * const {
 *   messages, currentFilters, results, resultsLoading,
 *   currentReply, isStreaming, error, send, removeFilter, reset
 * } = useSearchChat({ apiUrl: 'http://localhost:3001', locale: 'es' });
 * ```
 */
export function useSearchChat(params: UseSearchChatParams): UseSearchChatReturn {
    const { apiUrl, locale = 'es' } = params;

    const [state, setState] = useState<SearchChatState>(INITIAL_STATE);

    // Stable ref so callbacks always read the latest state without stale closure.
    const stateRef = useRef(state);
    stateRef.current = state;

    // Abort controller for the current streaming turn.
    const abortControllerRef = useRef<AbortController | null>(null);

    // ─── Accommodation search helper ─────────────────────────────────────────

    /**
     * Fire a GET /api/v1/public/accommodations with the given params object
     * and merge the results into state. Runs concurrently with token streaming
     * (D-9: filters event arrives before the reply finishes).
     */
    const fetchAccommodations = useCallback(
        async (searchParams: AiSearchChatFiltersEvent['params']): Promise<void> => {
            setState((prev) => ({
                ...prev,
                resultsLoading: true,
                hasSearched: true,
                typeFallback: null,
                error: null
            }));
            const apiParams = filtersParamsToApiParams(searchParams);
            const result = await accommodationsApi.list(
                apiParams as Parameters<typeof accommodationsApi.list>[0]
            );
            if (result.ok) {
                const paginatedData = result.data as PaginatedResponse<AccommodationPublic>;
                let items = paginatedData.items ?? [];
                let typeFallback: ReadonlyArray<string> | null = null;

                // HOS-3016: a type filter that matches nothing is the commonest
                // way an AI search comes back empty (the model picked a type the
                // catalog does not use). Retry once without it so the user sees
                // close alternatives, and record what was dropped so the panel
                // says so instead of passing the alternatives off as exact.
                const droppedTypes = splitTypeParam(apiParams.type);
                if (items.length === 0 && droppedTypes.length > 0) {
                    const { type: _dropped, ...relaxedParams } = apiParams;
                    const retry = await accommodationsApi.list(
                        relaxedParams as Parameters<typeof accommodationsApi.list>[0]
                    );
                    if (retry.ok) {
                        const retryItems =
                            (retry.data as PaginatedResponse<AccommodationPublic>).items ?? [];
                        if (retryItems.length > 0) {
                            items = retryItems;
                            typeFallback = droppedTypes;
                        }
                    }
                }

                setState((prev) => ({
                    ...prev,
                    results: items,
                    typeFallback,
                    resultsLoading: false
                }));
            } else {
                // Accommodation search failure is non-fatal: surface error but keep streaming.
                setState((prev) => ({
                    ...prev,
                    resultsLoading: false,
                    errorCode: null,
                    error:
                        visibleApiMessage({ error: result.error }) ??
                        createTranslations(locale).t('common.apiError.GENERIC')
                }));
            }
        },
        [locale]
    );

    // ─── send ────────────────────────────────────────────────────────────────

    /**
     * Send a user message and start a new conversational search turn.
     * Appends the user message immediately, then streams the AI reply.
     *
     * @param message - The user's natural-language input.
     */
    const send = useCallback(
        (message: string): void => {
            // Abort any in-flight turn before starting a new one.
            abortControllerRef.current?.abort();
            const controller = new AbortController();
            abortControllerRef.current = controller;

            const current = stateRef.current;

            const userMessage: SearchChatHistoryMessage = { role: 'user', content: message };
            const updatedMessages: ReadonlyArray<SearchChatHistoryMessage> = [
                ...current.messages,
                userMessage
            ];

            setState({
                ...current,
                messages: updatedMessages,
                currentReply: '',
                isStreaming: true,
                error: null,
                errorCode: null
            });

            // Build the SSE client payload — echo full history and accumulated filters.
            const clientMessages: ReadonlyArray<SearchChatMessage> = updatedMessages.map((m) => ({
                role: m.role,
                content: m.content
            }));

            void streamSearchChat({
                apiUrl,
                messages: clientMessages,
                locale,
                conversationId: current.conversationId,
                currentFilters:
                    current.currentFilters === null
                        ? undefined
                        : (current.currentFilters as AiSearchChatFiltersEvent['intent']),
                signal: controller.signal,
                onEvent: (event: SearchChatSseEvent) => {
                    if (event.type === 'filters') {
                        // Store the accumulated intent (used by chips T-011)
                        // and immediately fire the accommodations search.
                        // Store confidence (SPEC-265 A1) for the low-confidence UI.
                        const newFilters = event.filters.intent;
                        const newConfidence = event.filters.confidence ?? null;
                        // HOS-111 T-016: attraction/location conflict — the API
                        // resolved that no destination matches BOTH the requested
                        // location and attraction (or the attraction matched
                        // nothing). We must render ZERO results and let the reply
                        // explain it. CRITICAL: we do NOT call fetchAccommodations
                        // here — the emitted params cannot force zero results (an
                        // empty destinationIds array is treated as "no filter" and
                        // returns the FULL catalog), so running the search would
                        // show everything. Skipping the fetch guarantees 0 results.
                        const conflict = event.filters.attractionLocationConflict ?? null;
                        if (conflict !== null) {
                            setState((prev) => ({
                                ...prev,
                                currentFilters: newFilters,
                                lastSearchParams: event.filters.params,
                                confidence: newConfidence,
                                nearbyDestinations: event.filters.nearbyDestinations ?? [],
                                attractionLocationConflict: conflict,
                                lastTurnHadEntities: hasAnyEntity(newFilters),
                                // Deliberately empty — the conflict means no
                                // destination satisfies both constraints.
                                results: [],
                                typeFallback: null,
                                resultsLoading: false,
                                hasSearched: true,
                                error: null
                            }));
                            return;
                        }
                        setState((prev) => ({
                            ...prev,
                            currentFilters: newFilters,
                            lastSearchParams: event.filters.params,
                            confidence: newConfidence,
                            // HOS-111 T-014: reset to [] (not carried over) when this
                            // turn did not expand — a prior turn's nearby indicator
                            // must not linger once the user refines away from it.
                            nearbyDestinations: event.filters.nearbyDestinations ?? [],
                            // HOS-111 T-016: clear any prior conflict once a normal
                            // (non-conflicting) turn arrives.
                            attractionLocationConflict: null,
                            lastTurnHadEntities: hasAnyEntity(newFilters)
                        }));
                        void fetchAccommodations(event.filters.params);
                        return;
                    }

                    if (event.type === 'token') {
                        setState((prev) => ({
                            ...prev,
                            currentReply: prev.currentReply + event.delta
                        }));
                        return;
                    }

                    if (event.type === 'done') {
                        setState((prev) => {
                            // HOS-2095: a model that spent its whole output budget
                            // reasoning ends with ZERO text. Never append a blank
                            // assistant bubble; surface a retryable error instead.
                            if (prev.currentReply.trim() === '') {
                                return {
                                    ...prev,
                                    currentReply: '',
                                    isStreaming: false,
                                    conversationId: event.conversationId,
                                    error: createTranslations(locale).t(
                                        'aiSearch.chat.errorEmptyAnswer',
                                        'No pudimos generar una respuesta. Probá de nuevo en un momento.'
                                    ),
                                    errorCode: null,
                                    errorStatus: null
                                };
                            }
                            const assistantMessage: SearchChatHistoryMessage = {
                                role: 'assistant',
                                content: prev.currentReply
                            };
                            return {
                                ...prev,
                                messages: [...prev.messages, assistantMessage],
                                currentReply: '',
                                isStreaming: false,
                                // Null conversationId is a legitimate state (best-effort persistence).
                                // Store it as-is; next turn's send() checks for non-null before passing.
                                conversationId: event.conversationId
                            };
                        });
                        return;
                    }

                    if (event.type === 'error') {
                        // The provider refused mid-stream and said why. There IS
                        // a server-side trace for this one, so the event carries
                        // the code rather than a status (HOS-668).
                        trackEvent(AnalyticsEvents.aiSearchFailed, {
                            error_source: 'sse',
                            error_status: null,
                            error_code: event.code,
                            locale
                        });
                        setState((prev) => ({
                            ...prev,
                            currentReply: '',
                            isStreaming: false,
                            error: event.message,
                            errorCode: event.code,
                            errorStatus: null
                        }));
                        return;
                    }

                    if (event.type === 'stream_error') {
                        /*
                         * The one that had no witness (HOS-668). `event.status`
                         * is already computed here to choose the error copy and
                         * was then thrown away, which is why the production
                         * failure of 2026-08-18 could not be diagnosed: a 5xx
                         * from the Cloudflare edge never reaches the origin, so
                         * `api-prod` logged nothing, and a fetch that never left
                         * the browser leaves no server trace by construction.
                         *
                         * Recording the status is what tells those two apart
                         * afterwards: `0` means the request never went out,
                         * anything above means somebody answered — and 502 /
                         * 504 / 520-526 names the edge, not us.
                         */
                        trackEvent(AnalyticsEvents.aiSearchFailed, {
                            error_source: 'transport',
                            error_status: event.status,
                            error_code: null,
                            locale
                        });
                        setState((prev) => ({
                            ...prev,
                            currentReply: '',
                            isStreaming: false,
                            error: event.error.message,
                            // A pre-stream refusal (403 LIMIT_REACHED) is an HTTP
                            // body, so its code rides on this event (HOS-2674).
                            errorCode: event.code ?? null,
                            errorStatus: event.status
                        }));
                    }
                }
            }).catch(() => {
                // streamSearchChat handles errors internally; this is a safety net
                // for unexpected promise rejections (should not happen in practice).
            });
        },
        [apiUrl, locale, fetchAccommodations]
    );

    // ─── removeFilter ────────────────────────────────────────────────────────

    /**
     * Drop a single slot from the accumulated filters and re-run the
     * accommodations search without starting a new LLM turn.
     *
     * Called by the filter chips (T-011) when the user removes an active filter.
     * The LLM context is NOT updated — only the local state and the search results.
     *
     * @param key - The SearchIntentEntities key to remove.
     */
    const removeFilter = useCallback(
        (key: keyof SearchIntentEntities): void => {
            const current = stateRef.current;
            if (current.currentFilters === null) return;

            const updatedFilters = { ...current.currentFilters };
            delete updatedFilters[key];

            // Drop the corresponding key from the server-resolved params (renamed
            // where the intent and param keys differ). This re-runs the search
            // against the CORRECT params instead of treating raw intent fields as
            // params — so renamed/resolved filters (type, amenities, features) are
            // not silently lost on chip removal.
            const paramKey = INTENT_TO_PARAM_KEY[key] ?? key;
            const updatedParams = { ...(current.lastSearchParams ?? {}) } as Record<
                string,
                unknown
            >;
            delete updatedParams[paramKey];

            // HOS-111 T-014 fix: removing the location chip (`destinationId`)
            // must ALSO drop `destinationIds` — a nearby expansion sets
            // `params.destinationIds = [anchor, ...neighbors]` (search-chat.ts)
            // and the accommodation query builder prioritises `destinationIds`
            // OVER `destinationId`. Without this, the multi-destination filter
            // stays silently active after the chip is gone. In the same branch
            // we clear `nearbyDestinations` so the "Incluyendo …" indicator does
            // not linger against a search that no longer matches. Removing any
            // OTHER chip leaves `nearbyDestinations` intact — the nearby
            // expansion is still in effect, so the indicator must stay.
            const isLocationRemoval = key === 'destinationId';
            if (isLocationRemoval) {
                delete updatedParams.destinationIds;
            }
            const nextParams = updatedParams as AiSearchChatFiltersEvent['params'];

            setState((prev) => ({
                ...prev,
                currentFilters: updatedFilters,
                lastSearchParams: nextParams,
                ...(isLocationRemoval ? { nearbyDestinations: [] } : {})
            }));
            void fetchAccommodations(nextParams);
        },
        [fetchAccommodations]
    );

    // ─── reset ───────────────────────────────────────────────────────────────

    /**
     * Clear all state back to the initial idle state and abort any in-flight turn.
     */
    const reset = useCallback((): void => {
        abortControllerRef.current?.abort();
        abortControllerRef.current = null;
        setState(INITIAL_STATE);
    }, []);

    // ─── abort ───────────────────────────────────────────────────────────────

    /**
     * Abort the current streaming turn (SPEC-265 C1).
     *
     * Signals the AbortController to cancel the in-flight SSE stream and
     * resets `isStreaming` to false. Any reply text streamed so far is
     * committed to the thread as the assistant turn (so the user keeps what
     * they already read instead of it vanishing); accumulated filters and
     * results are preserved. Safe to call when not streaming (no-op).
     */
    const abort = useCallback((): void => {
        abortControllerRef.current?.abort();
        abortControllerRef.current = null;
        setState((prev) => {
            if (!prev.isStreaming) return prev;
            // Commit any partial reply to the thread so it is preserved.
            const partial = prev.currentReply.trim();
            const messages = partial
                ? [...prev.messages, { role: 'assistant' as const, content: partial }]
                : prev.messages;
            return { ...prev, messages, isStreaming: false, currentReply: '' };
        });
    }, []);

    // ─── Return ──────────────────────────────────────────────────────────────

    return {
        messages: state.messages,
        currentFilters: state.currentFilters,
        lastSearchParams: state.lastSearchParams,
        results: state.results,
        resultsLoading: state.resultsLoading,
        hasSearched: state.hasSearched,
        typeFallback: state.typeFallback,
        currentReply: state.currentReply,
        isStreaming: state.isStreaming,
        conversationId: state.conversationId,
        confidence: state.confidence,
        nearbyDestinations: state.nearbyDestinations,
        attractionLocationConflict: state.attractionLocationConflict,
        lastTurnHadEntities: state.lastTurnHadEntities,
        error: state.error,
        errorCode: state.errorCode,
        errorStatus: state.errorStatus,
        send,
        removeFilter,
        abort,
        reset
    };
}
