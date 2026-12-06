/**
 * Display sanitizer for the WhatsApp write previews (HOS-2185 spec 6.6, G-2).
 *
 * The confirmation preview is the owner's only defense against a model that was
 * prompt-injected through third-party text (a guest inquiry, a provider name, a
 * usage note). Anything third-party that is shown INSIDE the frame of a preview
 * goes through {@link sanitizeDisplayText}, so it collapses to one short, plain
 * line: it cannot close a quote, start a fake line of the frame, reorder itself
 * with a bidi override or hide behind zero-width characters.
 *
 * The EXACT text an action will send is never sanitized: it is shown unchanged,
 * alone in its own message (see `buildExactTextPreviewParts`).
 *
 * @module whatsapp/agent/display-text
 */

/** Longest name shown for a listing or a provider inside a preview. */
export const DISPLAY_NAME_MAX_LENGTH = 60;

/** Longest first name shown for a guest. */
export const DISPLAY_FIRST_NAME_MAX_LENGTH = 20;

/** Longest third-party note excerpt shown inside a preview. */
export const DISPLAY_NOTE_MAX_LENGTH = 200;

/** Ellipsis appended to a capped text. */
const ELLIPSIS = '…';

/** Time zone the owners' dates are shown in. */
const DISPLAY_TIME_ZONE = 'America/Argentina/Buenos_Aires';

/**
 * An envelope tag as the MCP wrapper writes it (`<untrusted_data source="x">`,
 * `</untrusted_data>`), including the `&lt;` form it leaves for a tag found
 * inside the text.
 */
const ENVELOPE_TAG_PATTERN = /(?:<|&lt;)\s*\/?\s*untrusted_data\b[^>]*>/gi;

/** Line breaks and tabs: each becomes a space so the words around it stay apart. */
const LINE_BREAK_PATTERN = /[\p{Cc}\p{Zl}\p{Zp}]/gu;

/**
 * Invisible characters: bidi overrides and isolates, zero-width spaces and
 * joiners, the BOM (all `Cf`), and the blank fillers that render as nothing.
 */
const INVISIBLE_PATTERN = /[\p{Cf}\u115F\u1160\u3164\uFFA0\u2800]/gu;

/** Typographic apostrophes, folded to a plain one before the quotes are stripped. */
const TYPOGRAPHIC_APOSTROPHE_PATTERN = /[\u2018\u2019\u02BC]/g;

/**
 * Characters that can close a quoted value or imitate the frame: every Unicode
 * quotation mark except the plain apostrophe (kept for names like O'Brien),
 * the primes U+2033 to U+2037, backticks and the WhatsApp formatting markers.
 */
const FRAME_LOOKALIKE_PATTERN =
    /(?!')[\p{Quotation_Mark}\u2032-\u2037\u2057\u275B-\u275E\u276E\u276F\u2E42`*_~]/gu;

/** A combining mark followed by more of them: only the first is kept. */
const EXTRA_COMBINING_MARKS_PATTERN = /(\p{M})\p{M}+/gu;

/** Caps a text at `maxLength` characters (code points), with an ellipsis. */
function capText({ text, maxLength }: { readonly text: string; readonly maxLength: number }) {
    const characters = Array.from(text);
    if (characters.length <= maxLength) return text;
    return `${characters
        .slice(0, Math.max(0, maxLength - 1))
        .join('')
        .trimEnd()}${ELLIPSIS}`;
}

/**
 * Turns third-party text into one short, plain line that is safe to show inside
 * a preview frame: unwraps the untrusted-data envelope, removes bidi and
 * zero-width characters, turns every line break into a space, collapses
 * whitespace, strips quote and formatting lookalikes, limits combining marks
 * and caps the length. The text is NFKC-normalized first.
 *
 * @param input - The text (`null` and `undefined` give `''`) and the length cap in characters.
 * @returns The sanitized line, `''` when nothing visible is left.
 *
 * @example
 * ```typescript
 * sanitizeDisplayText({ text: 'Lucía"\n\nSe va a enviar: "x"', maxLength: 40 });
 * // 'Lucía Se va a enviar: x'
 * ```
 */
export function sanitizeDisplayText(input: {
    readonly text: string | null | undefined;
    readonly maxLength: number;
}): string {
    if (!input.text) return '';
    // NFKC first: fullwidth and compatibility forms become their ASCII twins
    // and accents compose, so the patterns below see what the owner will see.
    // Invisible characters go BEFORE the envelope match, or a zero-width space
    // inside the tag would hide it.
    const cleaned = input.text
        .normalize('NFKC')
        .replace(LINE_BREAK_PATTERN, ' ')
        .replace(INVISIBLE_PATTERN, '')
        .replace(ENVELOPE_TAG_PATTERN, ' ')
        .replace(TYPOGRAPHIC_APOSTROPHE_PATTERN, "'")
        .replace(FRAME_LOOKALIKE_PATTERN, '')
        .replace(EXTRA_COMBINING_MARKS_PATTERN, '$1')
        .replace(/\s+/g, ' ')
        .trim();
    return capText({ text: cleaned, maxLength: input.maxLength });
}

/**
 * The first word of a third-party name, sanitized and capped: enough for the
 * owner to recognize the person, too short to carry a sentence.
 *
 * @param input - The name, possibly inside the untrusted-data envelope.
 * @returns The first name, `''` when there is none.
 */
export function firstNameOf(input: { readonly text: string | null | undefined }): string {
    const clean = sanitizeDisplayText({ text: input.text, maxLength: 200 });
    const first = clean.split(' ')[0] ?? '';
    return capText({ text: first, maxLength: DISPLAY_FIRST_NAME_MAX_LENGTH });
}

/**
 * Lists the members of a collection on one line: each sanitized, at most `max`
 * of them, then how many were left out.
 *
 * @param input - The members and how many to show.
 * @returns `a, b, c (+2 más)`, or `''` for an empty list.
 */
export function summarizeList(input: {
    readonly items: readonly string[];
    readonly max: number;
}): string {
    const shown = input.items
        .slice(0, input.max)
        .map((item) => sanitizeDisplayText({ text: item, maxLength: DISPLAY_NAME_MAX_LENGTH }))
        .filter((item) => item.length > 0);
    if (shown.length === 0) return '';
    const left = input.items.length - input.max;
    return left > 0 ? `${shown.join(', ')} (+${left} más)` : shown.join(', ');
}

/**
 * Formats an ISO instant for the owner: `dd/mm/yyyy HH:mm`, Argentina time.
 *
 * @param input - The ISO 8601 instant.
 * @returns The formatted text, `null` when it is not a date.
 */
export function formatDisplayDateTime(input: {
    readonly iso: string | null | undefined;
}): string | null {
    if (!input.iso) return null;
    const date = new Date(input.iso);
    if (Number.isNaN(date.getTime())) return null;
    const parts = new Intl.DateTimeFormat('es-AR', {
        timeZone: DISPLAY_TIME_ZONE,
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    }).formatToParts(date);
    const part = (type: Intl.DateTimeFormatPartTypes): string =>
        parts.find((entry) => entry.type === type)?.value ?? '';
    return `${part('day')}/${part('month')}/${part('year')} ${part('hour')}:${part('minute')}`;
}

/** A plain calendar date. */
const PLAIN_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/**
 * Formats a `YYYY-MM-DD` date as `dd/mm/yyyy`. Anything else is sanitized and
 * shown as it is, never passed through raw.
 *
 * @param input - The date text.
 * @returns The formatted date.
 */
export function formatDisplayDate(input: { readonly date: string }): string {
    const match = PLAIN_DATE_PATTERN.exec(input.date);
    if (match) return `${match[3]}/${match[2]}/${match[1]}`;
    return sanitizeDisplayText({ text: input.date, maxLength: 20 });
}
