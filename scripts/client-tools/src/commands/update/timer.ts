import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import pc from 'picocolors';
import { run } from '../../lib/exec.ts';
import { clientToolsPath } from '../../lib/staging-clone.ts';

/** Name shared by the service and its timer. */
export const TIMER_UNIT = 'hospeda-update';

/** Escapes a value for a unit file, where `%` starts a specifier. */
function escapeSpecifiers(value: string): string {
    return value.replaceAll('%', '%%');
}

/** Quotes a value for `ExecStart=` and `Environment=`. */
function quote(value: string): string {
    return `"${escapeSpecifiers(value).replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

/**
 * Renders the systemd units that run `hops update --auto` every hour.
 *
 * The PATH is baked in because a user service does not read the shell profile,
 * and the update needs `git`, `bun` and `jq` (plus `qz`, whose presence decides
 * which wrappers get written).
 *
 * @param input.bunPath     - Absolute path of the bun executable.
 * @param input.stagingPath - The staging checkout hops runs from.
 * @param input.searchPath  - PATH for the service.
 * @returns The contents of both unit files.
 */
export function renderTimerUnits({
    bunPath,
    stagingPath,
    searchPath
}: {
    readonly bunPath: string;
    readonly stagingPath: string;
    readonly searchPath: string;
}): { readonly service: string; readonly timer: string } {
    const entry = join(clientToolsPath({ repoPath: stagingPath }), 'src', 'index.ts');
    // `ExecStart=` also expands `$`, which `Environment=` does not.
    const exec = [bunPath, entry].map((part) => quote(part).split('$').join('$$')).join(' ');
    return {
        service: `[Unit]
Description=Hospeda: actualiza los checkouts compartidos desde staging

[Service]
Type=oneshot
WorkingDirectory=${escapeSpecifiers(stagingPath)}
Environment=${quote(`PATH=${searchPath}`)}
Environment=GIT_TERMINAL_PROMPT=0
ExecStart=${exec} update --auto
Nice=10
TimeoutStartSec=30min
`,
        timer: `[Unit]
Description=Hospeda: actualiza los checkouts compartidos cada hora

[Timer]
OnCalendar=hourly
RandomizedDelaySec=5min
Persistent=true

[Install]
WantedBy=timers.target
`
    };
}

/** Where systemd looks for the user's own units. */
function unitsDir(): string {
    return join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'systemd', 'user');
}

/** Runs `systemctl --user`, returning its error or `null`. */
async function systemctl(...args: readonly string[]): Promise<string | null> {
    const result = await run({ command: 'systemctl', args: ['--user', ...args] });
    return result.ok ? null : result.error;
}

/**
 * Installs and starts the hourly update.
 *
 * @param input.stagingPath - The staging checkout hops runs from.
 * @returns The process exit code.
 */
export async function installTimer({
    stagingPath
}: {
    readonly stagingPath: string;
}): Promise<number> {
    const units = renderTimerUnits({
        bunPath: process.execPath,
        stagingPath,
        searchPath: process.env.PATH ?? ''
    });
    const dir = unitsDir();
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${TIMER_UNIT}.service`), units.service);
    writeFileSync(join(dir, `${TIMER_UNIT}.timer`), units.timer);

    const error =
        (await systemctl('daemon-reload')) ??
        (await systemctl('enable', '--now', `${TIMER_UNIT}.timer`));
    if (error !== null) {
        process.stderr.write(`${pc.red('ERROR:')} no pude activar el timer: ${error}\n`);
        return 1;
    }
    process.stderr.write(
        `${pc.green('Timer activo:')} actualiza cada hora.\n` +
            `${pc.dim(`Ver qué hizo: journalctl --user -u ${TIMER_UNIT}`)}\n`
    );
    return 0;
}

/**
 * Stops and deletes the hourly update.
 *
 * @returns The process exit code.
 */
export async function removeTimer(): Promise<number> {
    const files = ['service', 'timer'].map((kind) => join(unitsDir(), `${TIMER_UNIT}.${kind}`));
    if (!files.some((file) => existsSync(file))) {
        process.stderr.write('El timer no estaba instalado.\n');
        return 0;
    }
    const error = await systemctl('disable', '--now', `${TIMER_UNIT}.timer`);
    for (const file of files) rmSync(file, { force: true });
    const reloadError = await systemctl('daemon-reload');
    if (error !== null || reloadError !== null) {
        process.stderr.write(`${pc.red('ERROR:')} ${error ?? reloadError}\n`);
        return 1;
    }
    process.stderr.write(`${pc.green('Timer eliminado.')}\n`);
    return 0;
}
