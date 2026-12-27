/**
 * @file use-coordinates-value.ts
 * @description Where a COORDINATES field reads and writes its point: its own
 * `{ lat, long }` value, or two flat number form values (`valueMapping`,
 * HOS-806).
 */

import * as React from 'react';

/** The `{ lat, long }` strings the field renders. */
export interface CoordinatesPoint {
    readonly lat: string;
    readonly long: string;
}

/** Form value ids holding the point as numbers. */
export interface CoordinatesValueMapping {
    readonly lat: string;
    readonly long: string;
}

/**
 * Reads a typed coordinate, with a dot or a comma as the decimal separator.
 *
 * @returns The number, `null` for an empty input, or `undefined` when the text
 * is not a number.
 */
export function parseCoordinateText(raw: string): number | null | undefined {
    const text = raw.trim().replace(',', '.');
    if (text === '') return null;
    const parsed = Number(text);
    return Number.isFinite(parsed) ? parsed : undefined;
}

/** What was typed in one mapped input, and the stored value it was typed over. */
interface AxisDraft {
    readonly text: string;
    readonly over: unknown;
}

/**
 * The text of one mapped input: what is being typed while it still means the
 * stored number (so «-32.» is not rewritten to «-32») or is not a number yet
 * and nothing else changed the pin; the stored number otherwise.
 */
function mappedText({ draft, stored }: { readonly draft?: AxisDraft; readonly stored: unknown }) {
    const number = typeof stored === 'number' ? stored : null;
    if (draft) {
        const parsed = parseCoordinateText(draft.text);
        if (parsed === number || (parsed === undefined && Object.is(draft.over, stored))) {
            return draft.text;
        }
    }
    return number === null ? '' : String(number);
}

/**
 * Resolves the point of a coordinates field and how to change it.
 *
 * @param input.mapping - Set when the point lives in two number form values.
 * @param input.value - The field's own value (unmapped case).
 * @param input.onChange - The field's own change handler (unmapped case).
 * @param input.values - Live form values (mapped case).
 * @param input.setFieldValue - Form writer (mapped case). Writes `null` only for
 * an empty input, so clearing removes the pin; text that is not a number writes
 * nothing.
 * @returns `point` to render, `emit` to change it and `invalid` when a mapped
 * input holds text that is not a number.
 */
export function useCoordinatesValue({
    mapping,
    value,
    onChange,
    values,
    setFieldValue
}: {
    readonly mapping?: CoordinatesValueMapping;
    readonly value?: CoordinatesPoint;
    readonly onChange?: (value: CoordinatesPoint | null) => void;
    readonly values: Readonly<Record<string, unknown>>;
    readonly setFieldValue: (fieldId: string, value: unknown) => void;
}): {
    readonly point: CoordinatesPoint | undefined;
    readonly emit: (next: CoordinatesPoint | null) => void;
    readonly invalid: boolean;
} {
    const [draft, setDraft] = React.useState<{
        readonly lat?: AxisDraft;
        readonly long?: AxisDraft;
    }>({});
    const latId = mapping?.lat;
    const longId = mapping?.long;

    const emit = React.useCallback(
        (next: CoordinatesPoint | null) => {
            if (!latId || !longId) {
                onChange?.(next);
                return;
            }
            const text = next ?? { lat: '', long: '' };
            setDraft({
                lat: { text: text.lat, over: values[latId] },
                long: { text: text.long, over: values[longId] }
            });
            const lat = parseCoordinateText(text.lat);
            const long = parseCoordinateText(text.long);
            if (lat !== undefined) setFieldValue(latId, lat);
            if (long !== undefined) setFieldValue(longId, long);
        },
        [latId, longId, onChange, setFieldValue, values]
    );

    const point =
        latId && longId
            ? {
                  lat: mappedText({ draft: draft.lat, stored: values[latId] }),
                  long: mappedText({ draft: draft.long, stored: values[longId] })
              }
            : value;

    const invalid = Boolean(
        latId &&
            point &&
            (parseCoordinateText(point.lat) === undefined ||
                parseCoordinateText(point.long) === undefined)
    );

    return { point, emit, invalid };
}
