import { z } from 'zod';
import type { ListingVertical } from './listing-catalog.base-types.js';

/** Listing-section availability states of the public section read. */
export type ListingSectionState = 'absent' | 'locked' | 'available';

/** Reasons the service answers when a breakdown does not match its listing. */
export const REVIEW_DIMENSION_REASONS = {
    REQUIRED: 'DIMENSION_REQUIRED',
    NOT_APPLICABLE: 'DIMENSION_NOT_APPLICABLE'
} as const;

/** Review-dimension ids derived from the vertical's declared rules. */
export type ReviewDimensionId<V extends ListingVertical> =
    V extends keyof typeof REVIEW_RULES_CONTENT
        ? (typeof REVIEW_RULES_CONTENT)[V] extends { readonly dimensions: readonly (infer D)[] }
            ? D extends { readonly id: infer I }
                ? I
                : never
            : never
        : never;

/** One review dimension a vertical lets reviewers score (DEC-FAC-065). */
export interface ReviewDimensionDefinition<V extends ListingVertical = ListingVertical> {
    /** Dimension id, unique within the vertical. */
    readonly id: ReviewDimensionId<V>;
    /** i18n key of the visible label (must exist in es/en/pt, G-FAC-02 rule 12). */
    readonly labelKey: string;
    /**
     * Business lines the dimension applies to (HOS-3255): it applies when the
     * listing has at least one of them. No list means it always applies.
     */
    readonly businessLines?: readonly string[];
}

/**
 * Review rules of a vertical whose reviews the shared listing base recalculates
 * (today venue and experience, DEC-FAC-073).
 */
export interface ReviewRules<V extends ListingVertical = ListingVertical> {
    /** Owning vertical. */
    readonly vertical: V;
    /** Dimensions offered to reviewers, in display order. */
    readonly dimensions: readonly ReviewDimensionDefinition<V>[];
}

/** Review dimensions declared by listing vertical, in display order (HOS-3255 D-2, D-4). */
const REVIEW_RULES_CONTENT = {
    venue: {
        vertical: 'venue',
        dimensions: [
            { id: 'food', labelKey: 'review.dimensions.food', businessLines: ['food'] },
            { id: 'drinks', labelKey: 'review.dimensions.drinks', businessLines: ['nightlife'] },
            { id: 'music', labelKey: 'review.dimensions.music', businessLines: ['nightlife'] },
            { id: 'service', labelKey: 'review.dimensions.service' },
            { id: 'ambiance', labelKey: 'review.dimensions.ambiance' },
            { id: 'value', labelKey: 'review.dimensions.value' }
        ]
    },
    experience: {
        vertical: 'experience',
        dimensions: [
            { id: 'guide', labelKey: 'review.dimensions.guide' },
            { id: 'organization', labelKey: 'review.dimensions.organization' },
            { id: 'safety', labelKey: 'review.dimensions.safety' },
            { id: 'value', labelKey: 'review.dimensions.value' }
        ]
    }
} as const;

/** Review rules by vertical; accommodation declares none (it has its own review pipeline). */
export const REVIEW_RULES = REVIEW_RULES_CONTENT satisfies Partial<{
    [V in ListingVertical]: ReviewRules<V>;
}>;

/** A review's dimension breakdown, keyed by dimension id. */
export type ReviewDimensionRating<V extends ListingVertical> = Partial<
    Record<ReviewDimensionId<V>, number>
>;

/** Reads a vertical's rules without assuming every vertical declares any. */
function reviewRulesFor<V extends ListingVertical>(vertical: V): ReviewRules<V> | undefined {
    return (REVIEW_RULES as unknown as Partial<Record<ListingVertical, ReviewRules<V>>>)[vertical];
}

/**
 * The dimensions a listing's reviewers must score, in catalog order. This is the
 * only place business lines decide dimensions: server validation and the public
 * projection both call it.
 *
 * @param args.vertical - The listing vertical.
 * @param args.businessLines - The listing's resolved business lines.
 * @returns The applicable dimensions (empty for a vertical without reviews rules).
 */
export function resolveApplicableReviewDimensions<V extends ListingVertical>(args: {
    readonly vertical: V;
    readonly businessLines: readonly string[];
}): readonly ReviewDimensionDefinition<V>[] {
    const rules = reviewRulesFor(args.vertical);
    if (!rules) return [];
    const lines = new Set(args.businessLines);
    return rules.dimensions.filter(
        (dimension) =>
            dimension.businessLines === undefined ||
            dimension.businessLines.some((line) => lines.has(line))
    );
}

/**
 * Builds the rating-breakdown SHAPE schema of a vertical: a strict object of
 * integers 1-5. Which keys are required depends on the listing, so the service
 * checks completeness and applicability ({@link validateReviewDimensions}).
 *
 * @param args.vertical - The listing vertical.
 * @returns The Zod schema for that vertical's rating breakdown.
 */
export function reviewRatingSchemaFor<V extends ListingVertical>(args: { readonly vertical: V }) {
    const rules = reviewRulesFor(args.vertical);
    if (!rules) return z.object({}).strict();
    const shape = Object.fromEntries(
        rules.dimensions.map(({ id }) => [
            id,
            z
                .number({ error: 'zodError.review.dimension.type' })
                .int({ error: 'zodError.review.dimension.integer' })
                .min(1, { error: 'zodError.review.dimension.min' })
                .max(5, { error: 'zodError.review.dimension.max' })
                .optional()
        ])
    );
    return z
        .object(shape, {
            error: (issue) =>
                issue.code === 'unrecognized_keys'
                    ? 'zodError.review.dimension.unknown'
                    : 'zodError.review.dimension.type'
        })
        .strict() as z.ZodType<ReviewDimensionRating<V>>;
}

/**
 * Builds the schema of a listing's per-dimension aggregates
 * (`{ average, count }` per dimension, a missing key means zero votes).
 *
 * @param args.vertical - The listing vertical.
 * @returns The Zod schema of the listing `rating` column.
 */
export function reviewRatingAggregateSchemaFor<V extends ListingVertical>(args: {
    readonly vertical: V;
}) {
    const entry = z.object({ average: z.number(), count: z.number().int().nonnegative() });
    const shape = Object.fromEntries(
        (reviewRulesFor(args.vertical)?.dimensions ?? []).map(({ id }) => [id, entry])
    );
    return z.object(shape).partial() as z.ZodType<
        Partial<Record<ReviewDimensionId<V>, { average: number; count: number }>>
    >;
}

/** Outcome of {@link validateReviewDimensions}; `field` is `rating` or `rating.<id>`. */
export type ReviewDimensionValidationResult =
    | { readonly ok: true }
    | {
          readonly ok: false;
          readonly reason: 'INVALID_RATING' | 'DIMENSION_NOT_APPLICABLE' | 'DIMENSION_REQUIRED';
          readonly field: string;
      };

/**
 * Validates a review's rating breakdown against its listing: shape first, then
 * no dimension that does not apply, then every applicable dimension present.
 *
 * @param args.vertical - The listing vertical.
 * @param args.businessLines - The listing's resolved business lines.
 * @param args.rating - The unvalidated rating breakdown.
 * @returns `{ ok: true }` or the typed rejection.
 */
export function validateReviewDimensions<V extends ListingVertical>(args: {
    readonly vertical: V;
    readonly businessLines: readonly string[];
    readonly rating: unknown;
}): ReviewDimensionValidationResult {
    const parsed = reviewRatingSchemaFor({ vertical: args.vertical }).safeParse(args.rating);
    if (!parsed.success) return { ok: false, reason: 'INVALID_RATING', field: 'rating' };

    const applicable: readonly string[] = resolveApplicableReviewDimensions(args).map(
        ({ id }) => id as string
    );
    const rated = Object.keys(parsed.data as Record<string, unknown>).filter(
        (key) => (parsed.data as Record<string, unknown>)[key] !== undefined
    );
    const extra = rated.find((key) => !applicable.includes(key));
    if (extra !== undefined) {
        return { ok: false, reason: 'DIMENSION_NOT_APPLICABLE', field: `rating.${extra}` };
    }
    const missing = applicable.find((id) => !rated.includes(id));
    if (missing !== undefined) {
        return { ok: false, reason: 'DIMENSION_REQUIRED', field: `rating.${missing}` };
    }
    return { ok: true };
}
