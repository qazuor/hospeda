/**
 * The list of `check-admin-fetch-schema.ts` (HOS-4314): its shape, how it is read from the tree
 * and from the base, and which files git takes for renamed since the base.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ADMIN_SRC } from './panel-program.js';

/** The list of unchecked calls, relative to the repository root. */
export const LIST_PATH = 'scripts/guards/admin-fetch-schema.json';

/** The ref a local run is compared with. */
export const BASE_REF = 'origin/staging';

/** How many unchecked calls each file has. */
export type CallCounts = Readonly<Record<string, number>>;

/** The `adminFetch` calls of a file whose answer is not JSON, and why. */
export interface RawEntry {
    readonly calls: number;
    readonly reason: string;
}

/** What {@link LIST_PATH} holds. */
export interface SchemaList {
    /** The debt: it only shrinks. */
    readonly files: CallCounts;
    /** Streams and downloads, which cannot take a schema. It may grow, in sight of the review. */
    readonly raw: Readonly<Record<string, RawEntry>>;
}

/** The name each renamed file had in the base, by its name now. */
export type Renames = ReadonlyMap<string, string>;

/** What the base says. */
export interface Base {
    /** Null when the base does not have the list yet. */
    readonly list: SchemaList | null;
    readonly renames: Renames;
}

const isAmount = (value: unknown): value is number => Number.isInteger(value) && Number(value) > 0;

/** The entries of one of the maps of the list, or an error when it is not a map. */
function entriesOf({
    value,
    from
}: {
    readonly value: unknown;
    readonly from: string;
}): readonly (readonly [string, unknown])[] {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
        throw new Error(`${from} is not an object`);
    return Object.entries(value);
}

/** Checks the shape of the list. */
function parseList({ text, from }: { readonly text: string; readonly from: string }): SchemaList {
    const parsed = Object.fromEntries(entriesOf({ value: JSON.parse(text), from }));
    const files: Record<string, number> = {};
    for (const [file, count] of entriesOf({ value: parsed.files, from: `"files" of ${from}` })) {
        if (!isAmount(count))
            throw new Error(`${from}: the amount of ${file} is not a whole number above 0`);
        files[file] = count;
    }
    const raw: Record<string, RawEntry> = {};
    for (const [file, value] of entriesOf({ value: parsed.raw ?? {}, from: `"raw" of ${from}` })) {
        const { calls, reason } = Object.fromEntries(
            entriesOf({ value, from: `${file}, in "raw" of ${from},` })
        );
        if (!isAmount(calls))
            throw new Error(`${from}: the raw amount of ${file} is not a whole number above 0`);
        if (typeof reason !== 'string' || !reason.trim())
            throw new Error(`${from}: the raw entry of ${file} has no reason`);
        raw[file] = { calls, reason };
    }
    return { files, raw };
}

/**
 * Reads the list of the tree.
 *
 * @throws {Error} When it is missing or has another shape.
 */
export function readList({ repoRoot }: { readonly repoRoot: string }): SchemaList {
    return parseList({ text: readFileSync(join(repoRoot, LIST_PATH), 'utf8'), from: LIST_PATH });
}

/** Runs git in the repository, over another index when `index` is given. */
function git({
    repoRoot,
    args,
    index
}: {
    readonly repoRoot: string;
    readonly args: readonly string[];
    readonly index?: string;
}): string {
    return execFileSync('git', args, {
        cwd: repoRoot,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: index ? { ...process.env, GIT_INDEX_FILE: index } : process.env
    });
}

/**
 * The panel files git takes for renamed between a commit and the files on disk.
 *
 * A file moved by hand is new to git until it is added, so it is announced (`add -N`) in a copy
 * of the index: the real one is not touched.
 */
function readRenames({
    repoRoot,
    sha
}: {
    readonly repoRoot: string;
    readonly sha: string;
}): Renames {
    const folder = mkdtempSync(join(tmpdir(), 'admin-fetch-schema-index-'));
    try {
        const index = join(folder, 'index');
        const real = git({ repoRoot, args: ['rev-parse', '--git-path', 'index'] }).trim();
        copyFileSync(resolve(repoRoot, real), index);
        git({ repoRoot, index, args: ['add', '-N', '--', ADMIN_SRC] });
        const fields = git({
            repoRoot,
            index,
            args: [
                'diff',
                '--name-status',
                '-z',
                '-M',
                '-l0',
                '--diff-filter=R',
                sha,
                '--',
                ADMIN_SRC
            ]
        }).split('\0');
        const renames = new Map<string, string>();
        const taken = new Set<string>();
        // Three fields for each rename: `R<likeness>`, the old name and the new one.
        for (let at = 0; at + 2 < fields.length; at += 3) {
            const [status, before, now] = fields.slice(at, at + 3);
            if (!status?.startsWith('R') || !before || !now)
                throw new Error('git answered the renames in another shape');
            // One old name has one heir.
            if (!taken.has(before)) renames.set(now, before);
            taken.add(before);
        }
        return renames;
    } finally {
        rmSync(folder, { recursive: true, force: true });
    }
}

/**
 * Reads the list of the base branch and the files renamed since then.
 *
 * @param input - `repoRoot`; `baselineSha`: the base, or empty to use the merge-base.
 * @throws {Error} When the base, its list or the renames cannot be read.
 */
export function readBase({
    repoRoot,
    baselineSha
}: {
    readonly repoRoot: string;
    readonly baselineSha?: string | undefined;
}): Base {
    const ask = (...args: readonly string[]) => git({ repoRoot, args }).trim();
    try {
        const sha = baselineSha || ask('merge-base', 'HEAD', BASE_REF);
        // Asks for the path instead of reading the error of `git show`: a missing list is an
        // empty answer, and everything else that goes wrong throws.
        const hasList = ask('ls-tree', '--name-only', `${sha}^{commit}`, '--', LIST_PATH) !== '';
        const list = hasList
            ? parseList({
                  text: ask('show', `${sha}:${LIST_PATH}`),
                  from: `${LIST_PATH} of the base`
              })
            : null;
        return { list, renames: readRenames({ repoRoot, sha }) };
    } catch (error) {
        const [reason] = (error instanceof Error ? error.message : String(error)).split('\n');
        throw new Error(
            `the base ${baselineSha || BASE_REF} cannot be read, failing closed (${reason})`
        );
    }
}
