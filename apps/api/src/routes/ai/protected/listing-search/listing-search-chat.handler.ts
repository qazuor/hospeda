/**
 * Shared conversational-search pipeline of the venue and experience listings
 * (HOS-3049).
 *
 * Runs behind the same route as the accommodation search
 * (`POST /api/v1/protected/ai/search-chat`), so it inherits the same auth
 * tier, burst rate limits, request validation and monthly quota gate, which
 * the route applies BEFORE dispatching here. It uses the same AI feature
 * (`search`) — so the same provider chain, kill switch, USD ceiling and
 * input/output moderation of `@repo/ai-core` — and the same
 * `finalizeSearchChatStream` for metering and persistence.
 *
 * Flow of one turn:
 *
 * 1. Sanitize the echoed `listingFilters` to the vertical's slots.
 * 2. Load the vertical's catalog (amenity / feature slugs + ids).
 * 3. `generateObject` with the vertical's extraction prompt and strict schema.
 * 4. Validate every slot; resolve catalog slugs and the city; degrade unknown
 *    terms into `q`; discard features the user did not name (HOS-3256);
 *    validate every param against the vertical's list schema. A rental type the
 *    user did not ask for is dropped, and a broader alternative of the params is
 *    offered for an empty result (HOS-4510). Neither costs a second model call.
 * 5. Stream the reply; the `filters` frame carries the vertical's params.
 *
 * @module apps/api/routes/ai/protected/listing-search/listing-search-chat.handler
 */

import { type AiService, composeSystemPrompt, resolveSystemPrompt } from '@repo/ai-core';
import type { AiListingSearchVertical } from '@repo/schemas';
import { createConfiguredAiService } from '../../../../services/ai-service.factory.js';
import { apiLogger } from '../../../../utils/logger.js';
import type { StreamHandlerResult } from '../../../../utils/streaming-route-factory.js';
import { resolveDestinationIdFromCity } from '../search-chat.destination.js';
import { finalizeSearchChatStream } from '../search-chat.stream-finalize.js';
import type { SearchChatRunner, SearchChatRunnerInput } from '../search-chat.vertical.js';
import { loadListingCatalog } from './listing-search.catalog.js';
import { resolveListingTurn } from './listing-search.mapper.js';
import {
    buildListingModelOutputSchema,
    normalizeListingModelOutput,
    sanitizeListingIntent
} from './listing-search.model-output.js';
import { buildListingReplyMessages, buildListingSearchPrompt } from './listing-search.prompt.js';
import { LISTING_SEARCH_VERTICALS } from './listing-search.registry.js';
import type { ListingSearchVerticalDefinition } from './listing-search.types.js';

/** Input of {@link runListingSearchChat}. */
export interface RunListingSearchChatInput extends SearchChatRunnerInput {
    /** The vertical's registry entry. */
    readonly definition: ListingSearchVerticalDefinition;
}

/**
 * Runs one venue / experience conversational-search turn.
 *
 * @param input - See {@link RunListingSearchChatInput}.
 * @returns The `filters` frame, the reply stream and the `done` meta.
 */
export async function runListingSearchChat(
    input: RunListingSearchChatInput
): Promise<StreamHandlerResult> {
    const { body, actor, handlerStartMs, definition } = input;
    const { messages, listingFilters, conversationId } = body;
    const locale = body.locale ?? 'es';
    const { vertical, slotKeys } = definition;

    // The schema guarantees messages.length >= 1, so the last element exists.
    // biome-ignore lint/style/noNonNullAssertion: schema enforces min(1)
    const message = messages[messages.length - 1]!.content;
    const history = messages.slice(0, -1);

    // 1. The echoed filter set only ever carries this vertical's valid slots.
    const currentFilters =
        listingFilters === undefined
            ? undefined
            : sanitizeListingIntent({ value: listingFilters, slotKeys }).intent;

    // 2. Catalog rows double as the prompt allowlist and the slug resolver.
    const catalog = await loadListingCatalog({ vertical });

    // 3. Resolve the vertical's editable extraction prompt independently of
    // `search`, which still owns provider routing, safety, and metering.
    const aiService = await createConfiguredAiService();
    const { content, rules } = await resolveSystemPrompt({ feature: `search_${vertical}` });
    type GenerateObjectSchema = Parameters<AiService['generateObject']>[1];
    // TYPE-WORKAROUND: same nominal Zod-version mismatch as search-chat.ts; the
    // normalizer below re-validates every slot against the canonical schema.
    const outputSchema = buildListingModelOutputSchema({ slotKeys })
        .schema as unknown as GenerateObjectSchema;
    const result = await aiService.generateObject(
        {
            feature: 'search',
            prompt: buildListingSearchPrompt({
                catalog,
                currentFilters,
                history,
                message,
                extractionRules: definition.extractionRules
            }),
            systemPrompt: composeSystemPrompt({ content, rules }),
            locale
        },
        outputSchema
    );

    // 4. Validate, resolve and degrade.
    const normalized = normalizeListingModelOutput({ value: result.object, slotKeys });
    if (normalized.droppedFields.length > 0) {
        apiLogger.warn(
            { vertical, locale, droppedFields: normalized.droppedFields },
            'listing-search-chat: dropped invalid model-emitted slots (kept the rest)'
        );
    }
    const city = normalized.intent.city;
    const destinationId = city === undefined ? undefined : await resolveDestinationIdFromCity(city);
    const turn = resolveListingTurn({
        definition,
        intent: normalized.intent,
        droppedTerms: normalized.droppedTerms,
        catalog,
        destinationId,
        userTexts: [...history.filter((m) => m.role === 'user').map((m) => m.content), message],
        carriedFeatureSlugs: currentFilters?.featureSlugs,
        carriedType: currentFilters?.experienceType
    });
    if (turn.droppedRentalType !== undefined) {
        apiLogger.warn(
            { vertical, locale, droppedRentalType: turn.droppedRentalType },
            'listing-search-chat: dropped a rental type the user did not ask for'
        );
    }
    if (turn.inferredFeatureSlugs.length > 0) {
        apiLogger.warn(
            { vertical, locale, inferredFeatureSlugs: turn.inferredFeatureSlugs },
            'listing-search-chat: dropped features the user did not ask for'
        );
    }
    if (turn.degradedTerms.length > 0 || turn.rejectedParams.length > 0) {
        apiLogger.warn(
            {
                vertical,
                locale,
                degradedTerms: turn.degradedTerms,
                unappliedTerms: turn.unappliedTerms,
                unappliedTermsOmitted: turn.unappliedTermsOmitted,
                rejectedParams: turn.rejectedParams
            },
            'listing-search-chat: terms with no matching filter degraded to free text'
        );
    }

    // 5. Reply + shared metering / persistence tail.
    const reply = buildListingReplyMessages({
        definition,
        locale,
        history,
        message,
        intent: turn.intent
    });
    const { stream: rawStream, meta: rawMeta } = await aiService.streamText({
        feature: 'search',
        system: reply.system,
        messages: reply.messages,
        locale
    });
    const { stream, meta } = finalizeSearchChatStream({
        rawStream,
        rawMeta,
        intentUsage: result.usage,
        userId: actor.id,
        locale,
        conversationId,
        userMessage: message,
        handlerStartMs
    });

    return {
        filters: {
            vertical,
            params: turn.params,
            ...(turn.broadenedParams === undefined
                ? {}
                : { broadenedParams: turn.broadenedParams }),
            intent: turn.intent,
            confidence: normalized.confidence,
            ...(turn.unappliedTerms.length === 0
                ? {}
                : { unappliedTerms: [...turn.unappliedTerms] }),
            ...(turn.unappliedTermsOmitted === 0
                ? {}
                : { unappliedTermsOmitted: turn.unappliedTermsOmitted })
        },
        stream,
        meta
    };
}

/**
 * One runner per registry entry, ready for the route's vertical dispatch. The
 * record type makes a new listing vertical a compile error until it has one.
 */
export const LISTING_SEARCH_CHAT_RUNNERS: Readonly<
    Record<AiListingSearchVertical, SearchChatRunner>
> = {
    venue: (input) =>
        runListingSearchChat({ ...input, definition: LISTING_SEARCH_VERTICALS.venue }),
    experience: (input) =>
        runListingSearchChat({ ...input, definition: LISTING_SEARCH_VERTICALS.experience })
};
