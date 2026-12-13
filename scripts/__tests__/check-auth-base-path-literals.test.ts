/**
 * @fileoverview TEST:HOS-2766 (AC-17): the base-path literals guard goes red on
 * a hand-written Better Auth base path, stays green on comments and on paths
 * built from the constants, and keeps its declared blind spots honest.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    findAuthBasePathLiterals,
    MIN_SCANNED_FILES,
    run,
    SCAN_ROOT
} from '../check-auth-base-path-literals.js';

const tempDirs: string[] = [];

afterEach(() => {
    for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Create a temporary tree holding the given files under `apps/api/src`. */
function makeTree({ files }: { readonly files: Readonly<Record<string, string>> }): string {
    const root = mkdtempSync(path.join(tmpdir(), 'auth-base-path-literals-'));
    tempDirs.push(root);
    for (const [file, content] of Object.entries(files)) {
        const target = path.join(root, SCAN_ROOT, file);
        mkdirSync(path.dirname(target), { recursive: true });
        writeFileSync(target, content);
    }
    return root;
}

const runOn = (files: Readonly<Record<string, string>>) =>
    run({ root: makeTree({ files }), minScannedFiles: 1 });

describe('check-auth-base-path-literals (mutations from spec 9.4)', () => {
    it('is green on a tree that builds the paths from the constants', () => {
        // Arrange / Act
        const result = runOn({
            'middlewares/clean.ts':
                "import { WEB_AUTH_BASE_PATH } from '@repo/config';\n" +
                'export const PATH = `${WEB_AUTH_BASE_PATH}/get-session`;\n'
        });

        // Assert
        expect(result.exitCode).toBe(0);
        expect(result.output).toContain('OK');
    });

    it('mutation 1: a literal added to the tree turns it red and names file and line', () => {
        // Arrange / Act
        const result = runOn({
            'middlewares/mutated.ts':
                "const ok = 1;\nexport const PATH = '/api/auth/get-session';\n"
        });

        // Assert
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain('middlewares/mutated.ts:2');
    });

    it.each([
        ["'/api/admin-auth/sign-in/email'", 'single quotes'],
        ['"/api/auth"', 'double quotes'],
        ['`/api/auth/get-session`', 'a template literal']
    ])('flags %s (%s), admin base path included', (literal) => {
        // Arrange / Act
        const hits = findAuthBasePathLiterals({
            file: 'x.ts',
            source: `const p = ${literal};\n`
        });

        // Assert
        expect(hits).toHaveLength(1);
    });

    it('mutation 2: a literal inside a comment stays green', () => {
        // Arrange / Act
        const result = runOn({
            'lib/commented.ts': [
                "// GET '/api/auth/get-session' is the session read",
                '/**',
                " * Mounted at '/api/auth' and '/api/admin-auth'.",
                ' */',
                '/* /api/auth */',
                'export const ok = 1; // see /api/auth/sign-in/email',
                ''
            ].join('\n')
        });

        // Assert
        expect(result.exitCode).toBe(0);
    });

    it('mutation 3: a concatenation stays green (declared blind spot)', () => {
        // Arrange / Act
        const result = runOn({
            'lib/concat.ts': "export const PATH = '/api/' + 'auth' + '/get-session';\n"
        });

        // Assert
        expect(result.exitCode).toBe(0);
    });

    it('does not scan test files', () => {
        // Arrange / Act
        const result = runOn({
            'lib/thing.test.ts': "export const PATH = '/api/auth/get-session';\n",
            'lib/thing.ts': 'export const ok = 1;\n'
        });

        // Assert
        expect(result.exitCode).toBe(0);
    });

    it('fails closed when the scan root holds fewer files than the floor', () => {
        // Arrange
        const root = makeTree({ files: { 'lib/only.ts': 'export const ok = 1;\n' } });

        // Act
        const result = run({ root });

        // Assert
        expect(result.exitCode).toBe(1);
        expect(result.output).toContain(`at least ${MIN_SCANNED_FILES}`);
    });

    it('passes on the real tree', () => {
        // Arrange / Act
        const result = run();

        // Assert
        expect(result.exitCode).toBe(0);
    });
});
