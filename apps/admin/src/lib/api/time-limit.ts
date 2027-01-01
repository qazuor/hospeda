/** How long a request of the panel may take before it counts as not answered. */
export const REQUEST_TIME_LIMIT_MS = 30_000;

/**
 * The signal of a request that gives up after {@link REQUEST_TIME_LIMIT_MS}. `fetch` alone may wait
 * for minutes, and a form that is saving stays closed to the person all that time. On a write the
 * error does not say whether the change was made: the caller has to treat it as unknown.
 *
 * @param input.signal - Another reason to cancel, such as the one of the query library
 */
export function withTimeLimit({ signal }: { readonly signal?: AbortSignal } = {}): AbortSignal {
    const limit = AbortSignal.timeout(REQUEST_TIME_LIMIT_MS);
    return signal ? AbortSignal.any([signal, limit]) : limit;
}
