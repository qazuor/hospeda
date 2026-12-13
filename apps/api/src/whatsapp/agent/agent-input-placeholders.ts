/**
 * Drops the placeholder values a model invents for optional tool inputs.
 *
 * The tool schema the model receives is NOT strict (`toSdkTools` never sets
 * `strict`, so the OpenAI provider sends the function without `strict: true`
 * and no property is required), yet the model still fills optional fields with
 * filler: a nil or all-`f` UUID `listingId`, an empty string, `null`, the word "omit". A
 * filler that parses (a nil UUID is a valid `z.uuid()`) silently narrows the
 * query to nothing, which is how `list_reviews` answered "no reviews".
 *
 * A placeholder can never be a real value, so it is removed BEFORE validation:
 * the field becomes absent, exactly as if the model had omitted it. Pure and
 * shallow (only the top-level keys of the input object); applied to read tools
 * of the WhatsApp agent only. The MCP surface keeps its strict schemas.
 *
 * @module whatsapp/agent/agent-input-placeholders
 */

/** The nil UUID. It identifies nothing, so no listing, review or inquiry has it. */
const NIL_UUID = '00000000-0000-0000-0000-000000000000';

/** The all-`f` UUID, the "max" placeholder a model writes next to the nil one. */
const MAX_UUID = 'ffffffff-ffff-ffff-ffff-ffffffffffff';

/** Words a model writes to mean "no value" (compared case-insensitively, trimmed). */
const PLACEHOLDER_WORDS: ReadonlySet<string> = new Set(['omit', 'null', 'undefined', 'n/a']);

function isPlaceholder(value: unknown): boolean {
    if (value === null) {
        return true;
    }
    if (typeof value !== 'string') {
        return false;
    }
    const text = value.trim().toLowerCase();
    return text === '' || text === NIL_UUID || text === MAX_UUID || PLACEHOLDER_WORDS.has(text);
}

/**
 * Removes placeholder entries (`null`, empty or blank string, nil UUID, the
 * words "omit" / "null" / "undefined" / "n/a") from a tool input object.
 *
 * @param raw - The raw tool input from the model
 * @returns The input without its placeholder fields; a non-object is returned untouched
 */
export function dropPlaceholderInputs(raw: unknown): unknown {
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        return raw;
    }
    return Object.fromEntries(Object.entries(raw).filter(([, value]) => !isPlaceholder(value)));
}
