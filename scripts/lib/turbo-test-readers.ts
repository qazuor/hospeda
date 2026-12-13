/**
 * @file turbo-test-readers.ts
 * @description Detection half of `check-turbo-test-inputs` (HOS-2802): decides whether a
 * test file reads something outside its own `apps/<x>` or `packages/<x>` directory, and
 * which turbo task such a file belongs to.
 *
 * A file is an external reader when it names an fs or process API ({@link READ_API}) AND
 * one of these holds:
 *
 * 1. a string literal containing `../` resolves, against the file's own directory,
 *    outside the package;
 * 2. a `join(...)` or `resolve(...)` call climbs out of its base. When the base is the
 *    file directory (`__dirname`, `import.meta.dirname`, `here`, ...) the climb is resolved
 *    against the file, so `resolve(import.meta.dirname, '..', '..', '..')` is measured by
 *    its total hops, not per segment. When the base is anything else (`PKG_ROOT`,
 *    `API_ROOT`, a parameter) the call is flagged as soon as it climbs at all, because the
 *    base is unknown;
 * 3. the file names a root-derived base: `process.cwd()` or one of {@link ROOT_NAMES}.
 *
 * Rules 2 (unknown base) and 3 are heuristics that over-flag. A file whose roots all stay
 * inside its package says so with the marker {@link INTERNAL_MARKER} in a comment, and
 * only rule 1 applies to it. The marker is a claim reviewed once, not detected: a file
 * that carries it and later reads outside its package through a derived base is not seen.
 */

import { posix } from 'node:path';

/** Comment text that marks a file whose derived roots all stay inside its package. */
export const INTERNAL_MARKER = 'turbo-inputs: package-internal';

/** An fs or process API a test uses to read something that is not an import. */
export const READ_API =
    /\b(?:readFileSync|readdirSync|globSync|readFile|readdir|existsSync|statSync|lstatSync|opendirSync|readlinkSync|execFileSync|execSync|spawnSync|execFile|spawn)\b/;

/** Identifiers that conventionally hold the repo or workspace root. */
const ROOT_NAMES =
    /\b(?:REPO_ROOT|repoRoot|ROOT_DIR|rootDir|workspaceDir|WORKSPACE_ROOT|MONOREPO_ROOT|monorepoRoot)\b/;

/** A quoted literal that starts like a relative path. */
const RELATIVE_LITERAL = /['"`](\.{1,2}\/[^'"`\n]*)['"`]/g;

/** A base expression that is the directory of the file itself. */
const FILE_DIR_BASE =
    /(?:__dirname|import\.meta\.dirname|import\.meta\.url|\bHERE\b|\bhere\b|\bTHIS_DIR\b)/;

/** The owning `apps/<x>` or `packages/<x>` directory of a repo-relative file, or null. */
export function packageDirOf({ file }: { readonly file: string }): string | null {
    const parts = file.split('/');
    return (parts[0] === 'apps' || parts[0] === 'packages') && parts[1] !== undefined
        ? `${parts[0]}/${parts[1]}`
        : null;
}

/** True when a repo-relative path is the package directory or inside it. */
function isInside({ path, pkgDir }: { readonly path: string; readonly pkgDir: string }): boolean {
    return path === pkgDir || path.startsWith(`${pkgDir}/`);
}

/** Splits a call's argument text on its top-level commas. */
function splitArguments({ text }: { readonly text: string }): readonly string[] {
    const parts: string[] = [];
    let depth = 0;
    let quote: string | null = null;
    let current = '';
    for (const char of text) {
        if (quote !== null) {
            if (char === quote) quote = null;
        } else if (char === "'" || char === '"' || char === '`') {
            quote = char;
        } else if (char === '(' || char === '[' || char === '{') {
            depth += 1;
        } else if (char === ')' || char === ']' || char === '}') {
            depth -= 1;
        } else if (char === ',' && depth === 0) {
            parts.push(current);
            current = '';
            continue;
        }
        current += char;
    }
    parts.push(current);
    return parts.map((part) => part.trim());
}

/** The argument text of every `join(...)` / `resolve(...)` call in a source. */
function pathCalls({ source }: { readonly source: string }): readonly (readonly string[])[] {
    const calls: (readonly string[])[] = [];
    for (const match of source.matchAll(/\b(?:join|resolve)\(/g)) {
        let depth = 1;
        let quote: string | null = null;
        let index = (match.index ?? 0) + match[0].length;
        const start = index;
        for (; index < source.length && depth > 0; index += 1) {
            const char = source[index] ?? '';
            if (quote !== null) {
                if (char === quote) quote = null;
            } else if (char === "'" || char === '"' || char === '`') {
                quote = char;
            } else if (char === '(') {
                depth += 1;
            } else if (char === ')') {
                depth -= 1;
            }
        }
        if (depth === 0) calls.push(splitArguments({ text: source.slice(start, index - 1) }));
    }
    return calls;
}

/** The plain string value of a quoted argument without interpolation, or null. */
function literalOf({ argument }: { readonly argument: string }): string | null {
    const match = /^(['"`])([^'"`]*)\1$/.exec(argument);
    return match === null || (match[2] ?? '').includes('${') ? null : (match[2] ?? '');
}

/** Rule 1: a `../` literal that leaves the package when resolved against the file. */
function hasEscapingLiteral({
    file,
    source,
    pkgDir
}: {
    readonly file: string;
    readonly source: string;
    readonly pkgDir: string;
}): boolean {
    const fileDir = posix.dirname(file);
    for (const match of source.matchAll(RELATIVE_LITERAL)) {
        const literal = match[1] ?? '';
        if (!literal.includes('../')) continue;
        if (!isInside({ path: posix.normalize(posix.join(fileDir, literal)), pkgDir })) return true;
    }
    return false;
}

/** Rule 2: a join/resolve call that climbs out of its base. */
function hasEscapingCall({
    file,
    source,
    pkgDir
}: {
    readonly file: string;
    readonly source: string;
    readonly pkgDir: string;
}): boolean {
    const fileDir = posix.dirname(file);
    for (const args of pathCalls({ source })) {
        const base = args[0] ?? '';
        const baseLiteral = literalOf({ argument: base });
        const segments = (baseLiteral === null ? args.slice(1) : args)
            .map((argument) => literalOf({ argument }))
            .filter((value): value is string => value !== null);
        if (segments.length === 0) continue;
        const combined = posix.normalize(posix.join(...segments));
        if (!combined.startsWith('..')) continue;
        if (baseLiteral === null && FILE_DIR_BASE.test(base)) {
            if (!isInside({ path: posix.normalize(posix.join(fileDir, combined)), pkgDir })) {
                return true;
            }
        } else {
            return true;
        }
    }
    return false;
}

/**
 * True when a test file reads outside its package. See the file header for the rules.
 *
 * @param input - The repo-relative path and the file text.
 * @returns Whether the file is an external reader.
 */
export function readsOutsidePackage({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): boolean {
    const pkgDir = packageDirOf({ file });
    if (pkgDir === null || !READ_API.test(source)) return false;
    if (hasEscapingLiteral({ file, source, pkgDir })) return true;
    if (source.includes(INTERNAL_MARKER)) return false;
    return (
        hasEscapingCall({ file, source, pkgDir }) ||
        source.includes('process.cwd()') ||
        ROOT_NAMES.test(source)
    );
}

/** The two turbo test tasks a reader can belong to. */
export type ReaderTask = 'test' | 'test:integration';

/**
 * The turbo task whose suites run a test file: integration for the paths each package's
 * integration vitest config includes, `test` for everything else.
 *
 * @param input - The repo-relative path.
 * @returns The task the file's reads must be hashed by.
 */
export function taskOfReader({ file }: { readonly file: string }): ReaderTask {
    const integration =
        /^apps\/api\/test\/integration\//.test(file) ||
        /^packages\/(?:db|verticals)\/test\/integration\//.test(file) ||
        /^packages\/seed\/test\/integration\//.test(file) ||
        /^packages\/seed\/test\/data-migrations\/.*\.integration\.test\./.test(file) ||
        /^packages\/service-core\/test\/integration\/services\//.test(file);
    return integration ? 'test:integration' : 'test';
}
