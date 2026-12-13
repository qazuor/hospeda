/**
 * Readers of the jsonb columns a capture fact carries (HOS-2780 spec 7.3).
 *
 * `integration_fact.old` / `.new` are `to_jsonb(row)` restricted to the table's key
 * and watched columns, so every value arrives as JSON: timestamps as ISO strings
 * with an offset (`2026-12-04T15:02:11.123456+00:00`), jsonb columns as objects,
 * booleans and numbers as themselves. These helpers read one column defensively and
 * never throw: a missing or malformed value reads as `null`.
 */

/** One side (`old` or `new`) of a captured row. */
export type FactRow = Readonly<Record<string, unknown>> | null;

/**
 * Reads a text column, trimmed. Blank text reads as `null`, so an emptied field and
 * an absent one look the same on the wire.
 *
 * @param input - `{ row, column }`.
 * @returns The trimmed string, or null.
 */
export function factString(input: {
    readonly row: FactRow;
    readonly column: string;
}): string | null {
    const value = input.row?.[input.column];
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
}

/**
 * Reads a timestamp column.
 *
 * @param input - `{ row, column }`.
 * @returns The instant, or null when absent or unparseable.
 */
export function factDate(input: { readonly row: FactRow; readonly column: string }): Date | null {
    const value = input.row?.[input.column];
    if (typeof value !== 'string' && !(value instanceof Date)) return null;
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Reads a boolean column.
 *
 * @param input - `{ row, column }`.
 * @returns The boolean; anything else reads as false.
 */
export function factBoolean(input: { readonly row: FactRow; readonly column: string }): boolean {
    return input.row?.[input.column] === true;
}

/**
 * Reads a jsonb object column.
 *
 * @param input - `{ row, column }`.
 * @returns The object, or null when absent or not a JSON object.
 */
export function factRecord(input: {
    readonly row: FactRow;
    readonly column: string;
}): Readonly<Record<string, unknown>> | null {
    const value = input.row?.[input.column];
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Readonly<Record<string, unknown>>)
        : null;
}

/**
 * Reads one text key of a jsonb object, trimmed; blank reads as null.
 *
 * @param input - `{ record, key }`.
 * @returns The trimmed string, or null.
 */
export function recordString(input: {
    readonly record: Readonly<Record<string, unknown>> | null;
    readonly key: string;
}): string | null {
    return factString({ row: input.record, column: input.key });
}

/**
 * Whether a column differs between the two sides of a fact, comparing JSON values
 * (jsonb objects included) structurally.
 *
 * @param input - `{ old, new: next, column }`.
 * @returns True when the value changed.
 */
export function factColumnChanged(input: {
    readonly old: FactRow;
    readonly next: FactRow;
    readonly column: string;
}): boolean {
    return (
        JSON.stringify(input.old?.[input.column] ?? null) !==
        JSON.stringify(input.next?.[input.column] ?? null)
    );
}

/**
 * Whether two JSON-serialisable values are structurally equal. Objects built by the
 * translators always list their keys in the same order, so the serialised form is a
 * faithful comparison.
 *
 * @param input - `{ a, b }`.
 * @returns True when equal.
 */
export function sameJson(input: { readonly a: unknown; readonly b: unknown }): boolean {
    return JSON.stringify(input.a) === JSON.stringify(input.b);
}
