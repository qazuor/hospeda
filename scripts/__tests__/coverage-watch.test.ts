/**
 * @fileoverview Tests for the weekly coverage watch (HOS-2810, T-9.4): verdict
 * rules (including the exact -0.5 pt boundary, which pins `>` against `>=`),
 * missing and new packages, the Markdown report and the CLI exit codes.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    type Baseline,
    BaselineSchema,
    evaluateCoverage,
    readSummaries,
    renderReport,
    run
} from '../ci/coverage-watch';

const baseline: Baseline = {
    source: { runId: 1, branch: 'staging', date: '2026-12-07' },
    packages: {
        'packages/a': { lines: 95.57, floor: 90 },
        'packages/b': { lines: 92, floor: 90 },
        'apps/web': { lines: 60, floor: 55 }
    }
};

const all = (overrides: Record<string, number>): Record<string, number> => ({
    'packages/a': 95.57,
    'packages/b': 92,
    'apps/web': 60,
    ...overrides
});

const verdictOf = (summaries: Record<string, number>, pkg: string) =>
    evaluateCoverage({ summaries, baseline }).verdicts.find((v) => v.pkg === pkg);

describe('evaluateCoverage', () => {
    it('is ok when nothing moved', () => {
        const result = evaluateCoverage({ summaries: all({}), baseline });
        expect(result.hasProblems).toBe(false);
        expect(result.verdicts.every((v) => v.verdict === 'ok')).toBe(true);
    });

    it('is ok at exactly -0.5 pt (boundary, float-safe) and when coverage rose', () => {
        expect(verdictOf(all({ 'packages/a': 95.07 }), 'packages/a')?.verdict).toBe('ok');
        expect(verdictOf(all({ 'packages/a': 99 }), 'packages/a')?.verdict).toBe('ok');
    });

    it('is dropped at -0.51 pt', () => {
        const v = verdictOf(all({ 'packages/a': 95.06 }), 'packages/a');
        expect(v?.verdict).toBe('dropped');
        expect(v?.delta).toBeCloseTo(-0.51, 5);
    });

    it('is below_floor under the floor even when the drop is small', () => {
        expect(verdictOf(all({ 'packages/b': 89.99 }), 'packages/b')?.verdict).toBe('below_floor');
    });

    it('is ok exactly at the floor', () => {
        const local: Baseline = { ...baseline, packages: { p: { lines: 90.2, floor: 90 } } };
        const v = evaluateCoverage({ summaries: { p: 90 }, baseline: local }).verdicts[0];
        expect(v?.verdict).toBe('ok');
    });

    it('prefers below_floor over dropped', () => {
        expect(verdictOf(all({ 'packages/b': 80 }), 'packages/b')?.verdict).toBe('below_floor');
    });

    it('flags a baseline package with no summary as missing, and a problem', () => {
        const { 'packages/b': _omitted, ...partial } = all({});
        const result = evaluateCoverage({ summaries: partial, baseline });
        const v = result.verdicts.find((x) => x.pkg === 'packages/b');
        expect(v).toMatchObject({ verdict: 'missing', current: null, delta: null });
        expect(result.hasProblems).toBe(true);
    });

    it('reports an unknown package as new, which is not a problem', () => {
        const result = evaluateCoverage({ summaries: all({ 'packages/x': 12 }), baseline });
        expect(result.verdicts.find((x) => x.pkg === 'packages/x')).toMatchObject({
            verdict: 'new',
            baseline: null,
            floor: null
        });
        expect(result.hasProblems).toBe(false);
    });

    it('sorts problems first', () => {
        const result = evaluateCoverage({
            summaries: all({ 'packages/a': 90.5, 'packages/x': 1 }),
            baseline
        });
        expect(result.verdicts[0]?.pkg).toBe('packages/a');
        expect(result.verdicts.at(-1)?.verdict).toBe('ok');
    });

    it('rejects an out-of-range percentage', () => {
        expect(() =>
            evaluateCoverage({ summaries: all({ 'packages/a': 101 }), baseline })
        ).toThrow();
    });
});

describe('renderReport', () => {
    it('names every problem with its numbers and lists all packages', () => {
        const { 'packages/b': _omitted, ...partial } = all({ 'packages/a': 90.5 });
        const evaluation = evaluateCoverage({
            summaries: { ...partial, 'packages/x': 5 },
            baseline
        });
        const report = renderReport({ evaluation, baseline });
        expect(report).toContain('2 package(s) need attention');
        expect(report).toContain('`packages/b`: MISSING');
        expect(report).toContain('`packages/a`: DROPPED. 90.50% vs baseline 95.57% (-5.07 pt)');
        expect(report).toContain('| `packages/x` | new | 5.00 | n/a | n/a | n/a |');
        expect(report).toContain('| `apps/web` | ok | 60.00 | 60.00 | 0.00 | 55.00 |');
        expect(report).toContain('run 1 on `staging`');
    });

    it('says there are no regressions when clean', () => {
        const evaluation = evaluateCoverage({ summaries: all({}), baseline });
        expect(renderReport({ evaluation, baseline })).toContain('no regressions');
    });
});

describe('baseline file and CLI', () => {
    const dirs: string[] = [];
    afterEach(() => {
        for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    });

    const writeSummary = (root: string, pkg: string, pct: number): void => {
        const dir = path.join(root, pkg, 'coverage');
        mkdirSync(dir, { recursive: true });
        writeFileSync(
            path.join(dir, 'coverage-summary.json'),
            JSON.stringify({ total: { lines: { pct } } })
        );
    };
    const setup = (): { root: string; baselineFile: string } => {
        const base = mkdtempSync(path.join(tmpdir(), 'cov-watch-'));
        dirs.push(base);
        const baselineFile = path.join(base, 'baseline.json');
        writeFileSync(baselineFile, JSON.stringify(baseline));
        return { root: path.join(base, 'merged'), baselineFile };
    };

    it('the committed baseline parses and every floor is below its baseline', () => {
        const raw = readFileSync(
            path.resolve(import.meta.dirname, '../ci/coverage-baseline.json'),
            'utf-8'
        );
        const parsed = BaselineSchema.parse(JSON.parse(raw));
        expect(Object.keys(parsed.packages)).toHaveLength(18);
        for (const ref of Object.values(parsed.packages)) {
            expect(ref.floor).toBeLessThanOrEqual(ref.lines);
        }
    });

    it('readSummaries keys packages by workspace-relative path', () => {
        const { root } = setup();
        writeSummary(root, 'packages/a', 91.5);
        writeSummary(root, 'apps/web', 60);
        expect(readSummaries({ dir: root })).toEqual({ 'packages/a': 91.5, 'apps/web': 60 });
    });

    it('exits 0 and writes the report file when clean', () => {
        const { root, baselineFile } = setup();
        writeSummary(root, 'packages/a', 95.57);
        writeSummary(root, 'packages/b', 92);
        writeSummary(root, 'apps/web', 60);
        const reportFile = path.join(root, 'report.md');
        expect(run({ args: [root, '--baseline', baselineFile, '--report-file', reportFile] })).toBe(
            0
        );
        expect(readFileSync(reportFile, 'utf-8')).toContain('no regressions');
    });

    it('exits 1 on a regression and on a missing package', () => {
        const { root, baselineFile } = setup();
        writeSummary(root, 'packages/a', 50);
        writeSummary(root, 'packages/b', 92);
        writeSummary(root, 'apps/web', 60);
        expect(run({ args: [root, '--baseline', baselineFile] })).toBe(1);
        const { root: root2, baselineFile: b2 } = setup();
        writeSummary(root2, 'packages/a', 95.57);
        expect(run({ args: [root2, '--baseline', b2] })).toBe(1);
    });

    it('exits 2 on bad usage or an unreadable summary, never 0 or 1', () => {
        const { root, baselineFile } = setup();
        expect(run({ args: [] })).toBe(2);
        expect(run({ args: [path.join(root, 'nope'), '--baseline', baselineFile] })).toBe(2);
        writeSummary(root, 'packages/a', 50);
        writeFileSync(path.join(root, 'packages/a/coverage/coverage-summary.json'), '{"total":{}}');
        expect(run({ args: [root, '--baseline', baselineFile] })).toBe(2);
    });
});
