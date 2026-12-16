import { z } from 'zod';
import { AccommodationSearchHttpSchema } from '../accommodation/accommodation.http.schema.js';
import { LanguageEnumSchema } from '../user/user.settings.schema.js';
import { AiChatMessageSchema } from './ai-chat.schema.js';
import { AiListingSearchIntentSchema, AiSearchVerticalSchema } from './ai-listing-search.schema.js';
import { SearchIntentEntitiesSchema } from './ai-search-intent.schema.js';

/**
 * Schemas for the conversational AI accommodation search feature (SPEC-212).
 *
 * This feature turns SPEC-199's single-shot "natural language -> filters"
 * translator into a multi-turn conversational search. Each turn the protected
 * SSE route `POST /api/v1/protected/ai/search-chat`:
 *   1. extracts the full updated filter set via `generateObject`,
 *   2. emits a `filters` event with URL-ready accommodation search params, and
 *   3. streams a natural-language reply via `token` events, ending with `done`.
 *
 * The search itself stays the deterministic public accommodations endpoint — the
 * AI route never retrieves or ranks listings. These schemas are the single source
 * of truth shared by the API route and the web SSE client.
 *
 * Convention (matches the rest of the AI schemas): request schemas are `.strict()`,
 * event/output schemas are intentionally open. The message shape is reused from
 * the SPEC-200 chat schemas; the filter slot bag is reused from the SPEC-199
 * search-intent schemas.
 */

/** Maximum messages per search turn across accommodation, venue and experience. */
export const AI_SEARCH_CHAT_MAX_MESSAGES = 30;

/**
 * Request body for a single conversational-search turn.
 *
 * The client echoes the conversation history on every request (V1 client-echo
 * model) and the accumulated filter set so the LLM can apply the new message as a
 * delta and return the complete updated set.
 *
 * @property messages - Prior turns plus the new user message (1..AI_SEARCH_CHAT_MAX_MESSAGES).
 * @property currentFilters - The accumulated filter slots from prior turns. Absent on the first turn.
 * @property locale - Reply + amenity-allowlist language. Defaults to `'es'`.
 * @property conversationId - Server conversation id from a previous turn's `done` event, when continuing. Nullable/optional because persistence is best-effort.
 * @property vertical - Which listing the conversation searches (HOS-3049). Absent means
 *   `'accommodation'`, so every pre-existing client keeps its behavior.
 * @property listingFilters - Accumulated slots of a venue / experience conversation
 *   (HOS-3049). Ignored by the accommodation search, which uses `currentFilters`.
 */
export const AiSearchChatRequestSchema = z
    .object({
        messages: z.array(AiChatMessageSchema).min(1).max(AI_SEARCH_CHAT_MAX_MESSAGES),
        currentFilters: SearchIntentEntitiesSchema.optional(),
        locale: LanguageEnumSchema.optional().default('es'),
        conversationId: z.string().uuid().nullable().optional(),
        vertical: AiSearchVerticalSchema.optional(),
        listingFilters: AiListingSearchIntentSchema.optional()
    })
    .strict();

export type AiSearchChatRequest = z.infer<typeof AiSearchChatRequestSchema>;

/**
 * Minimal destination summary used to render the "nearby destinations
 * included" indicator (HOS-111 T-013/T-014, G-9). Deliberately narrow — only
 * what the chip/line UI needs, not a full `Destination` payload.
 */
export const NearbyDestinationSummarySchema = z.object({
    id: z.string().uuid(),
    name: z.string(),
    slug: z.string()
});

export type NearbyDestinationSummary = z.infer<typeof NearbyDestinationSummarySchema>;

/**
 * Attraction ↔ location conflict signal (HOS-111 T-016, G-11 — owner
 * decision on the empty-intersection case).
 *
 * Emitted in the `filters` SSE frame when the user asked for BOTH an explicit
 * location (a resolved `destinationId`, or a Phase-2 nearby-expanded set) AND
 * an attraction, but NO destination satisfies both (empty intersection) — OR
 * when the requested attraction resolves to zero destinations at all. In that
 * case the search must return ZERO accommodations and the assistant must
 * explain the conflict (e.g. "no encontré destinos que combinen Chajarí con
 * carnaval; probá aflojando un filtro") rather than silently substituting the
 * attraction's destinations.
 *
 * When this field is present, the web client MUST NOT run the accommodation
 * search (an empty `destinationIds` array is treated as "no filter" → full
 * catalog by the query builder, so it can NEVER be used to force zero — see
 * `useSearchChat.ts`). Instead the client short-circuits to the empty-results
 * + explanation state.
 *
 * @property attractionSlugs - The canonical attraction slugs the user asked
 *   for (e.g. `['sede_carnaval', 'corsodromo']`).
 * @property locationLabel - Best-effort human location label (the resolved
 *   city string when available) for the reply/UI. Absent when the location
 *   came from a raw destination id with no name to hand.
 */
export const AttractionLocationConflictSchema = z.object({
    attractionSlugs: z.array(z.string()),
    locationLabel: z.string().optional()
});

export type AttractionLocationConflict = z.infer<typeof AttractionLocationConflictSchema>;

/**
 * Payload of the `filters` SSE event, emitted once per turn as soon as
 * `generateObject` resolves (before the reply streams, so results render first).
 *
 * @property params - URL-ready accommodation search params the frontend passes to `GET /api/v1/public/accommodations`.
 * @property intent - The full extracted filter slot bag, used to render the removable active-filter chips.
 * @property confidence - Model's self-assessed extraction confidence in [0, 1] (SPEC-265 A1).
 *   Optional for additive compatibility — the route always sends it, but older
 *   clients that ignore unknown keys are unaffected. Used internally by the UI
 *   to trigger `lowConfidenceMessage` when below threshold; no numeric badge.
 * @property nearbyDestinations - The resolved NEIGHBOR destinations (never
 *   including the anchor destination itself) when this turn's `intent`
 *   carried `expandToNearby: true` (HOS-111 T-013, G-9). Absent/omitted when
 *   no nearby expansion happened this turn. The frontend renders these as an
 *   "incluyendo <name>, <name>, ..." indicator (T-014) so it's clear which
 *   destinations were added to the search. `params.destinationIds` already
 *   carries the anchor + these ids for the actual accommodation search call —
 *   this field exists purely for the UI label, not for re-deriving the query.
 * @property poiSlugs - The canonical point-of-interest slugs the assistant
 *   resolved for this request (HOS-113 §6.3 — e.g. `['autodromo_concepcion_del_uruguay']`).
 *   Mirrors `attractionSlugs`: only ever a curated allowlist match, never an
 *   invented slug (R-4). Empty array when no landmark was mentioned, the
 *   mention matched nothing in the allowlist, or the matched landmark
 *   conflicted with an explicit location constraint (in which case the
 *   proximity constraint is silently skipped rather than surfaced as a
 *   conflict — unlike {@link AttractionLocationConflictSchema}). When
 *   non-empty, `params.latitude`/`params.longitude`/`params.radius` were
 *   overwritten to center the accommodation search on the resolved landmark.
 */
export const AiSearchChatFiltersEventSchema = z.object({
    params: AccommodationSearchHttpSchema,
    intent: SearchIntentEntitiesSchema,
    confidence: z.number().min(0).max(1).optional(),
    nearbyDestinations: z.array(NearbyDestinationSummarySchema).optional(),
    /**
     * Attraction ↔ location conflict (HOS-111 T-016, G-11). Present ONLY when
     * the turn asked for both a location and an attraction that share no
     * destination (empty intersection), or the attraction matched no
     * destination at all. When present, the web client MUST skip the
     * accommodation search and render the empty-results + explanation state —
     * see {@link AttractionLocationConflictSchema}. Absent on every normal turn.
     */
    attractionLocationConflict: AttractionLocationConflictSchema.optional(),
    /** HOS-113 §6.3 — see the property doc above. Defaults to `[]`. */
    poiSlugs: z.array(z.string()).default([])
});

export type AiSearchChatFiltersEvent = z.infer<typeof AiSearchChatFiltersEventSchema>;

/**
 * Payload of a `token` SSE event: one streamed chunk of the natural-language reply.
 * The reply does NOT cite an exact result count (the AI route never queries
 * accommodations — the UI shows the count after it searches).
 *
 * @property delta - The text chunk to append to the reply.
 */
export const AiSearchChatTokenEventSchema = z.object({
    delta: z.string()
});

export type AiSearchChatTokenEvent = z.infer<typeof AiSearchChatTokenEventSchema>;

/**
 * Payload of the terminal `done` SSE event.
 *
 * @property conversationId - The persisted conversation id, or `null` when best-effort persistence did not produce one.
 */
export const AiSearchChatDoneEventSchema = z.object({
    conversationId: z.string().uuid().nullable()
});

export type AiSearchChatDoneEvent = z.infer<typeof AiSearchChatDoneEventSchema>;

/**
 * Payload of an `error` SSE event (terminal). Emitted on provider failure or
 * validation error during a turn.
 *
 * @property code - Machine-readable error code.
 * @property message - Human-readable error description.
 */
export const AiSearchChatErrorEventSchema = z.object({
    code: z.string().min(1),
    message: z.string().min(1)
});

export type AiSearchChatErrorEvent = z.infer<typeof AiSearchChatErrorEventSchema>;

/**
 * Discriminated union of all SSE events a conversational-search turn can emit,
 * keyed by a `type` literal. Useful for the web SSE client when events carry their
 * type in-band; the individual payload schemas above cover the transport-level
 * form (SSE `event:` name + bare-payload `data:`).
 */
export const AiSearchChatSseEventSchema = z.discriminatedUnion('type', [
    AiSearchChatFiltersEventSchema.extend({ type: z.literal('filters') }),
    AiSearchChatTokenEventSchema.extend({ type: z.literal('token') }),
    AiSearchChatDoneEventSchema.extend({ type: z.literal('done') }),
    AiSearchChatErrorEventSchema.extend({ type: z.literal('error') })
]);

export type AiSearchChatSseEvent = z.infer<typeof AiSearchChatSseEventSchema>;
