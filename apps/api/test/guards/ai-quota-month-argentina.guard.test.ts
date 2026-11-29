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

/**
 * Returns the `date_trunc(` call sites over `created_at`/`createdAt` that carry
 * no `AT TIME ZONE` in the same call. A bare `date_trunc('month'|'day', created_at)`
 * buckets in UTC, which splits the Argentina month the counter shows (I-1/I-2).
 */
function findUtcDateTruncOverCreatedAt(source: string): string[] {
    const offenders: string[] = [];
    for (const match of source.matchAll(/date_trunc\s*\(/gi)) {
        const call = source.slice(match.index, match.index + 240).split(/\)\s*[,`;]/)[0] ?? '';
        if (/created_?at/i.test(call) && !/AT\s+TIME\s+ZONE/i.test(call)) offenders.push(call);
    }
    return offenders;
}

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

    it('no scanned file buckets created_at with a date_trunc lacking AT TIME ZONE', () => {
        const offenders = FILES.filter(
            (file) =>
                findUtcDateTruncOverCreatedAt(stripComments(readFileSync(file, 'utf8'))).length > 0
        ).map((file) => relative(REPO_ROOT, file));
        expect(offenders).toEqual([]);
    });

    it('the date_trunc detector flags UTC buckets and accepts Argentina ones', () => {
        expect(findUtcDateTruncOverCreatedAt("date_trunc('month', created_at)")).toHaveLength(1);
        expect(
            findUtcDateTruncOverCreatedAt("sql`date_trunc('day', ${aiUsage.createdAt})`")
        ).toHaveLength(1);
        expect(
            findUtcDateTruncOverCreatedAt(
                "date_trunc('day', created_at AT TIME ZONE 'America/Argentina/Buenos_Aires')"
            )
        ).toHaveLength(0);
        expect(
            findUtcDateTruncOverCreatedAt(
                'date_trunc(${unit}, ${aiUsage.createdAt} AT TIME ZONE ${tz})'
            )
        ).toHaveLength(0);
    });

    it('the pattern catches the forms it exists to forbid', () => {
        expect(UTC_MONTH_PATTERN.test('const m = now.getUTCMonth() + 1;')).toBe(true);
        expect(UTC_MONTH_PATTERN.test('getUtcMonthRange({ year, month })')).toBe(true);
        expect(UTC_MONTH_PATTERN.test('d.setUTCMonth(d.getUTCMonth() - 1)')).toBe(true);
        expect(UTC_MONTH_PATTERN.test('getQuotaMonthRange({ now })')).toBe(false);
    });
});
