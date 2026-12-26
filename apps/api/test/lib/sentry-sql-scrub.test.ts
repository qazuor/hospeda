/**
 * @file sentry-sql-scrub.test.ts
 * @description HOS-3615 (AC-F0-4.5): a database error carries the statement, its
 * parameters and the offending value. None of them may reach Sentry, while the
 * error type, the real stack and the tags must survive.
 */
import { DbError } from '@repo/db/utils';
import type { ErrorEvent, StackFrame } from '@sentry/node';
import { describe, expect, it, vi } from 'vitest';
import { scrubSqlFromEvent } from '../../src/lib/sentry-sql-scrub';

const EMAIL = 'ana.perez@example.com';
const PHONE = '+54 3442 555123';
const FREE_TEXT = 'llamame at home\nsegunda linea del mensaje';
const FAILED_QUERY = `Failed query: insert into "users" ("email") values ($1, $2, $3)\nparams: ${EMAIL},${PHONE},${FREE_TEXT}`;
const REAL_FRAME: StackFrame = {
    filename: '/app/src/services/user.ts',
    function: 'createUser',
    lineno: 12
};

const eventWith = (
    values: ReadonlyArray<{ type: string; value: string; frames?: StackFrame[] }>
): ErrorEvent =>
    ({
        event_id: 'e',
        exception: {
            values: values.map(({ type, value, frames }) => ({
                type,
                value,
                stacktrace: { frames: frames ?? [REAL_FRAME] }
            }))
        }
    }) as unknown as ErrorEvent;

const scrubValue = (value: string): string | undefined =>
    scrubSqlFromEvent(eventWith([{ type: 'Error', value }])).exception?.values?.[0]?.value;

describe('scrubSqlFromEvent (HOS-3615)', () => {
    it('removes a multi-line statement and its parameters, keeping what precedes them', () => {
        expect(scrubValue(`Failed to create user: ${FAILED_QUERY}`)).toBe(
            'Failed to create user: Failed query: [redacted]'
        );
    });

    it('removes the statement from event.message', () => {
        const event = scrubSqlFromEvent({ message: FAILED_QUERY } as unknown as ErrorEvent);

        expect(event.message).toBe('Failed query: [redacted]');
    });

    it.each([
        [`Key (email)=(${EMAIL}) already exists.`, 'Key (email)=([redacted]) already exists.'],
        [
            `Key (owner_id, phone)=(7, ${PHONE}) is not present in table "users".`,
            'Key (owner_id, phone)=([redacted]) is not present in table "users".'
        ],
        [
            `Key (lower(email::text))=(${EMAIL}) already exists.`,
            'Key (lower(email::text))=([redacted]) already exists.'
        ],
        [
            'Key (name)=(Ana (la\nnueva) Perez) already exists.',
            'Key (name)=([redacted]) already exists.'
        ],
        [`Key (email)=(${EMAIL}`, 'Key (email)=([redacted])'],
        [`Failing row contains (1, ${EMAIL}, null).`, 'Failing row contains ([redacted]).'],
        [
            `invalid input syntax for type uuid: "${EMAIL}"`,
            'invalid input syntax for type uuid: "[redacted]"'
        ]
    ])('redacts the value and keeps the column: %s', (raw, expected) => {
        expect(scrubValue(raw)).toBe(expected);
    });

    it('scrubs every exception of the cause chain and keeps type and stack', () => {
        // Arrange
        const event = eventWith([
            { type: 'PostgresError', value: `Key (email)=(${EMAIL}) already exists.` },
            { type: 'DrizzleQueryError', value: FAILED_QUERY },
            { type: 'DbError', value: `Failed to create: ${FAILED_QUERY}` }
        ]);

        // Act
        const values = scrubSqlFromEvent(event).exception?.values;

        // Assert
        expect(values?.map((v) => v.type)).toEqual([
            'PostgresError',
            'DrizzleQueryError',
            'DbError'
        ]);
        expect(values?.map((v) => v.stacktrace?.frames)).toEqual([
            [REAL_FRAME],
            [REAL_FRAME],
            [REAL_FRAME]
        ]);
        expect(JSON.stringify(values)).not.toMatch(/ana\.perez|555123|segunda linea|insert into/);
    });

    it('scrubs text in extra, contexts and breadcrumbs', () => {
        // Arrange
        const event = {
            extra: { data: { errorMessage: FAILED_QUERY, attempts: [FAILED_QUERY], count: 3 } },
            contexts: { job: { error: FAILED_QUERY } },
            breadcrumbs: [{ category: 'db', message: FAILED_QUERY }]
        } as unknown as ErrorEvent;

        // Act
        const result = scrubSqlFromEvent(event);

        // Assert
        expect(result.extra).toEqual({
            data: {
                errorMessage: 'Failed query: [redacted]',
                attempts: ['Failed query: [redacted]'],
                count: 3
            }
        });
        expect(result.contexts).toEqual({ job: { error: 'Failed query: [redacted]' } });
        expect(result.breadcrumbs?.[0]?.message).toBe('Failed query: [redacted]');
    });

    it.each([
        'Cannot read properties of undefined (reading "id")',
        'Key not found (email)',
        'invalid input: the form is incomplete',
        'The query failed: try again'
    ])('leaves an ordinary message untouched: %s', (message) => {
        expect(scrubValue(message)).toBe(message);
    });

    it('leaves no value in what the real SDK builds from a wrapped database error', async () => {
        // Arrange: the SDK parses `error.stack`, whose first lines are the message,
        // so a parameter reading "at x" becomes a stack frame named after the value.
        const Sentry = await vi.importActual<typeof import('@sentry/node')>('@sentry/node');
        const sent: ErrorEvent[] = [];
        let rawEvent = '';
        const client = new Sentry.NodeClient({
            dsn: 'https://public@o1.ingest.sentry.io/1',
            integrations: [Sentry.linkedErrorsIntegration()],
            stackParser: Sentry.defaultStackParser,
            transport: () => ({ send: async () => ({}), flush: async () => true }),
            beforeSend: (event) => {
                rawEvent = JSON.stringify(event);
                sent.push(scrubSqlFromEvent(event));
                return null;
            }
        });
        client.init();
        const scope = new Sentry.Scope();
        scope.setClient(client);
        const message = `Failed query: select 1\nparams: escribime at ${EMAIL}`;
        const drizzleError = new Error(message, {
            cause: new Error(`Key (email)=(x\nat ${EMAIL}) already exists.`)
        });

        // Act
        scope.captureException(new DbError('user', 'create', {}, message, drizzleError));
        await client.flush(1000);

        // Assert
        expect(rawEvent).toContain(`"filename":"${EMAIL}`);
        expect(sent).toHaveLength(1);
        expect(JSON.stringify(sent[0])).not.toContain(EMAIL);
        const values = sent[0]?.exception?.values ?? [];
        expect(values).toHaveLength(3);
        for (const { stacktrace } of values) {
            expect(JSON.stringify(stacktrace?.frames)).toContain('sentry-sql-scrub.test.ts');
        }
    });
});
