/**
 * @file git-index.ts
 * @description Git I/O of the pre-commit runner (HOS-2808, HOS-2799 T-7.1): the staged
 * path list and the staged blob contents. Two `git` processes in total, whatever the
 * number of files: one `diff --cached` and one `cat-file --batch` per read.
 *
 * Contents come from the INDEX, not the working tree: a partially staged file
 * (`git add -p`) is judged by what is about to be committed.
 *
 * ## What it cannot see
 *
 * - A path that contains a newline: `cat-file --batch` reads one name per line, so such
 *   a path is reported as absent.
 * - Unmerged entries (`U`) are not listed: the diff filter is `ACMRDT`. A type change
 *   (`T`) is listed; for a symlink the staged content is the link target text.
 */

import { execFileSync } from 'node:child_process';
import type { BlobReader, StagedFile, StagedStatus } from './types.js';

/** Bytes inspected for a NUL to call a blob binary (the same window git uses). */
const BINARY_SNIFF_BYTES = 8000;

/**
 * Parses `git diff --cached --name-status -z` output.
 *
 * A rename becomes two entries: the old path as `D`, the new one as `R`.
 *
 * @param input.output - The raw NUL-separated output
 * @returns The staged files, in git's order
 */
export function parseNameStatus({ output }: { readonly output: string }): readonly StagedFile[] {
    const tokens = output.split('\0');
    const files: StagedFile[] = [];
    let i = 0;
    while (i < tokens.length) {
        const code = tokens[i];
        if (code === '') {
            i += 1;
            continue;
        }
        const letter = code[0];
        if (letter === 'R' || letter === 'C') {
            const from = tokens[i + 1];
            const to = tokens[i + 2];
            if (from === undefined || to === undefined) break;
            if (letter === 'R') files.push({ path: from, status: 'D' });
            files.push({ path: to, status: letter as StagedStatus, previousPath: from });
            i += 3;
            continue;
        }
        const path = tokens[i + 1];
        if (path === undefined) break;
        if (letter === 'A' || letter === 'M' || letter === 'D' || letter === 'T') {
            files.push({ path, status: letter });
        }
        i += 2;
    }
    return files;
}

/**
 * Lists the staged paths (added, copied, modified, renamed, deleted, type-changed).
 *
 * @param input.rootDir - Repo root
 */
export function listStagedFiles({ rootDir }: { readonly rootDir: string }): readonly StagedFile[] {
    const output = execFileSync(
        'git',
        ['diff', '--cached', '--name-status', '-z', '-M', '--diff-filter=ACMRDT', '--no-ext-diff'],
        { cwd: rootDir, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    );
    return parseNameStatus({ output });
}

/** True when the buffer holds a NUL byte in its first {@link BINARY_SNIFF_BYTES} bytes. */
export function isBinary({ data }: { readonly data: Buffer }): boolean {
    return data.subarray(0, BINARY_SNIFF_BYTES).includes(0);
}

/**
 * Parses `git cat-file --batch` output for the given object names, in order.
 *
 * @param input.names - The names written to stdin, one per line
 * @param input.output - The raw output
 * @returns One buffer per name, `null` when git answered `missing` or the object is not a blob
 */
export function parseCatFileBatch({
    names,
    output
}: {
    readonly names: readonly string[];
    readonly output: Buffer;
}): readonly (Buffer | null)[] {
    const out: (Buffer | null)[] = [];
    let offset = 0;
    for (const name of names) {
        const eol = output.indexOf(0x0a, offset);
        if (eol < 0) throw new Error(`git cat-file: truncated output at ${name}`);
        const header = output.subarray(offset, eol).toString('utf8');
        offset = eol + 1;
        if (header === `${name} missing` || header === `${name} ambiguous`) {
            out.push(null);
            continue;
        }
        const parts = header.split(' ');
        const size = Number(parts[2]);
        if (parts.length !== 3 || !Number.isInteger(size)) {
            throw new Error(`git cat-file: unexpected header "${header}" for ${name}`);
        }
        const data = output.subarray(offset, offset + size);
        offset += size + 1;
        out.push(parts[1] === 'blob' ? data : null);
    }
    return out;
}

/** One blob read: its text (`null` when absent or binary) and whether it is binary. */
export interface BlobRecord {
    readonly content: string | null;
    readonly binary: boolean;
}

/**
 * Reads blobs from one tree-ish with a single `git cat-file --batch`.
 *
 * @param input.rootDir - Repo root
 * @param input.revision - `''` for the index (`:path`) or `HEAD`
 * @param input.paths - Repo-relative paths
 * @returns One record per path; an absent path is `{ content: null, binary: false }`
 */
export function readBlobs({
    rootDir,
    revision,
    paths
}: {
    readonly rootDir: string;
    readonly revision: '' | 'HEAD';
    readonly paths: readonly string[];
}): ReadonlyMap<string, BlobRecord> {
    const result = new Map<string, BlobRecord>();
    for (const path of paths) result.set(path, { content: null, binary: false });
    const readable = [...new Set(paths)].filter((path) => !path.includes('\n'));
    if (readable.length === 0) return result;
    const names = readable.map((path) => `${revision}:${path}`);
    let output: Buffer;
    try {
        output = execFileSync('git', ['cat-file', '--batch'], {
            cwd: rootDir,
            input: `${names.join('\n')}\n`,
            maxBuffer: 256 * 1024 * 1024
        });
    } catch (error) {
        // `HEAD` does not exist before the first commit: every path is absent.
        if (revision === 'HEAD') return result;
        throw error;
    }
    const blobs = parseCatFileBatch({ names, output });
    readable.forEach((path, index) => {
        const data = blobs[index];
        if (!data) return;
        const binary = isBinary({ data });
        result.set(path, { content: binary ? null : data.toString('utf8'), binary });
    });
    return result;
}

/**
 * Creates a {@link BlobReader} over the index (`''`) or `HEAD`.
 *
 * @param input.rootDir - Repo root
 * @param input.revision - `''` (index) or `HEAD`
 */
export function createBlobReader({
    rootDir,
    revision
}: {
    readonly rootDir: string;
    readonly revision: '' | 'HEAD';
}): BlobReader {
    return ({ paths }) => {
        const records = readBlobs({ rootDir, revision, paths });
        return new Map([...records].map(([path, record]) => [path, record.content]));
    };
}
