import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** A throwaway migrations directory built from `files` (relative path → content). */
export function makeMigrationsDir(files: Record<string, string>): {
    readonly dir: string;
    readonly write: (relativePath: string, content: string) => void;
    readonly cleanup: () => void;
} {
    const dir = mkdtempSync(join(tmpdir(), 'test-db-migrations-'));
    const write = (relativePath: string, content: string): void => {
        const path = join(dir, relativePath);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, content);
    };
    for (const [relativePath, content] of Object.entries(files)) write(relativePath, content);
    return { dir, write, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

/** A minimal valid migrations tree. */
export const BASE_MIGRATIONS: Record<string, string> = {
    '0000_baseline.sql': 'CREATE TABLE a (id int);',
    '0001_next.sql': 'ALTER TABLE a ADD COLUMN b int;',
    'meta/_journal.json': '{"entries":[]}',
    'meta/0000_snapshot.json': '{"snapshot":1}',
    'extras/001-index.indexes.sql': 'CREATE INDEX IF NOT EXISTS a_b ON a (b);',
    'extras/README.md': 'extras readme'
};
