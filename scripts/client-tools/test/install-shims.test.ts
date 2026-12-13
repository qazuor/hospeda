import { afterAll, beforeAll, describe, expect, it } from 'bun:test';
import { spawnSync } from 'node:child_process';
import {
    accessSync,
    chmodSync,
    constants,
    existsSync,
    mkdirSync,
    mkdtempSync,
    readFileSync,
    rmSync,
    writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * install.sh used to write fish functions only, so every bash caller (agents,
 * subagents, scripts) got `hops: command not found`, exit 127. These tests pin
 * the bash shims it now writes next to them, and the rule that a shim never
 * overwrites another tool's executable of the same name.
 */
const TOOLS_DIR = join(import.meta.dir, '..');
const SHIM_MARKER = 'Generado por scripts/client-tools/install.sh (shim bash)';
const FOREIGN = '#!/usr/bin/env bash\necho FOREIGN\n';

let sandbox = '';
let home = '';
let binDir = '';

/** Runs one of the installer scripts against the sandbox HOME and bin dir. */
function runScript({ script, args = [] }: { script: string; args?: readonly string[] }) {
    return spawnSync('bash', [join(TOOLS_DIR, script), ...args], {
        encoding: 'utf8',
        env: {
            ...process.env,
            HOME: home,
            HOPS_BIN_DIR: binDir,
            PATH: `${binDir}:${process.env.PATH}`
        }
    });
}

beforeAll(() => {
    sandbox = mkdtempSync(join(tmpdir(), 'hops-install-'));
    home = join(sandbox, 'home');
    binDir = join(sandbox, 'bin');
    mkdirSync(home, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    // Another tool's executable under a prefix the installer also writes.
    writeFileSync(join(binDir, 'qz-verify'), FOREIGN);
    chmodSync(join(binDir, 'qz-verify'), 0o755);
});

afterAll(() => {
    rmSync(sandbox, { recursive: true, force: true });
});

describe('install.sh bash shims', () => {
    it('writes an executable, marked hops shim that bash can run', () => {
        // Arrange + Act
        const install = runScript({ script: 'install.sh', args: ['--here'] });

        // Assert
        expect(install.status).toBe(0);
        const shim = join(binDir, 'hops');
        accessSync(shim, constants.X_OK);
        expect(readFileSync(shim, 'utf8')).toContain(SHIM_MARKER);
        const run = spawnSync('bash', ['-c', 'hops --help'], {
            encoding: 'utf8',
            env: { ...process.env, PATH: `${binDir}:${process.env.PATH}` }
        });
        expect(run.status).toBe(0);
        expect(run.stdout).toContain('hops');
    }, 120_000);

    it('never overwrites an executable another tool put there', () => {
        expect(readFileSync(join(binDir, 'qz-verify'), 'utf8')).toBe(FOREIGN);
    });

    it('uninstall removes its own shims and leaves the foreign one', () => {
        // Act
        const uninstall = runScript({ script: 'uninstall.sh' });

        // Assert
        expect(uninstall.status).toBe(0);
        expect(existsSync(join(binDir, 'hops'))).toBe(false);
        expect(readFileSync(join(binDir, 'qz-verify'), 'utf8')).toBe(FOREIGN);
    }, 60_000);
});
