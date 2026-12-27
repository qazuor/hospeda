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

/** A typed coordinate as a number; `null` when empty or not (yet) a number. */
function toNumber(raw: string | undefined): number | null {
    if (raw === undefined || raw.trim() === '') return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) ? parsed : null;
}

/**
 * The text of one mapped input: what is being typed while it still means the
 * stored number (so «-32.» is not rewritten to «-32»), the stored number
 * otherwise.
 */
function mappedText({ draft, stored }: { readonly draft: string; readonly stored: unknown }) {
    const number = typeof stored === 'number' ? stored : null;
    if (toNumber(draft) === number) return draft;
    return number === null ? '' : String(number);
}

/**
 * Resolves the point of a coordinates field and how to change it.
 *
 * @param input.mapping - Set when the point lives in two number form values.
 * @param input.value - The field's own value (unmapped case).
 * @param input.onChange - The field's own change handler (unmapped case).
 * @param input.values - Live form values (mapped case).
 * @param input.setFieldValue - Form writer (mapped case). Writes `null` for an
 * empty input, so clearing removes the pin.
 * @returns `point` to render and `emit` to change it.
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
} {
    const [draft, setDraft] = React.useState<CoordinatesPoint>({ lat: '', long: '' });
    const latId = mapping?.lat;
    const longId = mapping?.long;

    const emit = React.useCallback(
        (next: CoordinatesPoint | null) => {
            if (!latId || !longId) {
                onChange?.(next);
                return;
            }
            const text = next ?? { lat: '', long: '' };
            setDraft(text);
            setFieldValue(latId, toNumber(text.lat));
            setFieldValue(longId, toNumber(text.long));
        },
        [latId, longId, onChange, setFieldValue]
    );

    const point =
        latId && longId
            ? {
                  lat: mappedText({ draft: draft.lat, stored: values[latId] }),
                  long: mappedText({ draft: draft.long, stored: values[longId] })
              }
            : value;

    return { point, emit };
}
