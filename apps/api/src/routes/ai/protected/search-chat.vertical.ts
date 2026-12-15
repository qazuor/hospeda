/**
 * Per-vertical runner contract of the conversational AI search route (HOS-3049).
 *
 * `POST /api/v1/protected/ai/search-chat` owns what every vertical shares —
 * auth, burst rate limits, request validation and the monthly quota gate —
 * and then hands the turn to the runner registered for `body.vertical`. A
 * runner owns everything vertical-specific: the extraction prompt, the filter
 * mapping and the `filters` frame it emits. Metering and persistence are the
 * shared `finalizeSearchChatStream`, so no runner can skip them.
 *
 * @module apps/api/routes/ai/protected/search-chat.vertical
 */

import type { AiSearchChatRequest } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import type { StreamHandlerResult } from '../../../utils/streaming-route-factory.js';

/** Input every vertical runner receives (RO-RO). */
export interface SearchChatRunnerInput {
    /** The request body, already validated by `AiSearchChatRequestSchema`. */
    readonly body: AiSearchChatRequest;
    /** The authenticated actor (the route is protected). */
    readonly actor: Actor;
    /** `Date.now()` when the route handler started (latency metering). */
    readonly handlerStartMs: number;
}

/** Runs one conversational-search turn for one vertical. */
export type SearchChatRunner = (input: SearchChatRunnerInput) => Promise<StreamHandlerResult>;
