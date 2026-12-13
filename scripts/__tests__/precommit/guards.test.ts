/**
 * Non-vacuity tests for every rule the pre-commit runner ports or wraps (HOS-2808,
 * HOS-2799 T-7.1, AC-F7-3): one fixture that must fail and one that must pass per rule,
 * plus a parity run of the real `check-unsafe-ilike.sh` over the same fixtures.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { noDisabledTestsGuard } from '../../precommit/guards/no-disabled-tests.js';
import { checkRatchet, type RatchetSpec } from '../../precommit/guards/ratchet.js';
import {
    CALL_DIRS,
    findUnsafeIlike,
    unsafeIlikeGuard
} from '../../precommit/guards/unsafe-ilike.js';
import { vitestWorkerCapGuard } from '../../precommit/guards/vitest-worker-cap.js';
import type { GuardContext, GuardFile } from '../../precommit/types.js';

// Built, never written literally: this file is itself scanned by check-no-disabled-tests.
const ONLY = ['.', 'only'].join('');
const SKIP = ['.', 'skip'].join('');

const ILIKE_SCRIPT = resolve(import.meta.dirname, '../../check-unsafe-ilike.sh');

function staged({
    path,
    content,
    status = 'M'
}: {
    readonly path: string;
    readonly content: string | null;
    readonly status?: GuardFile['status'];
}): GuardFile {
    return { path, status, content, binary: false };
}

function ctx({
    files,
    index = {},
    head = {}
}: {
    readonly files: readonly GuardFile[];
    readonly index?: Readonly<Record<string, string>>;
    readonly head?: Readonly<Record<string, string>>;
}): GuardContext {
    return {
        rootDir: '/repo',
        files,
        readIndex: ({ paths }) => new Map(paths.map((p) => [p, index[p] ?? null])),
        readHead: ({ paths }) => new Map(paths.map((p) => [p, head[p] ?? null]))
    };
}

/** Runs the real shell script over a tree holding only `path`; true when it fails. */
function shellScriptFails({
    path,
    source
}: {
    readonly path: string;
    readonly source: string;
}): boolean {
    const root = mkdtempSync(join(tmpdir(), 'ilike-parity-'));
    try {
        mkdirSync(join(root, 'apps'), { recursive: true });
        mkdirSync(join(root, 'packages'), { recursive: true });
        mkdirSync(dirname(join(root, path)), { recursive: true });
        writeFileSync(join(root, path), `${source}\n`);
        execFileSync('bash', [ILIKE_SCRIPT], { cwd: root, stdio: 'pipe' });
        return false;
    } catch {
        return true;
    } finally {
        rmSync(root, { recursive: true, force: true });
    }
}

const ILIKE_FAILING: readonly (readonly [string, string, 'import' | 'call'])[] = [
    // Rule 2: call in production source.
    ['apps/api/src/a.ts', 'const w = ilike(t.name, x);', 'call'],
    ['packages/db/src/models/m.ts', 'where(ilike(col, v))', 'call'],
    ['apps/web/src/x.test.ts', 'ilike(a, b)', 'call'],
    // Rule 1: import from drizzle-orm anywhere under apps/ or packages/.
    ['packages/seed/src/a.ts', "import { eq, ilike } from 'drizzle-orm';", 'import'],
    ['apps/admin/.storybook/a.ts', 'import { ilike } from "drizzle-orm";', 'import'],
    // Rule 1 reads `\bilike\b` on the path:line:text record, so the PATH can supply it.
    ['packages/seed/src/ilike/a.ts', "import { eq } from 'drizzle-orm';", 'import']
];

const ILIKE_PASSING: readonly (readonly [string, string])[] = [
    ['apps/api/src/a.ts', 'const w = safeIlike(t.name, x);'],
    ['packages/db/src/utils/drizzle-helpers.ts', 'return ilike(col, v);'],
    ['apps/api/src/a.ts', 'ilike(col, v); // check-unsafe-ilike: ignore'],
    ['packages/seed/src/a.ts', 'ilike(col, v);'],
    ['packages/db/src/a.test.ts', "import { ilike } from 'drizzle-orm';"],
    ['packages/x/dist/a.ts', "import { ilike } from 'drizzle-orm';"],
    ['packages/x/examples/a.ts', "import { ilike } from 'drizzle-orm';"],
    ['apps/api/src/a.md', 'ilike(col, v)'],
    ['apps/api/src/a.ts', "import { eq } from 'drizzle-orm';"]
];

describe('unsafe-ilike (port of check-unsafe-ilike.sh)', () => {
    it.each(ILIKE_FAILING)('FAILS %s: %s', (path, source, rule) => {
        const found = findUnsafeIlike({ file: path, source });
        expect(found.map((v) => v.rule)).toContain(rule);
    });

    it.each(ILIKE_PASSING)('passes %s: %s', (path, source) => {
        expect(findUnsafeIlike({ file: path, source })).toEqual([]);
    });

    it('passes a file outside apps/ and packages/', () => {
        const source = "import { ilike } from 'drizzle-orm'; ilike(a, b);";
        expect(findUnsafeIlike({ file: 'scripts/a.ts', source })).toEqual([]);
    });

    it('agrees with the real shell script on every fixture', () => {
        const fixtures = [
            ...ILIKE_FAILING.map(([path, source]) => ({ path, source, fails: true })),
            ...ILIKE_PASSING.map(([path, source]) => ({ path, source, fails: false }))
        ];
        const disagreements = fixtures.filter(
            ({ path, source, fails }) =>
                shellScriptFails({ path, source }) !== fails ||
                findUnsafeIlike({ file: path, source }).length > 0 !== fails
        );
        expect(disagreements).toEqual([]);
    });

    it('keeps CALL_DIRS equal to the shell script, so the two cannot drift', () => {
        const script = readFileSync(ILIKE_SCRIPT, 'utf8');
        const line = /^CALL_DIRS="([^"]+)"$/m.exec(script);
        expect(line?.[1]?.split(' ')).toEqual([...CALL_DIRS]);
    });

    it('the entry fails with the file, line and fix, and skips deleted files', async () => {
        const result = await unsafeIlikeGuard.run(
            ctx({
                files: [
                    staged({ path: 'apps/api/src/a.ts', content: 'x\nilike(a, b)' }),
                    staged({ path: 'apps/api/src/b.ts', content: null, status: 'D' })
                ]
            })
        );
        expect(result.ok).toBe(false);
        expect(result.messages[0]).toMatch(/^apps\/api\/src\/a\.ts:2 raw ilike call/);
        expect(result.messages.at(-1)).toMatch(/safeIlike\(\) from @repo\/db/);
    });
});

describe('no-disabled-tests (staged form)', () => {
    it('FAILS a staged test with a focused suite', async () => {
        const result = await noDisabledTestsGuard.run(
            ctx({
                files: [
                    staged({
                        path: 'apps/web/test/a.test.tsx',
                        content: `describe${ONLY}('x', () => {});`
                    })
                ]
            })
        );
        expect(result.ok).toBe(false);
        expect(result.messages[0]).toContain('apps/web/test/a.test.tsx:1 (.only)');
    });

    it('passes skipIf, and ignores the Playwright tree', async () => {
        const result = await noDisabledTestsGuard.run(
            ctx({
                files: [
                    staged({
                        path: 'apps/web/test/a.test.tsx',
                        content: "it.skipIf(cond)('x', () => {});"
                    }),
                    staged({
                        path: 'apps/e2e/tests/a.spec.ts',
                        content: `test${SKIP}('x', () => {});`
                    })
                ]
            })
        );
        expect(result).toEqual({ ok: true, messages: [] });
    });
});

describe('vitest-worker-cap (staged form)', () => {
    const good =
        'export default defineConfig({ test: { maxWorkers: resolveTestWorkers({ ci: 3, local: 3 }).workers } });';

    it('FAILS a literal maxWorkers and a retry in the root config', async () => {
        const result = await vitestWorkerCapGuard.run(
            ctx({
                files: [
                    staged({
                        path: 'apps/api/vitest.config.ts',
                        content: 'export default { test: { maxWorkers: 4 } };'
                    }),
                    staged({
                        path: 'vitest.shared.config.ts',
                        content: 'export default { test: { retry: 2 } };'
                    })
                ]
            })
        );
        expect(result.ok).toBe(false);
        expect(result.messages.join('\n')).toMatch(/apps\/api\/vitest\.config\.ts \(a\)/);
        expect(result.messages.join('\n')).toMatch(/vitest\.shared\.config\.ts \(c\)/);
    });

    it('passes the helper form', async () => {
        const result = await vitestWorkerCapGuard.run(
            ctx({ files: [staged({ path: 'packages/db/vitest.config.ts', content: good })] })
        );
        expect(result).toEqual({ ok: true, messages: [] });
    });
});

describe('ratchet (staged form of the two baselines)', () => {
    const spec: RatchetSpec = {
        id: 'r',
        globs: ['t/**', 'b.json'],
        budgetMs: 100,
        baselinePath: 'b.json',
        inScope: ({ path }) => path.startsWith('t/'),
        count: ({ source }) => source.split('BAD').length - 1,
        what: 'bad thing(s)',
        fix: 'Remove it.',
        updateCommand: 'pnpm x --update'
    };
    const baseline = ({ files }: { readonly files: Record<string, number> }): string =>
        JSON.stringify({
            files: Object.fromEntries(Object.entries(files).map(([k, count]) => [k, { count }]))
        });

    it('FAILS a rise in a staged file', () => {
        const result = checkRatchet({
            spec,
            context: ctx({
                files: [staged({ path: 't/a.ts', content: 'BAD BAD' })],
                index: { 'b.json': baseline({ files: { 't/a.ts': 1 } }) }
            })
        });
        expect(result.ok).toBe(false);
        expect(result.messages[0]).toBe('t/a.ts: 2 bad thing(s), baseline allows 1. Remove it.');
    });

    it('FAILS a fall that does not shrink the baseline', () => {
        const result = checkRatchet({
            spec,
            context: ctx({
                files: [staged({ path: 't/a.ts', content: 'BAD' })],
                index: { 'b.json': baseline({ files: { 't/a.ts': 2 } }) }
            })
        });
        expect(result.messages[0]).toMatch(/improved, 2 -> 1/);
    });

    it('FAILS a deleted (or renamed-away) file the baseline still lists', () => {
        const result = checkRatchet({
            spec,
            context: ctx({
                files: [staged({ path: 't/a.ts', content: null, status: 'D' })],
                index: { 'b.json': baseline({ files: { 't/a.ts': 1 } }) }
            })
        });
        expect(result.messages[0]).toMatch(/baseline lists 1 but the file is gone/);
    });

    it('FAILS a staged baseline that drops an entry whose file still counts', () => {
        const result = checkRatchet({
            spec,
            context: ctx({
                files: [staged({ path: 'b.json', content: baseline({ files: {} }) })],
                index: { 'b.json': baseline({ files: {} }), 't/z.ts': 'BAD' },
                head: { 'b.json': baseline({ files: { 't/z.ts': 1 } }) }
            })
        });
        expect(result.messages[0]).toBe('t/z.ts: 1 bad thing(s), baseline allows 0. Remove it.');
    });

    it('FAILS a staged baseline entry for a path outside the scope, as CI reports it missing', () => {
        // Arrange: the file exists and holds BAD, but CI never scans it, so it counts 0.
        const result = checkRatchet({
            spec,
            context: ctx({
                files: [staged({ path: 'b.json', content: '' })],
                index: {
                    'b.json': baseline({ files: { 'elsewhere/z.ts': 1 } }),
                    'elsewhere/z.ts': 'BAD'
                }
            })
        });
        expect(result.messages[0]).toMatch(
            /^elsewhere\/z\.ts: baseline lists 1 but the file is gone/
        );
    });

    it('FAILS when the baseline is missing from the index', () => {
        const result = checkRatchet({
            spec,
            context: ctx({ files: [staged({ path: 't/a.ts', content: '' })] })
        });
        expect(result.messages[0]).toMatch(/b\.json is missing from the index/);
    });

    it('passes an equal count, a new clean file, and a matching shrink', () => {
        const result = checkRatchet({
            spec,
            context: ctx({
                files: [
                    staged({ path: 't/a.ts', content: 'BAD' }),
                    staged({ path: 't/new.ts', content: 'ok' }),
                    staged({ path: 'b.json', content: baseline({ files: { 't/a.ts': 1 } }) })
                ],
                index: { 'b.json': baseline({ files: { 't/a.ts': 1 } }) },
                head: { 'b.json': baseline({ files: { 't/a.ts': 2 } }) }
            })
        });
        expect(result).toEqual({ ok: true, messages: [] });
    });
});
