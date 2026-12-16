/**
 * @fileoverview
 * HOS-2780: `app.integration_capture` is only set per transaction. Green on the
 * branch, and broken on purpose over throwaway git trees: each case applies ONE
 * mutation to a green tree.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { CAPTURE_TRIGGER_FILE, run } from '../check-integration-capture-flag-local.js';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Writes `files` (repo-relative path → content) into a fresh git tree. */
function makeTree({ files }: { readonly files: Readonly<Record<string, string>> }): string {
    const root = mkdtempSync(path.join(tmpdir(), 'capture-flag-'));
    tempDirs.push(root);
    execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' });
    for (const [file, content] of Object.entries(files)) {
        mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
        writeFileSync(path.join(root, file), content);
    }
    return root;
}

/** A green tree: every set is transaction-local; comments may say anything. */
const GREEN: Readonly<Record<string, string>> = {
    [CAPTURE_TRIGGER_FILE]:
        "-- SET app.integration_capture = 'off' in a comment is not a set\nSELECT current_setting('app.integration_capture', true);\n",
    'packages/seed/src/bulk.ts':
        "await tx.execute(sql`SET LOCAL app.integration_capture = 'off'`);\nawait tx.execute(sql`SELECT set_config('app.integration_capture', 'off', true)`);\n",
    'packages/db/test/capture.test.ts':
        "// SET app.integration_capture = 'off'\nawait c.query(\"SET LOCAL app.integration_capture = 'off'\");\n"
};

const guardOver = (overrides: Readonly<Record<string, string>> = {}) =>
    run({ root: makeTree({ files: { ...GREEN, ...overrides } }) });

describe('capture flag guard on the branch', () => {
    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:integration-capture-flag-local' }))(
        'is green over the repo',
        () => {
            const { exitCode, output } = run({ root: REPO_ROOT });
            expect(output).toContain('OK:');
            expect(exitCode).toBe(0);
        }
    );

    it('is green over a tree with only transaction-local sets', () => {
        const { exitCode, output } = guardOver();
        expect(output).toContain('OK:');
        expect(exitCode).toBe(0);
    });
});

describe('capture flag guard broken on purpose', () => {
    it.each([
        ['a bare SET', "sql`SET app.integration_capture = 'off'`"],
        ['a SET SESSION', "sql`set session app.integration_capture to 'off'`"],
        [
            'set_config with false',
            "sql`SELECT set_config('app.integration_capture', 'off', false)`"
        ],
        [
            'set_config with a variable',
            "sql`SELECT set_config('app.integration_capture', 'off', ${isLocal})`"
        ]
    ])('is red on %s in code', (_name, code) => {
        const { exitCode, output } = guardOver({
            'packages/seed/src/rogue.ts': `const a = 1;\nawait tx.execute(${code});\n`
        });
        expect(output).toContain('packages/seed/src/rogue.ts:2');
        expect(exitCode).toBe(1);
    });

    it('is red on a session-level set in SQL, tests included', () => {
        const { exitCode, output } = guardOver({
            'packages/db/src/migrations/extras/099-rogue.sql':
                "ALTER DATABASE hospeda SET app.integration_capture = 'off';\n",
            'packages/db/test/rogue.test.ts':
                'await c.query("SET app.integration_capture = \'off\'");\n'
        });
        expect(output).toContain('099-rogue.sql:1');
        expect(output).toContain('rogue.test.ts:1');
        expect(exitCode).toBe(1);
    });

    it('fails loud when the capture trigger extra is gone', () => {
        const files = { ...GREEN };
        delete (files as Record<string, string>)[CAPTURE_TRIGGER_FILE];
        const { exitCode, output } = run({ root: makeTree({ files }) });
        expect(output).toContain('ERROR:');
        expect(exitCode).toBe(1);
    });
});
