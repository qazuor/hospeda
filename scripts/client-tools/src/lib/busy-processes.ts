import { readdirSync, readFileSync, readlinkSync } from 'node:fs';
import { basename, join, sep } from 'node:path';

/** A process that is reading or building the code of a checkout. */
export interface RepoWork {
    /** Process id. */
    readonly pid: number;
    /** Name of the tool that gave it away, e.g. `vitest`. */
    readonly tool: string;
}

/** Tools that break, or lie, when the code changes underneath them. */
const REPO_TOOLS: ReadonlySet<string> = new Set([
    'astro',
    'biome',
    'drizzle-kit',
    'expo',
    'playwright',
    'pnpm',
    'tsc',
    'tsup',
    'tsx',
    'turbo',
    'vite',
    'vitest'
]);

/** Packages whose entry point is not named after the tool (`bin.cjs`, `cli.js`). */
const PACKAGE_TOOLS: Readonly<Record<string, string>> = {
    '@playwright/test': 'playwright',
    'drizzle-kit': 'drizzle-kit',
    tsx: 'tsx'
};

/** Background services of those tools, which idle as long as an editor is open. */
const IDLE_SERVICES: readonly string[] = ['daemon', 'lsp-proxy', '__run_server'];

/** Interpreters whose own name says nothing: the script they run does. */
const INTERPRETERS: ReadonlySet<string> = new Set(['bash', 'bun', 'corepack', 'node', 'sh']);

/** `npm` and `bun` subcommands that touch the checkout (`npm exec` serves MCPs). */
const WORK_SUBCOMMANDS: ReadonlySet<string> = new Set(['ci', 'install', 'run', 'test']);

/** Worktree and template scripts, which read the checkout for minutes. */
const REPO_SCRIPT = /^(wt-[\w-]+|template)\.sh$/;

/**
 * Names the repo tool a command line is running, if any.
 *
 * Deliberately a closed list. An agent session keeps dozens of idle MCP servers
 * with the checkout as their working directory; counting any process that merely
 * stands there would leave the checkout busy forever.
 *
 * @param input.argv - Arguments as `/proc/<pid>/cmdline` reports them.
 * @returns The tool name, or `null` when the process is not repo work.
 */
export function repoToolOf({ argv }: { readonly argv: readonly string[] }): string | null {
    // Processes that rename themselves (`node (vitest 1)`, `npm run dev`)
    // report the whole title as a single argument.
    const first = argv[0] ?? '';
    const tokens = argv.length === 1 && first.includes(' ') ? first.split(' ') : argv;
    const program = basename(tokens[0] ?? '');
    const args = tokens.slice(1).filter((token) => token !== '' && !token.startsWith('-'));

    if (args.some((arg) => IDLE_SERVICES.includes(arg))) return null;
    if (REPO_TOOLS.has(program)) return program;
    if ((program === 'npm' || program === 'bun') && WORK_SUBCOMMANDS.has(args[0] ?? '')) {
        return `${program} ${args[0]}`;
    }
    if (!INTERPRETERS.has(program)) return null;

    for (const arg of args.slice(0, 4)) {
        // Whitespace means an inline script (`bash -c '…'`), not a path. What
        // it launches shows up as its own process.
        if (/\s/.test(arg)) continue;
        const name = basename(arg).replace(/^\(/, '');
        if (REPO_SCRIPT.test(name)) return name;
        const tool = name.replace(/\.[cm]?js$/, '');
        if (REPO_TOOLS.has(tool)) return tool;
        const packageName = /.*\/node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(arg)?.[1] ?? '';
        const packageTool = PACKAGE_TOOLS[packageName];
        if (packageTool !== undefined) return packageTool;
    }
    return null;
}

/** Whether `path` is `root` or lives below it. */
function isInside({ path, root }: { readonly path: string; readonly root: string }): boolean {
    return path === root || path.startsWith(root + sep);
}

/**
 * Lists the tests, builds, servers and installs running from a checkout.
 *
 * @param input.root        - The checkout.
 * @param input.nestedRoots - Worktrees living inside it, whose work is not its own.
 * @param input.procRoot    - Process filesystem, overridable for tests.
 * @returns The work found, or `null` when processes cannot be listed at all.
 */
export function findRepoWork({
    root,
    nestedRoots = [],
    procRoot = '/proc'
}: {
    readonly root: string;
    readonly nestedRoots?: readonly string[];
    readonly procRoot?: string;
}): readonly RepoWork[] | null {
    let entries: readonly string[];
    try {
        entries = readdirSync(procRoot).filter((name) => /^\d+$/.test(name));
    } catch {
        return null;
    }

    const found: RepoWork[] = [];
    for (const entry of entries) {
        try {
            const cwd = readlinkSync(join(procRoot, entry, 'cwd'));
            if (!isInside({ path: cwd, root })) continue;
            if (nestedRoots.some((nested) => isInside({ path: cwd, root: nested }))) continue;
            const argv = readFileSync(join(procRoot, entry, 'cmdline'), 'utf8')
                .replace(/\0+$/, '')
                .split('\0');
            const tool = repoToolOf({ argv });
            if (tool !== null) found.push({ pid: Number(entry), tool });
        } catch {
            // Gone since the listing, or owned by another user.
        }
    }
    return found;
}
