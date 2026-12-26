/**
 * Sentry scrubbing of the values a database error carries (HOS-3615).
 *
 * Drizzle writes the whole statement AND its bound parameters into
 * `error.message` (`Failed query: ... params: ...`), `DbError` copies that
 * message, and Postgres repeats the offending value in its own text
 * (`Key (email)=(someone@example.com) already exists.`). Those values are
 * emails, phones and free text typed by people, so none of them may leave the
 * process. The error type, its stack and its tags are what diagnosis needs, and
 * they are kept.
 *
 * Structured values (for example a `params` array inside `extra`) are NOT
 * covered: only text that matches one of the patterns below is rewritten.
 *
 * @module lib/sentry-sql-scrub
 */

import type { ErrorEvent, StackFrame } from '@sentry/node';

/** The text that replaces a removed value. */
const REDACTED = '[redacted]';

interface SqlValuePattern {
    readonly pattern: RegExp;
    readonly replacement: string;
}

/**
 * Every pattern over-redacts on purpose: a value can itself contain the
 * delimiter that closes it (a parenthesis, a quote, a line break), so each one
 * runs to the LAST delimiter, or to the end of the text when there is none.
 */
const SQL_VALUE_PATTERNS: readonly SqlValuePattern[] = [
    /** Drizzle: the statement and its parameters, always the tail of the message. */
    { pattern: /Failed query:[\s\S]*/g, replacement: `Failed query: ${REDACTED}` },
    /** Postgres unique / foreign key detail. The column list is kept. */
    {
        pattern: /\b(Key \([^\n]*?\)=\()(?:[\s\S]*\)|[\s\S]*)/gi,
        replacement: `$1${REDACTED})`
    },
    /** Postgres not-null / check detail: the whole row. */
    {
        pattern: /(Failing row contains \()(?:[\s\S]*\)|[\s\S]*)/gi,
        replacement: `$1${REDACTED})`
    },
    /** Postgres cast failure, usually the `cause` of a failed query. */
    {
        pattern: /(invalid input (?:syntax|value) for [^:\n]*: )"(?:[\s\S]*"|[\s\S]*)/gi,
        replacement: `$1"${REDACTED}"`
    }
] as const;

/**
 * Redacts the database values found in one text.
 *
 * @param params.text - The text to scrub.
 * @param params.removed - Collects every fragment that was rewritten.
 * @returns The text without values; unchanged when no pattern matches.
 */
const scrubSqlText = ({
    text,
    removed
}: {
    readonly text: string;
    readonly removed: string[];
}): string => {
    let result = text;
    for (const { pattern, replacement } of SQL_VALUE_PATTERNS) {
        const matches = result.match(pattern);
        if (matches) {
            removed.push(...matches);
            result = result.replace(pattern, replacement);
        }
    }
    return result;
};

/** Deepest nesting walked; only guards against a pathological payload. */
const MAX_SCRUB_DEPTH = 12;

/** Returns a copy of a plain JSON value with every string scrubbed. */
const scrubSqlDeep = (value: unknown, removed: string[], depth = 0): unknown => {
    if (typeof value === 'string') {
        return scrubSqlText({ text: value, removed });
    }
    if (value === null || typeof value !== 'object' || depth > MAX_SCRUB_DEPTH) {
        return value;
    }
    if (Array.isArray(value)) {
        return value.map((item) => scrubSqlDeep(item, removed, depth + 1));
    }
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) {
        return value;
    }
    return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [key, scrubSqlDeep(item, removed, depth + 1)])
    );
};

/**
 * Whether a frame was parsed out of a removed message instead of a real call.
 *
 * `error.stack` starts with the message, and the SDK's line parser accepts any
 * line containing `at <something>`. A parameter such as `call me at a@b.com`
 * therefore becomes a frame whose file name is the email.
 */
const isFrameFromRemovedText = (frame: StackFrame, removed: readonly string[]): boolean => {
    const origin = frame.filename || frame.function;
    return Boolean(origin) && removed.some((fragment) => fragment.includes(origin as string));
};

/**
 * Removes database values from a Sentry error event: the message, every
 * exception in the chain (Sentry adds one per `cause`), the fake stack frames
 * built from those messages, and any text in `extra`, `contexts` and
 * breadcrumbs. Error types, real stack frames and tags are kept.
 *
 * @param event - The event to scrub. Mutated and returned.
 * @returns The same event, without database values.
 */
export function scrubSqlFromEvent(event: ErrorEvent): ErrorEvent {
    const removed: string[] = [];

    if (typeof event.message === 'string') {
        event.message = scrubSqlText({ text: event.message, removed });
    }

    const exceptions = event.exception?.values ?? [];
    for (const exception of exceptions) {
        if (typeof exception.value === 'string') {
            exception.value = scrubSqlText({ text: exception.value, removed });
        }
    }
    // Second pass: a frame can come from the text of any exception in the chain.
    if (removed.length > 0) {
        for (const { stacktrace } of exceptions) {
            if (stacktrace?.frames) {
                stacktrace.frames = stacktrace.frames.filter(
                    (frame) => !isFrameFromRemovedText(frame, removed)
                );
            }
        }
    }

    if (event.extra) {
        event.extra = scrubSqlDeep(event.extra, removed) as ErrorEvent['extra'];
    }
    if (event.contexts) {
        event.contexts = scrubSqlDeep(event.contexts, removed) as ErrorEvent['contexts'];
    }
    if (event.breadcrumbs) {
        event.breadcrumbs = scrubSqlDeep(event.breadcrumbs, removed) as ErrorEvent['breadcrumbs'];
    }

    return event;
}
