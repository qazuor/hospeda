/**
 * @file check-admin-paths.ts
 * @description GUARD (F6.1b / HOS-4177, AC-F6-2.2 and AC-F6-2.4): everything that links to
 * an admin panel screen names an address the panel actually serves, and nothing names an
 * address the panel retired.
 *
 * ## The three rules
 *
 * 1. Every address a map or the menu declares resolves to a route file: each `path` of
 *    `ADMIN_PANEL_PATHS` (`@repo/config`), each `route`, `defaultRoute`, `href` and
 *    `hrefTemplate` of `apps/admin/src/config/ia` (literals and `ADMIN_ROUTES.x.y`
 *    references) and each `basePath` of a list in `apps/admin/src`. A literal segment
 *    only matches a literal route segment; a slot (`:param`, `$id`, `{id}`) only matches
 *    a route parameter — so a literal address whose own route file is gone can no longer
 *    hide behind a `$param` route.
 * 2. No string in `apps/admin/src` or `apps/admin/test` starts with a prefix of
 *    {@link RETIRED_PREFIXES}, comparing full segments (`/sponsor` is not `/sponsors`).
 *    A trailing `?query` or `#fragment` is split off before comparing. The list starts
 *    empty and grows with each screen move: when a move retires a prefix, add it here in
 *    the same PR.
 * 3. In `apps/api/src` and `packages/notifications/src`, everything that joins a panel
 *    address (`adminPanelHref(`, `buildAdminPanelUrl(`, an `adminUrl:` binding) takes its
 *    path from `ADMIN_PANEL_PATHS`. So does every hand-built join around an admin-URL
 *    base: a template literal (`` `${adminUrl}/billing/ghost` ``), a sum
 *    (`adminUrl + '/billing/ghost'`), a `const adminUrl = ...` assignment and a JSX
 *    `adminUrl={...}` attribute. A hand-written address fails whether or not the route
 *    exists: addresses must come from the map, so a move updates them in one place.
 *
 * Routes are recognized by their `createFileRoute(` call, and their address is built from
 * the file name: `index` contributes nothing, `$param` is a wildcard, a trailing `_` marks
 * a sibling route and `.lazy` is the same address; names starting with `-` and pathless
 * layouts (leading `_`) are skipped. The generated route tree is NOT read: it is not
 * versioned. A `.test.tsx` file inside the routes tree is a test, never a route.
 * `/api/v1/...` HTTP paths of `apps/api` are legitimate API routes: that is why rule 3
 * governs there instead of rule 2.
 *
 * ## What it does not see
 *
 * - Strings assembled in parts that never appear whole: `['/billing', id].join('/')`,
 *   `'/billing/' + id`, or a template literal whose path comes from two variables. Only
 *   whole literals, the non-expression chunks of template literals, and the quoted
 *   `/...` chunk that directly follows an admin-URL base are compared.
 * - A join whose base does not name the admin URL: `` `${base}/billing/ghost` `` with a
 *   `base` whose identifier never mentions `adminUrl`/`ADMIN_URL` is not recognized as
 *   a panel join, and neither is a sum chained through a method call
 *   (`adminUrl.replace(...) + '/x'`).
 * - A `screen` or `path` passed through a variable: not hand-written, not resolvable, so
 *   not judged. TypeScript narrows `screen` to a real key of `ADMIN_PANEL_PATHS`.
 * - Comments and JSDoc examples: stripped before scanning.
 * - `apps/web`, `apps/e2e`, docs and guides: F6.1g extends the scan to them.
 * - `ADMIN_ROUTES` values used outside `config/ia` and `basePath`: the panel's own typed
 *   links are already checked by the compiler, and rule 1 pins the menu's declared set.
 * - Whether a route file renders anything useful: only that its name serves the address.
 * - A `route`, `href`, `hrefTemplate` or `basePath` built at runtime (a join of
 *   variables) in `config/ia`.
 * - Template slots nested more than one brace level deep
 *   (`` `${a({ b: { c } })}/x` ``): the slot splitter handles one level.
 *
 * Fewer than {@link MIN_ROUTES} routes, fewer than {@link MIN_MAP_SCREENS} map entries,
 * fewer extracted addresses than the declared-address floors ({@link MIN_IA_ROUTE_ADDRESSES},
 * {@link MIN_BASE_PATH_ADDRESSES}) or a scanned tree under its file floor
 * ({@link MIN_ADMIN_SRC_FILES}, {@link MIN_ADMIN_TEST_FILES}, {@link MIN_CONFIG_IA_FILES},
 * {@link MIN_API_FILES}, {@link MIN_NOTIFICATIONS_FILES}) is an untrustworthy scan and
 * fails closed.
 *
 * Exit codes: 0 = clean; 1 = a violation or an untrustworthy scan.
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { ADMIN_PANEL_PATHS } from '../packages/config/src/admin-panel-paths.js';
import { stripComments } from './check-permissive-status-asserts.js';
import { invokedDirectly } from './lib/invoked-directly.js';

/** Scan roots, relative to the repo root. */
export const ADMIN_SRC_ROOT = 'apps/admin/src';
export const ADMIN_TEST_ROOT = 'apps/admin/test';
export const ADMIN_ROUTES_ROOT = 'apps/admin/src/routes';
export const CONFIG_IA_ROOT = 'apps/admin/src/config/ia';
export const API_SRC_ROOT = 'apps/api/src';
export const NOTIFICATIONS_SRC_ROOT = 'packages/notifications/src';
/** Where the panel's own address constants live, parsed for `ADMIN_ROUTES.x.y` uses. */
export const ADMIN_ROUTES_FILE = 'apps/admin/src/lib/nav/entity-paths.ts';

/** Untrustworthy-scan floors (measured floors, half the live tree or better). */
export const MIN_ROUTES = 100;
export const MIN_MAP_SCREENS = 8;
export const MIN_ADMIN_SRC_FILES = 800;
export const MIN_ADMIN_TEST_FILES = 150;
export const MIN_CONFIG_IA_FILES = 12;
export const MIN_API_FILES = 1000;
export const MIN_NOTIFICATIONS_FILES = 150;
/** Extracted rule-1 addresses of `config/ia` (measured: 163) and list `basePath`es (measured: 42). */
export const MIN_IA_ROUTE_ADDRESSES = 80;
export const MIN_BASE_PATH_ADDRESSES = 20;

/**
 * Address prefixes the panel retired. When a screen move retires a prefix, add it here
 * in the same PR — rule 2 then fails on every remaining use. F6.1b started the list,
 * F6.1c added the three always-empty destination sub-tabs and F6.1e the account-data
 * screen and the user activity tab (the chronology returns in V2). A `$param` segment
 * matches any value, so a link built as `` `/destinations/${id}/accommodations` `` fails
 * too.
 */
export const RETIRED_PREFIXES: readonly string[] = [
    '/destinations/$id/accommodations',
    '/destinations/$id/events',
    '/destinations/$id/attractions',
    '/account/data',
    '/access/users/$id/activity'
];

/** One violation, with the file and the address that names the defect (AC-F6-2.4). */
export interface AdminPathViolation {
    readonly rule: 1 | 2 | 3;
    readonly file: string;
    readonly address: string;
    readonly reason: string;
}

/** An untrustworthy-scan floor failure. */
export interface ScanFloorFailure {
    readonly checked: string;
    readonly minimum: number;
    readonly found: number;
}

/** A scanned file: repo-relative path and its comment-stripped source. */
export interface ScannedFile {
    readonly path: string;
    readonly content: string;
}

/** One route address pattern the panel serves: `/billing/subscriptions/:param`. */
export type RoutePattern = string;

/** Segments of a panel address: a literal segment or `:param`. */
type Segments = readonly string[];

/** Reads every `.ts`/`.tsx` file under `root` (repo-relative), skipping junk dirs. */
function readTree(
    root: string,
    { skipTests = false }: { readonly skipTests?: boolean } = {}
): readonly ScannedFile[] {
    const absoluteRoot = resolve(root);
    if (!existsSync(absoluteRoot)) throw new Error(`Scan root is missing: ${root}`);
    const files: ScannedFile[] = [];
    const walk = (dir: string): void => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.name.startsWith('-')) continue;
            const full = join(dir, entry.name);
            if (entry.isDirectory()) {
                if (entry.name === 'node_modules' || entry.name === 'dist') continue;
                walk(full);
                continue;
            }
            if (!/\.(?:ts|tsx)$/.test(entry.name)) continue;
            if (skipTests && /\.test\.|\.spec\./.test(entry.name)) continue;
            // The generated route tree is not versioned and lags behind a move.
            if (entry.name === 'routeTree.gen.ts') continue;
            const source = readFileSync(full, 'utf8');
            files.push({ path: relative('.', full), content: stripComments({ source }) });
        }
    };
    walk(absoluteRoot);
    return files;
}

/** Segments of an address: literal segments and `:param` for a wildcard. The trailing `?query` or `#fragment` is split off first. */
function segmentsOf(address: string): Segments {
    const path = address.split(/[?#]/)[0] ?? address;
    return path.split('/').filter((segment) => segment.length > 0);
}

/**
 * A slot segment: the declared address fills it with a value that comes from a template
 * — the `:param` of a map path, the `$id` of an entity-paths literal or the `{id}` of an
 * `hrefTemplate`.
 */
function isSlot(segment: string): boolean {
    return segment === ':param' || segment.startsWith('$') || /^\{[^}]*\}$/.test(segment);
}

/**
 * Whether both sides agree, segment by segment. A literal segment only matches a literal
 * one (a literal address must never hide behind a `$param` route), and a slot only
 * matches a route parameter.
 */
function segmentsMatch(declared: Segments, served: Segments): boolean {
    return (
        declared.length === served.length &&
        declared.every((segment, index) => {
            const counterpart = served[index] ?? '';
            if (isSlot(segment)) return counterpart === ':param';
            return !isSlot(counterpart) && segment === counterpart;
        })
    );
}

/**
 * The route pattern one file of the routes tree serves, built from its name, or
 * `undefined` when the file is not a route (a test, a frame, an ignored name).
 */
export function routePatternFromRouteFile(input: {
    readonly path: string;
    readonly content: string;
}): RoutePattern | undefined {
    const rel = relative(ADMIN_ROUTES_ROOT, input.path).replaceAll('\\', '/');
    if (rel.startsWith('..')) return undefined;
    if (/\.test\.|\.spec\./.test(rel)) return undefined;
    // TanStack ignores names that start with `-`; they are not addresses either.
    if (rel.split('/').some((segment) => segment.startsWith('-'))) return undefined;
    if (!input.content.includes('createFileRoute')) return undefined;
    const withoutExtension = rel
        .replace(/\.tsx$/, '')
        .replace(/\.ts$/, '')
        .replace(/\.lazy$/, '');
    const segments: string[] = [];
    for (const raw of withoutExtension.split('/')) {
        if (raw.startsWith('_')) continue;
        for (const part of raw.split('.')) {
            if (part === 'index') continue;
            if (part.startsWith('$')) {
                segments.push(':param');
                continue;
            }
            segments.push(part.replace(/_$/, ''));
        }
    }
    return `/${segments.join('/')}`;
}

/** Every route address the panel serves, read from the routes tree (never the generated tree). */
export function collectRoutePatterns(files: readonly ScannedFile[]): readonly RoutePattern[] {
    const patterns = new Set<string>();
    for (const file of files) {
        const pattern = routePatternFromRouteFile(file);
        if (pattern !== undefined) patterns.add(pattern);
    }
    return [...patterns];
}

/** Every `ADMIN_ROUTES.<key>.<field>` literal value, parsed from the entity-paths file. */
export function adminRoutesLiterals(source: string): ReadonlyMap<string, string> {
    const literals = new Map<string, string>();
    for (const match of source.matchAll(/(\w+):\s*\{\s*([^}]*?)\s*\}/g)) {
        const key = match[1];
        const body = match[2];
        if (key === undefined || body === undefined) continue;
        for (const field of body.matchAll(/(\w+):\s*'([^']+)'/g)) {
            const name = field[1];
            const value = field[2];
            if (name === undefined || value === undefined) continue;
            literals.set(`${key}.${name}`, value);
        }
    }
    return literals;
}

/** The address of one `ADMIN_PANEL_PATHS` entry, with `${...}` slots as `:param`. */
export function mapEntryPattern(path: (args: never) => string): RoutePattern {
    // Zero-arg entries ignore the argument; param entries encode the sentinel unchanged.
    const built = path({ id: 'PARAM-PLACEHOLDER' } as never);
    return built.replace(/PARAM-PLACEHOLDER/g, ':param');
}

/** Candidates of rule 1: what the maps and the menu declare. */
export interface DeclaredAddresses {
    readonly mapPaths: readonly { readonly screen: string; readonly pattern: RoutePattern }[];
    readonly iaRoutes: readonly { readonly file: string; readonly address: string }[];
    readonly basePaths: readonly { readonly file: string; readonly address: string }[];
}

/** Extracts rule 1 candidates from the map, `config/ia` and the list configs. */
export function collectDeclaredAddresses(input: {
    readonly iaFiles: readonly ScannedFile[];
    readonly adminSrcFiles: readonly ScannedFile[];
}): DeclaredAddresses {
    const mapPaths = Object.entries(ADMIN_PANEL_PATHS).map(([screen, entry]) => ({
        screen,
        pattern: mapEntryPattern(entry.path)
    }));
    const iaRoutes: { readonly file: string; readonly address: string }[] = [];
    for (const file of input.iaFiles) {
        for (const match of file.content.matchAll(/(?:\bdefaultRoute|\broute):\s*'([^']+)'/g)) {
            const address = match[1];
            if (address !== undefined) iaRoutes.push({ file: file.path, address });
        }
        for (const match of file.content.matchAll(
            /(?:\bdefaultRoute|\broute):\s*ADMIN_ROUTES\.(\w+)\.(\w+)/g
        )) {
            iaRoutes.push({
                file: file.path,
                address: `ADMIN_ROUTES.${match[1]}.${match[2]}`
            });
        }
        // Dashboard widget links: a plain `href` and an `hrefTemplate`, whose `{id}`
        // slots are template values and read as route parameters.
        for (const match of file.content.matchAll(/(?:\bhref|\bhrefTemplate):\s*'([^']+)'/g)) {
            const address = match[1];
            if (address !== undefined && address.startsWith('/')) {
                iaRoutes.push({
                    file: file.path,
                    address: address.replace(/\{[^}]*\}/g, ':param')
                });
            }
        }
        for (const match of file.content.matchAll(
            /(?:\bhref|\bhrefTemplate):\s*ADMIN_ROUTES\.(\w+)\.(\w+)/g
        )) {
            iaRoutes.push({
                file: file.path,
                address: `ADMIN_ROUTES.${match[1]}.${match[2]}`
            });
        }
    }
    const basePaths: { readonly file: string; readonly address: string }[] = [];
    for (const file of input.adminSrcFiles) {
        // A test fixture's basePath names no real list, and `/api/v1/...` is the API
        // endpoint of the config, never a panel address (the spec says to discard it).
        if (/\.test\.|\.spec\.|__tests__/.test(file.path)) continue;
        for (const match of file.content.matchAll(/basePath:\s*'([^']+)'/g)) {
            const address = match[1];
            if (address !== undefined && !address.startsWith('/api/')) {
                basePaths.push({ file: file.path, address });
            }
        }
        for (const match of file.content.matchAll(/basePath:\s*ADMIN_ROUTES\.(\w+)\.(\w+)/g)) {
            basePaths.push({ file: file.path, address: `ADMIN_ROUTES.${match[1]}.${match[2]}` });
        }
    }
    return { mapPaths, iaRoutes, basePaths };
}

/**
 * Rule 1: every declared address resolves to a route file. `ADMIN_ROUTES.x.y` references
 * are resolved through the literals of `entity-paths.ts` first.
 */
export function rule1Violations(input: {
    readonly declared: DeclaredAddresses;
    readonly routes: readonly RoutePattern[];
    readonly adminRoutesLiterals: ReadonlyMap<string, string>;
}): readonly AdminPathViolation[] {
    const violations: AdminPathViolation[] = [];
    const resolveReference = (address: string): string => {
        if (!address.startsWith('ADMIN_ROUTES.')) return address;
        return input.adminRoutesLiterals.get(address.slice('ADMIN_ROUTES.'.length)) ?? address;
    };
    const unresolved = (address: string): boolean => {
        const literal = resolveReference(address);
        if (literal.startsWith('ADMIN_ROUTES.')) return true;
        const segments = segmentsOf(literal);
        return !input.routes.some((pattern) => segmentsMatch(segments, segmentsOf(pattern)));
    };
    for (const { screen, pattern } of input.declared.mapPaths) {
        if (unresolved(pattern)) {
            violations.push({
                rule: 1,
                file: 'packages/config/src/admin-panel-paths.ts',
                address: pattern,
                reason: `ADMIN_PANEL_PATHS.${screen} does not resolve to a route file of the panel`
            });
        }
    }
    for (const { file, address } of input.declared.iaRoutes) {
        if (unresolved(address)) {
            violations.push({
                rule: 1,
                file,
                address,
                reason: 'a route of config/ia does not resolve to a route file of the panel'
            });
        }
    }
    for (const { file, address } of input.declared.basePaths) {
        if (unresolved(address)) {
            violations.push({
                rule: 1,
                file,
                address,
                reason: 'a basePath of a list does not resolve to a route file of the panel'
            });
        }
    }
    return violations;
}

/**
 * A quote followed by a `/...` path. The closing quote is NOT required to pair with the
 * opening one: a stray apostrophe on the same line (`<p>Don't</p><Link to='…'/>`) would
 * otherwise swallow the address that follows it.
 */
const QUOTED_PATH = /(['"])(\/[^\s'"`,;)}]*)/g;

/** The string literals rule 2 compares against the retired prefixes: whole quoted strings and the leading chunk of a template literal. */
export function panelishStrings(content: string): readonly string[] {
    const out: string[] = [];
    for (const match of content.matchAll(QUOTED_PATH)) {
        const value = match[2];
        if (value !== undefined && value.length > 0) out.push(value);
    }
    for (const match of content.matchAll(/`([^`$]*)/g)) {
        const value = match[1];
        if (value?.startsWith('/')) out.push(value);
    }
    return out;
}

/**
 * The address each literal of a file names: quoted strings as they are, and a template
 * literal with every `${...}` slot collapsed into a `:param` segment — so a link built
 * as `` `/destinations/${id}/accommodations` `` reads as
 * `/destinations/:param/accommodations`. A template with two nesting levels inside one
 * slot is not reconstructed (documented blind spot).
 */
export function addressPatternsOf(content: string): readonly string[] {
    const out: string[] = [];
    for (const match of content.matchAll(QUOTED_PATH)) {
        const value = match[2];
        if (value !== undefined && value.length > 0) out.push(value);
    }
    for (const template of content.matchAll(/`(?:[^`\\]|\\.)*`/g)) {
        const raw = template[0] ?? '';
        const chunks = raw.slice(1, -1).split(/\$\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g);
        const pattern = chunks.join(':param');
        if (pattern.startsWith('/')) out.push(pattern);
    }
    return out;
}

/** Whether a retired-prefix segment matches a string's segment: a `$param` of the prefix absorbs any value; literals must be equal. */
function segmentMatches(prefixSegment: string, segment: string): boolean {
    const isParam = (part: string): boolean => part.startsWith('$') || part.startsWith(':');
    return prefixSegment === segment || isParam(prefixSegment);
}

/** Rule 2: no string of the panel starts with a retired prefix, comparing full segments. */
export function rule2Violations(input: {
    readonly files: readonly ScannedFile[];
    readonly retiredPrefixes: readonly string[];
}): readonly AdminPathViolation[] {
    const violations: AdminPathViolation[] = [];
    for (const prefix of input.retiredPrefixes) {
        const prefixSegments = segmentsOf(prefix);
        for (const file of input.files) {
            for (const literal of addressPatternsOf(file.content)) {
                const segments = segmentsOf(literal);
                const covered =
                    segments.length >= prefixSegments.length &&
                    prefixSegments.every((segment, index) =>
                        segmentMatches(segment, segments[index] ?? '')
                    );
                if (covered) {
                    violations.push({
                        rule: 2,
                        file: file.path,
                        address: literal,
                        reason: `starts with the retired prefix ${prefix}`
                    });
                }
            }
        }
    }
    return violations;
}

/** Identifiers whose name says they hold the panel base URL: `adminUrl`, `HOSPEDA_ADMIN_URL`, `propsAdminUrl`, ... */
const ADMIN_BASE_NAME = /(?:[A-Za-z_$][A-Za-z0-9_$]*)?(?:[aA]dminUrl|ADMIN_URL)[A-Za-z0-9_$]*/g;

/** A `+` followed by a quoted `/...` path: the sum form of a hand-built join. */
const SUMMED_PATH = /\+\s*(['"`])(\/[^\s'"`,;)}]*)/;

/** Splits a template literal so literal chunks and `${...}` expressions alternate: even indexes are chunks. */
function templatePieces(raw: string): readonly string[] {
    return raw.slice(1, -1).split(/(\$\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})/);
}

/**
 * Whether one value hand-writes a deep panel address instead of taking it from the map:
 * a quoted `/...` string, a sum onto a quoted `/...` path, or a template literal with a
 * non-empty `/...` chunk. A value that names the map is never one.
 */
function handWritesDeepPath(value: string): boolean {
    if (value.includes('ADMIN_PANEL_PATHS') || value.includes('buildAdminPanelUrl(')) return false;
    if (SUMMED_PATH.test(value)) return true;
    for (const template of value.matchAll(/`(?:[^`\\]|\\.)*`/g)) {
        const pieces = templatePieces(template[0] ?? '');
        for (let index = 0; index < pieces.length; index += 2) {
            const chunk = pieces[index] ?? '';
            if (chunk.startsWith('/')) return true;
        }
    }
    const quoted = /^(?:'([^'\n]*)'|"([^"\n]*)")$/.exec(value.trim());
    if (quoted !== null) {
        const text = quoted[1] ?? quoted[2] ?? '';
        return text.replace(/^https?:\/\/[^/]+/, '').includes('/');
    }
    return false;
}

/**
 * The indexes of every hand-built panel join in a file: a template literal where an
 * admin-URL expression is followed by a literal `/path` chunk, a sum of an admin-URL
 * name onto a quoted `/path`, an `adminUrl:` binding, a JSX `adminUrl={...}` attribute
 * and a `const adminUrl = ...` assignment whose value hand-writes the path. Deduplicated
 * by line.
 */
function handBuiltJoins(content: string): readonly number[] {
    const firstIndexByLine = new Map<number, number>();
    const add = (index: number): void => {
        const line = content.slice(0, index).split('\n').length;
        if (!firstIndexByLine.has(line)) firstIndexByLine.set(line, index);
    };
    for (const template of content.matchAll(/`(?:[^`\\]|\\.)*`/g)) {
        let afterBase = false;
        for (const piece of templatePieces(template[0] ?? '')) {
            if (piece.startsWith('${')) {
                afterBase = /[aA]dminUrl|ADMIN_URL/.test(piece);
                continue;
            }
            if (afterBase && piece.startsWith('/')) add(template.index ?? 0);
            afterBase = false;
        }
    }
    for (const name of content.matchAll(ADMIN_BASE_NAME)) {
        const rest = content.slice((name.index ?? 0) + name[0].length);
        const lineEnd = rest.indexOf('\n');
        if (SUMMED_PATH.test(lineEnd === -1 ? rest : rest.slice(0, lineEnd))) {
            add(name.index ?? 0);
        }
    }
    for (const match of content.matchAll(/adminUrl\s*:\s*('([^'\n]*)'|"([^"\n]*)"|`[^`\n]*`)/g)) {
        if (handWritesDeepPath(match[1] ?? '')) add(match.index ?? 0);
    }
    for (const match of content.matchAll(/adminUrl\s*=\s*\{/g)) {
        // A JSX attribute value can nest braces (a template literal inside), so the
        // value runs to the brace that closes the attribute, not the first one.
        const open = (match.index ?? 0) + match[0].length - 1;
        let depth = 0;
        let close = -1;
        for (let index = open; index < content.length; index += 1) {
            const character = content[index];
            if (character === '{') depth += 1;
            if (character === '}') {
                depth -= 1;
                if (depth === 0) {
                    close = index;
                    break;
                }
            }
        }
        if (close > open && handWritesDeepPath(content.slice(open + 1, close))) {
            add(match.index ?? 0);
        }
    }
    for (const match of content.matchAll(
        /\bconst\s+(?:[A-Za-z_$][A-Za-z0-9_$]*)?(?:[aA]dminUrl|ADMIN_URL)[A-Za-z0-9_$]*\s*=\s*([^;]+);/g
    )) {
        if (handWritesDeepPath(match[1] ?? '')) add(match.index ?? 0);
    }
    return [...firstIndexByLine.values()].sort((left, right) => left - right);
}

/**
 * Rule 3: what joins a panel address in `apps/api/src` or `packages/notifications/src`
 * takes its path from `ADMIN_PANEL_PATHS`. A hand-written `path:`, a `screen:` outside
 * the map and any hand-built join around an admin-URL base (template, sum, assignment
 * or JSX attribute) all fail, whether or not the route exists.
 */
export function rule3Violations(input: {
    readonly files: readonly ScannedFile[];
    readonly mapScreens: ReadonlySet<string>;
}): readonly AdminPathViolation[] {
    const violations: AdminPathViolation[] = [];
    const JOINS = /(?:adminPanelHref|buildAdminPanelUrl)\s*\(/g;
    for (const file of input.files) {
        for (const match of file.content.matchAll(JOINS)) {
            const callStart = match.index ?? 0;
            // The `function adminPanelHref(...)` definition is the joiner itself, not a use.
            const before = file.content.slice(Math.max(0, callStart - 20), callStart);
            if (/function\s+$/.test(before)) continue;
            const open = file.content.indexOf('(', callStart);
            let depth = 0;
            let close = open;
            for (let index = open; index < file.content.length; index += 1) {
                const character = file.content[index];
                if (character === '(') depth += 1;
                if (character === ')') {
                    depth -= 1;
                    if (depth === 0) {
                        close = index;
                        break;
                    }
                }
            }
            const call = file.content.slice(callStart, close + 1);
            const isMapJoin =
                call.includes('ADMIN_PANEL_PATHS') || call.includes('buildAdminPanelUrl(');
            if (/adminPanelHref\s*\(/.test(call) && !isMapJoin) {
                const line = file.content.slice(0, callStart).split('\n').length;
                violations.push({
                    rule: 3,
                    file: file.path,
                    address: `${file.path}:${line}`,
                    reason: 'adminPanelHref does not take its path from ADMIN_PANEL_PATHS'
                });
                continue;
            }
            const screen = /screen:\s*'([^']+)'/.exec(call)?.[1];
            if (screen !== undefined && !input.mapScreens.has(screen)) {
                const line = file.content.slice(0, callStart).split('\n').length;
                violations.push({
                    rule: 3,
                    file: file.path,
                    address: `${file.path}:${line}`,
                    reason: `buildAdminPanelUrl names screen '${screen}', which is not a key of ADMIN_PANEL_PATHS`
                });
            }
        }
        for (const index of handBuiltJoins(file.content)) {
            const line = file.content.slice(0, index).split('\n').length;
            violations.push({
                rule: 3,
                file: file.path,
                address: `${file.path}:${line}`,
                reason: 'a hand-built panel address; take it from ADMIN_PANEL_PATHS'
            });
        }
    }
    return violations;
}

/** Result of the whole scan. */
export interface AdminPathsScan {
    readonly routeCount: number;
    readonly violations: readonly AdminPathViolation[];
    readonly floors: readonly ScanFloorFailure[];
}

/** Every floor the measured tree falls below. */
export function floorFailures(measured: {
    readonly routes: number;
    readonly mapScreens: number;
    readonly adminSrcFiles: number;
    readonly adminTestFiles: number;
    readonly configIaFiles: number;
    readonly apiFiles: number;
    readonly notificationsFiles: number;
    readonly iaRouteAddresses: number;
    readonly basePathAddresses: number;
}): readonly ScanFloorFailure[] {
    const floors: ScanFloorFailure[] = [];
    const floor = (checked: string, found: number, minimum: number): void => {
        if (found < minimum) floors.push({ checked, minimum, found });
    };
    floor('routes of the panel', measured.routes, MIN_ROUTES);
    floor('screens of ADMIN_PANEL_PATHS', measured.mapScreens, MIN_MAP_SCREENS);
    floor('files of apps/admin/src', measured.adminSrcFiles, MIN_ADMIN_SRC_FILES);
    floor('files of apps/admin/test', measured.adminTestFiles, MIN_ADMIN_TEST_FILES);
    floor('files of config/ia', measured.configIaFiles, MIN_CONFIG_IA_FILES);
    floor('files of apps/api/src', measured.apiFiles, MIN_API_FILES);
    floor(
        'files of packages/notifications/src',
        measured.notificationsFiles,
        MIN_NOTIFICATIONS_FILES
    );
    floor('addresses declared by config/ia', measured.iaRouteAddresses, MIN_IA_ROUTE_ADDRESSES);
    floor('basePaths of lists', measured.basePathAddresses, MIN_BASE_PATH_ADDRESSES);
    return floors;
}

/** Runs the three rules over the real trees. */
export function scanAdminPaths(): AdminPathsScan {
    const routesFiles = readTree(ADMIN_ROUTES_ROOT, { skipTests: true });
    const routes = collectRoutePatterns(routesFiles);
    const adminSrcFiles = readTree(ADMIN_SRC_ROOT);
    const adminTestFiles = readTree(ADMIN_TEST_ROOT);
    const iaFiles = readTree(CONFIG_IA_ROOT);
    const apiFiles = readTree(API_SRC_ROOT);
    const notificationsFiles = readTree(NOTIFICATIONS_SRC_ROOT);
    const adminRoutesSource = readFileSync(ADMIN_ROUTES_FILE, 'utf8');
    const declared = collectDeclaredAddresses({ iaFiles, adminSrcFiles });
    const mapScreens = new Set(Object.keys(ADMIN_PANEL_PATHS));
    const violations = [
        ...rule1Violations({
            declared,
            routes,
            adminRoutesLiterals: adminRoutesLiterals(stripComments({ source: adminRoutesSource }))
        }),
        ...rule2Violations({
            files: [...adminSrcFiles, ...adminTestFiles],
            retiredPrefixes: RETIRED_PREFIXES
        }),
        ...rule3Violations({ files: [...apiFiles, ...notificationsFiles], mapScreens })
    ];
    const floors = floorFailures({
        routes: routes.length,
        mapScreens: mapScreens.size,
        adminSrcFiles: adminSrcFiles.length,
        adminTestFiles: adminTestFiles.length,
        configIaFiles: iaFiles.length,
        apiFiles: apiFiles.length,
        notificationsFiles: notificationsFiles.length,
        iaRouteAddresses: declared.iaRoutes.length,
        basePathAddresses: declared.basePaths.length
    });
    return { routeCount: routes.length, violations, floors };
}

/** Prints the scan result and exits 1 when a violation or a floor failure exists. */
function main(): void {
    const scan = scanAdminPaths();
    for (const failure of scan.floors) {
        console.error(
            `UNTRUSTWORTHY SCAN: ${failure.checked} read ${failure.found}, floor is ${failure.minimum}`
        );
    }
    for (const violation of scan.violations) {
        console.error(
            `${violation.file}: ${violation.address} — ${violation.reason} (rule ${violation.rule})`
        );
    }
    if (scan.violations.length > 0 || scan.floors.length > 0) {
        console.error(
            `check-admin-paths: ${scan.violations.length} violation(s), ${scan.floors.length} floor failure(s), ${scan.routeCount} routes read`
        );
        process.exit(1);
    }
    console.log(`check-admin-paths: clean, ${scan.routeCount} routes read`);
}

if (invokedDirectly(import.meta.url)) main();
