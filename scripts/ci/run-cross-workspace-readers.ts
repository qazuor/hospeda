/**
 * @file run-cross-workspace-readers.ts
 * @description HOS-2883: on an app-only PR the unit shards run the changed apps only.
 * Test files of the OTHER workspaces that read the tree outside their package (guards
 * scanning `apps/`) can still go red because of that change, so this runs exactly those
 * files, split across the shards by measured duration.
 *
 * The list is `readers` in `scripts/guards/turbo-test-inputs.json`, which
 * `check-turbo-test-inputs.ts` keeps equal to the real tree. Integration readers are left
 * out: the unit configs do not include them.
 *
 * The split is done here and not with `vitest --shard`, which fails when a package has
 * fewer files than shards.
 *
 * Environment: `UNIT_FILTER` (`--filter=<pkg>` flags already run in full), `VITEST_SHARD`
 * (`n/total`), `VITEST_ARGS` (reporters).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { invokedDirectly } from '../lib/invoked-directly.js';
import { taskOfReader } from '../lib/turbo-test-readers.js';

/** Weight of a file with no measured duration yet. */
const UNKNOWN_DURATION_MS = 5_000;

/** A file vitest can run; other readers are helpers or fixtures. */
const TEST_FILE = /\.(test|spec)\.tsx?$/;

/**
 * The test files of a reader: itself, or, for a helper or fixture module, the test files
 * of its package that import it.
 */
function testFilesOf({
    repoRoot,
    dir,
    path
}: {
    readonly repoRoot: string;
    readonly dir: string;
    readonly path: string;
}): readonly string[] {
    if (TEST_FILE.test(path)) return [path];
    const imported = new RegExp(`/${basename(path).replace(/\.tsx?$/, '')}(\\.js|\\.ts)?['"]`);
    return ['test', 'src']
        .filter((folder) => existsSync(join(repoRoot, dir, folder)))
        .flatMap((folder) =>
            readdirSync(join(repoRoot, dir, folder), { recursive: true, encoding: 'utf8' })
                .map((file) => `${folder}/${file}`)
                .filter((file) => TEST_FILE.test(file))
        )
        .filter((file) => imported.test(readFileSync(join(repoRoot, dir, file), 'utf8')));
}

/** One reader test file, outside the workspaces already run in full. */
export interface ReaderFile {
    /** Turbo package name. */
    readonly packageName: string;
    /** Package directory relative to the repository root. */
    readonly dir: string;
    /** Path relative to the package directory. */
    readonly path: string;
    /** Measured duration, used only to balance the shards. */
    readonly durationMs: number;
}

/**
 * Splits the files into `total` groups of similar duration (longest first, into the
 * lightest group) and returns group `index`. Deterministic, so every shard computes the
 * same split and each file runs in exactly one.
 *
 * @param input - The files, the 1-based shard index and the shard count.
 * @returns The files of that shard.
 * @throws When the shard is not a valid `index` of `total`.
 */
export function selectShard({
    files,
    index,
    total
}: {
    readonly files: readonly ReaderFile[];
    readonly index: number;
    readonly total: number;
}): readonly ReaderFile[] {
    if (!Number.isInteger(index) || !Number.isInteger(total) || index < 1 || index > total) {
        throw new Error(`invalid shard ${index}/${total}`);
    }
    const bins = Array.from({ length: total }, () => ({ ms: 0, files: [] as ReaderFile[] }));
    const key = (file: ReaderFile) => `${file.dir}/${file.path}`;
    const ordered = [...files].sort(
        (a, b) => b.durationMs - a.durationMs || key(a).localeCompare(key(b))
    );
    for (const file of ordered) {
        const bin = bins.reduce((lightest, next) => (next.ms < lightest.ms ? next : lightest));
        bin.ms += file.durationMs;
        bin.files.push(file);
    }
    return bins[index - 1]?.files ?? [];
}

/**
 * Lists the unit reader files of every workspace the filter did not select.
 *
 * @param input - Repository root and the `--filter=<pkg>` string.
 * @returns The files with their package and duration.
 */
export function listReaderFiles({
    repoRoot,
    unitFilter
}: {
    readonly repoRoot: string;
    readonly unitFilter: string;
}): readonly ReaderFile[] {
    const readJson = <T>(file: string): T =>
        JSON.parse(readFileSync(join(repoRoot, file), 'utf8')) as T;
    const selected = new Set(
        unitFilter
            .split(/\s+/)
            .filter(Boolean)
            .map((flag) => flag.replace(/^--filter=/, ''))
    );
    const { readers } = readJson<{ readonly readers: readonly string[] }>(
        'scripts/guards/turbo-test-inputs.json'
    );
    const found = readers
        .filter((file) => taskOfReader({ file }) === 'test')
        .flatMap((file) => {
            const [root, name, ...rest] = file.split('/');
            const dir = `${root}/${name}`;
            const path = rest.join('/');
            const packageName = readJson<{ readonly name: string }>(`${dir}/package.json`).name;
            if (selected.has(packageName)) return [];
            const durationsFile = `test-durations/${root}-${name}.json`;
            const durations = existsSync(join(repoRoot, durationsFile))
                ? readJson<Readonly<Record<string, number>>>(durationsFile)
                : {};
            return testFilesOf({ repoRoot, dir, path }).map((testFile) => ({
                packageName,
                dir,
                path: testFile,
                durationMs: durations[testFile] ?? UNKNOWN_DURATION_MS
            }));
        });
    // Two helpers, or a helper and the reader itself, can lead to the same test file.
    return [...new Map(found.map((file) => [`${file.dir}/${file.path}`, file])).values()];
}

/** Runs this shard's slice through turbo; exits with turbo's status. */
function main(): void {
    const repoRoot = resolve(import.meta.dirname, '../..');
    const { VITEST_SHARD, UNIT_FILTER, VITEST_ARGS, ...rest } = process.env;
    const [index, total] = (VITEST_SHARD ?? '').split('/').map(Number);
    const files = selectShard({
        files: listReaderFiles({ repoRoot, unitFilter: UNIT_FILTER ?? '' }),
        index: index ?? Number.NaN,
        total: total ?? Number.NaN
    });
    if (files.length === 0) {
        console.log('No cross-workspace reader tests in this shard.');
        return;
    }
    const filters = [...new Set(files.map((file) => `--filter=${file.packageName}`))];
    // One file list for every package: vitest treats each entry as a path filter, so a
    // path shared by two packages only runs more.
    const paths = [...new Set(files.map((file) => file.path))];
    const run = spawnSync('pnpm', ['turbo', 'run', 'test', ...filters, '--concurrency=4'], {
        cwd: repoRoot,
        stdio: 'inherit',
        env: { ...rest, VITEST_ARGS: [VITEST_ARGS, ...paths].filter(Boolean).join(' ') }
    });
    process.exit(run.status ?? 1);
}

if (invokedDirectly(import.meta.url)) main();
