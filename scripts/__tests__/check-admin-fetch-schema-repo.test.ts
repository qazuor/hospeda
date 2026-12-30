/**
 * HOS-4314 (F5.9, AC-F5-2.6): `check-admin-fetch-schema.ts` over small git repositories. A broken
 * base has to be red, a renamed file keeps the amount it had, and only an `adminFetch` with a
 * reason can go without a schema.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { runCheck, updateList } from '../check-admin-fetch-schema.js';
import {
    type CallCounts,
    LIST_PATH,
    readBase,
    readList,
    type SchemaList
} from '../lib/admin-fetch-schema-list.js';

const HOOKS = 'apps/admin/src/hooks/use-things.ts';
const SCREEN = 'apps/admin/src/routes/things.tsx';

describe('the command over a repository', () => {
    const roots: string[] = [];
    afterEach(() => {
        for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
    });

    const write = (root: string, file: string, text: string) => {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        writeFileSync(join(root, file), text);
    };
    const git = (root: string, ...args: readonly string[]) =>
        execFileSync(
            'git',
            ['-c', 'user.name=Test', '-c', 'user.email=test@example.test', ...args],
            { cwd: root, encoding: 'utf8' }
        ).trim();
    const commit = (root: string) => {
        git(root, 'add', '.');
        git(root, 'commit', '-q', '--no-verify', '-m', 'step');
        return git(root, 'rev-parse', 'HEAD');
    };
    const listOf = (files: CallCounts, raw: SchemaList['raw'] = {}) =>
        JSON.stringify({ files, raw });
    const call = "fetchApi({ path: '/a' });\n";
    const stream = "adminFetch({ url: '/stream' });\n";

    /** A repository with one unchecked call, and its list when `withList`. */
    function makeRepo({ withList }: { readonly withList: boolean }) {
        const root = mkdtempSync(join(tmpdir(), 'admin-fetch-schema-'));
        roots.push(root);
        git(root, 'init', '-q');
        write(root, HOOKS, call);
        if (withList) write(root, LIST_PATH, listOf({ [HOOKS]: 1 }));
        return { root, base: commit(root) };
    }

    it('fails on a new call without schema, also before it is added to git', () => {
        const { root, base } = makeRepo({ withList: true });
        expect(runCheck({ repoRoot: root, baselineSha: base }).failures).toEqual([]);
        write(root, SCREEN, call);
        const { failures } = runCheck({ repoRoot: root, baselineSha: base });
        expect(failures).toHaveLength(1);
        expect(failures[0]).toContain(SCREEN);
    });

    it('fails when the change adds the call and its entry together', () => {
        const { root, base } = makeRepo({ withList: true });
        write(root, SCREEN, call);
        write(root, LIST_PATH, listOf({ [HOOKS]: 1, [SCREEN]: 1 }));
        commit(root);
        // As on a push to staging: the remote branch is already this commit.
        git(root, 'update-ref', 'refs/remotes/origin/staging', 'HEAD');
        const { failures } = runCheck({ repoRoot: root, baselineSha: base });
        expect(failures).toEqual([expect.stringContaining('only shrinks')]);
    });

    it.each([undefined, ''])('uses the merge-base with staging without a base (%j)', (sha) => {
        const { root, base } = makeRepo({ withList: true });
        git(root, 'update-ref', 'refs/remotes/origin/staging', base);
        write(root, LIST_PATH, listOf({ [HOOKS]: 2 }));
        commit(root);
        const { failures } = runCheck({ repoRoot: root, baselineSha: sha });
        expect(failures).toEqual([expect.stringContaining('only shrinks')]);
    });

    it('accepts the change that creates the list', () => {
        const { root, base } = makeRepo({ withList: false });
        write(root, LIST_PATH, listOf({ [HOOKS]: 1 }));
        expect(readBase({ repoRoot: root, baselineSha: base }).list).toBeNull();
        const { failures, summary } = runCheck({ repoRoot: root, baselineSha: base });
        expect(failures).toEqual([]);
        expect(summary).toContain('no list yet');
    });

    it.each([
        'deadbeef',
        'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
        undefined
    ])('fails when the base cannot be read (%s)', (sha) => {
        const { root } = makeRepo({ withList: true });
        expect(() => runCheck({ repoRoot: root, baselineSha: sha })).toThrow(/failing closed/);
    });

    it('fails when the list of the base is broken', () => {
        const { root } = makeRepo({ withList: true });
        write(root, LIST_PATH, '{}');
        const base = commit(root);
        write(root, LIST_PATH, listOf({ [HOOKS]: 1 }));
        expect(() => runCheck({ repoRoot: root, baselineSha: base })).toThrow(/failing closed/);
    });

    it('fails when the tree has no list, or no calls to read', () => {
        const { root, base } = makeRepo({ withList: true });
        rmSync(join(root, LIST_PATH));
        expect(() => runCheck({ repoRoot: root, baselineSha: base })).toThrow();
        write(root, LIST_PATH, listOf({}));
        rmSync(join(root, HOOKS));
        expect(() => runCheck({ repoRoot: root, baselineSha: base })).toThrow(/no API call/);
    });

    it.each(['0', '1.5', '"2"'])('refuses %s as an amount', (amount) => {
        const { root } = makeRepo({ withList: true });
        write(root, LIST_PATH, `{ "files": { "${HOOKS}": ${amount} } }`);
        expect(() => readList({ repoRoot: root })).toThrow(/whole number/);
    });

    it('--update lowers the list and never raises it', () => {
        const { root, base } = makeRepo({ withList: true });
        write(root, SCREEN, call);
        write(root, HOOKS, `${call}${call}`);
        write(root, LIST_PATH, listOf({ [HOOKS]: 1, 'apps/admin/src/gone.ts': 3 }));
        updateList({ repoRoot: root, baselineSha: base });
        expect(readList({ repoRoot: root })).toEqual({ files: { [HOOKS]: 1 }, raw: {} });
        expect(runCheck({ repoRoot: root, baselineSha: base }).failures).toHaveLength(2);
    });

    it('--update fails when the base cannot be read, and leaves the list alone', () => {
        const { root } = makeRepo({ withList: true });
        write(root, HOOKS, '');
        write(root, SCREEN, call);
        expect(() => updateList({ repoRoot: root, baselineSha: 'deadbeef' })).toThrow(
            /failing closed/
        );
        expect(readList({ repoRoot: root }).files).toEqual({ [HOOKS]: 1 });
    });

    describe('a renamed file', () => {
        const MOVED = 'apps/admin/src/routes/pantallas/cosas.ts';
        const check = (root: string, base: string) =>
            runCheck({ repoRoot: root, baselineSha: base }).failures;

        /** Moves the file by hand, or with git, or in a commit. */
        const move = (root: string, how: 'by hand' | 'staged' | 'committed', text = call) => {
            rmSync(join(root, HOOKS));
            write(root, MOVED, text);
            if (how === 'staged') git(root, 'add', '-A');
            if (how === 'committed') commit(root);
        };

        it.each([
            'by hand',
            'staged',
            'committed'
        ] as const)('moved %s asks for --update, which moves its entry', (how) => {
            const { root, base } = makeRepo({ withList: true });
            move(root, how);
            const before = git(root, 'status', '--porcelain');
            expect(check(root, base)).toEqual([
                expect.stringMatching(new RegExp(`^${MOVED}: renamed from ${HOOKS}.*--update`))
            ]);
            // The index of the repository is left as it was.
            expect(git(root, 'status', '--porcelain')).toBe(before);
            updateList({ repoRoot: root, baselineSha: base });
            expect(readList({ repoRoot: root }).files).toEqual({ [MOVED]: 1 });
            expect(check(root, base)).toEqual([]);
        });

        it('inherits no more than its old name had', () => {
            const { root, base } = makeRepo({ withList: true });
            move(root, 'by hand', `${call}${call}`);
            updateList({ repoRoot: root, baselineSha: base });
            expect(readList({ repoRoot: root }).files).toEqual({ [MOVED]: 1 });
            expect(check(root, base)).toEqual([expect.stringContaining(`${MOVED}: 2 call(s)`)]);
            write(root, LIST_PATH, listOf({ [MOVED]: 2 }));
            expect(check(root, base)).toEqual([expect.stringContaining('only shrinks')]);
        });

        it('inherits nothing while its old name is on the list', () => {
            const { root, base } = makeRepo({ withList: true });
            move(root, 'by hand');
            write(root, LIST_PATH, listOf({ [HOOKS]: 1, [MOVED]: 1 }));
            expect(check(root, base)).toEqual([
                expect.stringMatching(/the base branch says 0.*old name.*--update/)
            ]);
            updateList({ repoRoot: root, baselineSha: base });
            expect(check(root, base)).toEqual([]);
        });

        it('inherits nothing when it is a copy', () => {
            const { root, base } = makeRepo({ withList: true });
            write(root, MOVED, call);
            updateList({ repoRoot: root, baselineSha: base });
            expect(check(root, base)).toEqual([expect.stringContaining(`${MOVED}: 1 call(s)`)]);
        });

        it('can be renamed twice in the same change', () => {
            const { root, base } = makeRepo({ withList: true });
            move(root, 'committed');
            updateList({ repoRoot: root, baselineSha: base });
            rmSync(join(root, MOVED));
            write(root, SCREEN, call);
            updateList({ repoRoot: root, baselineSha: base });
            expect(readList({ repoRoot: root }).files).toEqual({ [SCREEN]: 1 });
            expect(check(root, base)).toEqual([]);
        });

        it('takes its raw entry along', () => {
            const { root } = makeRepo({ withList: true });
            const raw = { calls: 1, reason: 'Text stream' };
            write(root, HOOKS, stream);
            write(root, LIST_PATH, listOf({}, { [HOOKS]: raw }));
            const base = commit(root);
            move(root, 'by hand', stream);
            expect(check(root, base)).toEqual([expect.stringContaining('--update')]);
            updateList({ repoRoot: root, baselineSha: base });
            expect(readList({ repoRoot: root })).toEqual({ files: {}, raw: { [MOVED]: raw } });
            expect(check(root, base)).toEqual([]);
        });

        it('fails when git cannot tell the renames', () => {
            // The base and its list can be read, and git refuses a panel that is not there.
            const { root } = makeRepo({ withList: true });
            rmSync(join(root, 'apps'), { recursive: true });
            const base = commit(root);
            expect(() => readBase({ repoRoot: root, baselineSha: base })).toThrow(/failing closed/);
        });
    });

    describe('an answer that is not JSON', () => {
        const raw = (calls: number, reason = 'Text stream') => ({ calls, reason });

        it('is accepted with its reason, also when it is new', () => {
            const { root, base } = makeRepo({ withList: true });
            write(root, SCREEN, stream);
            expect(runCheck({ repoRoot: root, baselineSha: base }).failures).toEqual([
                expect.stringMatching(/"raw"/)
            ]);
            write(root, LIST_PATH, listOf({ [HOOKS]: 1 }, { [SCREEN]: raw(1) }));
            const { failures, summary } = runCheck({ repoRoot: root, baselineSha: base });
            expect(failures).toEqual([]);
            expect(summary).toContain('1 unchecked in 1 files, 1 raw');
        });

        it('never covers a fetchApi, nor more adminFetch than it says', () => {
            const { root, base } = makeRepo({ withList: true });
            write(root, LIST_PATH, listOf({ [HOOKS]: 1 }, { [SCREEN]: raw(1) }));
            for (const extra of [call, stream]) {
                write(root, SCREEN, `${stream}${extra}`);
                expect(runCheck({ repoRoot: root, baselineSha: base }).failures).toEqual([
                    expect.stringContaining(`${SCREEN}: 1 call(s)`)
                ]);
            }
        });

        it.each([
            ['the file has fewer adminFetch', stream, 2],
            ['the file only has fetchApi', call, 1],
            ['the file is gone', null, 1]
        ])('fails when %s, until --update takes it out', (_name, source, count) => {
            const { root, base } = makeRepo({ withList: true });
            if (source) write(root, SCREEN, source);
            write(root, LIST_PATH, listOf({ [HOOKS]: 1 }, { [SCREEN]: raw(count) }));
            const { failures } = runCheck({ repoRoot: root, baselineSha: base });
            expect(failures).toContainEqual(expect.stringContaining(`"raw" gives ${SCREEN}`));
            const { raw: left } = updateList({ repoRoot: root, baselineSha: base });
            expect(left).toEqual(source === stream ? { [SCREEN]: raw(1) } : {});
        });

        it.each(['', '   ', null])('needs a reason, not %j', (reason) => {
            const { root, base } = makeRepo({ withList: true });
            write(root, SCREEN, stream);
            const entry = { [SCREEN]: { calls: 1, reason } };
            write(root, LIST_PATH, JSON.stringify({ files: { [HOOKS]: 1 }, raw: entry }));
            expect(() => runCheck({ repoRoot: root, baselineSha: base })).toThrow(/no reason/);
        });
    });
});
