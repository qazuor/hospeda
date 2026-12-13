/**
 * @file unsafe-ilike.ts
 * @description Pre-commit port of `scripts/check-unsafe-ilike.sh` over the STAGED files
 * only (HOS-2808, HOS-2799 T-7.1; the rule is SPEC-092 T-090). The CI guard
 * (`pnpm check:unsafe-ilike`, repo-wide) is unchanged and stays the gate; this port
 * replaces the whole-repo grep that `.husky/pre-commit` ran on every commit.
 *
 * ## Rules (same predicates as the shell script, line by line)
 *
 * 1. Import: a `.ts`/`.tsx` line under `apps/` or `packages/` (outside `dist/` and
 *    `examples/` directories) whose text holds `from 'drizzle-orm'` (or `"drizzle-orm"`)
 *    and whose `path:line:text` record holds the word `ilike`. Excluded when the record
 *    contains `drizzle-helpers.ts`, `check-unsafe-ilike: ignore`, `.test.` or `.spec.`.
 * 2. Call: a `.ts`/`.tsx` line under one of {@link CALL_DIRS} whose text holds
 *    `\bilike(`. Excluded when the record contains `drizzle-helpers.ts` or
 *    `check-unsafe-ilike: ignore`. Test files are NOT excluded here, as in the script.
 *
 * Which part each predicate reads follows the script exactly. The first `grep -rn`
 * matches the file TEXT; every later `grep` in the pipe (`\bilike\b`, and each `-v`)
 * reads grep's `path:line:text` output, so the path counts too. That is why a
 * `from 'drizzle-orm'` line in a file whose path holds the word `ilike` is reported.
 *
 * ## What it cannot see
 *
 * - Everything the shell script cannot see: an import split over several lines (only the
 *   `from 'drizzle-orm'` line is read, and it must also name `ilike`), an aliased import
 *   (`ilike as i`) called as `i(`, and a call outside {@link CALL_DIRS}.
 * - Files that are not staged. CI runs the repo-wide script.
 */

import type { GuardEntry, GuardResult } from '../types.js';

/**
 * Directories whose sources may not call `ilike(` directly. Must equal `CALL_DIRS` in
 * `scripts/check-unsafe-ilike.sh` (a test pins it).
 */
export const CALL_DIRS = [
    'packages/db/src',
    'packages/service-core/src',
    'apps/api/src',
    'apps/admin/src',
    'apps/web/src'
] as const;

const IGNORE_MARKER = 'check-unsafe-ilike: ignore';
const HELPERS_FILE = 'drizzle-helpers.ts';
const SOURCE_FILE = /\.tsx?$/;
const IMPORT_FROM_DRIZZLE = /from ['"]drizzle-orm['"]/;
const ILIKE_WORD = /\bilike\b/;
const ILIKE_CALL = /\bilike\(/;
const IMPORT_EXCLUDED_DIRS = new Set(['dist', 'examples']);

/** One offending line. */
export interface IlikeViolation {
    readonly file: string;
    readonly line: number;
    readonly rule: 'import' | 'call';
    readonly text: string;
}

function inImportScope({ path }: { readonly path: string }): boolean {
    const segments = path.split('/');
    if (segments[0] !== 'apps' && segments[0] !== 'packages') return false;
    return !segments.slice(0, -1).some((segment) => IMPORT_EXCLUDED_DIRS.has(segment));
}

function inCallScope({ path }: { readonly path: string }): boolean {
    return CALL_DIRS.some((dir) => path.startsWith(`${dir}/`));
}

/**
 * True when the shell script reads this path under either rule (the CI scope).
 *
 * @param input.path - Repo-relative path
 */
export function isUnsafeIlikeScope({ path }: { readonly path: string }): boolean {
    return SOURCE_FILE.test(path) && (inImportScope({ path }) || inCallScope({ path }));
}

/**
 * Finds raw `ilike` imports and calls in one file.
 *
 * @param input.file - Repo-relative path
 * @param input.source - File contents
 * @returns One violation per offending line and rule
 */
export function findUnsafeIlike({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): readonly IlikeViolation[] {
    if (!SOURCE_FILE.test(file)) return [];
    const checkImport = inImportScope({ path: file });
    const checkCall = inCallScope({ path: file });
    if (!checkImport && !checkCall) return [];
    const out: IlikeViolation[] = [];
    source.split('\n').forEach((text, index) => {
        const record = `${file}:${index + 1}:${text}`;
        if (record.includes(HELPERS_FILE) || record.includes(IGNORE_MARKER)) return;
        if (
            checkImport &&
            IMPORT_FROM_DRIZZLE.test(text) &&
            ILIKE_WORD.test(record) &&
            !record.includes('.test.') &&
            !record.includes('.spec.')
        ) {
            out.push({ file, line: index + 1, rule: 'import', text: text.trim() });
        }
        if (checkCall && ILIKE_CALL.test(text)) {
            out.push({ file, line: index + 1, rule: 'call', text: text.trim() });
        }
    });
    return out;
}

/** The registry entry. */
export const unsafeIlikeGuard: GuardEntry = {
    id: 'unsafe-ilike',
    globs: ['{apps,packages}/**/*.{ts,tsx}'],
    budgetMs: 500,
    run: async ({ files }): Promise<GuardResult> => {
        const violations = files.flatMap((file) =>
            file.content === null ? [] : findUnsafeIlike({ file: file.path, source: file.content })
        );
        if (violations.length === 0) return { ok: true, messages: [] };
        return {
            ok: false,
            messages: [
                ...violations.map(
                    (v) =>
                        `${v.file}:${v.line} raw ilike ${v.rule === 'import' ? 'imported from drizzle-orm' : 'call'}: ${v.text.slice(0, 120)}`
                ),
                `Replace it with safeIlike() from @repo/db. A legitimate exception carries a "// ${IGNORE_MARKER}" comment on that line.`
            ]
        };
    }
};
