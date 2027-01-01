/**
 * @file climate-payload.utils.ts
 * @description Save-payload normalisation of a destination's `climate` JSONB block (HOS-4607).
 */

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isBlank = (value: unknown): boolean =>
    value === undefined || value === null || (typeof value === 'string' && value.trim() === '');

/** Drops the entries without a value, and the objects that end up without entries. */
function omitBlanks(source: Record<string, unknown>): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(source)) {
        if (isObject(value)) {
            const nested = omitBlanks(value);
            if (Object.keys(nested).length > 0) result[key] = nested;
        } else if (!isBlank(value)) {
            result[key] = value;
        }
    }
    return result;
}

/**
 * Gives the `climate` block the shape the API stores.
 *
 * The form has one input per value, so an erased one leaves an empty text inside the block, and
 * choosing only the best season leaves it without `seasons`. The column is replaced whole: a value
 * that is dropped here is erased from the stored climate.
 *
 * - Without any value, the block is `null`: the destination has no climate.
 * - With some value, the erased ones are dropped and `seasons` is always there. What is still
 *   missing (the best season, one of the two temperatures) is for the schema to say.
 * - The note keeps its three languages, because its schema asks for them.
 *
 * @param params - `{ payload }`, the nested form values or save payload (RO-RO).
 * @returns A new payload; the input is never mutated. A payload without a climate object comes
 * back as it was.
 */
export function normalizeClimateBlock({
    payload
}: {
    readonly payload: Readonly<Record<string, unknown>>;
}): Record<string, unknown> {
    const { climate } = payload;
    if (!isObject(climate)) return { ...payload };
    const filled = omitBlanks(climate);
    if (Object.keys(filled).length === 0) return { ...payload, climate: null };
    return {
        ...payload,
        climate: {
            ...filled,
            seasons: filled.seasons ?? {},
            ...(filled.note === undefined ? {} : { note: climate.note })
        }
    };
}
