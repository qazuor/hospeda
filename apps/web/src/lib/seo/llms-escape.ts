/**
 * @file llms-escape.ts
 * @description Makes user-editable entity text inert inside `llms.txt` /
 * `llms-full.txt` (HOS-3085).
 *
 * Names, summaries and event places are written by owners and editors, and
 * these files are read by LLMs as structure (and, by some, as instructions).
 * Every interpolated field is therefore:
 *
 *   1. collapsed to ONE line — control characters, CR/LF and U+2028/U+2029
 *      become a space — so it can never start a heading, list item or fence;
 *   2. backslash-escaped for every character that opens inline structure:
 *      link brackets, angle brackets (autolink / HTML), backticks (code spans
 *      and fences), `*` / `_` (emphasis), `~` (strikethrough) and the
 *      backslash itself; labels and places also escape parentheses;
 *   3. stripped of bare-URL autolinks (GFM `https://…`, `www.…` and emails),
 *      which a GFM consumer would otherwise turn into links of its own.
 *
 * Verified against `marked` (already a dependency of `apps/web`): the escaped
 * text yields only `text` / `escape` tokens: no `link`, `codespan`, `code`,
 * `html`, `strong`, `em` or `del`
 * (`test/lib/seo/llms-markdown-structure.test.ts`).
 */

/**
 * Control characters, line/paragraph separators and any whitespace run.
 */
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point.
const UNSAFE_WHITESPACE = /[\u0000-\u001F\u007F-\u009F\u2028\u2029\s]+/g;

/** Characters escaped in every field. */
const INLINE_SPECIALS = /([[\]\\<>`*_~])/g;

/** Characters escaped in link labels and places (adds parentheses). */
const LABEL_SPECIALS = /([[\]\\<>`*_~()])/g;

/**
 * Collapses every control character, line break (including U+2028/U+2029)
 * and whitespace run to one space, and trims.
 *
 * @param text - Raw entity text.
 * @returns Single-line text.
 */
export function normalizeInline(text: string): string {
    return text.replace(UNSAFE_WHITESPACE, ' ').trim();
}

/** Breaks the three GFM autolink triggers without changing what a reader sees. */
function neutralizeAutolinks(text: string): string {
    return text
        .replace(/\b(https?|ftp):\/\//gi, '$1:\\/\\/')
        .replace(/\bwww\./gi, (match) => `${match.slice(0, 3)}\\.`)
        .replace(/@/g, '\\@');
}

/**
 * Makes entity text safe as a markdown link label or event place.
 *
 * @param text - Raw entity text.
 * @returns One line with every structural character escaped and no autolink.
 */
export function escapeLinkText(text: string): string {
    return neutralizeAutolinks(normalizeInline(text).replace(LABEL_SPECIALS, '\\$1'));
}

/**
 * Makes entity prose safe after the `: ` of a list line. Parentheses stay
 * readable: without a `[...]` before them they cannot form a link.
 *
 * @param text - Raw entity prose.
 * @returns One line with every structural character escaped and no autolink.
 */
export function escapeDescription(text: string): string {
    return neutralizeAutolinks(normalizeInline(text).replace(INLINE_SPECIALS, '\\$1'));
}

/**
 * Cuts a summary down cleanly: one line, at most `maxSentences` sentences,
 * and — when still too long — cut at a word boundary with an ellipsis. Never
 * cuts mid-word. Does NOT escape: pass the result to {@link escapeDescription}.
 *
 * @param params.text - Raw summary.
 * @param params.maxLength - Maximum length of the result, ellipsis included.
 * @param params.maxSentences - Maximum number of sentences kept (default: no limit).
 * @returns The trimmed summary, or `''` for blank input.
 */
export function truncateSummary({
    text,
    maxLength,
    maxSentences
}: {
    readonly text: string;
    readonly maxLength: number;
    readonly maxSentences?: number;
}): string {
    const collapsed = normalizeInline(text);
    if (!collapsed) return '';
    const sentences = collapsed.split(/(?<=[.!?…])\s+/);
    const kept =
        maxSentences === undefined ? collapsed : sentences.slice(0, maxSentences).join(' ');
    if (kept.length <= maxLength) return kept;

    const room = kept.slice(0, maxLength - 1);
    const lastSpace = room.lastIndexOf(' ');
    const cut = (lastSpace > 0 ? room.slice(0, lastSpace) : room).replace(/[\s,;:.–-]+$/, '');
    return `${cut}…`;
}
