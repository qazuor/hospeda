/**
 * Marks the result of a publish that changed nothing because the listing was
 * already online. Kept out of the response body, so the shape a publish answers
 * with is the same either way; callers use it to pick the HTTP status and to
 * skip the side effects of a real publication.
 *
 * @module services/listing-publication/already-published
 */

const alreadyPublished = new WeakSet<object>();

/**
 * Flags `result` as the answer of a no-op publish.
 *
 * @param input - The object the publish answers with
 * @returns The same object
 */
export function markAlreadyPublished<T extends object>(input: { readonly result: T }): T {
    alreadyPublished.add(input.result);
    return input.result;
}

/**
 * Whether `result` came from a publish that changed nothing.
 *
 * @param input - The object a publish answered with
 * @returns `true` only for an object flagged by {@link markAlreadyPublished}
 */
export function wasAlreadyPublished(input: { readonly result: unknown }): boolean {
    return typeof input.result === 'object' && input.result !== null
        ? alreadyPublished.has(input.result)
        : false;
}
