/**
 * Recognises a database error and extracts what is safe to say about it
 * (HOS-3615): SQLSTATE and schema names, never a value.
 *
 * @module lib/sentry-db-error-facts
 */

/** Schema metadata of a database failure. No field ever carries a row value. */
export interface DbErrorFacts {
    readonly sqlstate?: string;
    readonly entity?: string;
    readonly operation?: string;
    readonly table?: string;
    readonly constraint?: string;
    readonly column?: string;
}

/** Outcome of inspecting an error: whether it is a database error, and its facts. */
export interface DbErrorInspection {
    readonly isDatabaseError: boolean;
    readonly facts: DbErrorFacts;
}

/** Marker Drizzle puts before the statement. */
export const FAILED_QUERY_MARKER = 'Failed query:';

/**
 * Wordings that carry a value, for text that arrives WITHOUT its error object
 * (a flattened message, a log line). When the object is available the decision
 * is structural and none of this matters.
 */
const DATABASE_TEXT_PATTERNS: readonly RegExp[] = [
    /Failed query:/,
    /\bKey \([^\n]*?\)=\(/i,
    /Failing row contains \(/i,
    /invalid input (?:syntax|value) for (?:type|enum) /i,
    /\bout of range for type /i,
    /field value out of range/i,
    /malformed \w+ literal/i
] as const;

const DATABASE_ERROR_NAMES: ReadonlySet<string> = new Set([
    'DbError',
    'DrizzleQueryError',
    'DatabaseError',
    'PostgresError'
]);

/** Requires a digit, so Node codes such as `EPIPE` or `EPERM` do not qualify. */
const SQLSTATE_PATTERN = /^(?=.*\d)[0-9A-Z]{5}$/;

/** Fields node-postgres reports next to `code`. */
const DRIVER_FIELDS = ['severity', 'routine', 'constraint', 'table', 'detail', 'where'] as const;

/** A single schema identifier; anything else is dropped instead of trusted. */
const IDENTIFIER_PATTERN = /^[A-Za-z_][\w$.]{0,62}$/;

/** Postgres quotes a column only when its name needs it (`"displayName"`). */
const COLUMN_LIST_PATTERN =
    /\bKey \(((?:[a-z_]\w*|"[A-Za-z_]\w*")(?:, (?:[a-z_]\w*|"[A-Za-z_]\w*"))*)\)=\(/;

/** Longest chain inspected; only guards against a pathological payload. */
const MAX_CHAIN_LENGTH = 20;

type UnknownRecord = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is UnknownRecord =>
    typeof value === 'object' && value !== null;

const asIdentifier = (value: unknown): string | undefined =>
    typeof value === 'string' && IDENTIFIER_PATTERN.test(value) ? value : undefined;

const asSqlstate = (value: unknown): string | undefined =>
    typeof value === 'string' && SQLSTATE_PATTERN.test(value) ? value : undefined;

/** Whether a text is, or embeds, a message written by Drizzle or Postgres. */
export const isDatabaseText = (text: string): boolean =>
    DATABASE_TEXT_PATTERNS.some((pattern) => pattern.test(text));

/**
 * Whether an object is a database error, thrown or serialized: by its name, by
 * the driver's fields next to a SQLSTATE, or by carrying a statement/operation
 * together with its parameters.
 */
export const looksLikeDatabaseError = (value: unknown): boolean => {
    if (!isRecord(value)) {
        return false;
    }
    if (typeof value.name === 'string' && DATABASE_ERROR_NAMES.has(value.name)) {
        return true;
    }
    if (asSqlstate(value.code) && DRIVER_FIELDS.some((field) => value[field] !== undefined)) {
        return true;
    }
    const hasParameters = 'params' in value || 'parameters' in value;
    return hasParameters && ('query' in value || ('entity' in value && 'method' in value));
};

/** Reads the operation, table and columns a text names, ignoring every value. */
const readFactsFromText = (text: string): DbErrorFacts => {
    const start = text.indexOf(FAILED_QUERY_MARKER);
    if (start === -1) {
        return { column: COLUMN_LIST_PATTERN.exec(text)?.[1] };
    }
    // Only the statement: it holds placeholders, the values come after `params:`.
    const statement = text.slice(start + FAILED_QUERY_MARKER.length).split(/\bparams:/)[0] ?? '';
    return {
        operation: /^\s*(insert|update|delete|select)\b/i.exec(statement)?.[1]?.toLowerCase(),
        table: /\b(?:into|update|from)\s+"([a-z_]\w*)"/i.exec(statement)?.[1]
    };
};

/** Combines two sets of facts; the first one wins field by field. */
const mergeFacts = (first: DbErrorFacts, second: DbErrorFacts): DbErrorFacts => ({
    sqlstate: first.sqlstate ?? second.sqlstate,
    entity: first.entity ?? second.entity,
    operation: first.operation ?? second.operation,
    table: first.table ?? second.table,
    constraint: first.constraint ?? second.constraint,
    column: first.column ?? second.column
});

/** Facts one link of the chain declares in its own fields. */
const readFactsFromError = (error: UnknownRecord): DbErrorFacts => {
    const isModelError = 'entity' in error && 'method' in error;
    return {
        sqlstate: asSqlstate(error.code),
        entity: isModelError ? asIdentifier(error.entity) : undefined,
        operation: isModelError ? asIdentifier(error.method) : undefined,
        table: asIdentifier(error.table),
        constraint: asIdentifier(error.constraint),
        column:
            asIdentifier(error.column) ??
            (typeof error.detail === 'string' ? readFactsFromText(error.detail).column : undefined)
    };
};

/**
 * Lists a thrown value with everything it wraps: `cause`, the `details` where
 * `ServiceError` keeps the original error, and `AggregateError.errors`.
 *
 * @param error - The thrown value.
 * @returns Every object of the chain, outermost first, each one once.
 */
export const collectErrorChain = (error: unknown): readonly UnknownRecord[] => {
    const seen = new Set<UnknownRecord>();
    const pending: unknown[] = [error];
    while (pending.length > 0 && seen.size < MAX_CHAIN_LENGTH) {
        const current = pending.shift();
        if (!isRecord(current) || seen.has(current)) {
            continue;
        }
        seen.add(current);
        pending.push(current.cause);
        if (current.details instanceof Error) {
            pending.push(current.details);
        }
        if (Array.isArray(current.errors)) {
            pending.push(...current.errors);
        }
    }
    return [...seen];
};

/**
 * Inspects a thrown value with everything it wraps ({@link collectErrorChain})
 * plus the texts already copied into the event.
 *
 * @param params.error - The thrown value, when available.
 * @param params.texts - Messages of the event.
 * @returns Whether any link is a database error, and the merged safe facts.
 */
export const inspectDatabaseError = ({
    error,
    texts
}: {
    readonly error: unknown;
    readonly texts: readonly string[];
}): DbErrorInspection => {
    let isDatabaseError = false;
    let facts: DbErrorFacts = {};

    for (const link of collectErrorChain(error)) {
        if (looksLikeDatabaseError(link)) {
            isDatabaseError = true;
            facts = mergeFacts(facts, readFactsFromError(link));
        }
    }

    for (const text of texts) {
        if (isDatabaseText(text)) {
            isDatabaseError = true;
            facts = mergeFacts(facts, readFactsFromText(text));
        }
    }

    return { isDatabaseError, facts };
};
