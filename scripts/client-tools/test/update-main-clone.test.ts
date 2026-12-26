import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    realpathSync,
    rmSync,
    symlinkSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describeMainClone, updateMainClone } from '../src/commands/update/main-clone.ts';
import { renderTimerUnits } from '../src/commands/update/timer.ts';
import { findRepoWork, repoToolOf } from '../src/lib/busy-processes.ts';

/**
 * `hops update` moves a checkout that other sessions are standing in, and a
 * timer runs it with nobody watching. What matters is therefore every case in
 * which it must NOT move, exercised against real git repositories.
 */
const ENTRY = join(import.meta.dir, '..', 'src', 'index.ts');

let root: string;
let origin: string;
let main: string;
let proc: string;

/** Runs git in a directory and returns its trimmed stdout, failing loudly. */
function git(cwd: string, ...args: readonly string[]): string {
    const identity = ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false'];
    const result = spawnSync('git', [...identity, ...args], { cwd, encoding: 'utf8' });
    if (result.status !== 0) throw new Error(`git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
}

/** Commits a file to staging on the remote and returns the new commit. */
function publish(file: string, content = 'new\n'): string {
    writeFileSync(join(origin, file), content);
    git(origin, 'add', '-f', file);
    git(origin, 'commit', '-qm', `change ${file}`);
    return git(origin, 'rev-parse', 'HEAD');
}

/** Registers a process in the fake process filesystem. */
function plantProcess(pid: number, cwd: string, argv: readonly string[]): void {
    const dir = join(proc, String(pid));
    mkdirSync(dir, { recursive: true });
    symlinkSync(cwd, join(dir, 'cwd'));
    writeFileSync(join(dir, 'cmdline'), `${argv.join('\0')}\0`);
}

const update = (dryRun = false, nestedRoots: readonly string[] = []) =>
    updateMainClone({ mainRepoPath: main, nestedRoots, dryRun, procRoot: proc });
const head = () => git(main, 'rev-parse', 'HEAD');

beforeEach(() => {
    root = realpathSync(mkdtempSync(join(tmpdir(), 'hops-update-')));
    origin = join(root, 'origin');
    main = join(root, 'main');
    proc = join(root, 'proc');
    mkdirSync(origin);
    mkdirSync(proc);
    git(origin, 'init', '-q', '-b', 'staging');
    writeFileSync(join(origin, '.gitignore'), '*.local\n');
    git(origin, 'add', '.gitignore');
    publish('a.txt', 'old\n');
    git(root, 'clone', '-q', origin, main);
    git(main, 'checkout', '-q', '--detach');
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('updateMainClone moves the main clone', () => {
    it('when it sits on a detached HEAD', async () => {
        const wanted = publish('a.txt');

        const report = await update();

        expect(report.status).toBe('updated');
        expect(head()).toBe(wanted);
        expect(git(main, 'branch', '--show-current')).toBe('');
    });

    it('when it sits on the staging branch, keeping it there', async () => {
        git(main, 'checkout', '-q', 'staging');
        const wanted = publish('a.txt');

        expect((await update()).status).toBe('updated');
        expect(head()).toBe(wanted);
        expect(git(main, 'branch', '--show-current')).toBe('staging');
    });

    it('leaving loose and ignored files alone', async () => {
        writeFileSync(join(main, 'notes.md'), 'mine\n');
        writeFileSync(join(main, 'secrets.local'), 'mine\n');
        publish('a.txt');

        expect((await update()).status).toBe('updated');
        expect(readFileSync(join(main, 'notes.md'), 'utf8')).toBe('mine\n');
        expect(readFileSync(join(main, 'secrets.local'), 'utf8')).toBe('mine\n');
    });

    it('and says when the dependencies changed', async () => {
        publish('a.txt');
        expect((await update()).dependenciesChanged).toBe(false);

        publish('pnpm-lock.yaml');
        const report = await update();
        expect(report.dependenciesChanged).toBe(true);
        expect(describeMainClone({ report })).toContain('no se reinstalaron');
    });

    it('not at all when it is already up to date', async () => {
        const before = head();
        expect((await update()).status).toBe('up-to-date');
        expect(head()).toBe(before);
    });
});

describe('updateMainClone leaves the main clone where it is', () => {
    /** Asserts it stayed put for the given reason. */
    async function expectBlocked(reason: string, nestedRoots: readonly string[] = []) {
        const before = head();
        const report = await update(false, nestedRoots);
        expect(report.status).toBe('blocked');
        expect(report.reason).toContain(reason);
        expect(head()).toBe(before);
    }

    it('on a dry run', async () => {
        const before = head();
        publish('a.txt');
        expect((await update(true)).status).toBe('would-update');
        expect(head()).toBe(before);
    });

    it('with uncommitted changes, even in a file the update does not touch', async () => {
        writeFileSync(join(main, '.gitignore'), 'edited\n');
        publish('a.txt');

        await expectBlocked('sin commitear');
        expect(readFileSync(join(main, '.gitignore'), 'utf8')).toBe('edited\n');
    });

    it('with commits of its own', async () => {
        writeFileSync(join(main, 'own.txt'), 'own\n');
        git(main, 'add', 'own.txt');
        git(main, 'commit', '-qm', 'own');
        publish('a.txt');

        await expectBlocked('commits que staging no tiene');
    });

    it('on a work branch', async () => {
        git(main, 'checkout', '-q', '-b', 'feat/x');
        publish('a.txt');

        await expectBlocked('feat/x');
    });

    it('with a git operation half done', async () => {
        publish('a.txt');
        writeFileSync(join(main, '.git', 'index.lock'), '');

        await expectBlocked('index.lock');
    });

    it('while something builds or tests there', async () => {
        publish('a.txt');
        plantProcess(41, join(main, '.git'), ['node', '/x/bin/vitest.mjs', 'run']);

        await expectBlocked('vitest (pid 41)');
    });

    it('when processes cannot be listed', async () => {
        publish('a.txt');
        rmSync(proc, { recursive: true });

        await expectBlocked('procesos');
    });

    it.each([
        ['notes.md', '--detach'],
        ['secrets.local', '--detach'],
        ['notes.md', 'staging'],
        ['secrets.local', 'staging']
    ])('when staging brings a file that exists loose: %s on %s', async (file, position) => {
        git(main, 'checkout', '-q', position);
        const before = head();
        writeFileSync(join(main, file), 'mine\n');
        publish(file);

        const report = await update();

        expect(report.status).toBe('failed');
        expect(report.reason).toContain(file);
        expect(readFileSync(join(main, file), 'utf8')).toBe('mine\n');
        expect(head()).toBe(before);
    });

    it('when another checkout shares its branch, even if the commit already matches', async () => {
        git(main, 'checkout', '-q', 'staging');
        const other = join(root, 'other');
        git(main, 'worktree', 'add', '-q', '-f', other, 'staging');
        publish('a.txt');
        await expectBlocked('más de un checkout');

        // The other one moved the shared ref: same commit here, old files.
        git(other, 'fetch', '-q');
        git(other, 'reset', '-q', '--hard', 'origin/staging');
        await expectBlocked('más de un checkout');
        expect(readFileSync(join(main, 'a.txt'), 'utf8')).toBe('old\n');
    });

    it('on a dry run too when it has commits of its own staging never saw', async () => {
        writeFileSync(join(main, 'own.txt'), 'own\n');
        git(main, 'add', 'own.txt');
        git(main, 'commit', '-qm', 'own');
        publish('a.txt');

        const report = await update(true);
        expect(report.reason).toContain('commits que staging no tiene');
    });

    it('when the remote does not answer', async () => {
        const before = head();
        rmSync(origin, { recursive: true });
        expect((await update()).status).toBe('failed');
        expect(head()).toBe(before);
    });
});

describe('hops update --auto', () => {
    let staging: string;

    beforeEach(() => {
        staging = join(root, 'hospeda-staging');
        mkdirSync(join(origin, 'scripts/client-tools'), { recursive: true });
        publish('scripts/client-tools/package.json', '{}\n');
        git(main, 'fetch', '-q');
        git(main, 'worktree', 'add', '-q', '-f', staging, 'origin/staging');
    });

    /** Runs the real command from the staging checkout. */
    function auto(...flags: readonly string[]) {
        const result = spawnSync(process.execPath, [ENTRY, 'update', ...flags, '--json'], {
            cwd: staging,
            encoding: 'utf8',
            // spawnSync blocks the runner, whose own timeout then never fires.
            timeout: 20_000
        });
        return { code: result.status, report: JSON.parse(result.stdout || '{}') };
    }

    it('leaves a staging checkout with uncommitted changes, and still moves main', () => {
        writeFileSync(join(staging, 'a.txt'), 'edited\n');
        const wanted = publish('b.txt');

        const { code, report } = auto('--auto');

        expect(code).toBe(0);
        expect(report.status).toBe('blocked');
        expect(report.reason).toContain('sin commitear');
        expect(readFileSync(join(staging, 'a.txt'), 'utf8')).toBe('edited\n');
        expect(existsSync(join(staging, 'b.txt'))).toBe(false);
        expect(report.main.status).toBe('updated');
        expect(head()).toBe(wanted);
    }, 30_000);

    it.each([
        'notes.md',
        'secrets.local'
    ])('never overwrites a loose file in the staging checkout: %s', (file) => {
        writeFileSync(join(staging, file), 'mine\n');
        publish(file);

        const { code, report } = auto('--auto');

        expect(code).toBe(1);
        expect(report.status).toBe('failed');
        expect(readFileSync(join(staging, file), 'utf8')).toBe('mine\n');
    }, 30_000);

    it('refuses to pretend with the timer', () => {
        expect(auto('--remove-timer', '--dry-run').code).toBe(2);
    }, 30_000);
});

describe('repoToolOf', () => {
    it.each([
        [['node', '/repo/node_modules/vitest/vitest.mjs', 'run'], 'vitest'],
        [['node (vitest 3)'], 'vitest'],
        [['node', '--max-old-space-size=8192', '/usr/lib/pnpm.cjs', 'test'], 'pnpm'],
        [['npm run dev'], 'npm run'],
        [['bun', 'install'], 'bun install'],
        [['node', '/repo/node_modules/drizzle-kit/bin.cjs', 'migrate'], 'drizzle-kit'],
        [['node', '/r/node_modules/.pnpm/x/node_modules/@playwright/test/cli.js'], 'playwright'],
        [['bash', 'scripts/worktree/wt-create.sh', 'feat', 'x'], 'wt-create.sh'],
        [['/repo/node_modules/turbo/bin/turbo', 'run', 'build'], 'turbo']
    ])('recognises %j', (argv, tool) => {
        expect(repoToolOf({ argv })).toBe(tool);
    });

    it.each([
        [['npm exec @playwright/mcp@latest']],
        [['node', '/home/u/.npm/_npx/1/node_modules/.bin/playwright-mcp']],
        [['claude', '--resume', 'vitest']],
        [['/repo/node_modules/@biomejs/cli-linux-x64/biome', 'lsp-proxy']],
        [['biome', '__run_server']],
        [['/repo/node_modules/turbo/bin/turbo', '--skip-infer', 'daemon']],
        [['bash', '-c', 'cat scripts/worktree/wt-up.sh']],
        [['']]
    ])('ignores %j', (argv) => {
        expect(repoToolOf({ argv })).toBeNull();
    });
});

describe('findRepoWork', () => {
    it('counts only what runs inside the checkout and outside its nested worktrees', () => {
        const nested = join(main, '.worktrees', 'x');
        plantProcess(1, main, ['vitest']);
        plantProcess(2, `${main}-other`, ['vitest']);
        plantProcess(3, nested, ['vitest']);

        const found = findRepoWork({ root: main, nestedRoots: [nested], procRoot: proc });

        expect(found).toEqual([{ pid: 1, tool: 'vitest' }]);
    });
});

describe('renderTimerUnits', () => {
    it('runs the staging copy unattended, every hour, with the PATH it was given', () => {
        const { service, timer } = renderTimerUnits({
            bunPath: '/opt/my bun/bun',
            stagingPath: '/r/100%/hospeda-staging',
            searchPath: '/a:/b'
        });

        expect(service).toContain(
            'ExecStart="/opt/my bun/bun" "/r/100%%/hospeda-staging/scripts/client-tools/src/index.ts" update --auto'
        );
        expect(service).toContain('Environment="PATH=/a:/b"');
        expect(timer).toContain('OnCalendar=hourly');
    });
});
