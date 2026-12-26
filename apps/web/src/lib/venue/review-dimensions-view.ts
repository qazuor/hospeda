/**
 * @file review-dimensions-view.ts
 * @description Pure projections for venue and experience review dimensions
 * (HOS-3255). Labels and order come from `REVIEW_RULES[vertical]`; which ids
 * apply to a listing is resolved by the API (`reviewDimensions`), so nothing
 * here reads business lines (G-FAC-03) or compares an id to a literal
 * (G-FAC-05).
 */

import {
    type ListingVertical,
    REVIEW_RULES,
    type ReviewDimensionId,
    type ReviewRules
} from '@repo/schemas';

/** Votes collected by the review form, keyed by dimension id (1–5). */
export type ReviewDimensionVotes = Readonly<Record<string, number>>;

/** One dimension's public aggregate. A missing key means zero votes. */
export interface PublicDimensionRating {
    readonly average: number;
    readonly count: number;
}
/** Public per-dimension aggregates keyed by dimension id. */
export type PublicDimensionRatings = Readonly<Record<string, PublicDimensionRating>>;

/** A dimension the review form may offer, as declared by the catalog. */
export interface OfferedReviewDimension {
    readonly id: ReviewDimensionId<ListingVertical>;
    readonly labelKey: string;
}
/** A dimension with at least one vote, ready to render. */
export interface ResolvedDimensionAverage extends OfferedReviewDimension {
    readonly average: number;
    readonly count: number;
}
/** Reads the vertical's rules without assuming every vertical declares any. */
function reviewRulesFor(vertical: ListingVertical): ReviewRules | undefined {
    return (REVIEW_RULES as Partial<Record<ListingVertical, ReviewRules>>)[vertical];
}

/**
 * The dimensions the form asks for, in the order the API published them.
 *
 * With no list (a payload cached before HOS-3255, a failed derivation) nothing
 * is offered and the page renders no star form.
 *
 * @param args.vertical - The listing vertical.
 * @param args.dimensionIds - The public `reviewDimensions` list.
 * @returns The catalog entries of those ids; unknown ids are dropped.
 */
export function resolveOfferedReviewDimensions({
    vertical,
    dimensionIds
}: {
    readonly vertical: ListingVertical;
    readonly dimensionIds?: readonly string[];
}): readonly OfferedReviewDimension[] {
    const rules = reviewRulesFor(vertical);
    if (!rules || !dimensionIds) return [];
    return dimensionIds.flatMap((id) => {
        const dimension = rules.dimensions.find((candidate) => String(candidate.id) === id);
        return dimension ? [{ id: dimension.id, labelKey: dimension.labelKey }] : [];
    });
}

/**
 * Dimensions with at least one vote, in catalog order. A dimension the venue no
 * longer offers keeps showing while reviews rated it (HOS-3255 D-7).
 *
 * @param args.vertical - The listing vertical.
 * @param args.rating - The public aggregate, of unknown shape.
 * @returns The voted dimensions in catalog order.
 */
export function resolveDimensionAverages({
    vertical,
    rating
}: {
    readonly vertical: ListingVertical;
    readonly rating?: unknown;
}): readonly ResolvedDimensionAverage[] {
    const rules = reviewRulesFor(vertical);
    if (!rules) return [];
    const parsed = parsePublicDimensionRatings(rating);
    if (!parsed) return [];
    const resolved: ResolvedDimensionAverage[] = [];
    for (const dimension of rules.dimensions) {
        const entry = parsed[dimension.id];
        if (!entry || entry.count < 1) continue;
        resolved.push({
            id: dimension.id,
            labelKey: dimension.labelKey,
            average: entry.average,
            count: entry.count
        });
    }
    return resolved;
}

/**
 * Builds the `rating` object of the review POST, or `undefined` while any
 * offered dimension is still unrated.
 *
 * @param args.dimensions - The offered dimensions.
 * @param args.votes - Votes keyed by dimension id.
 * @returns One integer per offered dimension, or `undefined` when incomplete.
 */
export function buildReviewRatingPayload({
    dimensions,
    votes
}: {
    readonly dimensions: readonly OfferedReviewDimension[];
    readonly votes: ReviewDimensionVotes;
}): Readonly<Record<string, number>> | undefined {
    if (dimensions.length === 0) return undefined;
    const rating: Record<string, number> = {};
    for (const { id } of dimensions) {
        const value = votes[id as string];
        if (value === undefined || !Number.isInteger(value) || value < 1 || value > 5) {
            return undefined;
        }
        rating[id as string] = value;
    }
    return rating;
}

/**
 * Defensively parses the public `reviewDimensions` list.
 *
 * @param raw - Raw payload value, of unknown shape.
 * @returns The string ids, or `undefined` when there are none.
 */
export function parseReviewDimensionIds(raw: unknown): readonly string[] | undefined {
    if (!Array.isArray(raw)) return undefined;
    const ids = raw.filter((id): id is string => typeof id === 'string');
    return ids.length > 0 ? ids : undefined;
}

/**
 * Defensively parses `rating`, keeping only finite averages and valid counts.
 *
 * @param raw - Raw payload value, of unknown shape.
 * @returns The valid entries, or `undefined` when none survive.
 */
export function parsePublicDimensionRatings(raw: unknown): PublicDimensionRatings | undefined {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
    const parsed: Record<string, PublicDimensionRating> = {};
    for (const [dimensionId, value] of Object.entries(raw)) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
        const { average, count } = value as Record<string, unknown>;
        if (typeof average !== 'number' || !Number.isFinite(average)) continue;
        if (typeof count !== 'number' || !Number.isInteger(count) || count < 0) continue;
        parsed[dimensionId] = { average, count };
    }
    return Object.keys(parsed).length > 0 ? parsed : undefined;
}
