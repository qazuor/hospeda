/**
 * Compares statically visible admin query keys with the published route contracts.
 * Does not execute screens or validate filter values, request bodies, response schemas,
 * or arbitrary query builders imported from another file. Unreadable query text is debt.
 *
 * A query that is only `?${params}` is not debt when `params` is a builder of the same function
 * whose keys are all in view: each key is compared on its own.
 *
 * What it does NOT see: a filter hidden behind a query annotated as dynamic (`${*}`), and
 * whether the page, pageSize, sort and search keys are accepted by that route.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import {
    loadRegisteredRoutes,
    loadUnresolvedEntries,
    type UnresolvedEntry
} from './check-api-calls-registered.js';
import {
    type AdminApiCall,
    type ApiRoute,
    matchRoute,
    readAdminApiCalls
} from './lib/admin-api-calls.js';
import { readShippedSources, type SourceText } from './lib/panel-program.js';
import { WILDCARD as DYNAMIC } from './lib/static-readings.js';
import { unwrap } from './lib/static-ts.js';

interface QueryContract extends ApiRoute {
    readonly documented: boolean;
    readonly query: readonly string[];
}

interface QueryUse extends AdminApiCall {
    readonly query: string;
    readonly problem?: string;
}

const BASE_KEYS = new Set(['page', 'pageSize', 'sort', 'search']);
const literal = (node: ts.Node) => (ts.isStringLiteralLike(node) ? node.text : undefined);
/** The keys a filter puts in the request; the `paramKey` of a range is only its label. */
const RANGE_KEYS = ['paramKeyMin', 'paramKeyMax', 'paramKeyFrom', 'paramKeyTo'];
const UNLINKED = 'query builder is not linked to a call';
const nameOf = (node: ts.PropertyName) => (ts.isIdentifier(node) ? node.text : literal(node));

function property(object: ts.ObjectLiteralExpression, name: string) {
    const field = object.properties.find((item) => item.name && nameOf(item.name) === name);
    return field && ts.isPropertyAssignment(field) ? unwrap(field.initializer) : undefined;
}

/** The function a node belongs to, or the whole file. */
function scopeOf(node: ts.Node): ts.Node {
    let scope = node.parent;
    while (scope.parent && !ts.isFunctionLike(scope)) scope = scope.parent;
    return scope;
}

const BUILDER_MEMBERS = new Set(['set', 'append', 'delete', 'get', 'has', 'size', 'toString']);

/** Whether every use of a builder is a direct call or its text, so no key can be added elsewhere. */
function isReadWhole(name: string, scope: ts.Node): boolean {
    let whole = true;
    function visit(node: ts.Node) {
        if (ts.isIdentifier(node) && node.text === name) {
            const { parent } = node;
            const isMember =
                ts.isPropertyAccessExpression(parent) &&
                (parent.name === node || BUILDER_MEMBERS.has(parent.name.text));
            const isDeclared = ts.isVariableDeclaration(parent) && parent.name === node;
            const isKey = ts.isPropertyAssignment(parent) && parent.name === node;
            whole &&= isMember || isDeclared || isKey || ts.isTemplateSpan(parent);
        }
        ts.forEachChild(node, visit);
    }
    visit(scope);
    return whole;
}

function readText(call: AdminApiCall): QueryUse[] {
    const text = call.requestText?.slice(
        call.requestText.indexOf('?') + 1 || call.requestText.length
    );
    if (!text) return [];
    return (
        text
            .split('#')[0]
            ?.split('&')
            .filter(Boolean)
            .map((part) => {
                const raw = part.split('=')[0] ?? '';
                const query = new URLSearchParams(`${raw}=`).keys().next().value ?? raw;
                return {
                    ...call,
                    query,
                    ...(raw.includes(DYNAMIC) ? { problem: 'query key is dynamic' } : {})
                };
            }) ?? []
    );
}

function readFileQueries({ file, source }: SourceText, calls: readonly AdminApiCall[]): QueryUse[] {
    if (!source.includes('URLSearchParams') && !source.includes('filterBarConfig'))
        return calls.flatMap(readText);
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const uses: QueryUse[] = [];
    const builders: Array<{
        readonly name: string;
        readonly value: ts.NewExpression;
        readonly scope: ts.Node;
    }> = [];
    const setters: ts.CallExpression[] = [];
    function position(node: ts.Node) {
        return tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1;
    }
    function walk(node: ts.Node) {
        if (ts.isObjectLiteralExpression(node)) {
            const endpoint = property(node, 'apiEndpoint');
            const config = property(node, 'filterBarConfig');
            if (endpoint && config) {
                const route = literal(endpoint);
                function filters(item: ts.Node) {
                    if (ts.isObjectLiteralExpression(item)) {
                        const range = RANGE_KEYS.flatMap((name) => property(item, name) ?? []);
                        const plain = property(item, 'paramKey');
                        for (const key of range.length ? range : plain ? [plain] : [])
                            uses.push({
                                file,
                                line: position(key),
                                method: 'GET',
                                route: route ?? endpoint?.getText() ?? '',
                                query: literal(key) ?? key.getText(),
                                problem:
                                    !route || literal(key) === undefined
                                        ? 'filter config is dynamic'
                                        : undefined
                            });
                    }
                    ts.forEachChild(item, filters);
                }
                filters(config);
            }
        }
        if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
            const value = unwrap(node.initializer);
            if (ts.isNewExpression(value) && value.expression.getText() === 'URLSearchParams')
                builders.push({ name: node.name.text, value, scope: scopeOf(node) });
        }
        if (
            ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            ['set', 'append'].includes(node.expression.name.text)
        )
            setters.push(node);
        ts.forEachChild(node, walk);
    }
    walk(tree);
    // A builder belongs to the calls of its own function that interpolate a query suffix. With
    // several, the ones that name it win. A lone builder may also feed the only target of the
    // file from a helper. Any other builder is reported as not linked, never dropped.
    const lines = source.split('\n');
    const targets = calls.filter((call) => call.requestText?.includes(`?${DYNAMIC}`));
    const targetKeys = new Set(targets.map(({ method, route }) => `${method} ${route}`));
    const read = new Set<AdminApiCall>();
    for (const { name, value: builder, scope } of builders) {
        const end = tree.getLineAndCharacterOfPosition(scope.getEnd()).line + 1;
        const local = targets.filter(({ line }) => line >= position(scope) && line <= end);
        const near = (line: number) => lines.slice(Math.max(0, line - 2), line + 4);
        const explicit = local.filter(({ line }) =>
            near(line).some((text) => text.includes(`\${${name}`))
        );
        if (isReadWhole(name, scope))
            for (const call of explicit) {
                // Another query interpolated next to this one could be the one of the call.
                const texts =
                    near(call.line)
                        .join('\n')
                        .match(/\?\$\{[^}]*\}/g) ?? [];
                const isOnly = texts.every((text) =>
                    [`?\${${name}}`, `?\${${name}.toString()}`].includes(text)
                );
                if (isOnly && texts.length > 0 && call.requestText?.endsWith(`?${DYNAMIC}`))
                    read.add(call);
            }
        const linked = explicit.length
            ? explicit
            : local.length
              ? local
              : targetKeys.size === 1 && builders.length === 1
                ? targets
                : [];
        const candidates: readonly AdminApiCall[] = linked.length
            ? linked
            : [{ file, line: position(builder), method: 'GET', route: name }];
        function add(node: ts.Node, query: string | undefined) {
            if (!linked.length && query !== undefined && BASE_KEYS.has(query)) return;
            for (const call of candidates)
                uses.push({
                    ...call,
                    line: position(node),
                    query: query ?? node.getText(),
                    problem: linked.length
                        ? query === undefined
                            ? 'query key is dynamic'
                            : undefined
                        : UNLINKED
                });
        }
        const initial = builder.arguments?.[0];
        if (initial && ts.isObjectLiteralExpression(unwrap(initial))) {
            const object = unwrap(initial) as ts.ObjectLiteralExpression;
            for (const entry of object.properties) {
                add(entry, entry.name ? nameOf(entry.name) : undefined);
            }
        } else if (initial) {
            const text = literal(initial);
            if (text === undefined) add(initial, undefined);
            else for (const key of new URLSearchParams(text).keys()) add(initial, key);
        }
        for (const setter of setters) {
            if (
                !ts.isPropertyAccessExpression(setter.expression) ||
                setter.expression.expression.getText() !== name ||
                setter.pos < scope.pos ||
                setter.end > scope.end
            )
                continue;
            const key = setter.arguments[0];
            if (key) add(key, literal(key));
        }
    }
    return [...calls.filter((call) => !read.has(call)).flatMap(readText), ...uses];
}

/** Checks query keys and returns a debt inventory with stable, line-independent identities. */
export function reviewAdminQueries({
    files,
    routes,
    contracts,
    entries
}: {
    readonly files: readonly SourceText[];
    readonly routes: readonly ApiRoute[];
    readonly contracts: readonly QueryContract[];
    readonly entries: readonly UnresolvedEntry[];
}) {
    const { calls, unresolved } = readAdminApiCalls({ files, routes, includeQuery: true });
    const byFile = new Map<string, AdminApiCall[]>();
    for (const call of calls) {
        const group = byFile.get(call.file) ?? [];
        group.push(call);
        byFile.set(call.file, group);
    }
    const uses = [
        ...files.flatMap((file) => readFileQueries(file, byFile.get(file.file) ?? [])),
        ...unresolved
            .filter(({ route }) => route.includes('?'))
            .map((call) => ({ ...call, query: DYNAMIC }))
    ];
    const debt = new Map<string, UnresolvedEntry>();
    const errors = new Set<string>();
    const identity = ({ file, method, route, query }: UnresolvedEntry) =>
        JSON.stringify([file, method, route, query]);
    const annotated = new Set(entries.filter(({ kind }) => kind === 'query').map(identity));
    for (const use of uses) {
        const { file, line, route, method, query } = use;
        const matching = contracts.filter(
            (contract) => matchRoute({ method, route, routes: [contract] }) === 'registered'
        );
        matching.sort((a, b) => a.path.split(':').length - b.path.split(':').length);
        const contract = matching[0];
        const reason =
            use.problem ??
            (contract?.documented
                ? !BASE_KEYS.has(query) && !contract.query.includes(query)
                    ? 'filter is not in the route contract'
                    : undefined
                : 'route has no documented query contract');
        if (!reason) continue;
        const entry: UnresolvedEntry = { kind: 'query', file, method, route, query, reason };
        const key = identity(entry);
        debt.set(key, entry);
        if (!annotated.has(key))
            errors.add(`${file}:${line} ${method} ${route}: ${query} — ${reason}`);
    }
    for (const entry of entries.filter(({ kind }) => kind === 'query')) {
        if (!debt.has(identity(entry)))
            errors.add(
                `stale query exception: ${entry.file} ${entry.method} ${entry.route}: ${entry.query}`
            );
    }
    return {
        errors: [...errors].sort(),
        debt: [...debt.values()].sort((a, b) => identity(a).localeCompare(identity(b)))
    };
}

/** Checks the shipped panel using the current compact route contracts. */
export function runAdminQueryCheck(root = resolve(import.meta.dirname, '..')) {
    const files = readShippedSources({ root, trees: ['apps/admin/src'] });
    if (!files.length) throw new Error('Admin query scan found no source files');
    const { routes: contracts } = JSON.parse(
        readFileSync(join(root, 'apps/api/route-contracts.json'), 'utf8')
    ) as { routes: QueryContract[] };
    if (!contracts.length) throw new Error('Admin query scan found no route contracts');
    return reviewAdminQueries({
        files,
        routes: loadRegisteredRoutes(root),
        contracts,
        entries: loadUnresolvedEntries(root)
    });
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
    const { errors, debt } = runAdminQueryCheck();
    for (const error of errors) console.error(error);
    console.log(
        `Admin query contracts: ${errors.length} issue(s), ${debt.length} known query case(s).`
    );
    process.exitCode = errors.length ? 1 : 0;
}
