/**
 * Field errors of a save refused in the panel, before reaching the API.
 *
 * The code that refuses throws an `Error` tagged with `fieldErrors`: already
 * translated texts by form field id. API errors never carry the tag.
 *
 * @param error - The value caught from a failed save.
 * @returns The fields that hold a text, or `undefined` when there is none.
 */
export function readClientFieldErrors(error: unknown): Record<string, string> | undefined {
    const candidate = (error as { fieldErrors?: unknown } | null | undefined)?.fieldErrors;
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return undefined;

    const entries = Object.entries(candidate).filter(
        (entry): entry is [string, string] => typeof entry[1] === 'string' && entry[1] !== ''
    );
    return entries.length > 0 ? Object.fromEntries(entries) : undefined;
}
