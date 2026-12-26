/**
 * Where a command is allowed to act.
 *
 * `local` touches this machine only. `remote` needs a target on the VPS.
 * `both` works either way and reads its target from the command line.
 */
export type CommandScope = 'local' | 'remote' | 'both';

/**
 * One sub-command of the `hops` client CLI.
 *
 * Mirrors `scripts/server-tools`'s `Command` shape so the two CLIs read the
 * same, with one deliberate difference: `run` returns the process exit code
 * instead of calling `process.exit` itself. A command that owns the exit is a
 * command that cannot be composed — the dispatcher could never run cleanup, and
 * the interactive menu could never return to itself.
 */
export interface ClientCommand {
    /** Name typed after `hops`, and the suffix of its standalone binary. */
    readonly name: string;
    /** One line shown in `--help` and as the menu hint. */
    readonly summary: string;
    /**
     * Where this command may act.
     *
     * Declared now, before any remote command exists, because `hops` is meant
     * to drive the VPS over SSH later: a `local`-only command asked to run
     * against production must refuse, not quietly act on this machine.
     */
    readonly scope: CommandScope;
    /**
     * Executes the command.
     *
     * @param argv - Arguments after the command name.
     * @returns The exit code: 0 on success.
     */
    run(argv: readonly string[]): Promise<number>;
}

/**
 * Loads a command's implementation on demand.
 *
 * The imports are dynamic because the three commands pull in very different
 * weight — `stats` alone reaches for a dozen collectors — and paying for all of
 * them to print `--help` makes the menu feel slow for no reason.
 */
export interface CommandEntry {
    /** Name typed after `hops`. */
    readonly name: string;
    /** One line shown in `--help` and as the menu hint. */
    readonly summary: string;
    /** Resolves the command implementation. */
    load(): Promise<ClientCommand>;
}

/** Commands whose behavior is adapter-driven and reusable outside Hospeda. */
export const GENERIC_COMMANDS: ReadonlySet<string> = new Set([
    'artifact',
    'wt-clean',
    'handoff',
    'smoke-plan',
    'context',
    'issue-preflight',
    'recap',
    'close-issue',
    'start-issue',
    'verify',
    'ci',
    'merge',
    'promote',
    'back-merge',
    'run',
    'engram',
    'gentle-status',
    'gentle-sdd-status',
    'linear-backlog'
] as const);

export function commandKind(name: string): 'generic' | 'project' {
    return GENERIC_COMMANDS.has(name) ? 'generic' : 'project';
}

/** Every command the client CLI exposes, in menu order. */
export const COMMANDS: readonly CommandEntry[] = [
    {
        name: 'artifact',
        summary: 'Publica y lista artifacts locales versionados',
        load: async () => (await import('./commands/artifact/command.ts')).artifactCommand
    },
    {
        name: 'stats',
        summary: 'Estadísticas del repo: código, tests, deuda, git, PRs, Linear',
        load: async () => (await import('./commands/stats/command.ts')).statsCommand
    },
    {
        name: 'wt-clean',
        summary: 'Borrado interactivo de worktrees (servers + DB + worktree + branch)',
        load: async () => (await import('./commands/wt-clean/command.ts')).wtCleanCommand
    },
    {
        name: 'handoff',
        summary: 'Prepara un handoff read-only de la sesión actual',
        load: async () => (await import('./commands/handoff/command.ts')).handoffCommand
    },
    {
        name: 'smoke-plan',
        summary: 'Enumera gates de smoke requeridos por un issue (read-only)',
        load: async () => (await import('./commands/smoke-plan/command.ts')).smokePlanCommand
    },
    {
        name: 'context',
        summary: 'Entrega contexto compacto y verificable de un issue/worktree',
        load: async () => (await import('./commands/context/command.ts')).contextCommand
    },
    {
        name: 'issue-preflight',
        summary: 'Consulta Linear y recursos de un issue sin mutar nada',
        load: async () =>
            (await import('./commands/issue-preflight/command.ts')).issuePreflightCommand
    },
    {
        name: 'linear-backlog',
        summary: 'Prepara una issue de backlog y crea sólo con --yes',
        load: async () =>
            (await import('./commands/linear-backlog/command.ts')).linearBacklogCommand
    },
    {
        name: 'recap',
        summary: 'Resumen compacto read-only del worktree actual',
        load: async () => (await import('./commands/recap/command.ts')).recapCommand
    },
    {
        name: 'close-issue',
        summary: 'Preflight read-only para cerrar un issue (requiere --plan)',
        load: async () => (await import('./commands/close-issue/command.ts')).closeIssueCommand
    },
    {
        name: 'start-issue',
        summary: 'Crea el worktree de un issue de Linear y abre Claude u OpenCode',
        load: async () => (await import('./commands/start-issue/command.ts')).startIssueCommand
    },
    {
        name: 'db-start',
        summary: 'Levanta Postgres y Redis (compartidos por todos los worktrees)',
        load: async () => (await import('./commands/db/command.ts')).dbStartCommand
    },
    {
        name: 'db-stop',
        summary: 'Baja Postgres y Redis, avisando a qué worktrees corta',
        load: async () => (await import('./commands/db/command.ts')).dbStopCommand
    },
    {
        name: 'verify',
        summary: 'Corre lo que va a mirar CI, leyendo el workflow real',
        load: async () => (await import('./commands/verify/command.ts')).verifyCommand
    },
    {
        name: 'test',
        summary: 'Corre los tests de una categoría (billing, auth, venue…)',
        load: async () => (await import('./commands/test/command.ts')).testCommand
    },
    {
        name: 'db-migrate',
        summary: 'Pone la base al día: esquema, extras y data-migrations',
        load: async () => (await import('./commands/db/command.ts')).dbMigrateCommand
    },
    {
        name: 'db-seed',
        summary: 'Carga datos en la base del worktree',
        load: async () => (await import('./commands/db/command.ts')).dbSeedCommand
    },
    {
        name: 'db-studio',
        summary: 'Abre Drizzle Studio apuntado a la base del worktree',
        load: async () => (await import('./commands/db/command.ts')).dbStudioCommand
    },
    {
        name: 'db-fresh',
        summary: 'Rehace una base desde el template (sin tocar el volumen)',
        load: async () => (await import('./commands/db/command.ts')).dbFreshCommand
    },
    {
        name: 'db-update-template',
        summary: 'Reconstruye hospeda_template con lo último de staging',
        load: async () => (await import('./commands/db/command.ts')).dbUpdateTemplateCommand
    },
    {
        name: 'servers-up',
        summary: 'Levanta DB + servers del worktree (idempotente)',
        load: async () => (await import('./commands/servers/command.ts')).serversUpCommand
    },
    {
        name: 'servers-down',
        summary: 'Para los servers del worktree (DB y worktree quedan)',
        load: async () => (await import('./commands/servers/command.ts')).serversDownCommand
    },
    {
        name: 'ci',
        summary: '¿Está verde el PR de esta branch?',
        load: async () => (await import('./commands/ci/command.ts')).ciCommand
    },
    {
        name: 'merge',
        summary: '¿Se puede mergear el PR de esta branch? (dictamina, no mergea)',
        load: async () => (await import('./commands/merge/command.ts')).mergeCommand
    },
    {
        name: 'promote',
        summary: 'Plan read-only de promoción entre ramas',
        load: async () => (await import('./commands/branch-plan/command.ts')).promoteCommand
    },
    {
        name: 'dependabot-review',
        summary: 'Analiza PRs de Dependabot sin mutar GitHub',
        load: async () =>
            (await import('./commands/dependabot-review/command.ts')).dependabotReviewCommand
    },
    {
        name: 'back-merge',
        summary: 'Plan read-only de back-merge entre ramas',
        load: async () => (await import('./commands/branch-plan/command.ts')).backMergeCommand
    },
    {
        name: 'env',
        summary: 'Chequea las variables de entorno (los seis checks)',
        load: async () => (await import('./commands/env/command.ts')).envCommand
    },
    {
        name: 'run',
        summary: 'Corre cualquier script del repo, con búsqueda',
        load: async () => (await import('./commands/run/command.ts')).runCommand
    },
    {
        name: 'update',
        summary: 'Actualiza hops y el clon principal a lo último de staging',
        load: async () => (await import('./commands/update/command.ts')).updateCommand
    },
    {
        // Load-bearing for CI: `.github/workflows/whats-new-gate.yml` runs
        // `bin/hops-whats-new pending` and `audit` on every PR into `main`.
        // Dropping this entry (and its wrapper) silently broke that gate once.
        name: 'whats-new',
        summary:
            'Novedades: auditar la promoción, ver lo pendiente, retirar (audit | pending | drop)',
        load: async () => (await import('./commands/whats-new/command.ts')).whatsNewCommand
    },
    {
        name: 'help',
        summary: 'Centro de ayuda: exporta las guías de una audiencia a Markdown (export)',
        load: async () => (await import('./commands/help/command.ts')).helpCommand
    },
    {
        name: 'engram',
        summary: 'Acceso seguro y descubrible a la memoria Engram',
        load: async () => (await import('./commands/engram/command.ts')).engramCommand
    },
    {
        name: 'gentle-status',
        summary: 'Estado read-only de Gentle-AI, review y telemetría',
        load: async () => (await import('./commands/gentle-status/command.ts')).gentleStatusCommand
    },
    {
        name: 'gentle-sdd-status',
        summary: 'Estado read-only del SDD excepcional de Gentle-AI',
        load: async () =>
            (await import('./commands/gentle-sdd-status/command.ts')).gentleSddStatusCommand
    }
];

/**
 * Finds a command entry by name.
 *
 * @param input.name - The name typed by the user.
 * @returns The entry, or `undefined` when nothing matches.
 */
export function findCommand({ name }: { readonly name: string }): CommandEntry | undefined {
    return COMMANDS.find((command) => command.name === name);
}
