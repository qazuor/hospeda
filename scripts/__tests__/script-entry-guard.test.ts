/**
 * @fileoverview The entry guard of the T-7.2 and T-7.4 CLIs still runs `main` when the script is
 * reached through a path the naive `import.meta.url === \`file://${argv[1]}\`` cannot
 * match: a symlinked directory whose name holds a space (HOS-2808 T-7.4).
 *
 * Under that path the naive guard skips `main` and the process exits 0 having checked
 * nothing, so each case asserts on output only `main` prints, never on the exit code alone.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { invokedDirectly } from '../lib/invoked-directly.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const TSX = path.join(REPO_ROOT, 'node_modules/.bin/tsx');
/** `extract-zod-keys.ts` rewrites this tracked file on every run; it is restored byte for byte. */
const INVENTORY = path.join(REPO_ROOT, 'scripts/zod-keys-inventory.json');

let tempDir = '';
let linkedScripts = '';
let inventoryBefore = '';

beforeAll(() => {
    inventoryBefore = readFileSync(INVENTORY, 'utf8');
    tempDir = mkdtempSync(path.join(tmpdir(), 'entry-guard-'));
    linkedScripts = path.join(tempDir, 'scripts link');
    symlinkSync(path.join(REPO_ROOT, 'scripts'), linkedScripts, 'dir');
});

afterAll(() => {
    writeFileSync(INVENTORY, inventoryBefore);
    rmSync(tempDir, { recursive: true, force: true });
});

/**
 * Runs a script through the symlinked, space-holding directory.
 */
function runLinked(script: string, args: readonly string[] = []) {
    return spawnSync(TSX, [path.join(linkedScripts, script), ...args], {
        cwd: REPO_ROOT,
        encoding: 'utf8',
        timeout: 60_000
    });
}

describe('script entry guard under a symlinked path with a space', () => {
    it('runs extract-zod-keys --verify and prints its summary', () => {
        const result = runLinked('extract-zod-keys.ts', ['--verify']);

        expect(result.stdout).toContain('All keys are covered in all locales.');
        expect(result.status).toBe(0);
    });

    it('runs check-package-scanners and prints its rule count', () => {
        const result = runLinked('check-package-scanners.ts');

        expect(result.stdout).toMatch(/OK: \d+ rule\(s\) passed\./);
        expect(result.status).toBe(0);
    });

    it('runs check-api-static-guards and prints its rule count', () => {
        const result = runLinked('check-api-static-guards.ts');

        expect(result.stdout).toMatch(/OK: \d+ rule\(s\) passed\./);
        expect(result.status).toBe(0);
    });

    it.each([
        'check-web-cache-contract.ts',
        'check-web-retired-surfaces.ts',
        'check-web-css.ts',
        'check-web-listing-composition.ts',
        'check-web-i18n-usage.ts'
    ])('runs %s and prints its rule count', (script) => {
        const result = runLinked(script);

        expect(result.stdout).toMatch(/OK: \d+ rule\(s\) passed\./);
        expect(result.status).toBe(0);
    });

    it('runs check-admin-route-permissions and prints its route count', () => {
        const result = runLinked('check-admin-route-permissions.ts');

        expect(result.stdout).toMatch(/check-admin-route-permissions: OK, \d+ guarded route/);
        expect(result.status).toBe(0);
    });
});

describe('invokedDirectly', () => {
    it('is false when argv[1] is missing', () => {
        const saved = process.argv[1];
        process.argv.length = 1;
        try {
            expect(invokedDirectly(import.meta.url)).toBe(false);
        } finally {
            process.argv[1] = saved ?? '';
        }
    });

    it('is false when argv[1] names a file that does not exist', () => {
        const saved = process.argv[1];
        process.argv[1] = path.join(tempDir, 'no such file.ts');
        try {
            expect(invokedDirectly(import.meta.url)).toBe(false);
        } finally {
            process.argv[1] = saved ?? '';
        }
    });
});
