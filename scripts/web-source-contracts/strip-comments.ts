/**
 * @file strip-comments.ts
 * @description Shared comment stripper for the `check:web-*` source contracts.
 *
 * A single `.replace(/<!--[\s\S]*?-->/g, '')` is not enough: removing one comment can
 * splice its neighbours into a NEW comment (`<!<!---->--` becomes `<!--`), which CodeQL
 * reports as `js/incomplete-multi-character-sanitization`. The helper scans with
 * `indexOf` and repeats until the string stops changing.
 */

/** One left-to-right pass: removes each complete comment, drops an unterminated tail. */
function stripHtmlCommentsOnce(src: string): string {
    let out = '';
    let cursor = 0;
    for (;;) {
        const open = src.indexOf('<!--', cursor);
        if (open === -1) return out + src.slice(cursor);
        out += src.slice(cursor, open);
        const close = src.indexOf('-->', open + 4);
        if (close === -1) return out;
        cursor = close + 3;
    }
}

/**
 * Strips every `<!-- ... -->` comment from a source string, repeating until the output
 * is stable, so a comment rebuilt from the pieces around a removed one (`<!<!---->--`)
 * is removed too. An unterminated comment drops everything after its opener.
 *
 * @param src - The source text.
 * @returns The text without HTML comments.
 */
export function stripHtmlComments(src: string): string {
    let current = src;
    for (;;) {
        const next = stripHtmlCommentsOnce(current);
        if (next === current) return current;
        current = next;
    }
}
