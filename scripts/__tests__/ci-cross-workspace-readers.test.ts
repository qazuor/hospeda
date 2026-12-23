/**
 * @fileoverview The cross-workspace reader run of an app-only PR (HOS-2883): which files
 * `scripts/ci/run-cross-workspace-readers.ts` picks and how it splits them.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    listReaderFiles,
    type ReaderFile,
    selectShard
} from '../ci/run-cross-workspace-readers.js';

const repoRoot = path.resolve(import.meta.dirname, '../..');
const files = listReaderFiles({ repoRoot, unitFilter: '--filter=hospeda-web' });
const keyOf = (file: ReaderFile) => `${file.dir}/${file.path}`;

describe('listReaderFiles', () => {
    it('leaves out the selected app and keeps the readers of the others', () => {
        const packages = new Set(files.map((file) => file.packageName));
        expect(packages.has('hospeda-web')).toBe(false);
        expect(packages).toContain('hospeda-api');
        expect(packages).toContain('@repo/portal-routes');
    });

    it('leaves out integration readers, which the unit configs do not include', () => {
        expect(files.filter((file) => file.path.includes('test/integration/'))).toEqual([]);
    });

    it('turns a helper reader into the tests that import it, each listed once', () => {
        const apiOnly = listReaderFiles({ repoRoot, unitFilter: '--filter=hospeda-api' });
        const keys = apiOnly.map(keyOf);
        expect(keys).toContain('apps/web/test/lib/i18n-client-namespaces.guard.test.ts');
        expect(keys.filter((key) => !/\.(test|spec)\.tsx?$/.test(key))).toEqual([]);
        expect(new Set(keys).size).toBe(keys.length);
    });

    it('lists only files that exist', () => {
        expect(files.filter((file) => !existsSync(path.join(repoRoot, keyOf(file))))).toEqual([]);
    });
});

describe('selectShard', () => {
    it('runs every file in exactly one shard', () => {
        const picked = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((index) =>
            selectShard({ files, index, total: 8 }).map(keyOf)
        );
        expect(picked.sort()).toEqual(files.map(keyOf).sort());
    });

    it('balances by duration', () => {
        const sample = [8, 5, 4, 3].map((durationMs, i) => ({
            packageName: 'p',
            dir: 'packages/p',
            path: `${i}.test.ts`,
            durationMs
        }));
        const sums = [1, 2].map((index) =>
            selectShard({ files: sample, index, total: 2 }).reduce((n, f) => n + f.durationMs, 0)
        );
        expect(sums).toEqual([11, 9]);
    });

    it.each([
        [0, 8],
        [9, 8],
        [Number.NaN, 8]
    ])('rejects shard %s/%s instead of running nothing', (index, total) => {
        expect(() => selectShard({ files, index, total })).toThrow('invalid shard');
    });
});
