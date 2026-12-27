/**
 * Turns a validated listing slot bag into the vertical's list params
 * (HOS-3049).
 *
 * Three rules make the output safe whatever the model answered:
 *
 * 1. **Only real filters.** Catalog slugs resolve against the vertical's
 *    catalog rows, the city against the destinations table, and every emitted
 *    param is validated against the vertical's real public list schema field.
 *    Anything that fails is dropped from the params.
 * 2. **Unknown terms degrade, never error.** A term that maps to no filter (an
 *    invented slug, an unresolvable city, an invalid enum value) becomes the
 *    free-text `q` when the turn has none, so the user's word still searches.
 * 3. **No inferred features** (HOS-3256). A feature the user did not name, or
 *    that only repeats the applied type, is discarded: it neither filters nor
 *    degrades into `q`.
 *
 * @module apps/api/routes/ai/protected/listing-search/listing-search.mapper
 */

import { AI_LISTING_SEARCH_MAX_UNAPPLIED_TERMS, type AiListingSearchIntent } from '@repo/schemas';
import { type ListingCatalog, resolveCatalogSlugs } from './listing-search.catalog.js';
import { splitNamedFeatureSlugs } from './listing-search.named-features.js';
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
    /** What the user wrote: the new message and the prior user messages. */
    readonly userTexts: readonly string[];
    /** Features already applied in earlier turns of the conversation. */
    readonly carriedFeatureSlugs?: readonly string[];
}

/** Output of {@link resolveListingTurn}. */
export interface ResolveListingTurnOutput {
    /** The slot bag that was actually applied (echoed back to the client). */
    readonly intent: AiListingSearchIntent;
    /** URL-ready params, every one valid for the vertical's list schema. */
    readonly params: ListingSearchParams;
    /** Feature slugs inferred or repeating the type; discarded (HOS-3256). */
    readonly inferredFeatureSlugs: readonly string[];
    /** Terms that matched no filter, in the order they were found. */
    readonly degradedTerms: readonly string[];
    /**
     * Degraded terms that did not become `q` either ({@link pickQuery}): the
     * client tells the user they could not be applied.
     */
    readonly unappliedTerms: readonly string[];
    /** Unapplied terms beyond the listed cap (0 when none). */
    readonly unappliedTermsOmitted: number;
    /** Param keys the vertical's list schema rejected (dropped). */
    readonly rejectedParams: readonly string[];
}

/** `sin_tacc` → `sin tacc`: a slug read back as the words it was built from. */
function slugToWords(slug: string): string {
    return slug.replace(/[_-]+/g, ' ').trim();
}

/**
 * Picks the single free-text query of a turn and lists what is left over.
 *
 * The public list endpoints match `q` as ONE contiguous substring
 * (`safeIlike`), so joining several terms would search for a phrase no listing
 * contains. Policy (HOS-3049 ronda 3, owner decision):
 * - the model's own `q` wins when present;
 * - otherwise the first non-empty degraded term becomes `q` (cut to
 *   {@link MAX_Q_LENGTH}, whitespace collapsed);
 * - every other degraded term is returned as unapplied, deduplicated
 *   case-insensitively and never equal to the chosen `q`;
 * - only the first {@link AI_LISTING_SEARCH_MAX_UNAPPLIED_TERMS} unapplied
 *   terms are listed (the SSE schema's cap, ronda 4); `omitted` counts the
 *   rest, so nothing is lost silently.
 *
 * @param input.q - The model's `q`, if any.
 * @param input.terms - Degraded terms, in the order they were found.
 * @returns The effective single-term `q` (`undefined` when there is none) and
 *   the listed unapplied terms and how many more were left out.
 */
export function pickQuery(input: {
    readonly q: string | undefined;
    readonly terms: readonly string[];
}): {
    readonly q: string | undefined;
    readonly unapplied: readonly string[];
    readonly omitted: number;
} {
    const clean = (value: string): string => value.replace(/\s+/g, ' ').trim();
    const candidates = input.terms.map(clean).filter((term) => term !== '');
    const own = input.q === undefined ? '' : clean(input.q);
    const q = own === '' ? candidates[0]?.slice(0, MAX_Q_LENGTH) : own;
    const seen = new Set<string>(q === undefined ? [] : [q.toLowerCase()]);
    const unapplied: string[] = [];
    for (const term of own === '' ? candidates.slice(1) : candidates) {
        const key = term.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        unapplied.push(term.slice(0, MAX_Q_LENGTH));
    }
    const listed = unapplied.slice(0, AI_LISTING_SEARCH_MAX_UNAPPLIED_TERMS);
    return { q, unapplied: listed, omitted: unapplied.length - listed.length };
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
    const namedFeatures = splitNamedFeatureSlugs({
        slugs: input.intent.featureSlugs ?? [],
        userTexts: input.userTexts,
        carriedSlugs: input.carriedFeatureSlugs,
        appliedType: input.intent.venueType ?? input.intent.experienceType
    });
    const features = resolveCatalogSlugs({
        slugs: namedFeatures.named,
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

    const picked = pickQuery({ q: intent.q, terms: degradedTerms });
    if (picked.q === undefined) delete intent.q;
    else intent.q = picked.q;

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
        inferredFeatureSlugs: namedFeatures.inferred,
        degradedTerms,
        unappliedTerms: picked.unapplied,
        unappliedTermsOmitted: picked.omitted,
        rejectedParams: rejected
    };
}
