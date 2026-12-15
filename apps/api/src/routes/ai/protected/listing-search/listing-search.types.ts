/**
 * Contract of one entry of the listing AI-search registry (HOS-3049).
 *
 * The venue and experience conversational searches run the SAME pipeline
 * (`listing-search-chat.handler.ts`). Everything that differs between them is
 * declared here, once per vertical, so shared code never branches on the
 * vertical name.
 *
 * @module apps/api/routes/ai/protected/listing-search/listing-search.types
 */

import type {
    AiListingSearchIntent,
    AiListingSearchIntentKey,
    AiListingSearchVertical
} from '@repo/schemas';
import type { z } from 'zod';

/** A URL-ready query value of the vertical's public list endpoint. */
export type ListingSearchParamValue = string | number | boolean | string[];

/** URL-ready query params of the vertical's public list endpoint. */
export type ListingSearchParams = Record<string, ListingSearchParamValue>;

/** Input of {@link ListingSearchVerticalDefinition.mapToParams} (RO-RO). */
export interface ListingSearchMapInput {
    /** The validated, catalog-resolved slot bag of this turn. */
    readonly intent: AiListingSearchIntent;
    /** Destination UUID the `city` slot resolved to, when it resolved. */
    readonly destinationId: string | undefined;
    /** Amenity UUIDs the `amenitySlugs` slot resolved to. */
    readonly amenityIds: readonly string[];
    /** Feature UUIDs the `featureSlugs` slot resolved to. */
    readonly featureIds: readonly string[];
}

/** One vertical of the listing AI search. */
export interface ListingSearchVerticalDefinition {
    /** The vertical this entry serves; also the catalog scope (`applicable_verticals`). */
    readonly vertical: AiListingSearchVertical;
    /**
     * The slots of {@link AiListingSearchIntent} the model may fill for this
     * vertical. The model-facing schema is built from exactly these keys, so a
     * slot that is not listed cannot be emitted at all.
     */
    readonly slotKeys: readonly AiListingSearchIntentKey[];
    /** What the vertical lists, in English, for the prompts ("places to eat and go out"). */
    readonly subject: string;
    /**
     * Vertical-specific prompt fragment: how to fill each vertical-only slot,
     * plus the synonym glossary for its enums.
     *
     * @returns The fragment as one multi-line string.
     */
    readonly buildPromptFragment: () => string;
    /**
     * Maps the resolved slot bag onto the vertical's public list query params.
     *
     * @param input - See {@link ListingSearchMapInput}.
     * @returns URL-ready params (validated afterwards against `paramsSchema`).
     */
    readonly mapToParams: (input: ListingSearchMapInput) => ListingSearchParams;
    /**
     * The vertical's real public list filter schema (`VenueSearchHttpSchema` /
     * `ExperienceSearchHttpSchema`). Every emitted param is validated against
     * its field, so the pipeline can only emit filters that exist.
     */
    readonly paramsSchema: z.ZodObject<Readonly<Record<string, z.ZodType>>>;
}
