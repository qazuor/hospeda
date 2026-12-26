/**
 * Sentry scrubbing of the values a database error carries (HOS-3615).
 *
 * Drizzle writes the whole statement AND its bound parameters into
 * `error.message` (`Failed query: ... params: ...`), `DbError` copies that
 * message, and Postgres repeats the offending value in its own texts
 * (`Key (email)=(someone@example.com) already exists.`, `invalid input syntax
 * for type uuid: "..."`, ...). Those values are emails, phones and free text
 * typed by people, so none of them may leave the process.
 *
 * It fails closed: once an event is known to be a database error, every message
 * of its chain is replaced whole instead of cutting out the known shapes. What
 * diagnosis needs is added back from schema metadata only: SQLSTATE, entity,
 * operation, table and constraint, in the message, as `db_*` tags and in the
 * fingerprint (without it, identical messages would merge distinct failures).
 *
 * @module lib/sentry-sql-scrub
 */

import { defaultStackParser, type ErrorEvent, type EventHint, type StackFrame } from '@sentry/node';
import {
    type DbErrorFacts,
    FAILED_QUERY_MARKER,
    inspectDatabaseError,
    isDatabaseText,
    looksLikeDatabaseError
} from './sentry-db-error-facts';

/** The text that replaces a removed value. */
const REDACTED = '[redacted]';

/** Keys that hold a value, or a text built with one, inside a database error. */
const VALUE_KEYS: ReadonlySet<string> = new Set([
    'message',
    'errormessage',
    'stack',
    'params',
    'parameters',
    'values',
    'query',
    'internalquery',
    'detail',
    'where',
    'hint'
]);

/** Deepest nesting walked; what lies below it is dropped, not trusted. */
const MAX_SCRUB_DEPTH = 12;

/** The fixed text for a database message, with the facts it may carry. */
const describeDatabaseError = (text: string, facts: DbErrorFacts = {}): string => {
    const base = text.includes(FAILED_QUERY_MARKER) ? FAILED_QUERY_MARKER : 'Database error:';
    const known = [
        ['SQLSTATE', facts.sqlstate],
        ['entity', facts.entity],
        ['operation', facts.operation],
        ['table', facts.table],
        ['constraint', facts.constraint],
        ['column', facts.column]
    ]
        .filter(([, value]) => value !== undefined)
        .map(([label, value]) => `${label} ${value}`);
    return `${base} ${REDACTED}${known.length > 0 ? ` (${known.join(', ')})` : ''}`;
};

/**
 * Returns a copy of a plain JSON value without database values.
 *
 * @param value - The value to copy.
 * @param insideDbError - Whether an enclosing object is a database error, which
 *   makes every {@link VALUE_KEYS} key sensitive whatever its content looks like.
 */
const scrubDeep = (value: unknown, insideDbError: boolean, depth = 0): unknown => {
    if (typeof value === 'string') {
        return isDatabaseText(value) ? describeDatabaseError(value) : value;
    }
    if (value === null || typeof value !== 'object') {
        return value;
    }
    if (depth > MAX_SCRUB_DEPTH) {
        return REDACTED;
    }
    if (Array.isArray(value)) {
        return value.map((item) => scrubDeep(item, insideDbError, depth + 1));
    }
    const isDbError = insideDbError || looksLikeDatabaseError(value);
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
            key,
            isDbError && VALUE_KEYS.has(key.toLowerCase())
                ? REDACTED
                : scrubDeep(item, isDbError, depth + 1)
        ])
    );
};

/** Identity of a frame, to compare one parsed from a message with one in the event. */
const frameKey = ({ filename, function: name, lineno, colno }: StackFrame): string =>
    JSON.stringify([filename, name, lineno, colno]);

/**
 * The frames the SDK builds out of message text.
 *
 * `error.stack` starts with the message, and the SDK's parser accepts any line
 * containing `at <something>`, so a parameter such as `call me at a@b.com`
 * becomes a frame named after the email. Running the SAME parser over the
 * message alone yields exactly those frames, transformations included, without
 * guessing what a real file name looks like. Line by line, because the parser
 * stops after a fixed number of frames.
 *
 * @param messages - The original messages of the event.
 * @returns The keys of every frame that comes from text.
 */
const framesFromText = (messages: readonly string[]): ReadonlySet<string> =>
    new Set(
        messages
            .flatMap((message) => message.split('\n'))
            .flatMap((line) => defaultStackParser(line))
            .map(frameKey)
    );

/** Adds the safe facts where Sentry can search and group by them. */
const addFactsToEvent = (event: ErrorEvent, facts: DbErrorFacts): void => {
    const tags = Object.fromEntries(
        [
            ['db_sqlstate', facts.sqlstate],
            ['db_entity', facts.entity],
            ['db_operation', facts.operation],
            ['db_table', facts.table],
            ['db_constraint', facts.constraint]
        ].filter(([, value]) => value !== undefined)
    ) as Record<string, string>;
    event.tags = { ...event.tags, ...tags };
    event.fingerprint = [
        ...(event.fingerprint ?? ['{{ default }}']),
        ...Object.entries(tags).map(([key, value]) => `${key}:${value}`)
    ];
};

/**
 * Removes database values from a Sentry error event. Error types, real stack
 * frames and tags are kept; an event that has nothing to do with the database is
 * returned with its messages and frames untouched.
 *
 * @param event - The event to scrub. Mutated and returned.
 * @param hint - The hint Sentry passes to `beforeSend`; its original error is
 *   what lets the decision be structural instead of textual.
 * @returns The same event, without database values.
 */
export function scrubSqlFromEvent(event: ErrorEvent, hint?: EventHint): ErrorEvent {
    const exceptions = event.exception?.values ?? [];
    const messages = [event.message, ...exceptions.map(({ value }) => value)].filter(
        (text): text is string => typeof text === 'string' && text.length > 0
    );
    const { isDatabaseError, facts } = inspectDatabaseError({
        error: hint?.originalException,
        texts: messages
    });

    if (isDatabaseError) {
        if (event.message) {
            event.message = describeDatabaseError(event.message, facts);
        }
        const textFrames = framesFromText(messages);
        for (const exception of exceptions) {
            if (exception.value) {
                exception.value = describeDatabaseError(exception.value, facts);
            }
            if (exception.stacktrace?.frames) {
                exception.stacktrace.frames = exception.stacktrace.frames.filter(
                    (frame) => !textFrames.has(frameKey(frame))
                );
            }
        }
    }

    // `contexts.request.query` repeats the value a failed lookup was given, so on a
    // database event the value keys are sensitive everywhere in these two.
    if (event.extra) {
        event.extra = scrubDeep(event.extra, isDatabaseError) as ErrorEvent['extra'];
    }
    if (event.contexts) {
        event.contexts = scrubDeep(event.contexts, isDatabaseError) as ErrorEvent['contexts'];
    }
    if (event.tags) {
        event.tags = scrubDeep(event.tags, false) as ErrorEvent['tags'];
    }
    if (event.breadcrumbs) {
        event.breadcrumbs = scrubDeep(event.breadcrumbs, false) as ErrorEvent['breadcrumbs'];
    }
    if (isDatabaseError) {
        addFactsToEvent(event, facts);
    }

    return event;
}
