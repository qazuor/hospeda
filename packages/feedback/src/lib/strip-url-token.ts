/**
 * Removes the `t` query parameter from a URL or path. In Hospeda it is always the secret
 * token of a shared link (payment receipts, listing previews), so a report must not carry it.
 *
 * @param input.url - Absolute URL, path or query string.
 * @returns The same text without the token.
 */
export function stripUrlToken({ url }: { readonly url: string }): string {
    return url.replace(/([?&])t=[^&#]*&?/g, '$1').replace(/[?&](?=#|$)/, '');
}
