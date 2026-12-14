/**
 * Tests for the DurationSequencer class itself: its wiring to vitest's shard config,
 * the package-relative keys, projects, and the hash fallback (HOS-2799 F9, T-9.2).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { TestSpecification, Vitest } from 'vitest/node';
import {
    DurationSequencer,
    type DurationSuite,
    IntegrationDurationSequencer
} from '../../vitest.duration-sequencer';

const ROOT = '/repo/apps/web';

/** Sequencer whose durations come from the test, not from test-durations/. */
class FixedDurations extends DurationSequencer {
    public constructor(
        ctx: Vitest,
        private readonly durations: Readonly<Record<string, number>>
    ) {
        super(ctx);
    }

    protected override loadDurations(): Readonly<Record<string, number>> {
        return this.durations;
    }
}

const ctxFor = (shard?: { index: number; count: number }): Vitest =>
    ({ config: { root: ROOT, shard } }) as unknown as Vitest;

const spec = (path: string, project = 'unit-node'): TestSpecification =>
    ({ moduleId: `${ROOT}/${path}`, project: { name: project } }) as unknown as TestSpecification;

const ids = (specs: readonly TestSpecification[]): string[] =>
    specs.map((s) => `${s.project.name}:${s.moduleId.slice(ROOT.length + 1)}`).sort();

/** Runs every shard of `count` and returns what each one picked. */
async function allShards({
    files,
    durations,
    count
}: {
    readonly files: readonly TestSpecification[];
    readonly durations: Readonly<Record<string, number>>;
    readonly count: number;
}): Promise<TestSpecification[][]> {
    const shards: TestSpecification[][] = [];
    for (let index = 1; index <= count; index++) {
        const sequencer = new FixedDurations(ctxFor({ index, count }), durations);
        shards.push(await sequencer.shard([...files]));
    }
    return shards;
}

describe('DurationSequencer.shard', () => {
    it('returns every file when vitest runs without --shard', async () => {
        // Arrange
        const files = [spec('test/a.test.ts'), spec('test/b.test.ts')];
        const sequencer = new FixedDurations(ctxFor(undefined), { 'test/a.test.ts': 1 });

        // Act + Assert
        expect(ids(await sequencer.shard(files))).toEqual(ids(files));
    });

    it('splits by package-relative key, running each spec in exactly one shard', async () => {
        // Arrange: durations keyed relative to config.root, as the builder writes them
        const durations = { 'test/big.test.ts': 90, 'test/mid.test.ts': 50, 'test/s1.test.ts': 40 };
        const files = [
            spec('test/s1.test.ts'),
            spec('test/big.test.ts'),
            spec('test/mid.test.ts'),
            spec('test/new.test.ts')
        ];

        // Act
        const shards = await allShards({ files, durations, count: 2 });

        // Assert: new weighs the median (50). big 90 → 1; mid 50 → 2; new 50 → 2 (50 < 90);
        // s1 40 → 1 (90 < 100)
        expect(ids(shards[0] ?? [])).toEqual([
            'unit-node:test/big.test.ts',
            'unit-node:test/s1.test.ts'
        ]);
        expect(ids(shards[1] ?? [])).toEqual([
            'unit-node:test/mid.test.ts',
            'unit-node:test/new.test.ts'
        ]);
    });

    it('keeps the node and dom specs of one file together and runs both', async () => {
        // Arrange: the same file listed by two projects
        const files = [
            spec('test/shared.test.ts', 'unit-node'),
            spec('test/shared.test.ts', 'unit-dom'),
            spec('test/other.test.tsx', 'unit-dom')
        ];
        const durations = { 'test/shared.test.ts': 10, 'test/other.test.tsx': 10 };

        // Act
        const shards = await allShards({ files, durations, count: 2 });

        // Assert
        const all = shards.flatMap((shard) => ids(shard));
        expect(all.sort()).toEqual(ids(files));
        const withShared = shards.filter((shard) =>
            shard.some((s) => s.moduleId.endsWith('shared.test.ts'))
        );
        expect(withShared).toHaveLength(1);
    });

    it('leaves extra shards empty when there are more shards than files', async () => {
        // Arrange
        const files = [spec('test/a.test.ts'), spec('test/b.test.ts')];

        // Act
        const shards = await allShards({ files, durations: { 'test/a.test.ts': 5 }, count: 5 });

        // Assert
        expect(shards.flatMap((shard) => ids(shard)).sort()).toEqual(ids(files));
        expect(shards.filter((shard) => shard.length === 0)).toHaveLength(3);
    });

    it('falls back to the hash split when the package has no durations', async () => {
        // Arrange
        const files = Array.from({ length: 12 }, (_, i) => spec(`test/f${i}.test.ts`));

        // Act
        const shards = await allShards({ files, durations: {}, count: 3 });

        // Assert: still a partition, and not the duration split (which would be empty here)
        expect(shards.flatMap((shard) => ids(shard)).sort()).toEqual(ids(files));
        expect(shards.every((shard) => shard.length > 0)).toBe(true);
    });
});

/** Exposes which suite's durations an integration sequencer reads. */
class ProbeIntegration extends IntegrationDurationSequencer {
    public suite(): DurationSuite {
        return this.durationsSuite();
    }
}

/** Exposes which suite's durations a unit sequencer reads. */
class ProbeUnit extends DurationSequencer {
    public suite(): DurationSuite {
        return this.durationsSuite();
    }
}

describe('IntegrationDurationSequencer', () => {
    it('reads the integration durations, and the unit sequencer the unit ones', () => {
        expect(new ProbeIntegration(ctxFor({ index: 1, count: 4 })).suite()).toBe('integration');
        expect(new ProbeUnit(ctxFor({ index: 1, count: 4 })).suite()).toBe('unit');
    });

    it('falls back to the hash split without a durations file, never crashing or dropping a file', async () => {
        // Arrange: ROOT has no test-durations/integration file, so the real loader returns {}
        const files = Array.from({ length: 23 }, (_, i) =>
            spec(`test/integration/f${i}.test.ts`, 'integration')
        );

        // Act
        const shards: TestSpecification[][] = [];
        for (let index = 1; index <= 4; index++) {
            const sequencer = new IntegrationDurationSequencer(ctxFor({ index, count: 4 }));
            shards.push(await sequencer.shard([...files]));
        }

        // Assert: a partition, every file exactly once
        const all = shards.flatMap((shard) => ids(shard));
        expect(all.sort()).toEqual(ids(files));
        expect(new Set(all).size).toBe(all.length);
    });

    it('splits an integration suite of known and unknown files into an exact partition', async () => {
        // Arrange: 4 shards as the API legs, a third of the files without data
        const files = Array.from({ length: 30 }, (_, i) =>
            spec(`test/integration/f${i}.test.ts`, 'integration')
        );
        const durations = Object.fromEntries(
            files.slice(0, 20).map((_, i) => [`test/integration/f${i}.test.ts`, 1000 + i * 337])
        );

        // Act
        const shards = await allShards({ files, durations, count: 4 });

        // Assert
        const all = shards.flatMap((shard) => ids(shard));
        expect(all.sort()).toEqual(ids(files));
        expect(new Set(all).size).toBe(files.length);
        expect(shards.every((shard) => shard.length > 0)).toBe(true);
    });
});

describe('loadDurations reads the suite directory from disk', () => {
    let repo: string | undefined;
    afterEach(() => {
        if (repo) rmSync(repo, { recursive: true, force: true });
        repo = undefined;
    });

    /**
     * Builds a temp repo whose unit and integration JSONs weigh the same files in
     * opposite ways, so the two loaders produce different first shards.
     */
    const twoSuiteRepo = (): string => {
        const root = mkdtempSync(join(tmpdir(), 'sequencer-suites-'));
        mkdirSync(join(root, 'apps', 'api'), { recursive: true });
        mkdirSync(join(root, 'test-durations', 'integration'), { recursive: true });
        const unit = { 'test/a.test.ts': 1, 'test/b.test.ts': 1, 'test/c.test.ts': 100 };
        const integration = { 'test/a.test.ts': 100, 'test/b.test.ts': 1, 'test/c.test.ts': 1 };
        writeFileSync(join(root, 'test-durations', 'apps-api.json'), JSON.stringify(unit));
        writeFileSync(
            join(root, 'test-durations', 'integration', 'apps-api.json'),
            JSON.stringify(integration)
        );
        return root;
    };

    /** Runs the real loader against `repoRoot` instead of this repository. */
    const rooted = <T extends typeof DurationSequencer>(Base: T, repoRoot: string) =>
        class extends Base {
            protected override durationsRepoRoot(): string {
                return repoRoot;
            }
        };

    const firstShard = async ({
        Sequencer,
        root
    }: {
        readonly Sequencer: typeof DurationSequencer;
        readonly root: string;
    }): Promise<string[]> => {
        const pkg = join(root, 'apps', 'api');
        const ctx = { config: { root: pkg, shard: { index: 1, count: 2 } } } as unknown as Vitest;
        const files = ['a', 'b', 'c'].map(
            (name) =>
                ({
                    moduleId: `${pkg}/test/${name}.test.ts`,
                    project: { name: 'integration' }
                }) as unknown as TestSpecification
        );
        const picked = await new Sequencer(ctx).shard(files);
        return picked.map((s) => s.moduleId.slice(pkg.length + 1)).sort();
    };

    it('gives the integration sequencer the integration weights, not the unit ones', async () => {
        // Arrange
        repo = twoSuiteRepo();

        // Act
        const integration = await firstShard({
            Sequencer: rooted(IntegrationDurationSequencer, repo),
            root: repo
        });
        const unit = await firstShard({ Sequencer: rooted(DurationSequencer, repo), root: repo });

        // Assert: the heaviest file of each suite gets shard 1 on its own
        expect(integration).toEqual(['test/a.test.ts']);
        expect(unit).toEqual(['test/c.test.ts']);
    });
});
