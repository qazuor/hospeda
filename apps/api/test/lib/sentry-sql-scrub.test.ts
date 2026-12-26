/**
 * @file sentry-sql-scrub.test.ts
 * @description HOS-3615 (AC-F0-4.5): a database error carries the statement, its
 * parameters and the offending value. None of them may reach Sentry, while the
 * error type, the real stack and the tags must survive. The scrub fails closed: a
 * database message is replaced whole, and only schema metadata is added back.
 */
import { DbError } from '@repo/db/utils';
import type { ErrorEvent, StackFrame } from '@sentry/node';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@sentry/node', async (importOriginal) => await importOriginal());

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

/** The shape node-postgres reports: values in `message`/`detail`, metadata in fields. */
const driverError = (message: string, fields: Record<string, unknown> = {}): Error =>
    Object.assign(new Error(message), { severity: 'ERROR', ...fields });

/** The exact wrapping the models produce: DbError -> Drizzle -> driver. */
const wrappedDbError = ({
    driver,
    entity = 'user',
    method = 'create'
}: {
    driver: Error;
    entity?: string;
    method?: string;
}): DbError =>
    new DbError(entity, method, {}, FAILED_QUERY, new Error(FAILED_QUERY, { cause: driver }));

/** Runs an error through the real SDK and returns the event before and after the scrub. */
const captureWithSdk = async (
    error: unknown
): Promise<{ raw: string; event: ErrorEvent | undefined }> => {
    const Sentry = await vi.importActual<typeof import('@sentry/node')>('@sentry/node');
    let raw = '';
    let event: ErrorEvent | undefined;
    const client = new Sentry.NodeClient({
        dsn: 'https://public@o1.ingest.sentry.io/1',
        integrations: [Sentry.linkedErrorsIntegration()],
        stackParser: Sentry.defaultStackParser,
        transport: () => ({ send: async () => ({}), flush: async () => true }),
        beforeSend: (built, hint) => {
            raw = JSON.stringify(built);
            event = scrubSqlFromEvent(built, hint);
            return null;
        }
    });
    client.init();
    const scope = new Sentry.Scope();
    scope.setClient(client);
    scope.captureException(error);
    await client.flush(1000);
    return { raw, event };
};

describe('scrubSqlFromEvent (HOS-3615)', () => {
    describe('messages', () => {
        it('replaces a multi-line statement and its parameters, and names operation and table', () => {
            expect(scrubValue(`Failed for ${EMAIL}: ${FAILED_QUERY}`)).toBe(
                'Failed query: [redacted] (operation insert, table users)'
            );
        });

        it('replaces event.message', () => {
            const event = scrubSqlFromEvent({ message: FAILED_QUERY } as unknown as ErrorEvent);

            expect(event.message).toBe('Failed query: [redacted] (operation insert, table users)');
        });

        it.each([
            [`Key (email)=(${EMAIL}) already exists.`, 'Database error: [redacted] (column email)'],
            [
                `Key (owner_id, phone)=(7, ${PHONE}) is not present in table "users".`,
                'Database error: [redacted] (column owner_id, phone)'
            ],
            [
                'Key (name)=(Ana (la\nnueva) Perez) already exists.',
                'Database error: [redacted] (column name)'
            ],
            [`Key (email)=(${EMAIL}`, 'Database error: [redacted] (column email)'],
            [
                `Key ("displayName", city)=(${EMAIL}, x) already exists.`,
                'Database error: [redacted] (column "displayName", city)'
            ],
            [`Key ("odd name")=(${EMAIL}) x`, 'Database error: [redacted]'],
            [`Key (lower(email::text))=(${EMAIL}) x`, 'Database error: [redacted]'],
            [`Failing row contains (1, ${EMAIL}, null).`, 'Database error: [redacted]'],
            [`invalid input syntax for type uuid: "${EMAIL}"`, 'Database error: [redacted]'],
            [`invalid input value for enum role: "${EMAIL}"`, 'Database error: [redacted]'],
            [`value "${PHONE}" is out of range for type integer`, 'Database error: [redacted]'],
            [`date/time field value out of range: "${EMAIL}"`, 'Database error: [redacted]'],
            [`malformed array literal: "${EMAIL}"`, 'Database error: [redacted]']
        ])('replaces a Postgres text even without the error object: %s', (raw, expected) => {
            expect(scrubValue(raw)).toBe(expected);
        });

        it('replaces a driver message of unknown shape because of what the error IS', () => {
            // Arrange: no known wording, only the driver's structured fields.
            const error = driverError(`some future wording about ${EMAIL}`, {
                code: '22P99',
                table: 'users'
            });

            // Act
            const event = scrubSqlFromEvent(eventWith([{ type: 'error', value: error.message }]), {
                originalException: error
            });

            // Assert
            expect(event.exception?.values?.[0]?.value).toBe(
                'Database error: [redacted] (SQLSTATE 22P99, table users)'
            );
        });

        it.each([
            'Cannot read properties of undefined (reading "id")',
            'Key not found (email)',
            'invalid input: the form is incomplete',
            'The query failed: try again'
        ])('leaves an ordinary message untouched: %s', (message) => {
            const event = eventWith([{ type: 'Error', value: message }]);

            const result = scrubSqlFromEvent(event, { originalException: new Error(message) });

            expect(result.exception?.values?.[0]?.value).toBe(message);
            expect(result.fingerprint).toBeUndefined();
            expect(result.tags).toBeUndefined();
        });

        it('does not take a system error code for a SQLSTATE', () => {
            const error = Object.assign(new Error('write EPIPE'), {
                code: 'EPIPE',
                detail: 'socket closed'
            });

            const event = scrubSqlFromEvent(eventWith([{ type: 'Error', value: error.message }]), {
                originalException: error
            });

            expect(event.exception?.values?.[0]?.value).toBe('write EPIPE');
        });
    });

    describe('structured data', () => {
        it('redacts by key the values of a serialized database error', () => {
            // Arrange
            const event = {
                extra: {
                    data: {
                        label: 'sweep',
                        error: {
                            entity: 'user',
                            method: 'create',
                            params: { email: EMAIL },
                            query: `select '${EMAIL}'`,
                            cause: {
                                code: '23505',
                                table: 'users',
                                severity: 'ERROR',
                                message: `odd wording ${EMAIL}`,
                                detail: `odd detail ${EMAIL}`,
                                where: `COPY users, line 1: "${EMAIL}"`,
                                parameters: [EMAIL, PHONE]
                            }
                        }
                    }
                }
            } as unknown as ErrorEvent;

            // Act
            const result = scrubSqlFromEvent(event);

            // Assert
            expect(JSON.stringify(result)).not.toMatch(/ana\.perez|555123/);
            expect(result.extra).toMatchObject({
                data: {
                    label: 'sweep',
                    error: {
                        entity: 'user',
                        method: 'create',
                        cause: { code: '23505', table: 'users', severity: 'ERROR' }
                    }
                }
            });
        });

        it('keeps the same keys of an object that is not a database error', () => {
            const extra = { filter: { query: 'hotel', where: 'Colon', detail: 'short' } };

            const result = scrubSqlFromEvent({ extra } as unknown as ErrorEvent);

            expect(result.extra).toEqual(extra);
        });

        it('redacts the request query of a database event: it carries the same value', () => {
            const event = eventWith([{ type: 'Error', value: FAILED_QUERY }]);
            event.contexts = { request: { method: 'GET', query: { email: EMAIL } } };

            const result = scrubSqlFromEvent(event);

            expect(result.contexts).toEqual({ request: { method: 'GET', query: '[redacted]' } });
        });

        it('scrubs text in extra, contexts, tags and breadcrumbs', () => {
            const event = {
                extra: { data: { note: FAILED_QUERY, attempts: [FAILED_QUERY], count: 3 } },
                contexts: { job: { error: FAILED_QUERY } },
                tags: { reason: FAILED_QUERY, module: 'x' },
                breadcrumbs: [{ category: 'db', message: FAILED_QUERY }]
            } as unknown as ErrorEvent;

            const result = scrubSqlFromEvent(event);

            expect(result.extra).toEqual({
                data: {
                    note: 'Failed query: [redacted]',
                    attempts: ['Failed query: [redacted]'],
                    count: 3
                }
            });
            expect(result.contexts).toEqual({ job: { error: 'Failed query: [redacted]' } });
            expect(result.tags).toEqual({ reason: 'Failed query: [redacted]', module: 'x' });
            expect(result.breadcrumbs?.[0]?.message).toBe('Failed query: [redacted]');
        });
    });

    describe('stack frames', () => {
        it('drops the frames the SDK builds from the message, whatever they look like', async () => {
            // Arrange: relative, absolute, URL-encoded and location-bearing lines.
            const texts = [
                `llamame at ${EMAIL}`,
                `at ${EMAIL}:12:3`,
                'at casa (/home/ana.perez/nota.txt:4:5)',
                'at file:///home/ana.perez%20gomez/x:1:2'
            ];
            const error = new Error(`Failed query: select 1\nparams: ${texts.join('\n')}`);

            // Act
            const { raw, event } = await captureWithSdk(error);

            // Assert
            const rawFrames = JSON.parse(raw).exception.values[0].stacktrace.frames;
            const frames = event?.exception?.values?.[0]?.stacktrace?.frames;
            expect(JSON.stringify(rawFrames)).toContain('ana.perez');
            expect(JSON.stringify(event)).not.toContain('ana.perez');
            expect(rawFrames).toHaveLength((frames?.length ?? 0) + texts.length);
        });

        it.each([
            ['a native call', `at ${EMAIL} (native)`],
            ['a file without a location', `at ${EMAIL} (${EMAIL})`],
            ['a name the SDK strips', `at ${EMAIL} captureException (${EMAIL}:1:2)`],
            ['a stripped name last', `at ${EMAIL}\nat sentryWrapped`],
            ['a stripped name first', `at captureException\nat ${EMAIL}`],
            ['two stripped names', `at captureException\nat captureMessage\nat ${EMAIL}:3:4`],
            ['a method', `at Object.${EMAIL} [as casa] (/casa/ana.perez.ts:1:2)`],
            ['an async call', `at async ${EMAIL} (/casa/ana.perez.ts:1:2)`],
            ['a data URI', `at data:text/ana.perez,x:1:2`],
            ['an indented line', `    at ${EMAIL} (/casa/ana.perez.ts:1:2)`],
            ['more lines than the parser reads', `at ${EMAIL}\n`.repeat(60)]
        ])('lets nothing through when the message contains %s', async (_label, text) => {
            const { event } = await captureWithSdk(
                new Error(`Failed query: select 1\nparams: x\n${text}`)
            );

            expect(event?.exception?.values).toHaveLength(1);
            expect(JSON.stringify(event)).not.toContain('ana.perez');
        });

        it('drops a native frame that inherited its file from the message', async () => {
            // Arrange: the SDK gives a frame without a file the file of the newest one.
            const error = new Error(`Failed query: select 1\nat ${EMAIL}`);
            error.stack = `Error: ${error.message}\n    at Array.map (native)\n    at handler (/app/index.js:1:2)`;

            // Act
            const { raw, event } = await captureWithSdk(error);

            // Assert
            expect(raw).toContain(`"filename":"${EMAIL}"`);
            expect(JSON.stringify(event)).not.toContain('ana.perez');
            expect(event?.exception?.values?.[0]?.stacktrace?.frames).toEqual([
                expect.objectContaining({ filename: '/app/index.js', lineno: 1 })
            ]);
        });

        it('keeps every code frame, in order, even when the message names its file', async () => {
            // Arrange
            const error = new Error(
                'Failed query: select 1\nparams: at /app/src/services/user.ts\nat index.js'
            );
            error.stack = [
                `Error: ${error.message}`,
                '    at createUser (/app/src/services/user.ts:12:3)',
                '    at new Promise (<anonymous>)',
                '    at handler (index.js:8:2)',
                '    at process.x (node:internal/process/task_queues:105:5)'
            ].join('\n');

            // Act
            const { event } = await captureWithSdk(error);

            // Assert
            const frames = event?.exception?.values?.[0]?.stacktrace?.frames;
            expect(frames?.map(({ filename, lineno }) => [filename, lineno])).toEqual([
                ['node:internal/process/task_queues', 105],
                ['index.js', 8],
                ['<anonymous>', undefined],
                ['/app/src/services/user.ts', 12]
            ]);
        });

        it('fails closed when the stack does not start with the current message', async () => {
            // Arrange: the message was rewritten, the stack still holds the first one.
            const error = new Error(
                `Failed query: x\nat ${EMAIL}:1:2\nat casa (/casa/ana.perez.ts:3:4)`
            );
            error.stack += '\n    at relative (services/user.ts:7:1)\n    at odd (no code:7:1)';
            error.message = 'Failed query: rewritten';

            // Act
            const { raw, event } = await captureWithSdk(error);

            // Assert
            expect(raw).toContain('ana.perez');
            expect(JSON.stringify(event)).not.toContain('ana.perez');
            const files = event?.exception?.values?.[0]?.stacktrace?.frames?.map(
                ({ filename }) => filename
            );
            expect(files).toContain('services/user.ts');
            expect(files).not.toContain('no code');
            expect(files?.some((file) => file?.endsWith('sentry-sql-scrub.test.ts'))).toBe(true);
        });

        it('trusts only the separated stack when there is one', () => {
            const error = new Error('Failed query: x');
            error.stack = `Error: ${error.message}\n    at createUser (/app/src/services/user.ts:12)`;
            const stranger: StackFrame = { filename: '/app/other.js', function: 'z', lineno: 1 };

            const event = scrubSqlFromEvent(
                eventWith([
                    { type: 'Error', value: error.message, frames: [stranger, REAL_FRAME] }
                ]),
                { originalException: error }
            );

            expect(event.exception?.values?.[0]?.stacktrace?.frames).not.toContainEqual(stranger);
        });

        it('fails closed without the original error: only located code frames survive', () => {
            const frames: StackFrame[] = [
                { filename: 'index.js', function: 'handler', lineno: 8 },
                { filename: '/app/named.js', function: 'other', lineno: 8 },
                { filename: '/app/ok.js', function: 'casa ana', lineno: 8 },
                { filename: '/app/ok.js', function: 'noLine' },
                REAL_FRAME
            ];

            const event = scrubSqlFromEvent(
                eventWith([
                    {
                        type: 'DbError',
                        value: 'Failed query: x\nparams: at casa%20ana (/app/named.js:8:1)',
                        frames
                    }
                ])
            );

            expect(event.exception?.values?.[0]?.stacktrace?.frames).toEqual([
                frames[0],
                REAL_FRAME
            ]);
        });

        it('leaves the frames of an ordinary error alone', () => {
            const frames: StackFrame[] = [{ filename: '<anonymous>', function: 'Array.map' }];

            const event = scrubSqlFromEvent(eventWith([{ type: 'Error', value: 'boom', frames }]));

            expect(event.exception?.values?.[0]?.stacktrace?.frames).toEqual(frames);
        });
    });

    describe('through the real SDK', () => {
        it('leaves no value from a wrapped database error, and keeps type, stack and metadata', async () => {
            // Arrange: "at x" inside a value becomes a stack frame named after it.
            const driver = driverError(`duplicate key\nat ${EMAIL}`, {
                code: '23505',
                table: 'users',
                constraint: 'users_email_unique',
                detail: `Key (email)=(${EMAIL}) already exists.`
            });

            // Act
            const { raw, event } = await captureWithSdk(wrappedDbError({ driver }));

            // Assert
            expect(raw).toContain(`"filename":"${EMAIL}`);
            expect(JSON.stringify(event)).not.toMatch(/ana\.perez|555123|segunda linea|llamame/);
            const values = event?.exception?.values ?? [];
            expect(values).toHaveLength(3);
            expect(values.map((v) => v.type)).toContain('DbError');
            for (const { value, stacktrace } of values) {
                expect(value).toContain('SQLSTATE 23505');
                expect(value).toContain('constraint users_email_unique');
                // The real frames survive: this file is where the errors were built.
                expect(
                    stacktrace?.frames?.some((f) =>
                        f.filename?.endsWith('sentry-sql-scrub.test.ts')
                    )
                ).toBe(true);
            }
            expect(event?.tags).toMatchObject({
                db_entity: 'user',
                db_operation: 'create',
                db_sqlstate: '23505',
                db_table: 'users',
                db_constraint: 'users_email_unique'
            });
        });

        it('finds the database error a ServiceError keeps in `details`', async () => {
            const driver = driverError(`odd wording ${EMAIL}`, { code: '40001' });
            const serviceError = Object.assign(new Error(`An error occurred: ${EMAIL}`), {
                code: 'INTERNAL_ERROR',
                details: driver
            });

            const { event } = await captureWithSdk(serviceError);

            expect(JSON.stringify(event)).not.toContain(EMAIL);
            expect(event?.tags).toMatchObject({ db_sqlstate: '40001' });
        });

        it('gives different failures a different fingerprint, and equal ones the same', async () => {
            const build = (entity: string, method: string, code: string, email: string) =>
                wrappedDbError({
                    entity,
                    method,
                    driver: driverError(`x ${email}`, { code })
                });
            const fingerprintOf = async (error: Error) =>
                JSON.stringify((await captureWithSdk(error)).event?.fingerprint);

            const base = await fingerprintOf(build('user', 'create', '23505', EMAIL));

            expect(base).toContain('{{ default }}');
            expect(await fingerprintOf(build('user', 'create', '23505', 'b@x.com'))).toBe(base);
            expect(await fingerprintOf(build('event', 'create', '23505', EMAIL))).not.toBe(base);
            expect(await fingerprintOf(build('user', 'update', '23505', EMAIL))).not.toBe(base);
            expect(await fingerprintOf(build('user', 'create', '40001', EMAIL))).not.toBe(base);
        });
    });
});
