/**
 * Unit tests for the userEvent delay ratchet (HOS-2809 T-8.5).
 *
 * They pin what counts as a call without `delay`, the verdicts of the comparison (rise,
 * new file, fall, missing file), `--update`, and the real-tree state.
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
    countMissingDelay,
    MIN_SCANNED_FILES,
    run,
    scanTree
} from '../check-user-event-delay.js';
import { skipInCiWhenGuardHasOwnStep } from './helpers/guard-own-ci-step';

const count = (source: string) => countMissingDelay({ source });

describe('countMissingDelay', () => {
    it.each([
        ['a bare call', 'const user = userEvent.setup();'],
        ['a padded bare call', 'const user = userEvent.setup(  );'],
        ['an inline chain', 'await userEvent.setup().click(button);'],
        [
            'options without delay',
            'const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });'
        ],
        [
            'a multi-line object without delay',
            'const user = userEvent.setup({\n  advanceTimers: vi.advanceTimersByTime,\n  skipHover: true\n});'
        ],
        ['an options variable', 'const user = userEvent.setup(options);'],
        ['a similar word', 'const user = userEvent.setup({ delayTimers: true });']
    ])('counts %s', (_label, source) => {
        expect(count(source)).toBe(1);
    });

    it.each([
        ['delay null', 'const user = userEvent.setup({ delay: null });'],
        [
            'delay with other options',
            'const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime, delay: null });'
        ],
        ['a numeric delay', 'const user = userEvent.setup({ delay: 5 });'],
        [
            'a multi-line object with delay last',
            'const user = userEvent.setup({\n  advanceTimers: (ms) => vi.advanceTimersByTime(ms),\n  delay: null\n});'
        ],
        ['a line comment', '// const user = userEvent.setup();'],
        ['a block comment', '/* userEvent.setup() */'],
        ['a different receiver', 'const user = other.setup();']
    ])('does not count %s', (_label, source) => {
        expect(count(source)).toBe(0);
    });

    it('counts every call, mixing set and unset ones', () => {
        const source = [
            'const a = userEvent.setup();',
            'const b = userEvent.setup({ delay: null });',
            'const c = userEvent.setup({',
            '  skipHover: true',
            '});'
        ].join('\n');
        expect(count(source)).toBe(2);
    });

    it('does not read a `delay` that belongs to a later statement', () => {
        expect(count('const a = userEvent.setup();\nconst delay = 3;')).toBe(1);
    });
});

const baselineOf = (files: Record<string, number>): Baseline => ({
    files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, { count: v }]))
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
    });

    it('reports a baseline entry whose file has none left', () => {
        const r = compareToBaseline({ counts: {}, baseline: baselineOf({ 'gone.ts': 2 }) });
        expect(r.missing).toEqual([{ file: 'gone.ts', baseline: 2 }]);
    });
});

describe('buildBaseline', () => {
    it('sorts, keeps the reason of files that stay and drops the rest', () => {
        const previous: Baseline = {
            files: { 'b.ts': { count: 3, reason: 'dialog' }, 'gone.ts': { count: 1, reason: 'x' } }
        };
        const next = buildBaseline({ counts: { 'z.ts': 1, 'b.ts': 2 }, previous });
        expect(Object.keys(next.files)).toEqual(['b.ts', 'z.ts']);
        expect(next.files['b.ts']).toEqual({ count: 2, reason: 'dialog' });
        expect(next.files['z.ts']).toEqual({ count: 1 });
    });
});

const dirs: string[] = [];
afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    vi.restoreAllMocks();
});

function makeTree(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'user-event-delay-'));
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
        files[`apps/web/test/filler/f${i}.test.tsx`] =
            'const user = userEvent.setup({ delay: null });\n';
    }
    return makeTree(files);
}

const BAD = 'const user = userEvent.setup();\n';

describe('scanTree and run', () => {
    it('counts per file, only counts above zero, and scans helpers but not other roots', () => {
        const root = bigTree({
            'apps/web/test/a.test.tsx': BAD + BAD,
            'packages/ui/test/helpers/render.tsx': BAD,
            'apps/web/src/component.tsx': BAD,
            'scripts/other.test.ts': BAD
        });
        expect(scanTree({ rootDir: root }).counts).toEqual({
            'apps/web/test/a.test.tsx': 2,
            'packages/ui/test/helpers/render.tsx': 1
        });
    });

    it('fails closed on a tree with too few files', () => {
        const root = makeTree({ 'apps/web/test/a.test.tsx': BAD });
        const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        expect(run({ rootDir: root })).toBe(1);
        expect(err.mock.calls.join('\n')).toContain('not a clean tree');
    });

    it('passes with an empty baseline on a clean tree', () => {
        const root = bigTree({});
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        mkdirSync(join(root, 'scripts/baselines'), { recursive: true });
        writeFileSync(join(root, BASELINE_PATH), JSON.stringify({ files: {} }));
        expect(run({ rootDir: root })).toBe(0);
    });

    it('passes when the baseline matches, fails when a count rises or a file is new', () => {
        const root = bigTree({ 'apps/web/test/a.test.tsx': BAD });
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        mkdirSync(join(root, 'scripts/baselines'), { recursive: true });
        writeFileSync(
            join(root, BASELINE_PATH),
            JSON.stringify(baselineOf({ 'apps/web/test/a.test.tsx': 1 }))
        );
        expect(run({ rootDir: root })).toBe(0);

        writeFileSync(join(root, 'apps/web/test/a.test.tsx'), BAD + BAD);
        expect(run({ rootDir: root })).toBe(1);

        writeFileSync(join(root, 'apps/web/test/a.test.tsx'), BAD);
        writeFileSync(join(root, 'apps/web/test/new.test.tsx'), BAD);
        expect(run({ rootDir: root })).toBe(1);
    });

    it('fails on a fall and on a missing file, naming the cure', () => {
        const root = bigTree({ 'apps/web/test/a.test.tsx': BAD });
        const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        mkdirSync(join(root, 'scripts/baselines'), { recursive: true });
        writeFileSync(
            join(root, BASELINE_PATH),
            JSON.stringify(
                baselineOf({ 'apps/web/test/a.test.tsx': 3, 'apps/web/test/gone.test.tsx': 1 })
            )
        );
        expect(run({ rootDir: root })).toBe(1);
        const out = err.mock.calls.join('\n');
        expect(out).toContain('improved, 3 -> 1');
        expect(out).toContain('apps/web/test/gone.test.tsx');
        expect(out).toContain('Remove the entry');
    });

    it('--update shrinks, keeps reasons, and refuses a rise', () => {
        const root = bigTree({ 'apps/web/test/a.test.tsx': BAD });
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        vi.spyOn(console, 'error').mockImplementation(() => undefined);
        mkdirSync(join(root, 'scripts/baselines'), { recursive: true });
        const baselinePath = join(root, BASELINE_PATH);
        writeFileSync(
            baselinePath,
            JSON.stringify({
                files: {
                    'apps/web/test/a.test.tsx': { count: 3, reason: 'dialog' },
                    'apps/web/test/gone.test.tsx': { count: 1 }
                }
            })
        );
        expect(run({ rootDir: root, argv: ['--update'] })).toBe(0);
        expect(JSON.parse(readFileSync(baselinePath, 'utf8'))).toEqual({
            files: { 'apps/web/test/a.test.tsx': { count: 1, reason: 'dialog' } }
        });

        writeFileSync(join(root, 'apps/web/test/a.test.tsx'), BAD + BAD);
        expect(run({ rootDir: root, argv: ['--update'] })).toBe(1);
    });

    it('--update creates the baseline on the first run, empty on a clean tree', () => {
        const root = bigTree({});
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        mkdirSync(join(root, 'scripts/baselines'), { recursive: true });
        expect(run({ rootDir: root, argv: ['--update'] })).toBe(0);
        expect(JSON.parse(readFileSync(join(root, BASELINE_PATH), 'utf8'))).toEqual({ files: {} });
    });
});

describe('real tree', () => {
    it.skipIf(skipInCiWhenGuardHasOwnStep({ guard: 'check:user-event-delay' }))(
        'passes with the committed baseline',
        () => {
            vi.spyOn(console, 'log').mockImplementation(() => undefined);
            vi.spyOn(console, 'error').mockImplementation(() => undefined);
            expect(run({ rootDir: resolve(import.meta.dirname, '..', '..') })).toBe(0);
        }
    );
});
