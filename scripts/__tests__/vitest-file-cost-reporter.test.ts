/**
 * Tests for the per-file cost reporter (HOS-2884, HOS-2799 T-9.2).
 */
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { TestModule, Vitest } from 'vitest/node';
import {
    FILE_COSTS_DIR,
    FILE_COSTS_NAME,
    type FileCostPhases,
    FileCostReporter,
    fileCostMs
} from '../ci/vitest-file-cost-reporter';

const phases = (overrides: Partial<FileCostPhases> = {}): FileCostPhases => ({
    prepareDuration: 4,
    environmentSetupDuration: 1,
    setupDuration: 300,
    collectDuration: 2600,
    duration: 95,
    ...overrides
});

/** The slice of a TestModule the reporter reads. */
const moduleOf = (moduleId: string, diagnostic: FileCostPhases): TestModule =>
    ({ moduleId, diagnostic: () => diagnostic }) as unknown as TestModule;

describe('fileCostMs', () => {
    it('sums prepare, environment, setup files, collection and run', () => {
        expect(fileCostMs({ phases: phases() })).toBe(4 + 1 + 300 + 2600 + 95);
    });

    it('is not the tests-only span: a file that imports for 2.6 s weighs 2.6 s', () => {
        // Arrange: the case HOS-2884 found, tests are a sliver of the file's cost
        const cost = fileCostMs({ phases: phases({ duration: 15 }) });

        // Assert
        expect(cost).toBeGreaterThan(2600);
    });

    it('counts a missing, negative or non-finite phase as zero and rounds', () => {
        expect(
            fileCostMs({
                phases: phases({
                    prepareDuration: Number.NaN,
                    environmentSetupDuration: -5,
                    setupDuration: Number.POSITIVE_INFINITY,
                    collectDuration: 10.4,
                    duration: 0.3
                })
            })
        ).toBe(11);
    });
});

describe('FileCostReporter', () => {
    let root: string | undefined;
    afterEach(() => {
        if (root) rmSync(root, { recursive: true, force: true });
        root = undefined;
    });

    it('writes each module cost under <root>/.vitest-report/file-costs.json, sorted', () => {
        // Arrange
        root = mkdtempSync(join(tmpdir(), 'file-costs-'));
        const reporter = new FileCostReporter();
        reporter.onInit({ config: { root } } as unknown as Vitest);

        // Act
        reporter.onTestModuleEnd(moduleOf(`${root}/test/b.test.ts`, phases()));
        reporter.onTestModuleEnd(moduleOf(`${root}/test/a.test.ts`, phases({ duration: 5 })));
        reporter.onTestRunEnd();

        // Assert
        const written = readFileSync(join(root, FILE_COSTS_DIR, FILE_COSTS_NAME), 'utf8');
        expect(Object.entries(JSON.parse(written))).toEqual([
            [`${root}/test/a.test.ts`, 2910],
            [`${root}/test/b.test.ts`, 3000]
        ]);
    });

    it('writes nothing when no module ran', () => {
        // Arrange
        root = mkdtempSync(join(tmpdir(), 'file-costs-'));
        const reporter = new FileCostReporter();
        reporter.onInit({ config: { root } } as unknown as Vitest);

        // Act
        reporter.onTestRunEnd();

        // Assert
        expect(existsSync(join(root, FILE_COSTS_DIR))).toBe(false);
    });
});
