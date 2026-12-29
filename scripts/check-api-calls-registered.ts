/**
 * HOS-1638 B13a.10, AC:B13a:24, and HOS-3966, AC-F1-10.1: compare the API calls of the web and
 * the admin panel with the registered Hono routes. The committed manifest lets CI run without
 * API environment or a database; its API test checks drift against initApp().
 *
 * Two readings:
 *
 * 1. By text, over web and admin: every literal `/api/...` path has to be a registered route.
 *    It does not know the method, and a path with no literal `/api/` is not seen.
 * 2. By syntax tree, over admin: every `fetchApi` and `adminFetch` call has to match a method
 *    AND a route (`scripts/lib/admin-api-calls.ts` follows constants, ternaries, wrappers and
 *    hook factories). A call whose method or route cannot be told has to be in
 *    `scripts/guards/admin-api-calls-unresolved.json` with its reason. An entry covers one
 *    call, and an entry without its call fails too.
 *
 * What it does NOT see: the method of the web calls (they do not use `fetchApi`), the Better
 * Auth client, a client named by a string (`api['fetchApi']`), the filters, the body and the
 * answer of a call. It takes a segment only known at run time as a value for a route parameter.
 * It counts, without comparing them, the calls of a hook factory that no screen takes (`unused`
 * in the output).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
    type AdminApiCall,
    type AdminApiCalls,
    matchRoute,
    readAdminApiCalls,
    type UnresolvedAdminCall
} from './lib/admin-api-calls.js';

export interface ApiCall {
    readonly file: string;
    readonly line: number;
    readonly route: string;
}
export interface RegisteredRoute {
    readonly method: string;
    readonly path: string;
}
export interface KnownCall {
    readonly file: string;
    /** Only compared in the calls read by syntax tree; null when the path is not a call. */
    readonly method: string | null;
    readonly route: string;
    readonly owner: string;
    readonly reason: string;
}

/** One call whose method or route cannot be told, written by hand with the reason. */
export interface UnresolvedEntry {
    readonly file: string;
    readonly method: string;
    readonly route: string;
    readonly reason: string;
}

/** Path of the list of calls that cannot be compared, relative to the repository root. */
export const UNRESOLVED_PATH = 'scripts/guards/admin-api-calls-unresolved.json';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)), '..');
const WILDCARD = '${*}';
export const KNOWN_UNREGISTERED_CALLS: readonly KnownCall[] = [
    {
        file: 'apps/admin/src/lib/revalidation-http-adapter/index.ts',
        method: null,
        route: '/api/v1/admin/revalidation',
        owner: 'unknown',
        reason: 'Existing client path has no registered API route; outside this cleanup.'
    },
    {
        file: 'apps/web/src/lib/api/endpoints-protected.ts',
        method: 'POST',
        route: '/api/v1/protected/users/me/change-password',
        owner: 'unknown',
        reason: 'Existing client path has no registered API route; outside this cleanup.'
    },
    {
        file: 'apps/web/src/lib/api/endpoints-protected.ts',
        method: 'PATCH',
        route: '/api/v1/protected/reviews/${*}',
        owner: 'unknown',
        reason: 'Existing client path has no registered API route; outside this cleanup.'
    },
    {
        file: 'apps/web/src/lib/api/endpoints-protected.ts',
        method: 'GET',
        route: '/api/v1/public/exchange-rates/config',
        owner: 'unknown',
        reason: 'Existing client path has no registered API route; outside this cleanup.'
    },
    {
        file: 'apps/web/src/lib/api/endpoints-protected.ts',
        method: 'GET',
        route: '/api/v1/public/tags/by-slug/${*}',
        owner: 'unknown',
        reason: 'Existing client path has no registered API route; outside this cleanup.'
    },
    {
        file: 'apps/web/src/lib/api/endpoints.ts',
        method: 'GET',
        route: '/api/v1/public/tags/by-slug/${*}',
        owner: 'unknown',
        reason: 'Existing client path has no registered API route; outside this cleanup.'
    }
];

export function loadRegisteredRoutes(root = ROOT): readonly RegisteredRoute[] {
    return (
        JSON.parse(readFileSync(join(root, 'apps/api/route-manifest.json'), 'utf8')) as {
            routes: RegisteredRoute[];
        }
    ).routes;
}

/** Mask comments, retaining newlines and character positions. */
function codeWithoutComments(source: string): string {
    let result = '';
    let block = false;
    for (let i = 0; i < source.length; i++) {
        const char = source[i];
        const next = source[i + 1];
        if (!block && char === '/' && next === '*') {
            block = true;
            result += '  ';
            i++;
            continue;
        }
        if (block && char === '*' && next === '/') {
            block = false;
            result += '  ';
            i++;
            continue;
        }
        if (!block && char === '/' && next === '/') {
            while (i < source.length && source[i] !== '\n') {
                result += ' ';
                i++;
            }
            if (i < source.length) result += '\n';
            continue;
        }
        result += block && char !== '\n' ? ' ' : char;
    }
    return result;
}

export function extractApiCalls({
    file,
    source
}: {
    readonly file: string;
    readonly source: string;
}): readonly ApiCall[] {
    const code = codeWithoutComments(source);
    const constants = new Map<string, string>();
    for (const match of code.matchAll(/\bconst\s+(\w+)\s*=\s*(['"`])(\/api\/[^'"`\s]+)\2/g))
        constants.set(match[1] as string, match[3] as string);
    const calls: ApiCall[] = [];
    const literal = /(['"`])((?:\\.|(?!\1)[^'"`])*)\1/g;
    for (const match of code.matchAll(literal)) {
        let value = match[2] as string;
        const lineStart = code.lastIndexOf('\n', match.index) + 1;
        const before = code.slice(lineStart, match.index);
        if (/^\s*(?:import|export\s+(?:type\s+)?\{?|from\b)/.test(before)) continue;
        value = value.replace(
            /\$\{([^}]+)\}/g,
            (_full, name: string) => constants.get(name) ?? WILDCARD
        );
        const start = value.search(/\/api\/(?:v1\/|auth\/)/);
        if (start < 0) continue;
        let route = value.slice(start).split('?')[0] as string;
        route = route.replace(/(?<!\/)\$\{[^/]*$/, '');
        route = route.replace(/\$\{[^}]+\}/g, WILDCARD).replace(/\/$/, '') || '/';
        if (
            !/^\/api\/(?:v1\/|auth\/)/.test(route) ||
            /^\/api\/v1\/(?:public|protected|admin)$/.test(route)
        )
            continue;
        calls.push({ file, line: code.slice(0, match.index).split('\n').length, route });
    }
    return calls;
}

export function isRegistered({
    route,
    routes
}: {
    readonly route: string;
    readonly routes: readonly RegisteredRoute[];
}): boolean {
    const path = route.split('?')[0] as string;
    const parts = path.split('/');
    return routes.some(({ path: registered }) => {
        const target = registered.split('/');
        if (target.at(-1) === '*')
            return (
                parts.length >= target.length - 1 &&
                target.slice(0, -1).every((part, index) => part === parts[index])
            );
        return (
            parts.length === target.length &&
            target.every(
                (part, index) =>
                    part === parts[index] || part.startsWith(':') || parts[index] === WILDCARD
            )
        );
    });
}

function matchesKnown(call: ApiCall, known: KnownCall): boolean {
    if (call.file !== known.file) return false;
    if (known.route.endsWith('/*')) return call.route.startsWith(known.route.slice(0, -1));
    return call.route === known.route;
}

export function findViolations({
    calls,
    routes,
    known = KNOWN_UNREGISTERED_CALLS
}: {
    readonly calls: readonly ApiCall[];
    readonly routes: readonly RegisteredRoute[];
    readonly known?: readonly KnownCall[];
}): readonly ApiCall[] {
    return calls.filter(
        (call) =>
            !isRegistered({ route: call.route, routes }) &&
            !known.some((entry) => matchesKnown(call, entry))
    );
}
export function findStaleExceptions({
    calls,
    known = KNOWN_UNREGISTERED_CALLS
}: {
    readonly calls: readonly ApiCall[];
    readonly known?: readonly KnownCall[];
}): readonly KnownCall[] {
    return known.filter((entry) => !calls.some((call) => matchesKnown(call, entry)));
}

/** Admin calls whose method and route the API does not have. */
export function findMethodViolations({
    calls,
    routes,
    known = KNOWN_UNREGISTERED_CALLS
}: {
    readonly calls: readonly AdminApiCall[];
    readonly routes: readonly RegisteredRoute[];
    readonly known?: readonly KnownCall[];
}): readonly AdminApiCall[] {
    return calls.filter(
        (call) =>
            matchRoute({ method: call.method, route: call.route, routes }) !== 'registered' &&
            !known.some((entry) => entry.method === call.method && matchesKnown(call, entry))
    );
}

/** Pairs each entry of the list with one call, and returns what is left on both sides. */
export function compareUnresolved({
    unresolved,
    entries
}: {
    readonly unresolved: readonly UnresolvedAdminCall[];
    readonly entries: readonly UnresolvedEntry[];
}): {
    readonly unlisted: readonly UnresolvedAdminCall[];
    readonly stale: readonly UnresolvedEntry[];
} {
    const stale = [...entries];
    const unlisted = unresolved.filter((call) => {
        const index = stale.findIndex(
            (entry) =>
                entry.file === call.file &&
                entry.method === call.method &&
                entry.route === call.route
        );
        if (index >= 0) stale.splice(index, 1);
        return index < 0;
    });
    return { unlisted, stale };
}

/** Reads the list of admin calls that cannot be compared. */
export function loadUnresolvedEntries(root = ROOT): readonly UnresolvedEntry[] {
    return (
        JSON.parse(readFileSync(join(root, UNRESOLVED_PATH), 'utf8')) as {
            calls: UnresolvedEntry[];
        }
    ).calls;
}

/** What the admin half of the check has to say, one line for each problem. */
export function reviewAdminCalls({
    admin,
    routes,
    entries
}: {
    readonly admin: AdminApiCalls;
    readonly routes: readonly RegisteredRoute[];
    readonly entries: readonly UnresolvedEntry[];
}): readonly string[] {
    const { unlisted, stale } = compareUnresolved({ unresolved: admin.unresolved, entries });
    const lines = findMethodViolations({ calls: admin.calls, routes }).map(
        ({ file, line, method, route }) =>
            `${file}:${line} — ${method} ${route} — the API has no route with that method and path`
    );
    lines.push(
        ...unlisted.map(
            ({ file, line, method, route, problem }) =>
                `${file}:${line} — ${method} ${route} — cannot be compared: ${problem}. Write the method and the path so they can be read, or add the call to ${UNRESOLVED_PATH} with its reason.`
        ),
        ...stale.map(
            ({ file, method, route }) =>
                `stale entry in ${UNRESOLVED_PATH}: ${file} — ${method} ${route}`
        ),
        ...entries
            .filter(({ reason }) => !reason?.trim())
            .map(
                ({ file, method, route }) => `entry without a reason: ${file} — ${method} ${route}`
            )
    );
    if (admin.read === 0) lines.push('No admin call was read.');
    return lines;
}

export function scanRepository(root = ROOT): {
    readonly files: readonly string[];
    readonly calls: readonly ApiCall[];
    readonly admin: AdminApiCalls;
} {
    const files = execFileSync('git', ['ls-files', '-z', 'apps/web/src', 'apps/admin/src'], {
        cwd: root,
        encoding: 'utf8'
    })
        .split('\0')
        .filter(
            (file) =>
                /\.(?:ts|tsx|astro)$/.test(file) &&
                !/(?:\.test\.|\/__tests__\/)/.test(file) &&
                existsSync(join(root, file))
        );
    const sources = files.map((file) => ({ file, source: readFileSync(join(root, file), 'utf8') }));
    const calls = sources.flatMap(extractApiCalls);
    const admin = readAdminApiCalls({
        files: sources.filter(({ file }) => file.startsWith('apps/admin/src/')),
        routes: loadRegisteredRoutes(root)
    });
    return { files, calls, admin };
}

export function run(root = ROOT): { readonly exitCode: number; readonly output: string } {
    const { files, calls, admin } = scanRepository(root);
    const routes = loadRegisteredRoutes(root);
    const violations = findViolations({ calls, routes });
    const stale = findStaleExceptions({ calls });
    const lines = violations.map(({ file, line, route }) => `${file}:${line} — ${route}`);
    lines.push(...stale.map(({ file, route }) => `stale exception: ${file} — ${route}`));
    const adminLines = reviewAdminCalls({ admin, routes, entries: loadUnresolvedEntries(root) });
    lines.push(...adminLines);
    lines.push(`Scanned ${files.length} files and ${calls.length} API calls.`);
    lines.push(
        `Read ${admin.read} admin calls with their method: ${admin.calls.length} compared, ${admin.unresolved.length} that cannot be compared, ${admin.unused} unused.`
    );
    if (!files.length || !calls.length) lines.push('Scan is empty.');
    return {
        exitCode:
            violations.length || stale.length || adminLines.length || !files.length || !calls.length
                ? 1
                : 0,
        output: lines.join('\n')
    };
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const result = run();
    (result.exitCode ? console.error : console.log)(result.output);
    process.exit(result.exitCode);
}
