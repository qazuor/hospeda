/**
 * Tests for the DurationSequencer class itself: its wiring to vitest's shard config,
 * the package-relative keys, projects, and the hash fallback (HOS-2799 F9, T-9.2).
 */
import { describe, expect, it } from 'vitest';
import type { TestSpecification, Vitest } from 'vitest/node';
import { DurationSequencer } from '../../vitest.duration-sequencer';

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
