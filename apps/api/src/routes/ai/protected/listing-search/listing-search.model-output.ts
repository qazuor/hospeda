/**
 * Model-facing output schema and normalizer of the listing AI search (HOS-3049).
 *
 * Same contract as the accommodation search (`search-chat.model-output.ts`,
 * HOS-2294): the schema sent to `generateObject` has every field required and
 * nullable (the only shape OpenAI strict structured outputs accept), and the
 * answer is validated afterwards slot by slot against the canonical
 * {@link AiListingSearchIntentSchema}. One bad slot is dropped; the rest of
 * the search survives. A dropped TEXT value is returned in `droppedTerms` so
 * the pipeline can degrade it to a free-text query instead of losing it.
 *
 * @module apps/api/routes/ai/protected/listing-search/listing-search.model-output
 */

import {
    type AiListingSearchIntent,
    type AiListingSearchIntentKey,
    AiListingSearchIntentSchema
} from '@repo/schemas';
import { z } from 'zod';

const SHAPE = AiListingSearchIntentSchema.shape;

/**
 * Loose provider-side type of every slot. Enums are kept (strict mode
 * constrains decoding to them); ranges, integers and lengths are enforced by
 * the canonical schema afterwards.
 */
const LISTING_MODEL_FIELDS: Readonly<Record<AiListingSearchIntentKey, z.ZodType>> = {
    city: z.string(),
    q: z.string(),
    amenitySlugs: z.array(z.string()),
    featureSlugs: z.array(z.string()),
    minRating: z.number(),
    venueType: SHAPE.venueType.unwrap(),
    businessLine: SHAPE.businessLine.unwrap(),
    priceRange: SHAPE.priceRange.unwrap(),
    experienceType: SHAPE.experienceType.unwrap(),
    minPrice: z.number(),
    maxPrice: z.number()
};

/**
 * Builds the schema SENT to the model for one vertical: only that vertical's
 * slots, each required and nullable, plus a nullable `confidence`.
 *
 * @param input.slotKeys - The vertical's slots.
 * @returns `{ schema }` ready for `generateObject`.
 */
export function buildListingModelOutputSchema(input: {
    readonly slotKeys: readonly AiListingSearchIntentKey[];
}): { readonly schema: z.ZodObject<z.ZodRawShape> } {
    const entities = Object.fromEntries(
        input.slotKeys.map((key) => [key, LISTING_MODEL_FIELDS[key].nullable()])
    );
    return {
        schema: z.object({
            confidence: z.number().nullable(),
            entities: z.object(entities)
        })
    };
}

/** Result of {@link normalizeListingModelOutput}. */
export interface NormalizedListingModelOutput {
    /** Self-assessed confidence clamped to [0, 1]; `0` when missing. */
    readonly confidence: number;
    /** Slots that passed the canonical schema and belong to the vertical. */
    readonly intent: AiListingSearchIntent;
    /** Slot names that were dropped (invalid value, or not a slot of the vertical). */
    readonly droppedFields: readonly string[];
    /** Text values of dropped slots, kept so they can degrade into `q`. */
    readonly droppedTerms: readonly string[];
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Validates a slot bag slot by slot, keeping only the vertical's slots.
 *
 * Used both for the model answer and for the `listingFilters` the client
 * echoes back, so a stale or foreign slot never re-enters the conversation.
 *
 * @param input.value - Raw slot bag (`null` slots are treated as absent).
 * @param input.slotKeys - The vertical's slots.
 * @returns The valid intent plus what was dropped.
 */
export function sanitizeListingIntent(input: {
    readonly value: unknown;
    readonly slotKeys: readonly AiListingSearchIntentKey[];
}): Omit<NormalizedListingModelOutput, 'confidence'> {
    const raw = isRecord(input.value) ? input.value : {};
    const allowed = new Set<string>(input.slotKeys);
    const shape: Readonly<Record<string, z.ZodType>> = SHAPE;
    const kept: Record<string, unknown> = {};
    const droppedFields: string[] = [];
    const droppedTerms: string[] = [];

    for (const [key, slot] of Object.entries(raw)) {
        if (slot === null || slot === undefined) continue;
        const field = allowed.has(key) ? shape[key] : undefined;
        const parsed = field?.safeParse(slot);
        if (parsed?.success) {
            kept[key] = parsed.data;
            continue;
        }
        droppedFields.push(key);
        if (typeof slot === 'string' && slot.trim() !== '') droppedTerms.push(slot.trim());
    }

    return {
        intent: AiListingSearchIntentSchema.parse(kept),
        droppedFields,
        droppedTerms
    };
}

/**
 * Turns the strict model answer back into the vertical's slot bag.
 *
 * @param input.value - The raw object returned by `generateObject`.
 * @param input.slotKeys - The vertical's slots.
 * @returns `{ confidence, intent, droppedFields, droppedTerms }`.
 */
export function normalizeListingModelOutput(input: {
    readonly value: unknown;
    readonly slotKeys: readonly AiListingSearchIntentKey[];
}): NormalizedListingModelOutput {
    const root = isRecord(input.value) ? input.value : {};
    const rawConfidence = root.confidence;
    const confidence =
        typeof rawConfidence === 'number' && Number.isFinite(rawConfidence)
            ? Math.min(1, Math.max(0, rawConfidence))
            : 0;
    return {
        confidence,
        ...sanitizeListingIntent({ value: root.entities, slotKeys: input.slotKeys })
    };
}
