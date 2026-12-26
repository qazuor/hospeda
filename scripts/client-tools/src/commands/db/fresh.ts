import { join } from 'node:path';
import * as p from '@clack/prompts';
import pc from 'picocolors';
import { resolveRunContext } from '../../lib/context.ts';
import { type Runner, runnerFor } from '../../lib/runner.ts';
import { extractTarget } from '../../lib/target.ts';
import { databaseFor, type WorktreeEnv } from '../../lib/worktree.ts';
import { extractWorktreeFlag } from '../../lib/wt-flag.ts';

/** The help page. */
function renderHelp(): string {
    return `
${pc.bold('hops db-fresh')} — rehacer una base desde el template

  ${pc.dim('Dropea la base y la vuelve a clonar de hospeda_template. NO toca el')}
  ${pc.dim('volumen de Postgres. Si el template está vigente es instantáneo; si está')}
  ${pc.dim('desactualizado, compila los paquetes y aplica lo que falte.')}

  ${pc.red('Nunca corre `docker compose down -v`.')} ${pc.dim('Ese comando borra el volumen')}
  ${pc.dim('entero: hospeda_dev, hospeda_template y las bases de TODOS los')}
  ${pc.dim('worktrees de una. Si alguna vez lo necesitás, es `pnpm db:fresh-dev`')}
  ${pc.dim('a mano y sabiendo lo que hace.')}

${pc.bold('Uso')}

  hops db-fresh [--wt <nombre>] [--pick]

  ${pc.bold('--pick')}         Selector: elegís qué bases rehacer, una por una.
  ${pc.bold('--wt <nombre>')}  La base de otro worktree.
  ${pc.bold('--help')}         Esta página.

${pc.bold('Dónde actúa')}

  Dentro de un worktree, su base. En el clon principal, hospeda_dev.
  Con --pick, las que tildes.
`;
}

/** A database to recreate and the checkout that owns it. */
export interface FreshTarget {
    readonly worktree: WorktreeEnv;
    readonly database: string;
}

/**
 * Script that recreates a database. Taken from the checkout `hops` runs from and
 * not from the target, whose branch can predate the `recreate` action.
 */
const DB_SCRIPT = join(import.meta.dir, '../../../../worktree/wt-db.sh');

/** What happened to the requested databases. */
export interface FreshResult {
    /** Databases that could not be recreated. */
    readonly failed: readonly string[];
    /** Databases left untouched because the run was interrupted before them. */
    readonly skipped: readonly string[];
}

/**
 * Recreates databases from the template, each with the migrations and seed of
 * the checkout that owns it.
 *
 * The runner outlives Ctrl-C to report the child's exit code, and that code does
 * not tell an interruption from a failure. The signal is therefore recorded
 * here: moving on would drop the next database after the user asked to stop.
 *
 * @param input.targets - Databases to recreate.
 * @param input.runner  - Runs the script.
 * @returns A {@link FreshResult}.
 */
export async function recreateDatabases({
    targets,
    runner
}: {
    readonly targets: readonly FreshTarget[];
    readonly runner: Pick<Runner, 'exec'>;
}): Promise<FreshResult> {
    const failed: string[] = [];
    let attempted = 0;
    let interrupted = false;
    const onSignal = (): void => {
        interrupted = true;
    };
    process.on('SIGINT', onSignal);
    process.on('SIGTERM', onSignal);
    for (const { worktree, database } of targets) {
        if (interrupted) break;
        attempted += 1;
        process.stderr.write(`${pc.dim('→ ')}${database}\n`);
        // The script acts on the checkout it is run from.
        const code = await runner.exec({
            command: 'bash',
            args: [DB_SCRIPT, 'recreate', database],
            cwd: worktree.path
        });
        if (code !== 0) failed.push(database);
    }
    // Same bun-types limitation as in `localRunner`.
    const emitter: NodeJS.EventEmitter = process;
    emitter.removeListener('SIGINT', onSignal);
    emitter.removeListener('SIGTERM', onSignal);
    return { failed, skipped: targets.slice(attempted).map((entry) => entry.database) };
}

/** Describes one candidate in the picker. */
function describe({
    worktree,
    database
}: {
    readonly worktree: WorktreeEnv;
    readonly database: string;
}): string {
    const running = worktree.servers.length > 0;
    // Recreating the database under a running app leaves it in a strange state,
    // so whether the servers are up has to be visible BEFORE ticking the box.
    return running
        ? `${database}  ${pc.yellow(`· ${worktree.servers.length} servers arriba`)}`
        : database;
}

/**
 * Recreates one or more databases from the template.
 *
 * @param input.argv - Arguments after the command name.
 * @returns The process exit code.
 */
export async function runDbFresh({ argv }: { readonly argv: readonly string[] }): Promise<number> {
    if (argv.includes('--help') || argv.includes('-h')) {
        process.stdout.write(renderHelp());
        return 0;
    }

    const { target, rest } = extractTarget({ argv });
    const { name: worktreeName } = extractWorktreeFlag({ argv: rest });
    const context = await resolveRunContext({ cwd: process.cwd(), target, worktreeName });
    const interactive = process.stdout.isTTY === true && process.stdin.isTTY === true;

    if (context.dbConfig === null) {
        process.stderr.write(`${pc.red('ERROR:')} no pude leer la configuración de base.\n`);
        return 1;
    }

    const targets: FreshTarget[] = [];

    if (rest.includes('--pick')) {
        if (!interactive) {
            process.stderr.write(`${pc.red('--pick necesita una terminal.')}\n`);
            return 1;
        }
        const candidates = context.all
            .map((worktree) => ({
                worktree,
                database: databaseFor({ worktree, dbConfig: context.dbConfig })
            }))
            .filter((entry): entry is FreshTarget => entry.database !== null);

        const picked = await p.multiselect<string>({
            message: '¿Qué bases rehago desde el template?',
            options: candidates.map((entry) => ({
                value: entry.database,
                label: entry.worktree.isMain
                    ? `${entry.worktree.name} (principal)`
                    : entry.worktree.name,
                hint: describe(entry)
            })),
            required: false
        });
        if (p.isCancel(picked)) {
            process.stderr.write('Cancelado.\n');
            return 0;
        }
        for (const database of picked) {
            const found = candidates.find((entry) => entry.database === database);
            if (found !== undefined) targets.push(found);
        }
    } else {
        if (context.worktree === null || context.database === null) {
            process.stderr.write(
                `${pc.red('No sé sobre qué base actuar.')} Usá --wt <nombre> o --pick.\n`
            );
            return 1;
        }
        targets.push({ worktree: context.worktree, database: context.database });
    }

    if (targets.length === 0) {
        process.stderr.write('No tildaste nada.\n');
        return 0;
    }

    const running = targets.filter((entry) => entry.worktree.servers.length > 0);
    if (running.length > 0 && interactive) {
        p.note(
            running
                .map((entry) => `${pc.bold(entry.worktree.name)}  ${pc.dim(entry.database)}`)
                .join('\n'),
            pc.yellow(`${running.length} tienen la app corriendo`)
        );
    }

    if (interactive) {
        const go = await p.confirm({
            message: `Rehago ${targets.length} base(s) desde ${context.dbConfig.templateDb}. Se pierde todo lo que tengan.`,
            initialValue: false
        });
        if (p.isCancel(go) || !go) {
            process.stderr.write('Cancelado.\n');
            return 0;
        }
    }

    const { failed, skipped } = await recreateDatabases({
        targets,
        runner: runnerFor({ target })
    });
    const done = targets.length - failed.length - skipped.length;

    process.stderr.write(`\n${pc.green(`${done} rehecha(s)`)}\n`);
    if (failed.length > 0) {
        process.stderr.write(`${pc.red('No quedaron listas:')} ${failed.join(', ')}\n`);
    }
    if (skipped.length > 0) {
        process.stderr.write(`${pc.yellow('Sin tocar:')} ${skipped.join(', ')}\n`);
    }
    return failed.length + skipped.length > 0 ? 1 : 0;
}
