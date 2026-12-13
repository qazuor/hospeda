/**
 * Unit tests for the staged-file pre-commit runner (HOS-2808, HOS-2799 T-7.1):
 * selection by glob, the `.md`-only commit running zero guards, a failing or throwing
 * guard blocking the commit, the budget warning, deleted and binary files, and an
 * end-to-end run of the real registry over a throwaway repository.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { type BlobRecord, listStagedFiles } from '../../precommit/git-index.js';
import { GUARDS, MAX_BUDGET_MS } from '../../precommit/registry.js';
import {
    createGitIo,
    type RunnerIo,
    runStagedGuards,
    selectGuards
} from '../../precommit/run-staged-guards.js';
import type { GuardContext, GuardEntry, StagedFile } from '../../precommit/types.js';
import { createTempRepo, type TempRepo } from './git-repo.js';

/** A fake I/O whose clock advances by `tick` ms per call. */
function fakeIo({
    contents = {},
    tick = 1
}: {
    readonly contents?: Readonly<Record<string, string | Buffer>>;
    readonly tick?: number;
} = {}): RunnerIo & { readonly out: string[]; readonly err: string[]; readonly reads: string[][] } {
    let clock = 0;
    const out: string[] = [];
    const err: string[] = [];
    const reads: string[][] = [];
    return {
        rootDir: '/repo',
        readStaged: ({ paths }) => {
            reads.push([...paths]);
            return new Map(
                paths.map((path): [string, BlobRecord] => {
                    const value = contents[path];
                    if (value === undefined) return [path, { content: null, binary: false }];
                    if (Buffer.isBuffer(value)) return [path, { content: null, binary: true }];
                    return [path, { content: value, binary: false }];
                })
            );
        },
        readIndex: ({ paths }) => new Map(paths.map((path) => [path, null])),
        readHead: ({ paths }) => new Map(paths.map((path) => [path, null])),
        now: () => {
            clock += tick;
            return clock;
        },
        log: (line) => out.push(line),
        error: (line) => err.push(line),
        out,
        err,
        reads
    };
}

/** A guard that records what it received and returns a fixed verdict. */
function spyGuard({
    id,
    globs,
    ok = true,
    budgetMs = 100
}: {
    readonly id: string;
    readonly globs: readonly string[];
    readonly ok?: boolean;
    readonly budgetMs?: number;
}): GuardEntry & { readonly calls: GuardContext[] } {
    const calls: GuardContext[] = [];
    return {
        id,
        globs,
        budgetMs,
        calls,
        run: async (context) => {
            calls.push(context);
            return { ok, messages: ok ? [] : [`${id}: bad file, fix it`] };
        }
    };
}

const ts = spyGuard({ id: 'ts', globs: ['**/*.ts'] });

describe('selectGuards', () => {
    it('keeps only entries whose globs match a staged path, with the matching files', () => {
        // Arrange
        const json = spyGuard({ id: 'json', globs: ['**/*.json'] });
        const staged: StagedFile[] = [
            { path: 'a/b.ts', status: 'M' },
            { path: 'c.md', status: 'A' }
        ];

        // Act
        const selected = selectGuards({ entries: [ts, json], staged });

        // Assert
        expect(selected.map((s) => s.entry.id)).toEqual(['ts']);
        expect(selected[0]?.files).toEqual([{ path: 'a/b.ts', status: 'M' }]);
    });
});

describe('runStagedGuards', () => {
    it('runs zero guards for a .md-only commit, with the real registry', async () => {
        // Arrange
        const io = fakeIo();

        // Act
        const result = await runStagedGuards({
            entries: GUARDS,
            staged: [{ path: 'docs/guides/x.md', status: 'M' }],
            io
        });

        // Assert
        expect(result).toEqual({ exitCode: 0, reports: [] });
        expect(io.reads).toEqual([]);
        expect(io.out.join('\n')).toMatch(/0 of \d+ matched 1 staged path/);
    });

    it('blocks the commit (exit 1) when one matched guard fails, and still runs the rest', async () => {
        // Arrange
        const failing = spyGuard({ id: 'failing', globs: ['**/*.ts'], ok: false });
        const passing = spyGuard({ id: 'passing', globs: ['**/*.ts'] });
        const io = fakeIo({ contents: { 'a.ts': 'x' } });

        // Act
        const result = await runStagedGuards({
            entries: [failing, passing],
            staged: [{ path: 'a.ts', status: 'A' }],
            io
        });

        // Assert
        expect(result.exitCode).toBe(1);
        expect(result.reports.map((r) => [r.id, r.ok])).toEqual([
            ['failing', false],
            ['passing', true]
        ]);
        expect(passing.calls).toHaveLength(1);
        expect(io.err.join('\n')).toContain('failing: bad file, fix it');
    });

    it('treats a guard that throws as a failure', async () => {
        const throwing: GuardEntry = {
            id: 'throwing',
            globs: ['**/*.ts'],
            budgetMs: 100,
            run: async () => {
                throw new Error('boom');
            }
        };
        const io = fakeIo({ contents: { 'a.ts': 'x' } });
        const result = await runStagedGuards({
            entries: [throwing],
            staged: [{ path: 'a.ts', status: 'M' }],
            io
        });
        expect(result.exitCode).toBe(1);
        expect(result.reports[0]?.messages).toEqual(['the guard threw: boom']);
    });

    it('warns, without failing, when a guard exceeds its budget', async () => {
        // Arrange: each clock read advances 50 ms, so a guard takes 50 ms.
        const slow = spyGuard({ id: 'slow', globs: ['**/*.ts'], budgetMs: 10 });
        const io = fakeIo({ contents: { 'a.ts': 'x' }, tick: 50 });

        // Act
        const result = await runStagedGuards({
            entries: [slow],
            staged: [{ path: 'a.ts', status: 'M' }],
            io
        });

        // Assert
        expect(result.exitCode).toBe(0);
        expect(result.reports[0]?.overBudget).toBe(true);
        expect(io.err.join('\n')).toMatch(/WARNING: slow took 50 ms, over its 10 ms budget/);
    });

    it('hands deleted files with null content and never reads them; binary files arrive flagged', async () => {
        // Arrange
        const spy = spyGuard({ id: 'all', globs: ['**'] });
        const io = fakeIo({ contents: { 'img/a.png': Buffer.from([0]), 'a b/c.ts': 'text' } });

        // Act
        await runStagedGuards({
            entries: [spy],
            staged: [
                { path: 'gone.ts', status: 'D' },
                { path: 'img/a.png', status: 'A' },
                { path: 'a b/c.ts', status: 'R', previousPath: 'old.ts' }
            ],
            io
        });

        // Assert
        expect(io.reads).toEqual([['img/a.png', 'a b/c.ts']]);
        expect(spy.calls[0]?.files).toEqual([
            { path: 'gone.ts', status: 'D', content: null, binary: false },
            { path: 'img/a.png', status: 'A', content: null, binary: true },
            {
                path: 'a b/c.ts',
                status: 'R',
                previousPath: 'old.ts',
                content: 'text',
                binary: false
            }
        ]);
    });
});

describe('the registry', () => {
    it(`gives every guard a budget of at most ${MAX_BUDGET_MS} ms and a unique id`, () => {
        for (const entry of GUARDS) expect(entry.budgetMs).toBeLessThanOrEqual(MAX_BUDGET_MS);
        expect(new Set(GUARDS.map((g) => g.id)).size).toBe(GUARDS.length);
    });

    it('matches no guard for docs, json fixtures outside the baselines, or images', () => {
        const staged: StagedFile[] = [
            { path: 'README.md', status: 'M' },
            { path: 'apps/web/public/logo.png', status: 'A' },
            { path: 'packages/seed/src/data/a.json', status: 'M' }
        ];
        expect(selectGuards({ entries: GUARDS, staged })).toEqual([]);
    });

    it('matches ilike, disabled-tests and both ratchets for one api test', () => {
        // user-event-delay scans every test under apps/, api included (its SCAN_ROOTS).
        const selected = selectGuards({
            entries: GUARDS,
            staged: [{ path: 'apps/api/test/routes/x.test.ts', status: 'M' }]
        });
        expect(selected.map((s) => s.entry.id)).toEqual([
            'unsafe-ilike',
            'no-disabled-tests',
            'permissive-status-asserts',
            'user-event-delay'
        ]);
    });
});

describe('end to end over a real index', () => {
    let repo: TempRepo;
    afterEach(() => repo?.cleanup());

    function setUp(): void {
        repo = createTempRepo();
        repo.write({
            path: 'scripts/baselines/permissive-status-asserts.json',
            content: '{ "files": {} }\n'
        });
        repo.write({
            path: 'scripts/baselines/user-event-delay.json',
            content: '{ "files": {} }\n'
        });
        repo.write({ path: 'README.md', content: '# x\n' });
        repo.git({ args: ['add', '-A'] });
        repo.git({ args: ['commit', '-q', '-m', 'base'] });
    }

    async function run(): Promise<{ exitCode: 0 | 1; ids: string[]; err: string }> {
        const err: string[] = [];
        const result = await runStagedGuards({
            entries: GUARDS,
            staged: listStagedFiles({ rootDir: repo.root }),
            io: createGitIo({ rootDir: repo.root, log: () => {}, error: (l) => err.push(l) })
        });
        return {
            exitCode: result.exitCode,
            ids: result.reports.map((r) => r.id),
            err: err.join('\n')
        };
    }

    it('a staged .md file runs zero guards', async () => {
        setUp();
        repo.write({ path: 'README.md', content: '# y\n' });
        repo.git({ args: ['add', 'README.md'] });
        expect(await run()).toEqual({ exitCode: 0, ids: [], err: '' });
    });

    it('a staged raw ilike( call in a path with a space is blocked, and safeIlike passes', async () => {
        // Arrange
        setUp();
        const file = 'apps/api/src/my dir/search.ts';
        repo.write({ path: file, content: "const w = ilike(table.name, '%x%');\n" });
        repo.git({ args: ['add', file] });

        // Act
        const blocked = await run();
        repo.write({ path: file, content: "const w = safeIlike(table.name, 'x');\n" });
        repo.git({ args: ['add', file] });
        const passed = await run();

        // Assert
        expect(blocked.exitCode).toBe(1);
        expect(blocked.err).toContain(`${file}:1 raw ilike call`);
        expect(passed.exitCode).toBe(0);
        expect(passed.ids).toEqual(['unsafe-ilike']);
    });

    it('deleting a file the permissive baseline lists is blocked until the entry goes too', async () => {
        // Arrange
        setUp();
        const file = 'apps/api/test/a.test.ts';
        const permissive = `expect([${[200, 404].join(', ')}]).toContain(res.status);\n`;
        repo.write({ path: file, content: permissive });
        repo.write({
            path: 'scripts/baselines/permissive-status-asserts.json',
            content: JSON.stringify({ files: { [file]: { count: 1 } } })
        });
        repo.git({ args: ['add', '-A'] });
        repo.git({ args: ['commit', '-q', '-m', 'with baseline'] });

        // Act
        repo.git({ args: ['rm', '-q', file] });
        const blocked = await run();
        repo.write({
            path: 'scripts/baselines/permissive-status-asserts.json',
            content: '{ "files": {} }\n'
        });
        repo.git({ args: ['add', 'scripts/baselines/permissive-status-asserts.json'] });
        const passed = await run();

        // Assert
        expect(blocked.exitCode).toBe(1);
        expect(blocked.err).toContain(`${file}: baseline lists 1`);
        expect(passed.exitCode).toBe(0);
    });
});
