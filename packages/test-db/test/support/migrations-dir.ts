import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/** Default content of the fake extras applier. */
export const EXTRAS_SCRIPT =
    "readdirSync(dir).filter((f) => f.endsWith('.sql') && !f.endsWith('_down.sql'))";

/** Default content of the fake drizzle config. */
export const DRIZZLE_CONFIG = "export default { out: './src/migrations', dialect: 'postgresql' };";

/**
 * A throwaway `packages/db` look-alike: `src/migrations` built from `files`
 * (relative path → content) and `scripts/apply-postgres-extras.mjs`.
 */
export function makeMigrationsDir(
    files: Record<string, string>,
    options: { readonly extrasScript?: string | null; readonly drizzleConfig?: string | null } = {}
): {
    readonly dir: string;
    readonly root: string;
    readonly write: (relativePath: string, content: string) => void;
    readonly writeExtrasScript: (content: string) => void;
    readonly writeDrizzleConfig: (content: string) => void;
    readonly cleanup: () => void;
} {
    const root = mkdtempSync(join(tmpdir(), 'test-db-pkg-'));
    const dir = join(root, 'src', 'migrations');
    const put = (path: string, content: string): void => {
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, content);
    };
    const write = (relativePath: string, content: string): void =>
        put(join(dir, relativePath), content);
    const writeExtrasScript = (content: string): void =>
        put(join(root, 'scripts', 'apply-postgres-extras.mjs'), content);
    const writeDrizzleConfig = (content: string): void =>
        put(join(root, 'drizzle.config.ts'), content);
    mkdirSync(dir, { recursive: true });
    for (const [relativePath, content] of Object.entries(files)) write(relativePath, content);
    const script = options.extrasScript === undefined ? EXTRAS_SCRIPT : options.extrasScript;
    if (script !== null) writeExtrasScript(script);
    const config = options.drizzleConfig === undefined ? DRIZZLE_CONFIG : options.drizzleConfig;
    if (config !== null) writeDrizzleConfig(config);
    return {
        dir,
        root,
        write,
        writeExtrasScript,
        writeDrizzleConfig,
        cleanup: () => rmSync(root, { recursive: true, force: true })
    };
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
