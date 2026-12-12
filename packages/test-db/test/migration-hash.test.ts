import { renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { computeMigrationHash, hashTemplateInputs } from '../src/migration-hash';
import { REQUIRED_EXTENSIONS, TEMPLATE_RECIPE_VERSION } from '../src/recipe';
import {
    BASE_MIGRATIONS,
    DRIZZLE_CONFIG,
    EXTRAS_SCRIPT,
    makeMigrationsDir
} from './support/migrations-dir';

const cleanups: Array<() => void> = [];
afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
});

function fixture(files: Record<string, string> = BASE_MIGRATIONS) {
    const made = makeMigrationsDir(files);
    cleanups.push(made.cleanup);
    return made;
}

describe('computeMigrationHash', () => {
    it('should return 8 lowercase hex characters', () => {
        const { dir } = fixture();
        expect(computeMigrationHash({ migrationsDir: dir }).hash8).toMatch(/^[0-9a-f]{8}$/);
    });

    it('should be stable for the same content in another directory', () => {
        // Arrange
        const a = fixture();
        const b = fixture();
        // Act / Assert
        expect(computeMigrationHash({ migrationsDir: a.dir })).toEqual(
            computeMigrationHash({ migrationsDir: b.dir })
        );
    });

    it.each([
        '0000_baseline.sql',
        '0001_next.sql',
        'meta/_journal.json',
        'extras/001-index.indexes.sql',
        'extras/README.md'
    ])('should change when %s changes', (relativePath) => {
        // Arrange
        const { dir, write } = fixture();
        const before = computeMigrationHash({ migrationsDir: dir }).hash8;
        // Act
        write(relativePath, `${BASE_MIGRATIONS[relativePath]} -- edited`);
        // Assert
        expect(computeMigrationHash({ migrationsDir: dir }).hash8).not.toBe(before);
    });

    it('should change when a migration is added, removed or renamed', () => {
        const { dir, write } = fixture();
        const base = computeMigrationHash({ migrationsDir: dir }).hash8;

        write('0002_more.sql', 'SELECT 1;');
        const added = computeMigrationHash({ migrationsDir: dir }).hash8;
        expect(added).not.toBe(base);

        renameSync(join(dir, '0002_more.sql'), join(dir, '0003_more.sql'));
        const renamed = computeMigrationHash({ migrationsDir: dir }).hash8;
        expect(renamed).not.toBe(added);

        rmSync(join(dir, '0003_more.sql'));
        expect(computeMigrationHash({ migrationsDir: dir }).hash8).toBe(base);
    });

    it('should ignore drizzle snapshots and unrelated files', () => {
        const { dir, write } = fixture();
        const before = computeMigrationHash({ migrationsDir: dir }).hash8;
        write('meta/0000_snapshot.json', '{"snapshot":2}');
        write('notes.txt', 'irrelevant');
        expect(computeMigrationHash({ migrationsDir: dir }).hash8).toBe(before);
    });

    it('should throw when the directory holds no .sql migration', () => {
        const { dir } = fixture({ 'meta/_journal.json': '{}' });
        expect(() => computeMigrationHash({ migrationsDir: dir })).toThrow(/no \.sql migration/);
    });

    it('should reject a relative path', () => {
        expect(() => computeMigrationHash({ migrationsDir: 'packages/db/src/migrations' })).toThrow(
            /absolute/
        );
    });

    it('should change when the extras applier changes (e.g. its _down.sql filter)', () => {
        // Arrange
        const { dir, writeExtrasScript } = fixture();
        const before = computeMigrationHash({ migrationsDir: dir }).hash8;
        // Act
        writeExtrasScript(EXTRAS_SCRIPT.replace("!f.endsWith('_down.sql')", 'true'));
        // Assert
        expect(computeMigrationHash({ migrationsDir: dir }).hash8).not.toBe(before);
    });

    it('should change when drizzle.config.ts changes', () => {
        // Arrange
        const { dir, writeDrizzleConfig } = fixture();
        const before = computeMigrationHash({ migrationsDir: dir }).hash8;
        // Act
        writeDrizzleConfig(DRIZZLE_CONFIG.replace('./src/migrations', './src/other-migrations'));
        // Assert
        expect(computeMigrationHash({ migrationsDir: dir }).hash8).not.toBe(before);
    });

    it('should throw when drizzle.config.ts is missing', () => {
        const made = makeMigrationsDir(BASE_MIGRATIONS, { drizzleConfig: null });
        cleanups.push(made.cleanup);
        expect(() => computeMigrationHash({ migrationsDir: made.dir })).toThrow(
            /drizzle config not found/
        );
    });

    it('should throw when the extras applier is missing', () => {
        const made = makeMigrationsDir(BASE_MIGRATIONS, { extrasScript: null });
        cleanups.push(made.cleanup);
        expect(() => computeMigrationHash({ migrationsDir: made.dir })).toThrow(
            /extras applier not found/
        );
    });

    it('should use the recipe constants', () => {
        // Arrange
        const { dir } = fixture();
        const files = Object.entries(BASE_MIGRATIONS)
            .filter(([path]) => !path.includes('_snapshot'))
            .map(([path, content]) => ({ path, content }));
        // Act / Assert: the file-based hash equals the pure hash over the constants.
        expect(computeMigrationHash({ migrationsDir: dir }).hash8).toBe(
            hashTemplateInputs({
                recipeVersion: TEMPLATE_RECIPE_VERSION,
                extensions: REQUIRED_EXTENSIONS,
                extrasScript: EXTRAS_SCRIPT,
                drizzleConfig: DRIZZLE_CONFIG,
                files
            })
        );
    });
});

describe('hashTemplateInputs', () => {
    const base = {
        recipeVersion: 1,
        extensions: ['uuid-ossp', 'pgcrypto'],
        extrasScript: 'script',
        drizzleConfig: 'config',
        files: [
            { path: 'a.sql', content: 'A' },
            { path: 'b.sql', content: 'B' }
        ]
    } as const;
    const baseHash = hashTemplateInputs(base);

    it.each([
        ['the recipe version', { recipeVersion: 2 }],
        ['an added extension', { extensions: ['uuid-ossp', 'pgcrypto', 'unaccent'] }],
        ['the extension order', { extensions: ['pgcrypto', 'uuid-ossp'] }],
        ['the extras applier', { extrasScript: 'script2' }],
        ['the drizzle config', { drizzleConfig: 'config2' }],
        ['a file content', { files: [{ path: 'a.sql', content: 'A2' }, base.files[1]] }],
        ['a file path', { files: [{ path: 'c.sql', content: 'A' }, base.files[1]] }]
    ])('should change with %s', (_label, change) => {
        expect(hashTemplateInputs({ ...base, ...change })).not.toBe(baseHash);
    });

    it('should not depend on the order the files are listed in', () => {
        expect(hashTemplateInputs({ ...base, files: [...base.files].reverse() })).toBe(baseHash);
    });
});
