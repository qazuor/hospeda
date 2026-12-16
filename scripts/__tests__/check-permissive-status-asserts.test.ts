/**
 * Unit tests for the permissive status assertion ratchet (HOS-2805 T-4.5).
 *
 * They pin each regex form, the near-misses that must not count, the verdicts of the
 * comparison (rise, new file, fall, missing file), `--update`, and the real-tree state.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    BASELINE_PATH,
    type Baseline,
    buildBaseline,
    compareToBaseline,
    countPermissiveAsserts,
    MIN_SCANNED_FILES,
    run,
    scanTree,
    stripComments
} from '../check-permissive-status-asserts.js';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const count = (source: string) => countPermissiveAsserts({ source });

describe('countPermissiveAsserts', () => {
    it.each([
        ['res.status', 'expect([200, 404]).toContain(res.status);'],
        ['response.status', 'expect([200, 404]).toContain(response.status);'],
        ['any identifier', 'expect([200, 404]).toContain(result.status);'],
        ['optional chain', 'expect([200, 404]).toContain(res?.status);'],
        ['padded', 'expect([200, 404]).toContain(  res.status  );'],
        ['bare status', 'expect([200, 400]).toContain(status);'],
        ['cast', 'expect([401, 403]).toContain((error as { status: number }).status);']
    ])('counts toContain on %s', (_label, line) => {
        expect(count(line)).toBe(1);
    });

    it.each([
        ['=== 200', 'if (res.status === 200) {'],
        ['== 201', 'if (res.status == 201) {'],
        ['=== 204', 'if (response.status === 204) {'],
        ['optional chain', 'if (res?.status === 200) {'],
        ['bare status', 'if (status === 200) {'],
        ['compound', 'if (res.status === 200 && body.data) {']
    ])('counts the 2xx guard %s', (_label, line) => {
        expect(count(line)).toBe(1);
    });

    it.each([
        ['statusText', 'expect(["OK"]).toContain(res.statusText);'],
        ['statusCode', 'expect(codes).toContain(res.statusCode);'],
        ['toBe', 'expect(res.status).toBe(200);'],
        ['toEqual', 'expect(res.status).toEqual(404);'],
        ['non-2xx guard', 'if (res.status === 429) {'],
        ['longer number', 'if (res.status === 2000) {'],
        ['toContain on body', 'expect(body.message).toContain("status");'],
        ['whole-line comment', '// expect([200]).toContain(res.status);'],
        ['jsdoc block', '/**\n * if (res.status === 200) {\n */']
    ])('does not count %s', (_label, line) => {
        expect(count(line)).toBe(0);
    });

    it('counts every match, on one line and across lines', () => {
        const source = [
            'expect([200]).toContain(a.status); expect([404]).toContain(b.status);',
            'if (c.status === 200) {}'
        ].join('\n');
        expect(count(source)).toBe(3);
    });
});

const baselineOf = (files: Record<string, number>): Baseline => ({
    files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, { count: v }]))
});

describe('countPermissiveAsserts: array-literal and includes forms', () => {
    it.each([
        ['await call', 'expect([400, 401, 403]).toContain(await requestStatus(app, "/x"));'],
        ['status in a variable', 'expect([200, 404]).toContain(s);'],
        ['trailing comma', 'expect([200, 404,]).toContain(s);'],
        ['multi-line array', 'expect([\n  200,\n  404\n]).toContain(s);'],
        ['includes with .status', 'const ok = [200, 201].includes(res.status);'],
        ['includes with bare status', 'if ([200, 404].includes(status)) {}'],
        ['multi-line toContain', 'expect(statuses).toContain(\n  res.status\n);'],
        ['multi-line array + arg', 'expect([\n 200,\n 404\n]).toContain(\n res.status\n);']
    ])('counts %s once', (_label, source) => {
        expect(count(source)).toBe(1);
    });

    it.each([
        ['string array', "expect(['a', 'b']).toContain(x);"],
        ['small ints', 'expect([1, 2]).toContain(n);'],
        ['4-digit numbers', 'expect([2000, 4040]).toContain(n);'],
        ['includes with non-status arg', 'const ok = [200, 201].includes(code);'],
        ['includes on string array', '["a"].includes(res.status);'],
        ['non-status numbers in includes', '[1, 2].includes(res.status);']
    ])('does not count %s', (_label, source) => {
        expect(count(source)).toBe(0);
    });

    it('never counts one assertion twice', () => {
        expect(count('expect([200, 404]).toContain(res.status);')).toBe(1);
        expect(
            count('expect([200, 404]).toContain(res.status); expect(x).toContain(r.status);')
        ).toBe(2);
    });
});

describe('comments and strings', () => {
    it('ignores a line comment, a block comment and a JSDoc line', () => {
        const source = [
            '// expect([200, 404]).toContain(res.status);',
            '/* expect([200, 404]).toContain(res.status); */',
            '/**',
            ' * if (res.status === 200) {}',
            ' */',
            'const x = 1; // [200].includes(res.status)'
        ].join('\n');
        expect(count(source)).toBe(0);
    });

    it('counts a real assertion on the same line after a block comment', () => {
        expect(count('/* note */ expect([200, 404]).toContain(res.status);')).toBe(1);
    });

    it('counts a real assertion after a URL string holding //', () => {
        expect(
            count("const u = 'http://x.test/a'; expect([200, 404]).toContain(res.status);")
        ).toBe(1);
        expect(count('const u = `http://x.test/a`; expect([200]).toContain(res.status);')).toBe(1);
        expect(count('const u = "http://x.test/a"; if (res.status === 200) {}')).toBe(1);
    });

    it('stripComments keeps newlines and blanks only comment text', () => {
        const out = stripComments({ source: 'a // b\nc /* d\ne */ f' });
        expect(out.split('\n')).toHaveLength(3);
        expect(out).toContain('a ');
        expect(out).not.toContain('b');
        expect(out).toContain('f');
    });
});

describe('compareToBaseline', () => {
    it('is clean when counts equal the baseline', () => {
        const r = compareToBaseline({ counts: { 'a.ts': 2 }, baseline: baselineOf({ 'a.ts': 2 }) });
        expect(r).toEqual({ rose: [], fell: [], missing: [] });
    });

    it('flags a count that rose', () => {
        const r = compareToBaseline({ counts: { 'a.ts': 3 }, baseline: baselineOf({ 'a.ts': 2 }) });
        expect(r.rose).toEqual([{ file: 'a.ts', baseline: 2, actual: 3 }]);
    });

    it('flags a new file with a count', () => {
        const r = compareToBaseline({ counts: { 'new.ts': 1 }, baseline: baselineOf({}) });
        expect(r.rose).toEqual([{ file: 'new.ts', baseline: 0, actual: 1 }]);
    });

    it('reports a count that fell', () => {
        const r = compareToBaseline({ counts: { 'a.ts': 1 }, baseline: baselineOf({ 'a.ts': 4 }) });
        expect(r.fell).toEqual([{ file: 'a.ts', baseline: 4, actual: 1 }]);
        expect(r.rose).toEqual([]);
    });

    it('reports a baseline entry whose file has no matches left', () => {
        const r = compareToBaseline({ counts: {}, baseline: baselineOf({ 'gone.ts': 2 }) });
        expect(r.missing).toEqual([{ file: 'gone.ts', baseline: 2 }]);
        expect(r.fell).toEqual([]);
    });
});

describe('buildBaseline', () => {
    it('sorts, keeps the reason of files that stay and drops the rest', () => {
        const previous: Baseline = {
            files: { 'b.ts': { count: 3, reason: 'race' }, 'gone.ts': { count: 1, reason: 'x' } }
        };
        const next = buildBaseline({ counts: { 'z.ts': 1, 'b.ts': 2 }, previous });
        expect(Object.keys(next.files)).toEqual(['b.ts', 'z.ts']);
        expect(next.files['b.ts']).toEqual({ count: 2, reason: 'race' });
        expect(next.files['z.ts']).toEqual({ count: 1 });
    });
});

const dirs: string[] = [];
afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    vi.restoreAllMocks();
});

function makeTree(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'permissive-status-'));
    dirs.push(root);
    for (const [rel, content] of Object.entries(files)) {
        mkdirSync(dirname(join(root, rel)), { recursive: true });
        writeFileSync(join(root, rel), content);
    }
    return root;
}

/** A tree with enough files to pass the sanity floor, plus the given extra files. */
function bigTree(extra: Record<string, string>): string {
    const files: Record<string, string> = { ...extra };
    for (let i = 0; i < MIN_SCANNED_FILES; i += 1) {
        files[`apps/api/test/filler/f${i}.test.ts`] = 'expect(res.status).toBe(200);\n';
    }
    return makeTree(files);
}

const BAD = 'expect([200, 404]).toContain(res.status);\n';

describe('scanTree and run', () => {
    it('counts per file, only counts above zero, and ignores files outside apps/api/test', () => {
        const root = bigTree({
            'apps/api/test/a.test.ts': BAD + BAD,
            'apps/web/test/other.test.ts': BAD
        });
        expect(scanTree({ rootDir: root }).counts).toEqual({ 'apps/api/test/a.test.ts': 2 });
    });

    it('fails closed on a tree with too few files', () => {
        const root = makeTree({ 'apps/api/test/a.test.ts': BAD });
        const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        expect(run({ rootDir: root })).toBe(1);
        expect(err.mock.calls.join('\n')).toContain('not a clean tree');
    });

    it('passes when the baseline matches, fails when a count rises or a file is new', () => {
        const root = bigTree({ 'apps/api/test/a.test.ts': BAD });
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        mkdirSync(join(root, 'scripts/baselines'), { recursive: true });
        const baselinePath = join(root, BASELINE_PATH);
        writeFileSync(baselinePath, JSON.stringify(baselineOf({ 'apps/api/test/a.test.ts': 1 })));
        expect(run({ rootDir: root })).toBe(0);

        writeFileSync(join(root, 'apps/api/test/a.test.ts'), BAD + BAD);
        expect(run({ rootDir: root })).toBe(1);

        writeFileSync(join(root, 'apps/api/test/a.test.ts'), BAD);
        writeFileSync(join(root, 'apps/api/test/new.test.ts'), BAD);
        expect(run({ rootDir: root })).toBe(1);
    });

    it('fails on a fall and on a missing file, naming the cure', () => {
        const root = bigTree({ 'apps/api/test/a.test.ts': BAD });
        const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        mkdirSync(join(root, 'scripts/baselines'), { recursive: true });
        writeFileSync(
            join(root, BASELINE_PATH),
            JSON.stringify(
                baselineOf({ 'apps/api/test/a.test.ts': 3, 'apps/api/test/gone.test.ts': 1 })
            )
        );
        expect(run({ rootDir: root })).toBe(1);
        const out = err.mock.calls.join('\n');
        expect(out).toContain('improved, 3 -> 1');
        expect(out).toContain('apps/api/test/gone.test.ts');
        expect(out).toContain('Remove the entry');
    });

    it('--update shrinks, keeps reasons, and refuses a rise', () => {
        const root = bigTree({ 'apps/api/test/a.test.ts': BAD });
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        mkdirSync(join(root, 'scripts/baselines'), { recursive: true });
        const baselinePath = join(root, BASELINE_PATH);
        writeFileSync(
            baselinePath,
            JSON.stringify({
                files: {
                    'apps/api/test/a.test.ts': { count: 3, reason: 'race' },
                    'apps/api/test/gone.test.ts': { count: 1 }
                }
            })
        );
        expect(run({ rootDir: root, argv: ['--update'] })).toBe(0);
        expect(JSON.parse(readFileSync(baselinePath, 'utf8'))).toEqual({
            files: { 'apps/api/test/a.test.ts': { count: 1, reason: 'race' } }
        });

        writeFileSync(join(root, 'apps/api/test/a.test.ts'), BAD + BAD);
        expect(run({ rootDir: root, argv: ['--update'] })).toBe(1);
    });

    it('--update creates the baseline on the first run', () => {
        const root = bigTree({ 'apps/api/test/a.test.ts': BAD });
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        mkdirSync(join(root, 'scripts/baselines'), { recursive: true });
        expect(run({ rootDir: root, argv: ['--update'] })).toBe(0);
        expect(JSON.parse(readFileSync(join(root, BASELINE_PATH), 'utf8'))).toEqual({
            files: { 'apps/api/test/a.test.ts': { count: 1 } }
        });
    });
});

describe('real tree', () => {
    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:permissive-status-asserts' }))(
        'passes with the committed baseline',
        () => {
            vi.spyOn(console, 'log').mockImplementation(() => undefined);
            vi.spyOn(console, 'error').mockImplementation(() => undefined);
            expect(run({ rootDir: resolve(import.meta.dirname, '..', '..') })).toBe(0);
        }
    );
});
