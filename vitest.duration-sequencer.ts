/**
 * Duration-balanced sharding for vitest (HOS-2799 F9, T-9.2).
 *
 * Vitest's default `--shard` splits the files by a SHA-1 of their path, so a shard's
 * wall time depends on which slow files the hash happens to put in it: the measured
 * spread between the slowest and the fastest unit shard of one package was 22-35%.
 * This sequencer assigns the files with Longest-Processing-Time instead, using the
 * per-file durations measured in CI and committed under `test-durations/`.
 *
 * - **Durations file:** `test-durations/<package dir with "/" as "-">.json`, for example
 *   `test-durations/apps-web.json`, holding `{ "<path relative to the package>": ms }`.
 *   Integration suites read `test-durations/integration/<package>.json` instead
 *   ({@link IntegrationDurationSequencer}): a package's unit and integration files share
 *   `config.root`, and their weights differ by orders of magnitude, so one file would
 *   skew the median fallback of both. `scripts/ci/build-test-durations.ts` writes both
 *   and the `refresh-test-durations.yml` workflow refreshes them weekly.
 * - **Unknown files** (added after the last refresh) weigh the package median.
 * - **No durations file, or an empty one:** falls back to vitest's hash sharding, so a
 *   package without data behaves exactly as before.
 * - **Deterministic:** ties break by path, so every shard of one run computes the same
 *   assignment and each file runs exactly once.
 *
 * Wire it with `sequence: { sequencer: DurationSequencer }` in a unit config whose package
 * is sharded in CI, and with `sequence: { sequencer: IntegrationDurationSequencer }` in an
 * integration config (it reads `test-durations/integration/`). Sorting inside a shard
 * stays vitest's own (`BaseSequencer.sort`).
 */
import { existsSync, readFileSync } from 'node:fs';
import { relative, resolve } from 'node:path';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import { z } from 'zod';

/** Repository root: this file lives there. */
const REPO_ROOT = import.meta.dirname;

/** Directory holding one durations file per package. */
export const TEST_DURATIONS_DIR = 'test-durations';

/** The suites that keep their own durations: unit at the top level, integration below. */
export const DURATION_SUITES = ['unit', 'integration'] as const;

/** One of {@link DURATION_SUITES}. */
export type DurationSuite = (typeof DURATION_SUITES)[number];

/**
 * Directory of a suite's durations files, relative to the repository root.
 *
 * @param input.suite - `unit` (default) or `integration`
 * @returns `test-durations` for unit, `test-durations/integration` for integration
 */
export function durationsDirFor({
    suite = 'unit'
}: {
    readonly suite?: DurationSuite;
} = {}): string {
    return suite === 'unit' ? TEST_DURATIONS_DIR : `${TEST_DURATIONS_DIR}/${suite}`;
}

const durationsSchema = z.record(z.string(), z.number().nonnegative());

/** One file to place, with its weight in milliseconds. */
export interface WeightedFile {
    readonly key: string;
    readonly ms: number;
}

/**
 * Splits files into `count` bins with Longest-Processing-Time: heaviest first, each into
 * the currently lightest bin. Ties break by path (files) and by bin index (bins), so the
 * result depends only on the input.
 *
 * @param input.files - Files with their weights; keys must be unique
 * @param input.count - Number of bins (shard count), ≥ 1
 * @returns The bins, index 0 = shard 1, each with its keys and total weight
 */
export function assignByDuration({
    files,
    count
}: {
    readonly files: readonly WeightedFile[];
    readonly count: number;
}): readonly { readonly keys: readonly string[]; readonly totalMs: number }[] {
    if (!Number.isInteger(count) || count < 1) {
        throw new Error(`shard count must be a positive integer, got ${count}`);
    }
    const bins = Array.from({ length: count }, () => ({ keys: [] as string[], totalMs: 0 }));
    const ordered = [...files].sort(
        (a, b) => b.ms - a.ms || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0)
    );
    for (const file of ordered) {
        let lightest = 0;
        for (let i = 1; i < bins.length; i++) {
            if ((bins[i]?.totalMs ?? 0) < (bins[lightest]?.totalMs ?? 0)) lightest = i;
        }
        const bin = bins[lightest];
        if (!bin) continue;
        bin.keys.push(file.key);
        bin.totalMs += file.ms;
    }
    return bins;
}

/**
 * Median of a list of numbers (mean of the two middle values for an even count).
 *
 * @param input.values - Non-empty list
 * @returns The median, or `undefined` for an empty list
 */
export function median({ values }: { readonly values: readonly number[] }): number | undefined {
    if (values.length === 0) return undefined;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 === 1
        ? sorted[mid]
        : ((sorted[mid - 1] ?? 0) + (sorted[mid] ?? 0)) / 2;
}

/**
 * Path of the durations file for a package root.
 *
 * @param input.packageRoot - Absolute path of the package (vitest's `config.root`)
 * @param input.repoRoot - Absolute repository root (defaults to this file's directory)
 * @param input.suite - Which suite's durations (defaults to `unit`)
 * @returns Absolute path, e.g. `<repo>/test-durations/apps-web.json` (unit) or
 *   `<repo>/test-durations/integration/apps-api.json` (integration)
 */
export function durationsFileFor({
    packageRoot,
    repoRoot = REPO_ROOT,
    suite = 'unit'
}: {
    readonly packageRoot: string;
    readonly repoRoot?: string;
    readonly suite?: DurationSuite;
}): string {
    const slug = relative(repoRoot, packageRoot).split(/[\\/]/).filter(Boolean).join('-');
    return resolve(repoRoot, durationsDirFor({ suite }), `${slug}.json`);
}

/**
 * Reads a durations file. A missing file returns `{}`; a malformed one throws, so a bad
 * refresh fails loudly instead of silently degrading to hash sharding.
 *
 * @param input.path - Absolute path of the durations file
 * @returns Map of package-relative path to milliseconds
 */
export function readDurations({
    path
}: {
    readonly path: string;
}): Readonly<Record<string, number>> {
    if (!existsSync(path)) return {};
    return durationsSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

/**
 * Picks the files of one shard.
 *
 * @param input.keys - Package-relative path of every file in the run
 * @param input.durations - Measured durations by package-relative path
 * @param input.index - 1-based shard index
 * @param input.count - Shard count
 * @returns The keys of shard `index`, or `undefined` when there is no duration data
 */
export function pickShard({
    keys,
    durations,
    index,
    count
}: {
    readonly keys: readonly string[];
    readonly durations: Readonly<Record<string, number>>;
    readonly index: number;
    readonly count: number;
}): ReadonlySet<string> | undefined {
    const fallback = median({ values: Object.values(durations) });
    if (fallback === undefined) return undefined;
    const files = keys.map((key) => ({ key, ms: durations[key] ?? fallback }));
    const bins = assignByDuration({ files, count });
    return new Set(bins[index - 1]?.keys ?? []);
}

/**
 * Vitest sequencer that shards by measured duration (Longest-Processing-Time) and falls
 * back to vitest's hash sharding when the package has no durations file.
 */
export class DurationSequencer extends BaseSequencer {
    public override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
        const { config } = this.ctx;
        const shard = config.shard;
        if (!shard) return files;
        const durations = this.loadDurations({ packageRoot: config.root });
        const keyOf = (spec: TestSpecification): string =>
            relative(config.root, spec.moduleId).split('\\').join('/');
        const picked = pickShard({
            keys: [...new Set(files.map(keyOf))],
            durations,
            index: shard.index,
            count: shard.count
        });
        if (!picked) return super.shard(files);
        return files.filter((spec) => picked.has(keyOf(spec)));
    }

    /**
     * Which suite's durations this sequencer reads. Subclasses override it.
     *
     * @returns `unit`
     */
    protected durationsSuite(): DurationSuite {
        return 'unit';
    }

    /**
     * Repository root holding `test-durations/`. A seam for tests; production uses the
     * directory of this file.
     *
     * @returns Absolute repository root
     */
    protected durationsRepoRoot(): string {
        return REPO_ROOT;
    }

    /**
     * Reads the package's durations. A seam for tests; production reads
     * `test-durations/<package>.json` (or the suite's directory, see
     * {@link durationsDirFor}).
     *
     * @param input.packageRoot - vitest's `config.root`
     */
    protected loadDurations({
        packageRoot
    }: {
        readonly packageRoot: string;
    }): Readonly<Record<string, number>> {
        return readDurations({
            path: durationsFileFor({
                packageRoot,
                repoRoot: this.durationsRepoRoot(),
                suite: this.durationsSuite()
            })
        });
    }
}

/**
 * {@link DurationSequencer} for integration configs: reads
 * `test-durations/integration/<package>.json`. Same fail-safe behaviour: no file, or an
 * empty one, falls back to vitest's hash sharding, and unknown files weigh the median.
 */
export class IntegrationDurationSequencer extends DurationSequencer {
    protected override durationsSuite(): DurationSuite {
        return 'integration';
    }
}
