/**
 * @file check-integration-outbox-writers.ts
 * @description HOS-2780 AC-20: the outbound integrations outbox has exactly the
 * writers the design allows.
 *
 * - `integration_event` is INSERTed ONLY by
 *   `packages/service-core/src/services/integration/insert-integration-events.ts`,
 *   whose writers run under the relay advisory lock and assign
 *   `seq = nextval(...)`. Any other writer would break the guarantee that `seq`
 *   never goes back below a served value (D-1). The historical backfill (PR 5) writes
 *   through the same file (`writeIntegrationEventRows`, under the same lock), never
 *   on its own. An event UPDATE is allowed ONLY in the pseudonymisation file and an
 *   event DELETE ONLY in the retention file (PR 5); the append-only trigger gates
 *   both further (their session flags).
 * - `integration_fact` is inserted ONLY by the capture trigger (D-2,
 *   `packages/db/src/migrations/extras/061-*.sql`); no TypeScript inserts into it.
 *   The integration service deletes the facts it translated and marks failed ones
 *   (UPDATE of `failed_at`); `IntegrationFactModel.requeueFailedFacts` (its own file
 *   in `packages/db`) clears that mark. Nothing else updates or deletes a fact.
 *
 * ## The predicate (what a red proves, and nothing more)
 *
 * A production code file (`apps/*\/src/**`, `packages/*\/src/**`, `scripts/**` or
 * `apps/*\/scripts/**`, extensions
 * `.ts .tsx .mts .cts .js .jsx .mjs .cjs`; test files and `test`/`__tests__`
 * folders excluded), with its comments blanked out, fails when it spells:
 * - a Drizzle write: `.insert(integrationEvents`, `.update(integrationEvents`,
 *   `.delete(integrationEvents` (same for `integrationFacts`), the table object
 *   optionally reached through a namespace (`.insert(schema.integrationEvents`);
 * - or a raw SQL write: `INSERT INTO`, `UPDATE [ONLY]`, `DELETE FROM [ONLY]`,
 *   `MERGE INTO` or `TRUNCATE [TABLE] [ONLY]` followed by `integration_event` /
 *   `integration_fact` (optionally quoted or `public.`-qualified, never
 *   `integration_event_seq`), by an interpolated `${integrationEvents}` /
 *   `${integrationFacts}` (namespace allowed) or by an interpolated identifier helper
 *   naming the table as a literal (`${sql.identifier('integration_event')}`, any
 *   receiver, any quote).
 *
 * An event INSERT is allowed only in the writer file, an event UPDATE only in the
 * pseudonymisation file, an event DELETE only in the retention file; fact deletes and
 * updates inside the integration service folder; a fact update also in the fact model
 * file; a fact insert nowhere. A MERGE or a TRUNCATE of either table is allowed nowhere.
 *
 * NOT seen, on purpose: a table name built at runtime (including
 * `sql.identifier(name)` over a variable), a write through a variable holding the
 * table object, a TRUNCATE naming the table after another one
 * (`TRUNCATE a, integration_event`), and SQL files (the capture trigger IS the fact
 * writer).
 *
 * ## Fails loud
 *
 * A tree without the integration service folder or without any production code
 * file is a moved package or a wrong cwd, never a clean tree.
 *
 * ## Positive control
 *
 * `run({ root })` takes any tree: `scripts/__tests__/check-integration-outbox-writers.test.ts`
 * breaks it on purpose over throwaway git trees and sees it red.
 *
 * Exit codes: 0 = clean; 1 = a forbidden writer, or a check that cannot be enforced.
 */

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { withoutComments } from './check-billing-verticals-boundary.js';

const CODE_FILE = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
const PRODUCTION_FILE = /^(?:(?:apps|packages)\/[^/]+\/src\/|scripts\/|apps\/[^/]+\/scripts\/)/;
const TEST_FILE = /(?:^|\/)(?:test|tests|__tests__|__mocks__)\/|\.(?:test|spec)\.[cm]?[jt]sx?$/;

/** The folder allowed to update/delete `integration_event` and delete/mark `integration_fact`. */
export const INTEGRATION_SERVICE_DIR = 'packages/service-core/src/services/integration/';

/** The ONLY file allowed to INSERT into `integration_event` (it holds the lock and `nextval`). */
export const INTEGRATION_EVENT_WRITER_FILE = `${INTEGRATION_SERVICE_DIR}insert-integration-events.ts`;

/** The ONLY file allowed to UPDATE `integration_event` (the `data` of a closed account). */
export const INTEGRATION_EVENT_PSEUDONYMISE_FILE = `${INTEGRATION_SERVICE_DIR}pseudonymise-integration-data.ts`;

/** The ONLY file allowed to DELETE from `integration_event` (the 400-day retention). */
export const INTEGRATION_EVENT_RETENTION_FILE = `${INTEGRATION_SERVICE_DIR}delete-expired-integration-events.ts`;

/** The only file allowed each verb on `integration_event`. */
const EVENT_WRITER_BY_VERB: Readonly<Record<'insert' | 'update' | 'delete', string>> = {
    insert: INTEGRATION_EVENT_WRITER_FILE,
    update: INTEGRATION_EVENT_PSEUDONYMISE_FILE,
    delete: INTEGRATION_EVENT_RETENTION_FILE
};

/** The model whose `requeueFailedFacts` clears a fact's failure mark (UPDATE only). */
export const INTEGRATION_FACT_MODEL_FILE =
    'packages/db/src/models/integration/integration-fact.model.ts';

type Table = 'integration_event' | 'integration_fact';
type Verb = 'insert' | 'update' | 'delete' | 'merge' | 'truncate';

/** One forbidden write. */
export interface OutboxWrite {
    readonly file: string;
    readonly line: number;
    readonly table: Table;
    readonly verb: Verb;
}

const IDENTIFIER: Readonly<Record<Table, string>> = {
    integration_event: 'integrationEvents',
    integration_fact: 'integrationFacts'
};

/** Builds the write patterns of one table; group 1 (Drizzle) or 2 (SQL) holds the verb. */
function writePattern(table: Table): RegExp {
    // `schema.integrationEvents` reaches the same table object as the bare import.
    const id = `(?:[\\w$]+\\.)*${IDENTIFIER[table]}`;
    const sqlName = `(?:"?public"?\\.)?"?${table}(?![\\w])"?`;
    // `${sql.identifier('integration_event')}`: the name as a string literal handed to an
    // identifier helper (any receiver), never `integration_event_seq`.
    const identifierCall = `\\$\\{\\s*(?:[\\w$]+\\.)*identifier\\(\\s*['"\`]${table}['"\`]\\s*\\)\\s*\\}`;
    const sqlVerb =
        'INSERT\\s+INTO|UPDATE(?:\\s+ONLY)?|DELETE\\s+FROM(?:\\s+ONLY)?|MERGE\\s+INTO|TRUNCATE(?:\\s+TABLE)?(?:\\s+ONLY)?';
    return new RegExp(
        `\\.(insert|update|delete)\\(\\s*${id}\\b|\\b(${sqlVerb})\\s+(?:${sqlName}|\\$\\{\\s*${id}\\s*\\}|${identifierCall})`,
        'gi'
    );
}

const PATTERNS: Readonly<Record<Table, RegExp>> = {
    integration_event: writePattern('integration_event'),
    integration_fact: writePattern('integration_fact')
};

function verbOf(match: RegExpExecArray): Verb {
    const raw = (match[1] ?? match[2] ?? '').toLowerCase();
    if (raw.startsWith('insert')) return 'insert';
    if (raw.startsWith('update')) return 'update';
    if (raw.startsWith('merge')) return 'merge';
    if (raw.startsWith('truncate')) return 'truncate';
    return 'delete';
}

/** Whether `file` may perform `verb` on `table`. */
function isAllowed(args: { readonly file: string; readonly table: Table; readonly verb: Verb }) {
    const inService = args.file.startsWith(INTEGRATION_SERVICE_DIR);
    if (args.verb === 'merge' || args.verb === 'truncate') return false;
    if (args.table === 'integration_event') {
        return args.file === EVENT_WRITER_BY_VERB[args.verb];
    }
    if (args.verb === 'insert') return false;
    if (inService) return true;
    return args.verb === 'update' && args.file === INTEGRATION_FACT_MODEL_FILE;
}

/**
 * The forbidden outbox writes in one file's source.
 *
 * @returns Every forbidden write with its line, empty when the file is clean
 */
export function findOutboxWrites(args: {
    readonly file: string;
    readonly source: string;
}): readonly OutboxWrite[] {
    const code = withoutComments(args.source);
    const found: OutboxWrite[] = [];
    for (const table of Object.keys(PATTERNS) as Table[]) {
        const pattern = new RegExp(PATTERNS[table].source, PATTERNS[table].flags);
        for (let match = pattern.exec(code); match; match = pattern.exec(code)) {
            const verb = verbOf(match);
            if (isAllowed({ file: args.file, table, verb })) continue;
            found.push({
                file: args.file,
                line: code.slice(0, match.index).split('\n').length,
                table,
                verb
            });
        }
    }
    return found;
}

/** The files git sees under `root`. */
function listFiles({ root }: { readonly root: string }): readonly string[] {
    const out = execFileSync('git', ['ls-files', '-co', '--exclude-standard', '-z'], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024
    });
    return out
        .split('\0')
        .filter((file) => file !== '' && !/(^|\/)(node_modules|dist)\//.test(file));
}

/**
 * Runs the check and renders its report.
 *
 * @param args.root - Repo root (defaults to the cwd)
 * @returns The exit code and the report text
 */
export function run(args: { readonly root?: string } = {}): {
    readonly exitCode: 0 | 1;
    readonly output: string;
} {
    const root = resolve(args.root ?? process.cwd());
    const lines = ['=== HOS-2780 AC-20 — integration outbox writers ==='];
    const fail = (message: string) => {
        lines.push(`ERROR: ${message}`);
        return { exitCode: 1 as const, output: lines.join('\n') };
    };

    const files = listFiles({ root }).filter(
        (file) => CODE_FILE.test(file) && PRODUCTION_FILE.test(file) && !TEST_FILE.test(file)
    );
    if (!files.some((file) => file.startsWith(INTEGRATION_SERVICE_DIR))) {
        return fail(
            `no code file under ${INTEGRATION_SERVICE_DIR} in ${root}. Fix the guard or the cwd; a moved writer is not a clean tree.`
        );
    }

    const writes = files.flatMap((file) =>
        findOutboxWrites({ file, source: readFileSync(join(root, file), 'utf8') })
    );
    if (writes.length > 0) {
        lines.push(
            `FAIL: ${writes.length} forbidden outbox write(s). integration_event is inserted only by ` +
                `${INTEGRATION_EVENT_WRITER_FILE}, updated only by ${INTEGRATION_EVENT_PSEUDONYMISE_FILE} and ` +
                `deleted only by ${INTEGRATION_EVENT_RETENTION_FILE}; integration_fact is inserted only by the ` +
                'capture trigger, deleted and marked failed only by the translate step, and requeued only by ' +
                `${INTEGRATION_FACT_MODEL_FILE}.`
        );
        for (const w of writes) lines.push(`  ${w.file}:${w.line}  ${w.verb} ${w.table}`);
        return { exitCode: 1, output: lines.join('\n') };
    }

    lines.push(
        `OK: ${files.length} production code file(s) scanned; only ${INTEGRATION_SERVICE_DIR} writes the integration outbox.`
    );
    return { exitCode: 0, output: lines.join('\n') };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const { exitCode, output } = run();
    (exitCode === 0 ? console.log : console.error)(output);
    process.exit(exitCode);
}
