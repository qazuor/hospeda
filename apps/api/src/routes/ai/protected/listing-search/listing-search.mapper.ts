/**
 * Turns a validated listing slot bag into the vertical's list params
 * (HOS-3049).
 *
 * Two rules make the output safe whatever the model answered:
 *
 * 1. **Only real filters.** Catalog slugs resolve against the vertical's
 *    catalog rows, the city against the destinations table, and every emitted
 *    param is validated against the vertical's real public list schema field.
 *    Anything that fails is dropped from the params.
 * 2. **Unknown terms degrade, never error.** A term that maps to no filter (an
 *    invented slug, an unresolvable city, an invalid enum value) becomes the
 *    free-text `q` when the turn has none, so the user's word still searches.
 *
 * @module apps/api/routes/ai/protected/listing-search/listing-search.mapper
 */

import type { AiListingSearchIntent } from '@repo/schemas';
import { type ListingCatalog, resolveCatalogSlugs } from './listing-search.catalog.js';
import type {
    ListingSearchParams,
    ListingSearchVerticalDefinition
} from './listing-search.types.js';

/** Longest free-text query the list endpoints accept from this pipeline. */
const MAX_Q_LENGTH = 100;

/** Input of {@link resolveListingTurn}. */
export interface ResolveListingTurnInput {
    readonly definition: ListingSearchVerticalDefinition;
    /** Slot bag after per-slot validation. */
    readonly intent: AiListingSearchIntent;
    /** Text values the validation dropped (degrade candidates). */
    readonly droppedTerms: readonly string[];
    /** The vertical's catalog rows. */
    readonly catalog: ListingCatalog;
    /** Destination the `city` slot resolved to, when it resolved. */
    readonly destinationId: string | undefined;
}

/** Output of {@link resolveListingTurn}. */
export interface ResolveListingTurnOutput {
    /** The slot bag that was actually applied (echoed back to the client). */
    readonly intent: AiListingSearchIntent;
    /** URL-ready params, every one valid for the vertical's list schema. */
    readonly params: ListingSearchParams;
    /** Terms that matched no filter, in the order they were found. */
    readonly degradedTerms: readonly string[];
    /** Degraded terms left out of `q` by the length policy ({@link foldIntoQuery}). */
    readonly omittedTerms: readonly string[];
    /** Param keys the vertical's list schema rejected (dropped). */
    readonly rejectedParams: readonly string[];
}

/** `sin_tacc` → `sin tacc`: a slug read back as the words it was built from. */
function slugToWords(slug: string): string {
    return slug.replace(/[_-]+/g, ' ').trim();
}

/**
 * Folds every term that matched no filter into the free-text query.
 *
 * Policy (HOS-3049 ronda 2):
 * - the model's own `q` goes first and is never cut;
 * - each degraded term is appended in the order it was found, separated by one
 *   space, whitespace collapsed;
 * - a term already contained in the query (case-insensitive) is skipped;
 * - a term that would push the query past {@link MAX_Q_LENGTH} is left out
 *   WHOLE (never cut mid-word) and reported in `omitted`; later, shorter terms
 *   may still fit;
 * - only when the query would otherwise be empty is a single over-long term
 *   cut to {@link MAX_Q_LENGTH}, so an unmappable request never searches nothing.
 *
 * @param input.q - The model's `q`, if any.
 * @param input.terms - Degraded terms, in order.
 * @returns The effective query (`undefined` when there is nothing to search)
 *   and the terms the length policy left out.
 */
export function foldIntoQuery(input: {
    readonly q: string | undefined;
    readonly terms: readonly string[];
}): { readonly q: string | undefined; readonly omitted: readonly string[] } {
    let query = (input.q ?? '').replace(/\s+/g, ' ').trim();
    const omitted: string[] = [];
    for (const raw of input.terms) {
        const term = raw.replace(/\s+/g, ' ').trim();
        if (term === '' || query.toLowerCase().includes(term.toLowerCase())) continue;
        if (query === '') {
            query = term.slice(0, MAX_Q_LENGTH);
            continue;
        }
        const next = `${query} ${term}`;
        if (next.length <= MAX_Q_LENGTH) query = next;
        else omitted.push(term);
    }
    return { q: query === '' ? undefined : query, omitted };
}

/**
 * Keeps only the params whose value the vertical's list schema accepts.
 *
 * @param input.params - Candidate params.
 * @param input.definition - The vertical's registry entry.
 * @returns The accepted params and the rejected keys.
 */
export function validateListingParams(input: {
    readonly params: ListingSearchParams;
    readonly definition: ListingSearchVerticalDefinition;
}): { readonly params: ListingSearchParams; readonly rejected: readonly string[] } {
    const shape = input.definition.paramsSchema.shape;
    const params: ListingSearchParams = {};
    const rejected: string[] = [];
    for (const [key, value] of Object.entries(input.params)) {
        const field = shape[key];
        if (field?.safeParse(value).success) {
            params[key] = value;
        } else {
            rejected.push(key);
        }
    }
    return { params, rejected };
}

/**
 * Resolves the slot bag of one turn into the applied intent and the params.
 *
 * @param input - See {@link ResolveListingTurnInput}.
 * @returns See {@link ResolveListingTurnOutput}.
 */
export function resolveListingTurn(input: ResolveListingTurnInput): ResolveListingTurnOutput {
    const { definition, catalog, destinationId } = input;
    const amenities = resolveCatalogSlugs({
        slugs: input.intent.amenitySlugs,
        rows: catalog.amenities
    });
    const features = resolveCatalogSlugs({
        slugs: input.intent.featureSlugs,
        rows: catalog.features
    });

    const degradedTerms: string[] = [
        ...input.droppedTerms,
        ...amenities.unresolved.map(slugToWords),
        ...features.unresolved.map(slugToWords)
    ];

    const {
        amenitySlugs: _amenitySlugs,
        featureSlugs: _featureSlugs,
        city,
        ...rest
    } = input.intent;
    const intent: { -readonly [K in keyof AiListingSearchIntent]: AiListingSearchIntent[K] } = {
        ...rest
    };
    if (amenities.resolved.length > 0) intent.amenitySlugs = [...amenities.resolved];
    if (features.resolved.length > 0) intent.featureSlugs = [...features.resolved];
    if (city !== undefined) {
        if (destinationId === undefined) degradedTerms.push(city);
        else intent.city = city;
    }

    const folded = foldIntoQuery({ q: intent.q, terms: degradedTerms });
    if (folded.q === undefined) delete intent.q;
    else intent.q = folded.q;

    const { params, rejected } = validateListingParams({
        definition,
        params: definition.mapToParams({
            intent,
            destinationId,
            amenityIds: amenities.ids,
            featureIds: features.ids
        })
    });

    return {
        intent,
        params,
        degradedTerms,
        omittedTerms: folded.omitted,
        rejectedParams: rejected
    };
}
