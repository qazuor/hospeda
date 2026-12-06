import { DbError } from '../../utils/error.ts';
import { logError } from '../../utils/logger.ts';

/** Fields of a driver error that identify WHAT failed without carrying row values. */
const SAFE_CAUSE_FIELDS = ['code', 'constraint', 'table', 'column', 'schema'] as const;

/** The first object along an error's `cause` chain that carries a SQLSTATE `code`. */
function findPostgresCause(error: unknown): Record<string, unknown> | null {
    let current: unknown = error;
    for (let depth = 0; depth < 10 && current && typeof current === 'object'; depth++) {
        const candidate = current as Record<string, unknown>;
        if (typeof candidate.code === 'string' && /^[0-9A-Z]{5}$/.test(candidate.code)) {
            return candidate;
        }
        current = candidate.cause;
    }
    return null;
}

/**
 * A value-free copy of a failed query error: the SQLSTATE, constraint, table, column
 * and schema survive (callers branch on them, e.g. `23505` for a taken slug); the
 * message, the bound params ("Failed query: ... params: ...") and the `detail`
 * ("Failing row contains (...)") are dropped, because for `integration_client` they
 * carry the API key hash and the encrypted signing secret.
 *
 * @param input - The entity, the method and the caught error.
 * @returns The redacted error.
 */
export function redactIntegrationModelError(input: {
    readonly entity: string;
    readonly method: string;
    readonly error: unknown;
}): Error {
    const pg = findPostgresCause(input.error);
    const cause: Record<string, unknown> = {};
    if (pg) {
        for (const field of SAFE_CAUSE_FIELDS) {
            if (typeof pg[field] === 'string') cause[field] = pg[field];
        }
    }
    const code = typeof cause.code === 'string' ? ` (SQLSTATE ${cause.code})` : '';
    return new Error(`${input.entity}.${input.method} failed${code}`, {
        cause: pg ? cause : undefined
    });
}

/**
 * Logs a failed integration-model query and rethrows it as a {@link DbError}.
 *
 * With `redact`, neither the log nor the thrown error carries the driver message,
 * the query params or the failing row (see {@link redactIntegrationModelError}).
 *
 * @param input - The model name, the method, the log context, the caught error and whether to redact.
 * @throws DbError always.
 */
export function failIntegrationModel(input: {
    readonly entity: string;
    readonly method: string;
    readonly context: unknown;
    readonly error: unknown;
    readonly redact?: boolean;
}): never {
    const err = input.redact
        ? redactIntegrationModelError(input)
        : input.error instanceof Error
          ? input.error
          : new Error(String(input.error));
    try {
        logError(input.entity, input.method, input.context, err);
    } catch {}
    throw new DbError(input.entity, input.method, input.context, err.message, err);
}
