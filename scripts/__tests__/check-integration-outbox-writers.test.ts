/**
 * @fileoverview
 * HOS-2780 AC-20: only the integration service writes `integration_event`, and
 * nothing in TypeScript writes `integration_fact` (the translate step may delete).
 * Green on the branch, and broken on purpose over throwaway git trees: each case
 * applies ONE mutation to a green tree.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { run } from '../check-integration-outbox-writers.js';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SERVICE = 'packages/service-core/src/services/integration';

const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Writes `files` (repo-relative path → content) into a fresh git tree. */
function makeTree({ files }: { readonly files: Readonly<Record<string, string>> }): string {
    const root = mkdtempSync(path.join(tmpdir(), 'ac-20-'));
    tempDirs.push(root);
    execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' });
    for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), content);
    }
    return root;
}

/** A green tree: the service writes events and deletes/marks facts; the model requeues. */
const GREEN: Readonly<Record<string, string>> = {
    [`${SERVICE}/insert-integration-events.ts`]:
        'export const w = (tx, rows) => tx.insert(integrationEvents).values(rows);\nexport const d = (tx) => tx.delete(integrationFacts);\n',
    [`${SERVICE}/backfill-integration-events.ts`]:
        'export const b = (tx, rows) => writeIntegrationEventRows({ tx, rows });\n',
    [`${SERVICE}/pseudonymise-integration-data.ts`]:
        'export const p = (tx) => tx.update(integrationEvents).set({ data: {} });\n',
    [`${SERVICE}/delete-expired-integration-events.ts`]:
        'export const r = (tx) => tx.execute(sql`DELETE FROM integration_event WHERE id IN (1)`);\n',
    'packages/db/src/models/integration/fact.ts':
        "export const r = (db) => db.select().from(integrationFacts);\nexport const s = sql`SELECT nextval('integration_event_seq')`;\n",
    'apps/api/src/cron/relay.ts':
        "// tx.insert(integrationEvents) in a comment is not a write\nexport const q = 'SELECT * FROM integration_event';\n",
    'packages/db/test/integration/capture.test.ts':
        "await client.query('UPDATE integration_event SET seq = 1');\nawait client.query('INSERT INTO integration_fact (op) VALUES (1)');\n"
};

const guardOver = (overrides: Readonly<Record<string, string>> = {}) =>
    run({ root: makeTree({ files: { ...GREEN, ...overrides } }) });

describe('AC-20 on the branch', () => {
    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:integration-outbox-writers' }))(
        'is green over the repo',
        () => {
            const { exitCode, output } = run({ root: REPO_ROOT });
            expect(output).toContain('OK:');
            expect(exitCode).toBe(0);
        }
    );

    it('is green on an identifier helper naming another table', () => {
        const { exitCode, output } = guardOver({
            'apps/api/src/other.ts':
                // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
                "export const x = sql`UPDATE ${sql.identifier('integration_event_archive')} SET a = 1`;\nexport const y = sql`SELECT nextval(${sql.identifier('integration_event_seq')})`;\n"
        });
        expect(output).toContain('OK:');
        expect(exitCode).toBe(0);
    });

    it('is green over a tree where only the service writes', () => {
        const { exitCode, output } = guardOver();
        expect(output).toContain('OK:');
        expect(exitCode).toBe(0);
    });
});

describe('AC-20 broken on purpose', () => {
    it.each([
        [
            'a Drizzle event insert',
            'tx.insert(integrationEvents).values(r)',
            'insert integration_event'
        ],
        [
            'a Drizzle event update',
            'tx.update( integrationEvents ).set(x)',
            'update integration_event'
        ],
        ['a Drizzle event delete', 'tx.delete(integrationEvents)', 'delete integration_event'],
        [
            'a raw event insert',
            'sql`INSERT INTO integration_event (seq) VALUES (1)`',
            'insert integration_event'
        ],
        [
            'a quoted, qualified event update',
            'q(\'update public."integration_event" set x=1\')',
            'update integration_event'
        ],
        [
            'an interpolated event delete',
            // The guard reads source text: this is the interpolation spelled in code.
            // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
            'sql`DELETE FROM ${integrationEvents}`',
            'delete integration_event'
        ],
        [
            'a raw fact insert',
            "q('INSERT INTO integration_fact (op) VALUES (1)')",
            'insert integration_fact'
        ],
        ['a Drizzle fact update', 'tx.update(integrationFacts).set(x)', 'update integration_fact'],
        [
            'a fact delete outside the service',
            'tx.delete(integrationFacts)',
            'delete integration_fact'
        ],
        [
            'a Drizzle event insert through a namespace',
            'tx.insert(schema.integrationEvents).values(r)',
            'insert integration_event'
        ],
        [
            'an interpolated, namespaced event insert',
            // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
            'sql`INSERT INTO ${schema.integrationEvents} (seq) VALUES (1)`',
            'insert integration_event'
        ],
        [
            'an UPDATE ONLY of the events',
            "q('UPDATE ONLY integration_event SET data = 1')",
            'update integration_event'
        ],
        [
            'a DELETE FROM ONLY of the events',
            "q('DELETE FROM ONLY public.integration_event')",
            'delete integration_event'
        ],
        [
            'a MERGE INTO the events',
            "q('MERGE INTO integration_event e USING x ON true WHEN MATCHED THEN DELETE')",
            'merge integration_event'
        ],
        [
            'a TRUNCATE of the events',
            "q('TRUNCATE integration_event')",
            'truncate integration_event'
        ],
        [
            'a TRUNCATE TABLE of the facts',
            "q('truncate table only integration_fact')",
            'truncate integration_fact'
        ],
        [
            'a MERGE INTO the facts',
            "q('MERGE INTO integration_fact f USING x ON true WHEN MATCHED THEN DELETE')",
            'merge integration_fact'
        ],
        [
            'an event insert through sql.identifier',
            // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
            "sql`INSERT INTO ${sql.identifier('integration_event')} (seq) VALUES (1)`",
            'insert integration_event'
        ],
        [
            'a fact update through a double-quoted identifier helper',
            // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
            'sql`UPDATE ${ sql.identifier("integration_fact") } SET op = 1`',
            'update integration_fact'
        ],
        [
            'an event delete through a bare identifier helper',
            // biome-ignore lint/suspicious/noTemplateCurlyInString: source text under test
            "sql`DELETE FROM ${identifier('integration_event')}`",
            'delete integration_event'
        ]
    ])('is red on %s in another package', (_name, code, expected) => {
        const { exitCode, output } = guardOver({
            'apps/api/src/rogue.ts': `export const x = ${code};\n`
        });
        expect(output).toContain('apps/api/src/rogue.ts:1');
        expect(output).toContain(expected);
        expect(exitCode).toBe(1);
    });

    it('is red on an event insert in another file of the integration service', () => {
        const { exitCode, output } = guardOver({
            [`${SERVICE}/translate.ts`]:
                'export const x = (tx) => tx.insert(integrationEvents).values({});\n'
        });
        expect(output).toContain(`${SERVICE}/translate.ts:1  insert integration_event`);
        expect(exitCode).toBe(1);
    });

    it.each([
        ['an event update', 'tx.update(integrationEvents).set({})', 'update integration_event'],
        ['an event delete', 'tx.delete(integrationEvents)', 'delete integration_event']
    ])('is red on %s in another file of the integration service', (_name, code, expected) => {
        const { exitCode, output } = guardOver({
            [`${SERVICE}/backfill-integration-events.ts`]: `export const x = (tx) => ${code};\n`
        });
        expect(output).toContain(`${SERVICE}/backfill-integration-events.ts:1  ${expected}`);
        expect(exitCode).toBe(1);
    });

    it('is red when the retention file updates or the pseudonymisation file deletes', () => {
        const { exitCode, output } = guardOver({
            [`${SERVICE}/delete-expired-integration-events.ts`]:
                'export const x = sql`UPDATE integration_event SET data = 1`;\n',
            [`${SERVICE}/pseudonymise-integration-data.ts`]:
                'export const y = (tx) => tx.delete(integrationEvents);\n'
        });
        expect(output).toContain(
            'delete-expired-integration-events.ts:1  update integration_event'
        );
        expect(output).toContain('pseudonymise-integration-data.ts:1  delete integration_event');
        expect(exitCode).toBe(1);
    });

    it.each([
        'scripts/backfill-events.ts',
        'apps/api/scripts/fix-events.ts'
    ])('is red on a raw event insert in %s', (file) => {
        const { exitCode, output } = guardOver({
            [file]: 'await db.execute(sql`INSERT INTO integration_event (seq) VALUES (1)`);\n'
        });
        expect(output).toContain(`${file}:1  insert integration_event`);
        expect(exitCode).toBe(1);
    });

    it.each([
        [
            'a TRUNCATE of the events',
            'sql`TRUNCATE TABLE integration_event`',
            'truncate integration_event'
        ],
        [
            'a MERGE INTO the facts',
            'sql`MERGE INTO integration_fact f USING x ON true`',
            'merge integration_fact'
        ]
    ])('is red on %s even in the writer file', (_name, code, expected) => {
        const { exitCode, output } = guardOver({
            [`${SERVICE}/insert-integration-events.ts`]: `export const x = ${code};\n`
        });
        expect(output).toContain(`${SERVICE}/insert-integration-events.ts:1  ${expected}`);
        expect(exitCode).toBe(1);
    });

    it('is red on a fact insert even inside the integration service', () => {
        const { exitCode, output } = guardOver({
            [`${SERVICE}/rogue.ts`]:
                'export const x = (tx) => tx.insert(integrationFacts).values({});\n'
        });
        expect(output).toContain(`${SERVICE}/rogue.ts:1  insert integration_fact`);
        expect(exitCode).toBe(1);
    });

    it('is red on a fact update in another db model file', () => {
        const { exitCode, output } = guardOver({
            'packages/db/src/models/integration/integration-event.model.ts':
                'export const x = (db) => db.update(integrationFacts).set({ failedAt: null });\n'
        });
        expect(output).toContain('integration-event.model.ts:1  update integration_fact');
        expect(exitCode).toBe(1);
    });

    it('is red on a fact delete or insert in the fact model file', () => {
        const { exitCode, output } = guardOver({
            'packages/db/src/models/integration/integration-fact.model.ts':
                'export const d = (db) => db.delete(integrationFacts);\nexport const i = (db) => db.insert(integrationFacts);\n'
        });
        expect(output).toContain('integration-fact.model.ts:1  delete integration_fact');
        expect(output).toContain('integration-fact.model.ts:2  insert integration_fact');
        expect(exitCode).toBe(1);
    });

    it('reports the line of the write', () => {
        const { output } = guardOver({
            'packages/schemas/src/x.ts':
                "const a = 1;\n\nexport const w = sql`UPDATE integration_fact SET op = 'x'`;\n"
        });
        expect(output).toContain('packages/schemas/src/x.ts:3  update integration_fact');
    });

    it('fails loud when the integration service folder is gone', () => {
        const files = Object.fromEntries(
            Object.entries(GREEN).filter(([file]) => !file.startsWith(`${SERVICE}/`))
        );
        const { exitCode, output } = run({ root: makeTree({ files }) });
        expect(output).toContain('ERROR:');
        expect(exitCode).toBe(1);
    });
});
