/** A payer email whose local part the shared redactor used to leave half visible (HOS-2728). */
export const LEAK_PROBE_EMAIL = "anne'marie@leak-probe.test";

/** Every fragment of {@link LEAK_PROBE_EMAIL} that must never reach a log, capture or error. */
export const LEAK_PROBE_FRAGMENTS = ['anne', 'marie', 'leak-probe'] as const;

/**
 * Builds the error a failed key-result write throws: Drizzle's wrapper carries the statement's
 * bound parameters (the serialized result, payer email included) in its message and fields,
 * over the pg error that holds the SQLSTATE (here a statement timeout).
 *
 * @param input.payerEmail - The email inside the bound result
 * @returns An error shaped like a `DrizzleQueryError`
 */
export function leakyKeyWriteError(input: { readonly payerEmail: string }): Error {
    const params = [
        JSON.stringify({ outcome: 'REJECTED_BY_PROVIDER', payerEmail: input.payerEmail })
    ];
    const driver = Object.assign(new Error('canceling statement due to statement timeout'), {
        code: '57014'
    });
    return Object.assign(
        new Error(`Failed query: update "idempotency_key" set "result" = $1\nparams: ${params[0]}`),
        { query: 'update "idempotency_key" set "result" = $1', params, cause: driver }
    );
}

/** Serializes anything a logger or caller could see, including error fields and causes. */
export function exposed(value: unknown): string {
    const seen = new WeakSet<object>();
    return JSON.stringify(value, (_key, inner: unknown) => {
        if (inner instanceof Error) {
            if (seen.has(inner)) return '[seen]';
            seen.add(inner);
            return {
                ...Object.fromEntries(Object.entries(inner)),
                message: inner.message,
                stack: inner.stack,
                cause: inner.cause
            };
        }
        return inner;
    });
}
