/**
 * Guard: no AI quota or usage code path derives a UTC month (HOS-2674 D-2b).
 *
 * ## Why
 * The owner decided that EVERY monthly AI window (tourist and owner quotas, the
 * operator cost ceiling, admin usage reports, the usage endpoint and the owner
 * threshold emails) is the Argentina calendar month, built by `getQuotaMonthRange`.
 * A single `getUTCMonth()` or `getUtcMonthRange` in these paths would silently
 * reintroduce a window that is 3 hours off from the one the counter shows.
 *
 * ## Scope
 * `packages/ai-core/src`, `apps/api/src/routes/ai/`, the quota gate, the usage
 * endpoint and the threshold module. Non-AI uses in `apps/api/src` (view rollups,
 * digests, visitor hash, chat date range) are legitimate and out of scope.
 *
 * It scans comment-stripped code, so JSDoc may name the removed helpers.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = join(fileURLToPath(new URL('.', import.meta.url)), '../../../..');

/** Directories scanned recursively. */
const SCANNED_DIRS = [
    'packages/ai-core/src',
    'apps/api/src/routes/ai',
    'apps/api/src/services/ai-quota-threshold'
] as const;

/** Individual files scanned. */
const SCANNED_FILES = [
    'apps/api/src/utils/listing-access/ai-quota-gate.ts',
    'apps/api/src/utils/listing-access/ai-quota-catalog.ts',
    'apps/api/src/routes/user/protected/ai-usage.ts',
    'apps/api/src/services/ai-quota-balance.ts'
] as const;

/** A UTC month derivation: the removed helper, or a month read off a UTC getter. */
const UTC_MONTH_PATTERN = /\bgetUtcMonthRange\b|\.getUTCMonth\s*\(|\.setUTCMonth\s*\(/;

/** Directory names never scanned (dependencies and build output). */
const SKIPPED_DIRS: ReadonlySet<string> = new Set(['node_modules', 'dist']);

function walk(dir: string): string[] {
    if (!existsSync(dir)) return [];
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
        if (SKIPPED_DIRS.has(entry)) continue;
        const path = join(dir, entry);
        if (statSync(path).isDirectory()) out.push(...walk(path));
        else if (/\.tsx?$/.test(entry)) out.push(path);
    }
    return out;
}

/** Removes comments so JSDoc may mention the removed helpers. */
function stripComments(source: string): string {
    return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const FILES = [
    ...SCANNED_DIRS.flatMap((dir) => walk(join(REPO_ROOT, dir))),
    ...SCANNED_FILES.map((file) => join(REPO_ROOT, file))
];

describe('guard: AI quota/usage code derives no UTC month (HOS-2674 D-2b)', () => {
    it('scans a plausible tree (fails closed on a moved root)', () => {
        expect(FILES.length).toBeGreaterThan(40);
        for (const file of SCANNED_FILES) expect(existsSync(join(REPO_ROOT, file))).toBe(true);
        expect(FILES.some((f) => f.endsWith('monthly-call-count.ts'))).toBe(true);
        expect(FILES.some((f) => f.endsWith('ceiling.ts'))).toBe(true);
        expect(FILES.some((f) => f.endsWith('usage-reporting.ts'))).toBe(true);
    });

    it('no scanned file calls getUtcMonthRange or derives a month from a UTC getter', () => {
        const offenders = FILES.filter((file) =>
            UTC_MONTH_PATTERN.test(stripComments(readFileSync(file, 'utf8')))
        ).map((file) => relative(REPO_ROOT, file));
        expect(offenders).toEqual([]);
    });

    it('the pattern catches the forms it exists to forbid', () => {
        expect(UTC_MONTH_PATTERN.test('const m = now.getUTCMonth() + 1;')).toBe(true);
        expect(UTC_MONTH_PATTERN.test('getUtcMonthRange({ year, month })')).toBe(true);
        expect(UTC_MONTH_PATTERN.test('d.setUTCMonth(d.getUTCMonth() - 1)')).toBe(true);
        expect(UTC_MONTH_PATTERN.test('getQuotaMonthRange({ now })')).toBe(false);
    });
});
