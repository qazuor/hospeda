/** A translation key: dot-separated words, with no spaces. */
const TRANSLATION_KEY = /^[\w-]+(\.[\w-]+)+$/;

/** How Zod's English defaults, and the shared schemas' own "Expected ..." notes, start. */
const DEVELOPER_PROSE = /^(Invalid|Too small|Too big|Unrecognized|Expected)\b/;

/**
 * Whether a schema message that resolved to no translation can be shown as written.
 *
 * @param input - `text`: the message of the issue.
 * @returns `false` for an untranslated key or for English developer prose, `true` for the
 *   literal sentence a schema of ours wrote.
 */
export function isShowableProse({ text }: { readonly text: string }): boolean {
    return !TRANSLATION_KEY.test(text) && !DEVELOPER_PROSE.test(text);
}
