/**
 * Tests for the duration-balanced vitest sequencer (HOS-2799 F9, T-9.2).
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
    assignByDuration,
    durationsDirFor,
    durationsFileFor,
    median,
    pickShard,
    readDurations
} from '../../vitest.duration-sequencer';

describe('assignByDuration', () => {
    it('places heaviest first, each into the lightest bin', () => {
        // Arrange
        const files = [
            { key: 'a', ms: 10 },
            { key: 'b', ms: 8 },
            { key: 'c', ms: 6 },
            { key: 'd', ms: 5 },
            { key: 'e', ms: 4 }
        ];

        // Act
        const bins = assignByDuration({ files, count: 2 });

        // Assert: a→0 (10), b→1 (8), c→1 (8 < 10, now 14), d→0 (10 < 14, now 15),
        // e→1 (14 < 15, now 18)
        expect(bins.map((bin) => bin.keys)).toEqual([
            ['a', 'd'],
            ['b', 'c', 'e']
        ]);
        expect(bins.map((bin) => bin.totalMs)).toEqual([15, 18]);
    });

    it('puts every file in exactly one bin', () => {
        // Arrange
        const files = Array.from({ length: 97 }, (_, i) => ({ key: `f${i}`, ms: (i * 37) % 101 }));

        // Act
        const bins = assignByDuration({ files, count: 5 });

        // Assert
        const all = bins.flatMap((bin) => bin.keys);
        expect(all).toHaveLength(97);
        expect(new Set(all).size).toBe(97);
    });

    it('is deterministic regardless of input order, breaking ties by path', () => {
        // Arrange
        const files = [
            { key: 'z', ms: 5 },
            { key: 'a', ms: 5 },
            { key: 'm', ms: 5 },
            { key: 'b', ms: 5 }
        ];

        // Act
        const forward = assignByDuration({ files, count: 2 });
        const reversed = assignByDuration({ files: [...files].reverse(), count: 2 });

        // Assert
        expect(forward).toEqual(reversed);
        expect(forward.map((bin) => bin.keys)).toEqual([
            ['a', 'm'],
            ['b', 'z']
        ]);
    });

    it('balances better than a skewed split', () => {
        // Arrange: one big file and many small ones
        const files = [
            { key: 'big', ms: 100 },
            ...Array.from({ length: 20 }, (_, i) => ({
                key: `s${String(i).padStart(2, '0')}`,
                ms: 10
            }))
        ];

        // Act
        const totals = assignByDuration({ files, count: 3 }).map((bin) => bin.totalMs);

        // Assert
        expect(Math.max(...totals) - Math.min(...totals)).toBeLessThanOrEqual(10);
    });

    it('rejects a non-positive shard count', () => {
        expect(() => assignByDuration({ files: [], count: 0 })).toThrow(/positive integer/);
    });
});

describe('median', () => {
    it('returns the middle value, the mean of the two middles, or undefined', () => {
        expect(median({ values: [3, 1, 2] })).toBe(2);
        expect(median({ values: [4, 1, 2, 3] })).toBe(2.5);
        expect(median({ values: [] })).toBeUndefined();
    });
});

describe('pickShard', () => {
    it('weighs unknown files with the package median', () => {
        // Arrange: median of known = 10; "new" weighs 10
        const durations = { a: 30, b: 10, c: 10, d: 5 };

        // Act
        const shard1 = pickShard({
            keys: ['a', 'b', 'c', 'd', 'new'],
            durations,
            index: 1,
            count: 2
        });
        const shard2 = pickShard({
            keys: ['a', 'b', 'c', 'd', 'new'],
            durations,
            index: 2,
            count: 2
        });

        // Assert: a(30) | b, c, new (10 each) = 30; d(5) breaks the 30/30 tie into shard 1
        expect([...(shard1 ?? [])]).toEqual(['a', 'd']);
        expect([...(shard2 ?? [])].sort()).toEqual(['b', 'c', 'new']);
    });

    it('ignores durations of files that are not in the run', () => {
        // Act
        const shard = pickShard({
            keys: ['a'],
            durations: { a: 1, gone: 999 },
            index: 1,
            count: 1
        });

        // Assert
        expect([...(shard ?? [])]).toEqual(['a']);
    });

    it('returns undefined without duration data, so the caller falls back to hashing', () => {
        expect(pickShard({ keys: ['a'], durations: {}, index: 1, count: 2 })).toBeUndefined();
    });

    it('covers every key exactly once across all shards', () => {
        // Arrange
        const keys = Array.from({ length: 40 }, (_, i) => `t${i}.test.ts`);
        const durations = Object.fromEntries(keys.slice(0, 30).map((key, i) => [key, i * 7]));

        // Act
        const shards = [1, 2, 3, 4, 5].map((index) =>
            pickShard({ keys, durations, index, count: 5 })
        );

        // Assert
        const all = shards.flatMap((shard) => [...(shard ?? [])]);
        expect(all.sort()).toEqual([...keys].sort());
    });
});

describe('durationsFileFor', () => {
    it('maps a package root to test-durations/<dir with dashes>.json', () => {
        expect(durationsFileFor({ packageRoot: '/repo/apps/web', repoRoot: '/repo' })).toBe(
            '/repo/test-durations/apps-web.json'
        );
        expect(
            durationsFileFor({ packageRoot: '/repo/packages/service-core', repoRoot: '/repo' })
        ).toBe('/repo/test-durations/packages-service-core.json');
    });

    it('maps the integration suite to test-durations/integration/, apart from unit', () => {
        expect(
            durationsFileFor({
                packageRoot: '/repo/apps/api',
                repoRoot: '/repo',
                suite: 'integration'
            })
        ).toBe('/repo/test-durations/integration/apps-api.json');
        expect(
            durationsFileFor({ packageRoot: '/repo/apps/api', repoRoot: '/repo', suite: 'unit' })
        ).toBe('/repo/test-durations/apps-api.json');
    });
});

describe('durationsDirFor', () => {
    it('keeps unit at the top level and nests integration', () => {
        expect(durationsDirFor()).toBe('test-durations');
        expect(durationsDirFor({ suite: 'unit' })).toBe('test-durations');
        expect(durationsDirFor({ suite: 'integration' })).toBe('test-durations/integration');
    });
});

describe('readDurations', () => {
    let dir: string | undefined;
    afterEach(() => {
        if (dir) rmSync(dir, { recursive: true, force: true });
        dir = undefined;
    });

    it('returns an empty map for a missing file', () => {
        expect(readDurations({ path: '/nonexistent/test-durations/x.json' })).toEqual({});
    });

    it('reads a valid file and rejects a malformed one', () => {
        // Arrange
        dir = mkdtempSync(join(tmpdir(), 'durations-'));
        const good = join(dir, 'good.json');
        const bad = join(dir, 'bad.json');
        writeFileSync(good, JSON.stringify({ 'test/a.test.ts': 12 }));
        writeFileSync(bad, JSON.stringify({ 'test/a.test.ts': 'slow' }));

        // Act + Assert
        expect(readDurations({ path: good })).toEqual({ 'test/a.test.ts': 12 });
        expect(() => readDurations({ path: bad })).toThrow();
    });
});
