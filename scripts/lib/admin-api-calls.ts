/**
 * Reads the method and the route of every call the admin panel makes to the API (HOS-3966).
 *
 * It looks at the arguments of `fetchApi({ path, method })` and `adminFetch({ url, init })` in
 * the syntax tree of the panel. When an argument comes from a parameter (a wrapper of the
 * panel over `fetchApi`, a hook factory, a component that receives the endpoint) it goes to
 * the callers of that function and reads it there, one call for each caller.
 *
 * Every call found ends as at least one entry of `calls` or of `unresolved`. Nothing is
 * dropped in silence.
 */
import ts from 'typescript';
import {
    ADMIN_SRC,
    createCallFinder,
    createPanelProgram,
    type SourceText,
    type UsedMembers,
    useOf
} from './panel-program.js';
import { joinAssumptions, type Reading, WILDCARD } from './static-readings.js';
import { createStringReader } from './static-strings.js';
import { type Bindings, bindParameters, unwrap } from './static-ts.js';

/** One route of `apps/api/route-manifest.json`. */
export interface ApiRoute {
    readonly method: string;
    readonly path: string;
}

/** A call whose method and route are known. `${*}` is a segment only known at run time. */
export interface AdminApiCall {
    readonly file: string;
    readonly line: number;
    readonly method: string;
    readonly route: string;
}

/** A call that cannot be compared: `method` and `route` are as they read in the code. */
export interface UnresolvedAdminCall extends AdminApiCall {
    readonly problem: string;
}

/** What {@link readAdminApiCalls} found. */
export interface AdminApiCalls {
    /** How many places of the code call `fetchApi` or `adminFetch`. */
    readonly read: number;
    /** Calls of a hook factory or a wrapper that no screen reaches, so they are not made. */
    readonly unused: number;
    readonly calls: readonly AdminApiCall[];
    readonly unresolved: readonly UnresolvedAdminCall[];
}

/** Whether the API has a route: `ambiguous` when only a dynamic segment could tell. */
export type RouteMatch = 'registered' | 'ambiguous' | 'missing';

/** The two functions that send a request, and the file that defines each one. */
const SENDERS: Readonly<Record<string, string>> = {
    fetchApi: `${ADMIN_SRC}/lib/api/client.ts`,
    adminFetch: `${ADMIN_SRC}/lib/api/admin-fetch.ts`
};

/**
 * Looks for a method and a route in the ones the API registers.
 *
 * A dynamic segment only counts against a parameter (`:id`). Against a fixed segment
 * (`/users/${what}` and `/users/options`) nobody knows if they are the same.
 */
export function matchRoute({
    method,
    route,
    routes
}: ApiCallTarget & { readonly routes: readonly ApiRoute[] }): RouteMatch {
    const parts = route.split('/');
    let ambiguous = false;
    for (const registered of routes) {
        if (registered.method !== method) continue;
        const target = registered.path.split('/');
        const open = target.at(-1) === '*';
        if (open ? parts.length < target.length : parts.length !== target.length) continue;
        const fixed = open ? target.slice(0, -1) : target;
        if (
            !fixed.every(
                (part, i) => part.startsWith(':') || [part, WILDCARD].includes(parts[i] ?? '')
            )
        )
            continue;
        if (fixed.every((part, i) => part.startsWith(':') || part === parts[i]))
            return 'registered';
        ambiguous = true;
    }
    return ambiguous ? 'ambiguous' : 'missing';
}

interface ApiCallTarget {
    readonly method: string;
    readonly route: string;
}

/** Turns what `path` holds into a route, or says why it is not one. */
function toRoute(text: string | null): { readonly route: string } | { readonly problem: string } {
    if (text === null) return { problem: 'no path' };
    const path = (text.split('?')[0] as string).replace(/^\$\{\*\}(?=\/api\/)/, '');
    if (path.startsWith(WILDCARD) || path === '') return { problem: 'unknown path' };
    const route = path.startsWith('/') ? path : `/${path}`;
    const segments = route.split('/');
    if (segments.some((segment) => segment.includes(WILDCARD) && segment !== WILDCARD))
        return { problem: 'a piece glued to a segment of the path is unknown' };
    return { route: route.replace(/\/$/, '') || '/' };
}

/** What a call sends, in one of the ways the code can run. */
interface SentPair {
    readonly path: string | null;
    readonly method: string | null;
    readonly free: ReadonlySet<ts.ParameterDeclaration>;
}

/** A pair compared with the API; `method` and `route` are null when they are not known. */
interface Judged {
    readonly method: string | null;
    readonly route: string | null;
    readonly problem: string | null;
    readonly match: RouteMatch | null;
    readonly free: ReadonlySet<ts.ParameterDeclaration>;
}

function judge({
    pair,
    routes
}: {
    readonly pair: SentPair;
    readonly routes: readonly ApiRoute[];
}): Judged {
    const { free } = pair;
    const target = toRoute(pair.path);
    const route = 'route' in target ? target.route : null;
    const sent = (pair.method ?? 'GET').toUpperCase();
    const method = sent.includes(WILDCARD) ? null : sent;
    if ('problem' in target) return { method, route, free, match: null, problem: target.problem };
    if (method === null || route === null)
        return { method, route, free, match: null, problem: 'unknown method' };
    const match = matchRoute({ method, route, routes });
    const problem =
        match === 'ambiguous'
            ? 'a segment of the path is unknown and the API only has fixed ones there'
            : null;
    return { method, route, free, match, problem };
}

/**
 * Reads every call of the panel to the API.
 *
 * @param input - `files`: the sources of the panel; `routes`: what the API registers, used to
 *   tell when a caller has to be read to know the route.
 */
export function readAdminApiCalls({
    files,
    routes
}: {
    readonly files: readonly SourceText[];
    readonly routes: readonly ApiRoute[];
}): AdminApiCalls {
    const program = createPanelProgram({ files });
    const reader = createStringReader({ checker: program.getTypeChecker() });
    const finder = createCallFinder({ program, files, symbolOf: reader.symbolOf });
    let unused = 0;

    const calls = new Map<string, AdminApiCall>();
    const unresolved = new Map<string, UnresolvedAdminCall>();
    const placeOf = (node: ts.Node) => {
        const source = node.getSourceFile();
        return {
            file: source.fileName.slice(1),
            line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1
        };
    };
    const asRead = (node: ts.Node | null, absent: string) =>
        node ? node.getText().replace(/\s+/g, ' ') : absent;

    function readPair(argument: ts.Node, sender: string, bindings: Bindings) {
        const property = (path: readonly string[]): Reading[] =>
            path
                .reduce(
                    (origins, name) =>
                        origins.flatMap((origin) =>
                            reader
                                .propertyOf(origin, name, origin.node ?? argument, 0)
                                .flatMap((found) => {
                                    const joined = joinAssumptions(origin, found);
                                    return joined ? [{ ...found, ...joined }] : [];
                                })
                        ),
                    reader.follow(argument, bindings)
                )
                .flatMap((origin) => reader.readOrigin(origin));
        const paths = property([sender === 'fetchApi' ? 'path' : 'url']);
        const methods = property(sender === 'fetchApi' ? ['method'] : ['init', 'method']);
        return paths.flatMap((path) =>
            methods.flatMap((method) => {
                const joined = joinAssumptions(path, method);
                return joined ? [{ path: path.text, method: method.text, ...joined }] : [];
            })
        );
    }

    function written(argument: ts.Node, names: readonly string[]): ts.Node | null {
        const object = unwrap(argument);
        if (!ts.isObjectLiteralExpression(object)) return object;
        const found = object.properties.find(
            (item) => item.name && names.includes(item.name.getText())
        );
        if (!found) return object.properties.find(ts.isSpreadAssignment) ?? null;
        return ts.isPropertyAssignment(found) ? found.initializer : found;
    }

    /** Judges what a call sends, and goes to the callers while something is missing. */
    function readCall({
        send,
        sender,
        bindings,
        site,
        shownAt,
        carried,
        before,
        visited
    }: {
        readonly send: ts.CallExpression;
        readonly sender: string;
        readonly bindings: Bindings;
        /** The call being read: `send`, or the last caller followed. */
        readonly site: ts.Node;
        /** Where to report it: the last caller that told something new. */
        readonly shownAt: ts.Node;
        readonly carried: UsedMembers;
        readonly before: string | null;
        readonly visited: ReadonlySet<ts.Node>;
    }): void {
        const argument = send.arguments[0];
        const pairs = argument ? readPair(argument, sender, bindings) : [];
        if (!pairs.length && site !== send) {
            // With what this caller hands over, the code never gets to the call.
            unused += 1;
            return;
        }
        const texts = pairs.map(({ path, method }) => JSON.stringify([path, method]));
        const summary = [...new Set(texts)].sort().join();
        const place = summary === before ? shownAt : site;
        const results = pairs.map((pair) => judge({ pair, routes }));
        const settled = results.length > 0 && results.every(({ match }) => match === 'registered');
        const functions = new Set(
            settled
                ? []
                : results.flatMap(({ free }) => [...free].map((parameter) => parameter.parent))
        );
        for (const fn of functions) {
            const callers = finder.callersOf(fn);
            if (visited.has(fn) || !callers.calls.length) continue;
            const members = finder.membersReaching({ fn, inner: site, carried });
            for (const { node, args } of callers.calls) {
                const used = finder.usedMembers(node);
                if (
                    members !== 'all' &&
                    used !== 'all' &&
                    ![...members].some((name) => used.has(name))
                ) {
                    unused += 1;
                    continue;
                }
                readCall({
                    send,
                    sender,
                    bindings: bindParameters({ fn, args, bindings }),
                    site: node,
                    shownAt: place,
                    carried: members,
                    before: summary,
                    visited: new Set([...visited, fn])
                });
            }
            if (!callers.open) return;
            break;
        }
        report({ argument, results, node: place });
    }

    /** Keeps the results of a call, with the source text of what could not be read. */
    function report({
        argument,
        results,
        node
    }: {
        readonly argument: ts.Node | undefined;
        readonly results: readonly Judged[];
        readonly node: ts.Node;
    }): void {
        const methodText = asRead(argument ? written(argument, ['method', 'init']) : null, 'GET');
        const routeText = asRead(argument ? written(argument, ['path', 'url']) : null, '');
        const at = placeOf(node);
        const nothing = { method: null, route: null, problem: 'the argument could not be read' };
        for (const { method, route, problem } of results.length ? results : [nothing]) {
            const call = { ...at, method: method ?? methodText, route: route ?? routeText };
            const key = `${at.file}:${node.pos}:${call.method}:${call.route}`;
            if (problem) unresolved.set(key, { ...call, problem });
            else calls.set(key, call);
        }
    }

    let read = 0;
    for (const [sender, home] of Object.entries(SENDERS)) {
        const homeSymbol = (node: ts.Identifier) => {
            const declared = reader.symbolOf(node)?.valueDeclaration;
            return declared?.getSourceFile().fileName === `/${home}`;
        };
        // By name as well: a call must not escape because its import could not be followed.
        const same = (use: ts.Identifier) => use.text === sender || homeSymbol(use);
        for (const node of finder.usesOf({ name: sender, same })) {
            const { file } = placeOf(node);
            if (Object.values(SENDERS).includes(file)) continue;
            const use = useOf(node);
            if (use === 'mention') continue;
            read += 1;
            if (use === 'value' || !ts.isCallExpression(use.node))
                unresolved.set(`${file}:${node.pos}`, {
                    ...placeOf(node),
                    method: sender,
                    route: asRead(node.parent, ''),
                    problem: `${sender} is handed over as a value`
                });
            else
                readCall({
                    send: use.node,
                    sender,
                    bindings: new Map(),
                    site: use.node,
                    shownAt: use.node,
                    carried: 'all',
                    before: null,
                    visited: new Set()
                });
        }
    }
    const inOrder = <T extends AdminApiCall>(items: Iterable<T>): T[] =>
        [...items].sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
    return {
        read,
        unused,
        calls: inOrder(calls.values()),
        unresolved: inOrder(unresolved.values())
    };
}
