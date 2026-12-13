/**
 * Unit tests for the pre-commit runner's git I/O (HOS-2808, HOS-2799 T-7.1): the staged
 * path list (deleted, renamed, spaced paths) and the index reads (binary, absent).
 */
import { mkdirSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    createBlobReader,
    isBinary,
    listStagedFiles,
    parseCatFileBatch,
    parseNameStatus,
    readBlobs
} from '../../precommit/git-index.js';
import { createTempRepo, type TempRepo } from './git-repo.js';

describe('parseNameStatus', () => {
    it('splits a rename into a deletion of the old path and an R entry', () => {
        // Arrange
        const output = [
            'M',
            'a.ts',
            'R087',
            'old dir/x.ts',
            'new dir/x.ts',
            'D',
            'gone.ts',
            ''
        ].join('\0');

        // Act
        const files = parseNameStatus({ output });

        // Assert
        expect(files).toEqual([
            { path: 'a.ts', status: 'M' },
            { path: 'old dir/x.ts', status: 'D' },
            { path: 'new dir/x.ts', status: 'R', previousPath: 'old dir/x.ts' },
            { path: 'gone.ts', status: 'D' }
        ]);
    });

    it('keeps a type change as T', () => {
        expect(parseNameStatus({ output: ['T', 'link.ts', ''].join('\0') })).toEqual([
            { path: 'link.ts', status: 'T' }
        ]);
    });

    it('keeps a copy source (it is not deleted)', () => {
        const files = parseNameStatus({ output: ['C100', 'a.ts', 'b.ts', ''].join('\0') });
        expect(files).toEqual([{ path: 'b.ts', status: 'C', previousPath: 'a.ts' }]);
    });

    it('returns nothing for empty output', () => {
        expect(parseNameStatus({ output: '' })).toEqual([]);
    });
});

describe('parseCatFileBatch', () => {
    it('reads blobs in order and maps missing to null', () => {
        // Arrange
        const output = Buffer.concat([
            Buffer.from('abc blob 5\nhello\n'),
            Buffer.from(':nope missing\n'),
            Buffer.from('def blob 0\n\n')
        ]);

        // Act
        const blobs = parseCatFileBatch({ names: [':a', ':nope', ':empty'], output });

        // Assert
        expect(blobs.map((b) => b?.toString('utf8') ?? null)).toEqual(['hello', null, '']);
    });

    it('throws on truncated output rather than guessing', () => {
        expect(() => parseCatFileBatch({ names: [':a'], output: Buffer.from('') })).toThrow(
            /truncated/
        );
    });
});

describe('isBinary', () => {
    it('is true for a NUL byte and false for text', () => {
        expect(isBinary({ data: Buffer.from([0x89, 0x50, 0x00, 0x47]) })).toBe(true);
        expect(isBinary({ data: Buffer.from('plain text') })).toBe(false);
    });
});

describe('against a real index', () => {
    let repo: TempRepo;
    afterEach(() => repo?.cleanup());

    it('lists deleted, renamed, binary and spaced paths, and reads the STAGED content', () => {
        // Arrange
        repo = createTempRepo();
        repo.write({ path: 'keep.ts', content: 'export const a = 1;\n' });
        repo.write({ path: 'to delete.ts', content: 'x\n' });
        repo.write({
            path: 'old/name.ts',
            content: 'export const moved = "a long enough body";\n'
        });
        repo.git({ args: ['add', '-A'] });
        repo.git({ args: ['commit', '-q', '-m', 'base'] });
        repo.git({ args: ['rm', '-q', 'to delete.ts'] });
        mkdirSync(join(repo.root, 'new dir'));
        repo.git({ args: ['mv', 'old/name.ts', 'new dir/name.ts'] });
        repo.write({
            path: 'img/pic.png',
            content: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 1])
        });
        repo.write({ path: 'with space/a b.ts', content: 'staged\n' });
        repo.write({ path: 'keep.ts', content: 'export const a = 2;\n' });
        repo.git({ args: ['add', 'img/pic.png', 'with space/a b.ts', 'keep.ts'] });
        // An unstaged edit after staging must not be what the guards read.
        repo.write({ path: 'keep.ts', content: 'export const a = 3;\n' });

        // Act
        const staged = listStagedFiles({ rootDir: repo.root });
        const blobs = readBlobs({
            rootDir: repo.root,
            revision: '',
            paths: ['keep.ts', 'img/pic.png', 'with space/a b.ts', 'to delete.ts']
        });
        const head = createBlobReader({ rootDir: repo.root, revision: 'HEAD' })({
            paths: ['keep.ts', 'to delete.ts']
        });

        // Assert
        expect([...staged].sort((a, b) => a.path.localeCompare(b.path))).toEqual([
            { path: 'img/pic.png', status: 'A' },
            { path: 'keep.ts', status: 'M' },
            { path: 'new dir/name.ts', status: 'R', previousPath: 'old/name.ts' },
            { path: 'old/name.ts', status: 'D' },
            { path: 'to delete.ts', status: 'D' },
            { path: 'with space/a b.ts', status: 'A' }
        ]);
        expect(blobs.get('keep.ts')).toEqual({ content: 'export const a = 2;\n', binary: false });
        expect(blobs.get('img/pic.png')).toEqual({ content: null, binary: true });
        expect(blobs.get('with space/a b.ts')).toEqual({ content: 'staged\n', binary: false });
        expect(blobs.get('to delete.ts')).toEqual({ content: null, binary: false });
        expect(head.get('keep.ts')).toBe('export const a = 1;\n');
        expect(head.get('to delete.ts')).toBe('x\n');
    });

    it('lists a type change (file turned into a symlink) as T', () => {
        // Arrange
        repo = createTempRepo();
        repo.write({ path: 'a.ts', content: 'x\n' });
        repo.write({ path: 'target.ts', content: 'y\n' });
        repo.git({ args: ['add', '-A'] });
        repo.git({ args: ['commit', '-q', '-m', 'base'] });
        rmSync(join(repo.root, 'a.ts'));
        symlinkSync('target.ts', join(repo.root, 'a.ts'));
        repo.git({ args: ['add', 'a.ts'] });

        // Act
        const staged = listStagedFiles({ rootDir: repo.root });

        // Assert
        expect(staged).toEqual([{ path: 'a.ts', status: 'T' }]);
    });

    it('reads HEAD as absent before the first commit', () => {
        repo = createTempRepo();
        const head = createBlobReader({ rootDir: repo.root, revision: 'HEAD' })({
            paths: ['a.ts']
        });
        expect(head.get('a.ts')).toBeNull();
    });
});
