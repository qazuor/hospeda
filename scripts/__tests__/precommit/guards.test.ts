/**
 * Non-vacuity tests for every rule the pre-commit runner ports or wraps (HOS-2808,
 * HOS-2799 T-7.1, AC-F7-3): one fixture that must fail and one that must pass per rule.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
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

function file(path: string, content: string | null, status: GuardFile['status'] = 'M'): GuardFile {
    return { path, status, content, binary: false };
}

function context(
    files: readonly GuardFile[],
    index: Readonly<Record<string, string>> = {},
    head: Readonly<Record<string, string>> = {}
): GuardContext {
    return {
        rootDir: '/repo',
        files,
        readIndex: ({ paths }) => new Map(paths.map((p) => [p, index[p] ?? null])),
        readHead: ({ paths }) => new Map(paths.map((p) => [p, head[p] ?? null]))
    };
}

describe('unsafe-ilike (port of check-unsafe-ilike.sh)', () => {
    it.each([
        // Rule 2: call in production source.
        ['apps/api/src/a.ts', 'const w = ilike(t.name, x);', 'call'],
        ['packages/db/src/models/m.ts', 'where(ilike(col, v))', 'call'],
        ['apps/web/src/x.test.ts', 'ilike(a, b)', 'call'],
        // Rule 1: import from drizzle-orm anywhere under apps/ or packages/.
        ['packages/seed/src/a.ts', "import { eq, ilike } from 'drizzle-orm';", 'import'],
        ['apps/admin/.storybook/a.ts', 'import { ilike } from "drizzle-orm";', 'import']
    ])('FAILS %s: %s', (path, source, rule) => {
        const found = findUnsafeIlike({ file: path, source });
        expect(found.map((v) => v.rule)).toContain(rule);
    });

    it.each([
        ['apps/api/src/a.ts', 'const w = safeIlike(t.name, x);'],
        ['packages/db/src/utils/drizzle-helpers.ts', 'return ilike(col, v);'],
        ['apps/api/src/a.ts', 'ilike(col, v); // check-unsafe-ilike: ignore'],
        ['packages/seed/src/a.ts', 'ilike(col, v);'],
        ['scripts/a.ts', "import { ilike } from 'drizzle-orm'; ilike(a, b);"],
        ['packages/db/src/a.test.ts', "import { ilike } from 'drizzle-orm';"],
        ['packages/x/dist/a.ts', "import { ilike } from 'drizzle-orm';"],
        ['packages/x/examples/a.ts', "import { ilike } from 'drizzle-orm';"],
        ['apps/api/src/a.md', 'ilike(col, v)'],
        ['apps/api/src/a.ts', "import { eq } from 'drizzle-orm';"]
    ])('passes %s: %s', (path, source) => {
        expect(findUnsafeIlike({ file: path, source })).toEqual([]);
    });

    it('keeps CALL_DIRS equal to the shell script, so the two cannot drift', () => {
        const script = readFileSync(
            resolve(import.meta.dirname, '../../check-unsafe-ilike.sh'),
            'utf8'
        );
        const line = /^CALL_DIRS="([^"]+)"$/m.exec(script);
        expect(line?.[1]?.split(' ')).toEqual([...CALL_DIRS]);
    });

    it('the entry fails with the file, line and fix, and skips deleted files', async () => {
        const result = await unsafeIlikeGuard.run(
            context([
                file('apps/api/src/a.ts', 'x\nilike(a, b)'),
                file('apps/api/src/b.ts', null, 'D')
            ])
        );
        expect(result.ok).toBe(false);
        expect(result.messages[0]).toMatch(/^apps\/api\/src\/a\.ts:2 raw ilike call/);
        expect(result.messages.at(-1)).toMatch(/safeIlike\(\) from @repo\/db/);
    });
});

describe('no-disabled-tests (staged form)', () => {
    it('FAILS a staged test with a focused suite', async () => {
        const result = await noDisabledTestsGuard.run(
            context([file('apps/web/test/a.test.tsx', `describe${ONLY}('x', () => {});`)])
        );
        expect(result.ok).toBe(false);
        expect(result.messages[0]).toContain('apps/web/test/a.test.tsx:1 (.only)');
    });

    it('passes skipIf, and ignores the Playwright tree', async () => {
        const result = await noDisabledTestsGuard.run(
            context([
                file('apps/web/test/a.test.tsx', "it.skipIf(cond)('x', () => {});"),
                file('apps/e2e/tests/a.spec.ts', `test${SKIP}('x', () => {});`)
            ])
        );
        expect(result).toEqual({ ok: true, messages: [] });
    });
});

describe('vitest-worker-cap (staged form)', () => {
    const good =
        'export default defineConfig({ test: { maxWorkers: resolveTestWorkers({ ci: 3, local: 3 }).workers } });';

    it('FAILS a literal maxWorkers and a retry in the root config', async () => {
        const result = await vitestWorkerCapGuard.run(
            context([
                file('apps/api/vitest.config.ts', 'export default { test: { maxWorkers: 4 } };'),
                file('vitest.shared.config.ts', 'export default { test: { retry: 2 } };')
            ])
        );
        expect(result.ok).toBe(false);
        expect(result.messages.join('\n')).toMatch(/apps\/api\/vitest\.config\.ts \(a\)/);
        expect(result.messages.join('\n')).toMatch(/vitest\.shared\.config\.ts \(c\)/);
    });

    it('passes the helper form', async () => {
        const result = await vitestWorkerCapGuard.run(
            context([file('packages/db/vitest.config.ts', good)])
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
        inScope: (path) => path.startsWith('t/'),
        count: (source) => source.split('BAD').length - 1,
        what: 'bad thing(s)',
        fix: 'Remove it.',
        updateCommand: 'pnpm x --update'
    };
    const baseline = (files: Record<string, number>): string =>
        JSON.stringify({
            files: Object.fromEntries(Object.entries(files).map(([k, count]) => [k, { count }]))
        });

    it('FAILS a rise in a staged file', () => {
        const result = checkRatchet({
            spec,
            context: context([file('t/a.ts', 'BAD BAD')], { 'b.json': baseline({ 't/a.ts': 1 }) })
        });
        expect(result.ok).toBe(false);
        expect(result.messages[0]).toBe('t/a.ts: 2 bad thing(s), baseline allows 1. Remove it.');
    });

    it('FAILS a fall that does not shrink the baseline', () => {
        const result = checkRatchet({
            spec,
            context: context([file('t/a.ts', 'BAD')], { 'b.json': baseline({ 't/a.ts': 2 }) })
        });
        expect(result.messages[0]).toMatch(/improved, 2 -> 1/);
    });

    it('FAILS a deleted (or renamed-away) file the baseline still lists', () => {
        const result = checkRatchet({
            spec,
            context: context([file('t/a.ts', null, 'D')], { 'b.json': baseline({ 't/a.ts': 1 }) })
        });
        expect(result.messages[0]).toMatch(/baseline lists 1 but the file is gone/);
    });

    it('FAILS a staged baseline that drops an entry whose file still counts', () => {
        const result = checkRatchet({
            spec,
            context: context(
                [file('b.json', baseline({}))],
                { 'b.json': baseline({}), 't/z.ts': 'BAD' },
                { 'b.json': baseline({ 't/z.ts': 1 }) }
            )
        });
        expect(result.messages[0]).toBe('t/z.ts: 1 bad thing(s), baseline allows 0. Remove it.');
    });

    it('FAILS when the baseline is missing from the index', () => {
        const result = checkRatchet({ spec, context: context([file('t/a.ts', '')]) });
        expect(result.messages[0]).toMatch(/b\.json is missing from the index/);
    });

    it('passes an equal count, a new clean file, and a matching shrink', () => {
        const result = checkRatchet({
            spec,
            context: context(
                [
                    file('t/a.ts', 'BAD'),
                    file('t/new.ts', 'ok'),
                    file('b.json', baseline({ 't/a.ts': 1 }))
                ],
                { 'b.json': baseline({ 't/a.ts': 1 }) },
                { 'b.json': baseline({ 't/a.ts': 2 }) }
            )
        });
        expect(result).toEqual({ ok: true, messages: [] });
    });
});
