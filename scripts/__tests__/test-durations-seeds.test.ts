/**
 * Plans the committed `test-durations/` seeds the way the CI shards do (HOS-2884,
 * HOS-2799 T-9.2 / AC-F9-5).
 *
 * The suites CI shards by duration: every unit package across 5 shards, and the api and
 * service-core integration suites across their legs (`ci.yml`, `test-integration`).
 * For each, every seeded file must land in exactly one shard and the planned spread
 * ((max - min) / max of the shard weights) must stay at or under 25%.
 *
 * What it cannot see: the spread a run actually shows. Runner hardware varies between
 * legs (HOS-2884 measured a fixed-work step correlating r = 0.87 with the api legs'
 * time), and no plan can balance that; this only proves the plan itself is balanced.
 */
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assignByDuration, pickShard, readDurations } from '../../vitest.duration-sequencer';

const REPO = resolve(import.meta.dirname, '../..');

/** Planned spread target (AC-F9-5). */
const MAX_PLANNED_SPREAD = 0.25;

/** The suites CI shards by duration, with their shard counts. */
const SHARDED = [
    { seed: 'test-durations/apps-api.json', count: 5 },
    { seed: 'test-durations/apps-web.json', count: 5 },
    { seed: 'test-durations/apps-admin.json', count: 5 },
    { seed: 'test-durations/packages-service-core.json', count: 5 },
    { seed: 'test-durations/integration/apps-api.json', count: 4 },
    { seed: 'test-durations/integration/packages-service-core.json', count: 2 }
] as const;

const spreadOf = (totals: readonly number[]): number =>
    (Math.max(...totals) - Math.min(...totals)) / Math.max(...totals);

describe.each(SHARDED)('$seed across $count shards', ({ seed, count }) => {
    const path = resolve(REPO, seed);
    const durations = readDurations({ path });
    const keys = Object.keys(durations);

    it('exists and is not empty', () => {
        expect(existsSync(path)).toBe(true);
        expect(keys.length).toBeGreaterThan(count);
    });

    it('assigns every file to exactly one shard', () => {
        // Act
        const shards = Array.from({ length: count }, (_, i) =>
            pickShard({ keys, durations, index: i + 1, count })
        );

        // Assert
        const all = shards.flatMap((shard) => [...(shard ?? [])]);
        expect(all).toHaveLength(keys.length);
        expect(new Set(all)).toEqual(new Set(keys));
    });

    it(`plans a spread of at most ${MAX_PLANNED_SPREAD * 100}%`, () => {
        // Act
        const bins = assignByDuration({
            files: keys.map((key) => ({ key, ms: durations[key] ?? 0 })),
            count
        });

        // Assert
        expect(spreadOf(bins.map((bin) => bin.totalMs))).toBeLessThanOrEqual(MAX_PLANNED_SPREAD);
    });
});
