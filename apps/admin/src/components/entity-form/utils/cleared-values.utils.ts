/**
 * Form values as the update validation must see them: with the cleared fields in
 * the shape the save sends.
 */

import type { SectionConfig } from '../types/section-config.types';
import { normalizeClimateBlock } from './climate-payload.utils';
import { nullifyClearedContactBlocks } from './social-networks-payload.utils';
import { unflattenValues } from './unflatten-values.utils';

const isObject = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Returns `source` with the empty text at `path` replaced by `null`, copying what it writes. */
const nullifyEmptyAt = (
    source: Record<string, unknown>,
    path: readonly string[]
): Record<string, unknown> => {
    const [key, ...rest] = path;
    if (key === undefined) return source;
    const current = source[key];
    if (rest.length > 0) {
        return isObject(current) ? { ...source, [key]: nullifyEmptyAt(current, rest) } : source;
    }
    return current === '' ? { ...source, [key]: null } : source;
};

/**
 * Nests the form values and turns the cleared fields into `null`: every entry of
 * the contact blocks and every field with `sendNullWhenCleared`. The climate block loses its
 * erased values (HOS-4607).
 *
 * Without this the edit form refused the empty text (`''` is not a URL) and the
 * save that was going to send `null` never left the browser (HOS-3874).
 *
 * @param params - The live form values and the sections on screen.
 * @returns A nested copy; the input is never mutated.
 */
export function nullifyClearedValues({
    values,
    sections
}: {
    readonly values: Record<string, unknown>;
    readonly sections: readonly SectionConfig[];
}): Record<string, unknown> {
    let nested = normalizeClimateBlock({
        payload: nullifyClearedContactBlocks({ payload: unflattenValues(values) })
    });
    for (const field of sections.flatMap((section) => section.fields)) {
        if (field.sendNullWhenCleared) nested = nullifyEmptyAt(nested, field.id.split('.'));
    }
    return nested;
}
