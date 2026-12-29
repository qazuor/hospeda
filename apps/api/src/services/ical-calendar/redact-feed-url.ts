/**
 * Takes a feed URL out of a message (HOS-3114): it embeds a token, so it works as a password.
 *
 * @module services/ical-calendar/redact-feed-url
 */

/**
 * Replaces every occurrence of the feed URL, and the address of a broken redirect, which may
 * carry the same token.
 *
 * @param input.message - The message to clean.
 * @param input.feedUrl - The feed URL. MUST NOT be logged.
 * @returns The message without either of them.
 */
export function redactFeedUrl({
    message,
    feedUrl
}: {
    readonly message: string;
    readonly feedUrl: string;
}): string {
    return message
        .split(feedUrl)
        .join('[redacted-url]')
        .replace(/(Invalid Location header: ).*/s, '$1[redacted-url]');
}
