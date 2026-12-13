/**
 * @file core.ts
 * @description Shared pieces of `scripts/check-package-scanners.ts` (HOS-2808 T-7.4): the
 * rule shape, the source tree the rules read, and the small text helpers the ported
 * vitest guards used to repeat in every file. The tree is the same design as the one of
 * `scripts/api-static-guards/core.ts` (T-7.2).
 *
 * Every path a rule sees is repo-relative and uses `/`. The tree can carry an overlay of
 * replaced, added or removed files, which is how the non-vacuity tests in
 * `scripts/__tests__/check-package-scanners.test.ts` make a rule fail without touching the
 * real repository.
 *
 * Listing a directory that does not exist throws, as the ported vitest files did (their
 * `readdirSync` threw ENOENT). A rule that scans a directory that may legitimately be absent
 * (`packages/<name>/src` of a config-only package) says so with `optional`.
 */

import type { Dirent } from 'node:fs';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** The read-only view of the repository a rule checks. */
export interface SourceTree {
    /** Reads a file. Throws when it does not exist, so a moved file fails the rule. */
    readonly read: (path: string) => string;
    /** Whether a file exists. */
    readonly exists: (path: string) => boolean;
    /**
     * Every file under `dir`, recursively, sorted. `node_modules` is never entered, and
     * `skipDir` names more directory names to skip at any depth. Throws when `dir` does not
     * exist, unless `optional` is set.
     */
    readonly walk: (args: WalkArgs) => readonly string[];
    /** The names of the direct subdirectories of `dir`, sorted. Throws when `dir` does not exist. */
    readonly subdirs: (dir: string) => readonly string[];
    /** Whether `dir` exists as a directory (or the overlay adds a file under it). */
    readonly isDir: (dir: string) => boolean;
}

/** Arguments of {@link SourceTree.walk}. */
export interface WalkArgs {
    readonly dir: string;
    readonly skipDir?: (name: string) => boolean;
    /** Only the files directly in `dir`. */
    readonly shallow?: boolean;
    /** `dir` may be absent: return nothing instead of throwing. */
    readonly optional?: boolean;
}

/** One ported guard. */
export interface ScannerRule {
    /** Kebab-case name, printed on failure. */
    readonly id: string;
    /** The vitest file this rule replaces (deleted by HOS-2808 T-7.4). */
    readonly origin: string;
    /** Returns one message per violation; an empty list is a pass. */
    readonly check: (args: { readonly tree: SourceTree }) => readonly string[];
}

/**
 * Overlay entries: new content for a path, or `null` to hide it. A `null` on a directory
 * hides the whole directory, so the tree reports it absent; a `null` on every file under a
 * directory leaves it present and empty.
 */
export type TreeOverrides = ReadonlyMap<string, string | null>;

/** Reads and directory listings, shareable between trees over the same root. */
export interface TreeCache {
    readonly texts: Map<string, string>;
    /** Disk listings; `undefined` records a directory that does not exist. */
    readonly listings: Map<string, readonly Dirent[] | undefined>;
}

/** An empty {@link TreeCache}. */
export function createTreeCache(): TreeCache {
    return { texts: new Map(), listings: new Map() };
}

/**
 * Builds a {@link SourceTree} over a directory, with an optional overlay.
 *
 * @param args.root - Absolute repository root
 * @param args.overrides - Paths whose content is replaced (string) or removed (`null`)
 * @param args.cache - Reads and listings shared with other trees over the same root
 * @returns The tree; reads are cached for the life of the object
 */
export function createSourceTree(args: {
    readonly root: string;
    readonly overrides?: TreeOverrides;
    readonly cache?: TreeCache;
}): SourceTree {
    const { root } = args;
    const overrides: TreeOverrides = args.overrides ?? new Map();
    const { texts: cache, listings } = args.cache ?? createTreeCache();
    /** Whether the overlay hides `path` or one of its parent directories. */
    const hidden = (path: string): boolean => {
        const parts = path.split('/');
        return parts.some(
            (_part, index) => overrides.get(parts.slice(0, index + 1).join('/')) === null
        );
    };
    /** Whether the overlay adds a file under `dir`. */
    const overlayAddsUnder = (dir: string): boolean =>
        [...overrides].some(([path, content]) => content !== null && path.startsWith(`${dir}/`));
    /** Directory entries on disk, or `undefined` when the directory does not exist there. */
    const diskEntries = (rel: string): readonly Dirent[] | undefined => {
        if (listings.has(rel)) return listings.get(rel);
        let entries: readonly Dirent[] | undefined;
        try {
            entries = readdirSync(join(root, rel), { withFileTypes: true });
        } catch (error) {
            const code = (error as NodeJS.ErrnoException).code;
            if (code !== 'ENOENT' && code !== 'ENOTDIR') throw error;
            entries = undefined;
        }
        listings.set(rel, entries);
        return entries;
    };
    /** Whether `dir` exists in the overlaid tree. */
    const dirExists = (dir: string): boolean =>
        !hidden(dir) && (diskEntries(dir) !== undefined || overlayAddsUnder(dir));
    /** Entries of an existing directory, hidden ones dropped; throws when it is absent. */
    const list = (rel: string): readonly Dirent[] => {
        if (!dirExists(rel)) throw new Error(`${rel}: directory does not exist`);
        return (diskEntries(rel) ?? []).filter((entry) => !hidden(`${rel}/${entry.name}`));
    };

    const read = (path: string): string => {
        const override = overrides.get(path);
        if (override === null || hidden(path)) {
            throw new Error(`${path} does not exist (removed by the overlay)`);
        }
        if (override !== undefined) return override;
        const cached = cache.get(path);
        if (cached !== undefined) return cached;
        const text = readFileSync(join(root, path), 'utf8');
        cache.set(path, text);
        return text;
    };

    const exists = (path: string): boolean => {
        if (hidden(path)) return false;
        if (overrides.get(path) !== undefined) return true;
        return existsSync(join(root, path));
    };

    const walk = ({ dir, skipDir, shallow, optional }: WalkArgs): readonly string[] => {
        if (optional && !dirExists(dir)) return [];
        const skip = (name: string): boolean =>
            name === 'node_modules' || (skipDir ? skipDir(name) : false);
        const found = new Set<string>();
        const visit = (rel: string): void => {
            for (const entry of list(rel)) {
                const path = `${rel}/${entry.name}`;
                if (entry.isDirectory()) {
                    if (!shallow && !skip(entry.name)) visit(path);
                } else if (entry.isFile()) {
                    found.add(path);
                }
            }
        };
        visit(dir);
        for (const [path, content] of overrides) {
            if (!path.startsWith(`${dir}/`)) continue;
            if (content === null || hidden(path)) {
                found.delete(path);
                continue;
            }
            const between = path
                .slice(dir.length + 1)
                .split('/')
                .slice(0, -1);
            if (shallow && between.length > 0) continue;
            if (between.some(skip)) continue;
            found.add(path);
        }
        return [...found].sort();
    };

    const subdirs = (dir: string): readonly string[] => {
        const names = new Set(
            list(dir)
                .filter((entry) => entry.isDirectory())
                .map((entry) => entry.name)
        );
        // A directory the overlay creates (a file added under a new folder) is listed too.
        for (const [path, content] of overrides) {
            if (content === null || !path.startsWith(`${dir}/`)) continue;
            const parts = path.slice(dir.length + 1).split('/');
            if (parts.length > 1 && parts[0] && !hidden(`${dir}/${parts[0]}`)) names.add(parts[0]);
        }
        return [...names].sort();
    };

    return { read, exists, walk, subdirs, isDir: dirExists };
}

/** A pattern a source must (or must not) contain. */
export type TextPattern = string | RegExp;

/** Describes a pattern for a message. */
export function describePattern(pattern: TextPattern): string {
    return typeof pattern === 'string' ? JSON.stringify(pattern) : String(pattern);
}

/** Whether a pattern occurs in a text (a global regex is tested without moving its cursor). */
export function occurs(args: { readonly text: string; readonly pattern: TextPattern }): boolean {
    const { text, pattern } = args;
    if (typeof pattern === 'string') return text.includes(pattern);
    return new RegExp(pattern.source, pattern.flags.replace('g', '')).test(text);
}

/**
 * Checks one text for required and forbidden patterns.
 *
 * @param args.label - What the text is (a path, a path and a slice name)
 * @param args.text - The text checked
 * @param args.present - Patterns that must occur
 * @param args.absent - Patterns that must not occur
 * @returns One message per pattern that fails
 */
export function checkText(args: {
    readonly label: string;
    readonly text: string;
    readonly present?: readonly TextPattern[];
    readonly absent?: readonly TextPattern[];
}): string[] {
    const { label, text } = args;
    return [
        ...(args.present ?? [])
            .filter((pattern) => !occurs({ text, pattern }))
            .map((pattern) => `${label}: must contain ${describePattern(pattern)}`),
        ...(args.absent ?? [])
            .filter((pattern) => occurs({ text, pattern }))
            .map((pattern) => `${label}: must not contain ${describePattern(pattern)}`)
    ];
}

/**
 * Reads a file, optionally transforms it, and runs {@link checkText} over it.
 *
 * @param args.tree - The source tree
 * @param args.file - Repo-relative path
 * @param args.transform - Applied to the text before checking (comment stripping)
 * @returns One message per failing pattern
 */
export function checkFile(args: {
    readonly tree: SourceTree;
    readonly file: string;
    readonly transform?: (source: string) => string;
    readonly present?: readonly TextPattern[];
    readonly absent?: readonly TextPattern[];
}): string[] {
    const raw = args.tree.read(args.file);
    const text = args.transform ? args.transform(raw) : raw;
    return checkText({ label: args.file, text, present: args.present, absent: args.absent });
}

/** Removes block comments and every `//` to end of line (the bluntest form the guards used). */
export function stripAllComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
}

/** Removes block comments and `//` comments not preceded by `:` (keeps `https://`). */
export function stripCommentsKeepUrls(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

/** Removes block comments and lines that are only a `//` comment. */
export function stripCommentLines(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

/**
 * The non-vacuity floor of a scan: one message when fewer than `min` files were found. A
 * ported `it.each` over an emptied directory ran no test, so a rule that scans one must
 * fail on an empty result instead of passing with nothing checked.
 *
 * @param args.label - What was scanned (a directory, a family)
 * @param args.files - The files the rule found
 * @param args.min - The smallest count that is not vacuous (default 1)
 * @returns One message, or none
 */
export function scanFloor(args: {
    readonly label: string;
    readonly files: readonly string[];
    readonly min?: number;
}): readonly string[] {
    const min = args.min ?? 1;
    return args.files.length >= min
        ? []
        : [`${args.label}: only ${args.files.length} file(s) scanned, expected >= ${min}`];
}

/** `path` relative to `base` (both repo-relative, `base` without a trailing slash). */
export function relativeTo(args: { readonly base: string; readonly path: string }): string {
    return args.path.startsWith(`${args.base}/`)
        ? args.path.slice(args.base.length + 1)
        : args.path;
}

/** Whether a file name ends in `.ts` or `.tsx`. */
export const isTsFile = (path: string): boolean => /\.tsx?$/.test(path);

/** Compares two string lists as sorted sets and names what is missing and unexpected. */
export function compareSets(args: {
    readonly label: string;
    readonly expected: readonly string[];
    readonly actual: readonly string[];
}): string[] {
    const expected = new Set(args.expected);
    const actual = new Set(args.actual);
    const missing = [...expected].filter((item) => !actual.has(item)).sort();
    const unexpected = [...actual].filter((item) => !expected.has(item)).sort();
    if (missing.length === 0 && unexpected.length === 0) return [];
    return [
        `${args.label}: missing [${missing.join(', ') || '(none)'}], unexpected [${unexpected.join(', ') || '(none)'}]`
    ];
}

/** Whether a file name ends in `.ts` (not `.tsx`). */
export const isPlainTsFile = (path: string): boolean => path.endsWith('.ts');

/**
 * The `src` directories of every workspace under `packages/` and `apps/`, sorted. A
 * workspace without `src` (a config-only package) is skipped, as the ported guards did;
 * `packages/` and `apps/` themselves must exist.
 */
export function workspaceSrcRoots(tree: SourceTree): readonly string[] {
    return ['packages', 'apps'].flatMap((group) =>
        tree
            .subdirs(group)
            .map((name) => `${group}/${name}/src`)
            .filter((dir) => tree.isDir(dir))
    );
}
