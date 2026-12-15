/**
 * Vitest reporter that records what each test file really costs a worker (HOS-2884,
 * HOS-2799 T-9.2).
 *
 * The JSON reporter's `endTime - startTime` spans the tests only: from the first test's
 * start to the last test's end. It leaves out the file's prepare, environment setup,
 * setup files and collection (importing the file and its graph, transform included),
 * plus its `beforeAll`/`afterAll` hooks. In CI those phases are most of the time: the
 * vitest summaries of run 49433527438 put `tests` at 1-22% of the phase time of the big
 * packages, and a local probe measured 15 ms of tests against 230 ms of collection.
 * Duration-balanced sharding weighted by the test span therefore balanced a small,
 * noisy slice of each file's cost.
 *
 * This reporter sums the per-file phases that `TestModule.diagnostic()` exposes and
 * writes `{ "<absolute module id>": ms }` to `<config root>/.vitest-report/file-costs.json`.
 * `scripts/ci/summarize-vitest-reports.ts` joins it with the JSON report as the
 * `totalMs` column of `durations.csv`, and `scripts/ci/build-test-durations.ts` prefers
 * that column.
 *
 * CI loads it through `VITEST_ARGS`, from the package directory:
 * `--reporter=../../scripts/ci/vitest-file-cost-reporter.ts`. Every workspace package
 * sits two levels below the root (`apps/<name>`, `packages/<name>`).
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Reporter, TestModule, Vitest } from 'vitest/node';

/** Directory of the reports, relative to the vitest root (shared with the JSON report). */
export const FILE_COSTS_DIR = '.vitest-report';

/** File name of the per-file costs, inside {@link FILE_COSTS_DIR}. */
export const FILE_COSTS_NAME = 'file-costs.json';

/** The per-file phases of `TestModule.diagnostic()` that occupy a worker. */
export interface FileCostPhases {
    readonly prepareDuration: number;
    readonly environmentSetupDuration: number;
    readonly setupDuration: number;
    readonly collectDuration: number;
    readonly duration: number;
}

/**
 * A file's full cost: prepare + environment setup + setup files + collection + run
 * (tests and file-level hooks). Missing or invalid phases count as zero.
 *
 * @param input.phases - The module's diagnostic
 * @returns Whole milliseconds, never negative
 */
export function fileCostMs({ phases }: { readonly phases: FileCostPhases }): number {
    const parts = [
        phases.prepareDuration,
        phases.environmentSetupDuration,
        phases.setupDuration,
        phases.collectDuration,
        phases.duration
    ];
    const total = parts.reduce(
        (sum, part) => sum + (Number.isFinite(part) && part > 0 ? part : 0),
        0
    );
    return Math.round(total);
}

/** Writes each file's {@link fileCostMs} when the run ends. */
export class FileCostReporter implements Reporter {
    private root = process.cwd();
    private readonly costs = new Map<string, number>();

    public onInit(ctx: Vitest): void {
        this.root = ctx.config.root;
    }

    public onTestModuleEnd(testModule: TestModule): void {
        this.costs.set(testModule.moduleId, fileCostMs({ phases: testModule.diagnostic() }));
    }

    public onTestRunEnd(): void {
        if (this.costs.size === 0) return;
        const dir = join(this.root, FILE_COSTS_DIR);
        mkdirSync(dir, { recursive: true });
        const sorted = [...this.costs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        writeFileSync(
            join(dir, FILE_COSTS_NAME),
            `${JSON.stringify(Object.fromEntries(sorted), null, 1)}\n`
        );
    }
}

// Vitest loads a reporter given as a path through its default export.
export default FileCostReporter;
