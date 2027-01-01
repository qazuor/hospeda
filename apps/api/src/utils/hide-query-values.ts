/**
 * Removes the values of a failed query from an error before it is logged, stored or rethrown.
 *
 * Drizzle writes the bound parameters into `error.message` and Postgres repeats the offending
 * one in its own texts. In the calendar tables they are digests, token ciphertexts, calendar
 * ids (email addresses) and guests' names. Sentry events already go through
 * `lib/sentry-sql-scrub`; this covers everything else.
 *
 * @module utils/hide-query-values
 */
import { extractPostgresErrorCause } from '@repo/service-core';
import { inspectDatabaseError } from '../lib/sentry-db-error-facts.js';

/**
 * Returns an error that says a query failed without saying with which values.
 *
 * @param input.error - Whatever was thrown.
 * @returns The same error when no query is behind it. Otherwise a new one that carries only the
 *   SQLSTATE and, in its `cause`, the constraint name, so a conflict can still be answered.
 *
 * @example
 * ```ts
 * apiLogger.warn({ connectionId, error: hideQueryValues({ error }).message }, 'could not save');
 * // error: 'database error 40P01'
 * ```
 */
export function hideQueryValues({ error }: { readonly error: unknown }): Error {
    const original = error instanceof Error ? error : new Error(String(error));
    const { isDatabaseError, facts } = inspectDatabaseError({
        error,
        texts: [original.message]
    });
    if (!isDatabaseError) return original;
    const driver = extractPostgresErrorCause(error);
    const code = driver?.code ?? facts.sqlstate;
    const message = code ? `database error ${code}` : 'database error';
    const cause = Object.assign(new Error(message), {
        code,
        constraint: driver?.constraint ?? facts.constraint
    });
    return new Error(message, { cause });
}

/**
 * Says what failed without quoting any message: a mail or network error may repeat an address.
 *
 * @param input.error - Whatever was thrown.
 * @returns The SQLSTATE text of a failed query, or only the class of any other error.
 */
export function nameFailure({ error }: { readonly error: unknown }): string {
    if (!(error instanceof Error)) return 'unknown error';
    const safe = hideQueryValues({ error });
    return safe === error ? safe.name : safe.message;
}
