/**
 * Shared helpers for the manual DB timeout probes (HOS-2950).
 *
 * @module cron/jobs/db-timeouts-probe-shared
 */

/** Max links of an error `cause` chain that are inspected. */
const MAX_CAUSE_DEPTH = 8;

/** SQLSTATE and message found on a (possibly wrapped) database error. */
export interface DbErrorObservation {
    /** First SQLSTATE found walking the `cause` chain, `null` when none. */
    readonly sqlstate: string | null;
    /** Message of the error that carries the SQLSTATE, else of the outermost error. */
    readonly message: string;
    /** Messages of every link of the chain, outermost first. */
    readonly chain: readonly string[];
}

/**
 * Reads the SQLSTATE of a database error.
 *
 * Drizzle wraps every query failure and drops `code`, and `withTransaction` wraps
 * again in a `DbError`, so the code only lives somewhere down the `cause` chain
 * (packages/db/CLAUDE.md). The walk is bounded and cycle-safe.
 *
 * @param params.error - Whatever was thrown.
 * @returns The SQLSTATE (when any link has one) and the messages of the chain.
 */
export function observeDbError({ error }: { readonly error: unknown }): DbErrorObservation {
    const seen = new Set<unknown>();
    const chain: string[] = [];
    let sqlstate: string | null = null;
    let sqlstateMessage: string | null = null;
    let current: unknown = error;

    for (let depth = 0; depth < MAX_CAUSE_DEPTH && current !== undefined; depth++) {
        if (current === null || seen.has(current)) break;
        seen.add(current);
        const link = current as { code?: unknown; message?: unknown; cause?: unknown };
        const message =
            typeof link.message === 'string'
                ? link.message
                : typeof current === 'string'
                  ? current
                  : String(current);
        chain.push(message);
        if (sqlstate === null && typeof link.code === 'string' && /^[0-9A-Z]{5}$/.test(link.code)) {
            sqlstate = link.code;
            sqlstateMessage = message;
        }
        current = typeof current === 'object' ? link.cause : undefined;
    }

    return {
        sqlstate,
        message: sqlstateMessage ?? chain[0] ?? 'unknown error',
        chain
    };
}
