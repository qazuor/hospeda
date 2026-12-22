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
    fileCostMs,
    IN_FLIGHT_NAME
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

describe('FileCostReporter in-flight tracking (HOS-2802 AC-F1-9)', () => {
    let root: string | undefined;
    afterEach(() => {
        if (root) rmSync(root, { recursive: true, force: true });
        root = undefined;
    });

    const setup = (): { reporter: FileCostReporter; read: () => string; dir: string } => {
        root = mkdtempSync(join(tmpdir(), 'in-flight-'));
        const reporter = new FileCostReporter();
        reporter.onInit({ config: { root } } as unknown as Vitest);
        const dir = root;
        return {
            reporter,
            dir,
            read: () => readFileSync(join(dir, FILE_COSTS_DIR, IN_FLIGHT_NAME), 'utf8')
        };
    };

    it('lists started modules, relative to the root and sorted', () => {
        // Arrange
        const { reporter, read, dir } = setup();

        // Act
        reporter.onTestModuleStart(moduleOf(`${dir}/test/b.test.ts`, phases()));
        reporter.onTestModuleStart(moduleOf(`${dir}/test/a.test.ts`, phases()));

        // Assert
        expect(read()).toBe('test/a.test.ts\ntest/b.test.ts\n');
    });

    it('drops a module when it ends and leaves an empty file when none is left', () => {
        // Arrange
        const { reporter, read, dir } = setup();
        const a = moduleOf(`${dir}/test/a.test.ts`, phases());
        const b = moduleOf(`${dir}/test/b.test.ts`, phases());
        reporter.onTestModuleStart(a);
        reporter.onTestModuleStart(b);

        // Act
        reporter.onTestModuleEnd(a);
        const afterFirst = read();
        reporter.onTestModuleEnd(b);

        // Assert
        expect(afterFirst).toBe('test/b.test.ts\n');
        expect(read()).toBe('');
    });

    it('is on disk before the run ends (a cut job never reaches onTestRunEnd)', () => {
        // Arrange
        const { reporter, read, dir } = setup();

        // Act
        reporter.onTestModuleStart(moduleOf(`${dir}/test/stuck.test.ts`, phases()));

        // Assert
        expect(read()).toBe('test/stuck.test.ts\n');
    });

    it('removes the file when the run ends', () => {
        // Arrange
        const { reporter, dir } = setup();
        reporter.onTestModuleStart(moduleOf(`${dir}/test/a.test.ts`, phases()));

        // Act
        reporter.onTestRunEnd();

        // Assert
        expect(existsSync(join(dir, FILE_COSTS_DIR, IN_FLIGHT_NAME))).toBe(false);
    });
});
