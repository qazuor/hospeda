import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
    accessSync,
    chmodSync,
    constants,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readdirSync,
    readFileSync,
    rmSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

/**
 * install.sh used to write fish functions only, so every bash caller (agents,
 * subagents, scripts) got `hops: command not found`, exit 127. These tests pin
 * the bash shims it now writes next to them, the rule that a shim never
 * overwrites another tool's executable of the same name, and that no `qz-*`
 * wrapper is written when the standalone `qz` CLI owns that prefix.
 */
const TOOLS_DIR = join(import.meta.dir, '..');
const SHIM_MARKER = 'Generado por scripts/client-tools/install.sh (shim bash)';
const FISH_MARKER = 'Generado por scripts/client-tools/install.sh';
const FOREIGN = '#!/usr/bin/env bash\necho FOREIGN\n';

interface Sandbox {
    readonly root: string;
    readonly home: string;
    readonly binDir: string;
    readonly fishDir: string;
}

/** Creates an isolated HOME + bin dir with a foreign `qz-verify` planted. */
function createSandbox({ withQzCli }: { withQzCli: boolean }): Sandbox {
    const root = mkdtempSync(join(tmpdir(), 'hops-install-'));
    const home = join(root, 'home');
    const binDir = join(root, 'bin');
    const fishDir = join(home, '.config', 'fish', 'functions');
    mkdirSync(fishDir, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    writeFileSync(join(binDir, 'qz-verify'), FOREIGN);
    chmodSync(join(binDir, 'qz-verify'), 0o755);
    if (withQzCli) {
        writeFileSync(join(binDir, 'qz'), FOREIGN);
        chmodSync(join(binDir, 'qz'), 0o755);
    }
    return { root, home, binDir, fishDir };
}

/**
 * A PATH that holds the sandbox bin dir, bun and the system tools only, so a
 * real `qz` installed on the developer's machine never leaks into the test.
 */
function sandboxPath({ binDir }: { binDir: string }): string {
    return [binDir, dirname(process.execPath), '/usr/local/bin', '/usr/bin', '/bin'].join(':');
}

/** Runs one of the installer scripts against a sandbox. */
function runScript({
    sandbox,
    script,
    args = []
}: {
    sandbox: Sandbox;
    script: string;
    args?: readonly string[];
}) {
    return spawnSync('bash', [join(TOOLS_DIR, script), ...args], {
        encoding: 'utf8',
        env: {
            ...process.env,
            HOME: sandbox.home,
            HOPS_BIN_DIR: sandbox.binDir,
            PATH: sandboxPath({ binDir: sandbox.binDir })
        }
    });
}

describe('install.sh bash shims', () => {
    let sandbox: Sandbox;

    beforeAll(() => {
        sandbox = createSandbox({ withQzCli: false });
    });

    afterAll(() => {
        rmSync(sandbox.root, { recursive: true, force: true });
    });

    it('writes an executable, marked hops shim that bash can run', () => {
        // Arrange + Act
        const install = runScript({ sandbox, script: 'install.sh', args: ['--here'] });

        // Assert
        expect(install.status).toBe(0);
        const shim = join(sandbox.binDir, 'hops');
        accessSync(shim, constants.X_OK);
        expect(readFileSync(shim, 'utf8')).toContain(SHIM_MARKER);
        const run = spawnSync('bash', ['-c', 'hops --help'], {
            encoding: 'utf8',
            env: { ...process.env, PATH: sandboxPath({ binDir: sandbox.binDir }) }
        });
        expect(run.status).toBe(0);
        expect(run.stdout).toContain('hops');
    }, 120_000);

    it('never overwrites an executable another tool put there', () => {
        expect(readFileSync(join(sandbox.binDir, 'qz-verify'), 'utf8')).toBe(FOREIGN);
    });

    it('uninstall removes its own shims and leaves the foreign one', () => {
        // Act
        const uninstall = runScript({ sandbox, script: 'uninstall.sh' });

        // Assert
        expect(uninstall.status).toBe(0);
        expect(existsSync(join(sandbox.binDir, 'hops'))).toBe(false);
        expect(readFileSync(join(sandbox.binDir, 'qz-verify'), 'utf8')).toBe(FOREIGN);
    }, 60_000);
});

describe('install.sh with the standalone qz CLI installed', () => {
    let sandbox: Sandbox;

    beforeAll(() => {
        sandbox = createSandbox({ withQzCli: true });
        // A qz-* fish function an older run of the installer left behind.
        writeFileSync(
            join(sandbox.fishDir, 'qz-ci.fish'),
            `function qz-ci\n    # ${FISH_MARKER} — no editar a mano.\nend\n`
        );
    });

    afterAll(() => {
        rmSync(sandbox.root, { recursive: true, force: true });
    });

    it('writes no qz-* wrapper, drops the stale one and still writes hops-*', () => {
        // Act
        const install = runScript({ sandbox, script: 'install.sh', args: ['--here'] });

        // Assert
        expect(install.status).toBe(0);
        const fish = readdirSync(sandbox.fishDir);
        expect(fish.filter((name) => name.startsWith('qz-'))).toEqual([]);
        expect(fish).toContain('hops.fish');
        const shims = readdirSync(sandbox.binDir).filter((name) => name.startsWith('qz-'));
        expect(shims).toEqual(['qz-verify']);
        expect(readFileSync(join(sandbox.binDir, 'qz-verify'), 'utf8')).toBe(FOREIGN);
        expect(existsSync(join(sandbox.binDir, 'hops'))).toBe(true);
    }, 120_000);
});

describe('install.sh on a machine with many worktrees', () => {
    it('finds the main clone even when git outlives the reader of its list', () => {
        // Arrange: a list far larger than a pipe buffer, so a reader that quits
        // after the first line kills git with SIGPIPE (exit 141 under pipefail).
        const sandbox = createSandbox({ withQzCli: false });
        const main = join(sandbox.root, 'main clone');
        const tools = join(sandbox.root, 'hospeda-staging', 'scripts', 'client-tools');
        mkdirSync(tools, { recursive: true });
        writeFileSync(join(sandbox.root, 'hospeda-staging', '.git'), '');
        writeFileSync(join(tools, 'package.json'), '{}');
        writeFileSync(
            join(sandbox.binDir, 'git'),
            `#!/usr/bin/env bash
case "$*" in
  *"worktree list"*) echo "worktree ${main}"; seq -f 'worktree /w/%g' 1 200000 ;;
  *) exec /usr/bin/git "$@" ;;
esac
`
        );
        chmodSync(join(sandbox.binDir, 'git'), 0o755);

        // Act
        const check = runScript({ sandbox, script: 'install.sh', args: ['--check'] });
        rmSync(sandbox.root, { recursive: true, force: true });

        // Assert
        expect(check.status).toBe(0);
        expect(check.stdout).toContain(`fuente client-tools=${tools}`);
    }, 30_000);
});
