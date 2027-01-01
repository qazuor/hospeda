/**
 * @file check-admin-paths.ts
 * @description GUARD (F6.1b / HOS-4177, AC-F6-2.2 and AC-F6-2.4): everything that links to
 * an admin panel screen names an address the panel actually serves, and nothing names an
 * address the panel retired.
 *
 * ## The four rules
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
 *    (`adminUrl + '/billing/ghost'`, even split across lines), a `const adminUrl = ...`
 *    assignment, an `adminBaseUrl`-named base, a `new URL('/billing/ghost', adminUrl)`
 *    construction, a JSX `adminUrl={...}` attribute and a plain-text `adminUrl="..."`
 *    attribute. A hand-written address fails whether or not the route exists: addresses
 *    must come from the map, so a move updates them in one place. Where the value sits,
 *    the name already says it is the panel, so ANY origin comes off the quoted address
 *    (`localhost:3000`, `panel.example.com`) and a relative path counts too (review H3).
 *    A sum belongs to the base only when its own `+` follows the name, wrappers closed (review M3):
 *    `{ a: adminUrl, b: webUrl + '/x' }` does not read the neighbour's sum.
 * 4. Outside the panel (F6.1g / HOS-4179), nothing names a retired panel address:
 *    - `apps/e2e` and `apps/web/src` are looked at only where an address is joined to a
 *      panel base (`ADMIN_URL`, `adminUrl`, `adminBaseUrl`) or written as a whole URL of
 *      the panel host or its local port (`http://localhost:3000/...`, review H3):
 *      `/accommodations` in the web is another page, but `` `${ADMIN_URL}/catalogo/alojamientos` ``
 *      is the panel's.
 *    - Guides (`docs/`, `apps/admin/docs`, `apps/admin/CLAUDE.md`, `.claude/`) are looked
 *      at line by line (review M2) for whole quoted addresses, template addresses and
 *      panel URLs. A retired prefix that is also a web page or an API route (a first
 *      segment that matches the first real segment of `apps/web/src/pages` — inside the
 *      locale folder — or of `apps/api/src/routes`, e.g. `newsletter` or `partners`) only
 *      counts inside a panel guide (`apps/admin/docs`, `apps/admin/CLAUDE.md`) or beside a
 *      panel base, because in `docs/` the same string may name the web page.
 *    - `scripts/guards/admin-paths-historic-docs.json` freezes the historic reports that
 *      still describe the panel as it was: each entry carries a motive and an expiry, a
 *      matching unexpired entry waives its violations, and an expired entry fails the scan.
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
 *   `/...` chunk that directly follows an admin-URL base are compared. A sum split across
 *   lines is seen up to its `;`; the chunks after a second `+` (`` adminUrl + '/a/' + id + '/b' ``)
 *   are a documented blind spot.
 * - A join whose base does not name the admin URL: `` `${base}/billing/ghost` `` with a
 *   `base` whose identifier never mentions `adminUrl`/`adminBaseUrl`/`ADMIN_URL` is not
 *   recognized as a panel join, and neither is a sum chained through a method call
 *   (`adminUrl.replace(...) + '/x'`).
 * - A `screen` or `path` passed through a variable: not hand-written, not resolvable, so
 *   not judged. TypeScript narrows `screen` to a real key of `ADMIN_PANEL_PATHS`.
 * - Comments and JSDoc examples: stripped before scanning. Markdown code fences are NOT
 *   stripped, so a guide example that quotes a retired address fails like prose does.
 * - `apps/web`, `apps/e2e`, docs and guides outside the quoted/URL forms: rule 4 compares
 *   whole addresses, not prose that paraphrases one.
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
 * {@link MIN_API_FILES}, {@link MIN_NOTIFICATIONS_FILES}, {@link MIN_E2E_FILES},
 * {@link MIN_WEB_SRC_FILES}, {@link MIN_GUIDE_FILES}) is an untrustworthy scan and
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
export const API_ROUTES_ROOT = 'apps/api/src/routes';
export const NOTIFICATIONS_SRC_ROOT = 'packages/notifications/src';
/** Rule 4 roots (F6.1g): the end-to-end suite, the web app and the guides. */
export const E2E_ROOT = 'apps/e2e';
export const WEB_SRC_ROOT = 'apps/web/src';
export const GUIDES_ROOTS: readonly string[] = ['docs', 'apps/admin/docs', '.claude'];
/** Panel guides: a retired prefix that is also a web or API address still counts here. */
export const PANEL_GUIDE_ROOTS: readonly string[] = ['apps/admin/docs'];
export const ADMIN_CLAUDE_MD = 'apps/admin/CLAUDE.md';
/** The frozen list of historic reports that still describe the panel as it was. */
export const HISTORIC_DOCS_FILE = 'scripts/guards/admin-paths-historic-docs.json';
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
export const MIN_E2E_FILES = 120;
export const MIN_WEB_SRC_FILES = 1000;
export const MIN_GUIDE_FILES = 180;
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
    '/accommodations',
    '/ai/whatsapp-link-reviews',
    '/content/fix-requests',
    '/platform/location-duplicates',
    '/platform/location-exception-requests',
    '/content/partner-types',
    '/partners',
    '/platform/alliance-leads',
    '/platform/partner-applications',
    '/billing/subscriptions',
    '/content/host-trade-categories',
    '/platform/host-trades',
    '/billing/sponsorships',
    '/sponsors',
    '/billing/reconciliation',
    '/billing/reconciliation/refunds',
    '/billing/addon-catalog',
    '/billing/deadlines',
    '/billing/plan-catalog',
    '/billing/plan-migration',
    '/billing/settings',
    '/billing/exchange-rates',
    '/billing/owner-promotions',
    '/billing/permanent-grants',
    '/billing/promo-codes',
    '/billing/referrals',
    '/platform/integrations',
    '/platform/ops/audit-logs',
    '/platform/ops/cloudinary',
    '/platform/ops/cron',
    '/platform/ops/logs',
    '/platform/ops/mcp-activity',
    '/platform/ops/security-logs',
    '/account/security',
    '/account/notifications',
    '/account/preferences',
    '/account/profile',
    '/account/tags',
    '/conversations',
    '/access/permissions',
    '/access/roles',
    '/content/moderation-terms',
    '/content/moderation-thresholds',
    '/analytics/business',
    '/analytics/debug',
    '/analytics/usage',
    '/analytics/views',
    '/platform/public-stats',
    '/platform/cache/revalidation',
    '/platform/configuration/seo',
    '/platform/critical',
    '/platform/feature-flags',
    '/newsletter/campaigns',
    '/newsletter/schedules',
    '/newsletter/subscribers',
    '/direct-emails',
    '/platform/emails',
    '/ai/conversations',
    '/ai/credentials',
    '/ai/playground',
    '/ai/prompts',
    '/ai/settings',
    '/ai/usage',
    '/ai/whatsapp-spend',
    '/posts',
    '/comments',
    '/platform/qr-codes',
    '/platform/tags/internal',
    '/platform/tags/system',
    '/tags/post-tags',
    '/tags/user-moderation',
    '/events',
    '/experiences',
    '/content/points-of-interest',
    '/content/destination-attractions',
    '/content/accommodation-features',
    '/content/accommodation-amenities',
    '/destinations',
    '/venues',
    '/destinations/$id/accommodations',
    '/destinations/$id/events',
    '/destinations/$id/attractions',
    '/account/data',
    '/access/users',
    '/dashboard'
];

/** One violation, with the file and the address that names the defect (AC-F6-2.4). */
export interface AdminPathViolation {
    readonly rule: 1 | 2 | 3 | 4;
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

/** One route address pattern the panel serves: `/clientes/suscripciones/:param`. */
export type RoutePattern = string;

/** Segments of a panel address: a literal segment or `:param`. */
type Segments = readonly string[];

/** Reads every scanned file under `root` (repo-relative), skipping junk dirs. */
function readTree(
    root: string,
    {
        skipTests = false,
        extensions = ['ts', 'tsx']
    }: { readonly skipTests?: boolean; readonly extensions?: readonly string[] } = {}
): readonly ScannedFile[] {
    const absoluteRoot = resolve(root);
    if (!existsSync(absoluteRoot)) throw new Error(`Scan root is missing: ${root}`);
    const extensionRegex = new RegExp(`\\.(?:${extensions.join('|')})$`);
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
            if (!extensionRegex.test(entry.name)) continue;
            if (skipTests && /\.test\.|\.spec\./.test(entry.name)) continue;
            // The generated route tree is not versioned and lags behind a move.
            if (entry.name === 'routeTree.gen.ts') continue;
            const source = readFileSync(full, 'utf8');
            // `stripComments` reads JS comments and quotes; a markdown URL (`https://…`)
            // would be blanked as one, so guides keep their raw text.
            const content = /\.(?:ts|tsx|astro)$/.test(entry.name)
                ? stripComments({ source })
                : source;
            files.push({ path: relative('.', full), content });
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

/**
 * Identifiers whose name says they hold the panel base URL: `adminUrl`, `ADMIN_URL`,
 * `adminBaseUrl`, `ADMIN_BASE_URL`, and any prefix (`propsAdminUrl`, `HOSPEDA_ADMIN_URL`,
 * `HOSPEDA_E2E_ADMIN_URL`, `DEFAULT_ADMIN_BASE_URL`, ...).
 */
export const ADMIN_BASE_CORE = /[aA]dmin(?:Url|BaseUrl)|ADMIN(?:_URL|_BASE_URL)/;
const ADMIN_BASE_NAME =
    /(?:[A-Za-z_$][A-Za-z0-9_$]*)?(?:[aA]dmin(?:Url|BaseUrl)|ADMIN(?:_URL|_BASE_URL))[A-Za-z0-9_$]*/g;

/** A `+` followed by a quoted `/...` path: the sum form of a hand-built join. */
const SUMMED_PATH = /\+\s*(['"`])(\/[^\s'"`,;)}]*)/;

/** A URL whose host names the panel: a host containing `admin`, or the panel's local dev port. */
const PANEL_URL =
    /https?:\/\/(?:[A-Za-z0-9._-]*admin[A-Za-z0-9._-]*(?::\d+)?|localhost:3000)(\/[^\s"'`)\]},;]*)/g;

/** A panel-host line, used to tell a guide mention of the panel from one of the web. */
const PANEL_HOST_LINE =
    /https?:\/\/(?:[A-Za-z0-9._-]*admin[A-Za-z0-9._-]*(?::\d+)?|localhost:3000)/;

/** Splits a template literal so literal chunks and `${...}` expressions alternate: even indexes are chunks. */
function templatePieces(raw: string): readonly string[] {
    return raw.slice(1, -1).split(/(\$\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\})/);
}

/** Strips a panel origin from a quoted URL, leaving its path. */
function stripPanelOrigin(address: string): string {
    return address.replace(
        /^https?:\/\/(?:[A-Za-z0-9._-]*admin[A-Za-z0-9._-]*(?::\d+)?|localhost:3000)(?=\/)/,
        ''
    );
}

/**
 * Strips ANY http(s) origin from a quoted value, leaving its path. The value
 * sits in a place whose name already says it is the panel (an `adminUrl:`
 * binding, a `const adminUrl = ...` assignment, a JSX or plain-text
 * `adminUrl=...` attribute), so the host needs no `admin` in it (review H3:
 * `localhost:3000` and `panel.example.com` count) and a relative path counts
 * too. A bare origin without a path leaves `/` or `''`, which the join
 * collector drops.
 */
function stripAnyOrigin(address: string): string {
    return address.replace(/^https?:\/\/[^/]+/, '');
}

/**
 * The address a summed value writes: the quoted `/path` that follows the first `+`, with
 * `open` set when another `+` continues the sum (the address carries on into chunks this
 * comparison cannot read, so the join can still produce the longer retired address).
 */
function sumAddressOf(
    value: string
): { readonly address: string; readonly open: boolean } | undefined {
    const sum = SUMMED_PATH.exec(value);
    if (sum?.[2] === undefined) return undefined;
    const after = value.slice((sum.index ?? 0) + sum[0].length);
    return { address: stripPanelOrigin(sum[2]), open: after.includes('+') };
}

/**
 * The panel address one hand-written value names, or `undefined` when the value names the
 * map or writes no path. A template that starts with the base is rebuilt with `${...}`
 * slots as `:param` segments, so `` `${adminUrl}/access/users/${id}/activity` `` reads as
 * `/access/users/:param/activity`; whether the template ends in an expression is returned
 * as `open`, because such a join can still produce the longer retired address.
 */
function panelAddressOfValue(
    value: string
): { readonly address: string; readonly open: boolean } | undefined {
    if (value.includes('ADMIN_PANEL_PATHS') || value.includes('buildAdminPanelUrl('))
        return undefined;
    const summed = sumAddressOf(value);
    if (summed !== undefined) return summed;
    for (const template of value.matchAll(/`(?:[^`\\]|\\.)*`/g)) {
        const pieces = templatePieces(template[0] ?? '');
        const firstChunk = pieces.findIndex(
            (piece, index) => index % 2 === 0 && piece.startsWith('/')
        );
        if (firstChunk === -1) continue;
        const address = pieces
            .slice(firstChunk)
            .map((piece, index) => (index % 2 === 0 ? piece : ':param'))
            .join('');
        return { address, open: false };
    }
    const quoted = /^(?:'([^'\n]*)'|"([^"\n]*)")$/.exec(value.trim());
    if (quoted !== null) {
        // The value sits in a panel-named place: any origin comes off and a
        // relative path counts (review H3, the rule-3 regression).
        const text = stripAnyOrigin(quoted[1] ?? quoted[2] ?? '');
        if (text.includes('/')) return { address: text, open: false };
    }
    return undefined;
}

/** Finds where the quoted text opened at `start` ends (escapes skipped), or the end of `text`. */
function endOfQuoted(text: string, start: number): number {
    for (let index = start + 1; index < text.length; index += 1) {
        if (text[index] === '\\') index += 1;
        else if (text[index] === text[start]) return index;
    }
    return text.length;
}

/**
 * The sum an admin base name takes part in: the text from its own `+` to the end of the
 * operand list, or `undefined` when the name is not summed. What wraps the name is closed
 * on the way (`env['X']`, `(x as string)`, `(x ?? '')`, `String(x)`, `x.trim()`), and a
 * separator outside every wrapper ends the search, so `{ a: adminUrl, b: webUrl + '/x' }`
 * does not read its neighbour's sum (review M3 and R2-1).
 */
function sumTailOf(rest: string): string | undefined {
    const text = rest.slice(0, 240);
    let depth = 0;
    let plus = -1;
    // A name read inside quotes (`env['HOSPEDA_ADMIN_URL']`) starts at its closing quote.
    for (let index = /^['"]/.test(text) ? 1 : 0; index < text.length; index += 1) {
        const character = text[index] ?? '';
        if (character === "'" || character === '"' || character === '`') {
            index = endOfQuoted(text, index);
        } else if (character === '(' || character === '[') depth += 1;
        else if (character === ')' || character === ']') depth = Math.max(0, depth - 1);
        else if (depth > 0) continue;
        else if (character === ',' || character === ';') {
            return plus === -1 ? undefined : text.slice(plus, index);
        } else if (plus !== -1) continue;
        else if (character === '+') {
            if (/\breturn\b/.test(text.slice(0, index))) return undefined;
            plus = index;
        } else if (character === '?' && /[?.]/.test(text[index + 1] ?? '')) index += 1;
        else if (/[{}=:?]/.test(character)) return undefined;
    }
    return plus === -1 ? undefined : text.slice(plus);
}

/**
 * The value an admin name receives (`adminUrl: value`, `adminUrl = value`), up to the
 * separator that ends it, or `undefined` when nothing is assigned. A sum in it writes the
 * panel address by hand whatever its base is called (review R3-1).
 */
function assignedValueOf(rest: string): string | undefined {
    const assignment = /^\s*(?::|=(?![=>]))/.exec(rest);
    if (assignment === null) return undefined;
    const text = rest.slice(assignment[0].length, assignment[0].length + 240);
    let depth = 0;
    for (let index = 0; index < text.length; index += 1) {
        const character = text[index] ?? '';
        if (/['"`]/.test(character)) index = endOfQuoted(text, index);
        else if (/[([{]/.test(character)) depth += 1;
        else if (/[)\]}]/.test(character)) {
            if (depth === 0) return text.slice(0, index);
            depth -= 1;
        } else if (depth === 0 && /[,;]/.test(character)) return text.slice(0, index);
    }
    return text;
}

/** One hand-built panel join: where it is and the address it writes. */
export interface HandJoinCandidate {
    readonly index: number;
    readonly address: string;
    readonly open: boolean;
}

/** The indexes of every hand-built panel join in a file (deduplicated by line). */
function handBuiltJoins(content: string): readonly number[] {
    const firstIndexByLine = new Map<number, number>();
    for (const candidate of handJoinCandidates(content)) {
        const line = content.slice(0, candidate.index).split('\n').length;
        if (!firstIndexByLine.has(line)) firstIndexByLine.set(line, candidate.index);
    }
    return [...firstIndexByLine.values()].sort((left, right) => left - right);
}

/** Splits a call's argument list at depth-zero commas (nested parens and templates stay whole). */
function splitArgs(call: string): readonly string[] {
    const args: string[] = [];
    let depth = 0;
    let start = 0;
    for (let index = 0; index < call.length; index += 1) {
        const character = call[index];
        if (character === '(') depth += 1;
        if (character === ')') depth -= 1;
        if (character === ',' && depth === 0) {
            args.push(call.slice(start, index));
            start = index + 1;
        }
    }
    args.push(call.slice(start));
    return args;
}

/**
 * Every hand-built panel join in a file: a template literal where an admin-URL expression
 * is followed by a literal `/path` chunk, a sum of an admin-URL name onto a quoted `/path`
 * (split across lines included), a `new URL('/path', adminUrl)` construction, an
 * `adminUrl:` or `adminBaseUrl:` binding, a JSX `adminUrl={...}` attribute, a plain-text
 * `adminUrl="..."` attribute and a `const adminUrl = ...` assignment whose value
 * hand-writes the path.
 */
export function handJoinCandidates(content: string): readonly HandJoinCandidate[] {
    const seen = new Map<number, HandJoinCandidate>();
    const add = (candidate: HandJoinCandidate | undefined): void => {
        if (candidate === undefined || candidate.address === '/' || candidate.address === '')
            return;
        if (!seen.has(candidate.index)) seen.set(candidate.index, candidate);
    };
    for (const template of content.matchAll(/`(?:[^`\\]|\\.)*`/g)) {
        const pieces = templatePieces(template[0] ?? '');
        let afterBase = false;
        for (let index = 0; index < pieces.length; index += 1) {
            const piece = pieces[index] ?? '';
            if (index % 2 === 1) {
                afterBase = ADMIN_BASE_CORE.test(piece);
                continue;
            }
            if (afterBase && piece.startsWith('/')) {
                // Rebuild the whole tail: literal chunks as they are, every
                // `${...}` slot as a `:param` segment. The template cannot
                // write segments beyond its own text, so the pattern is closed.
                const address = pieces
                    .slice(index)
                    .map((tailPiece, tailIndex) => (tailIndex % 2 === 0 ? tailPiece : ':param'))
                    .join('');
                add({ index: template.index ?? 0, address, open: false });
            }
            afterBase = false;
        }
    }
    for (const name of content.matchAll(ADMIN_BASE_NAME)) {
        const rest = content.slice((name.index ?? 0) + name[0].length);
        const window = sumTailOf(rest) ?? assignedValueOf(rest);
        if (window === undefined) continue;
        const summed = sumAddressOf(window);
        if (summed !== undefined) add({ index: name.index ?? 0, ...summed });
    }
    for (const match of content.matchAll(/\bnew\s+URL\s*\(/g)) {
        const open = (match.index ?? 0) + match[0].length - 1;
        let depth = 0;
        let close = -1;
        for (let index = open; index < content.length; index += 1) {
            const character = content[index];
            if (character === '(') depth += 1;
            if (character === ')') {
                depth -= 1;
                if (depth === 0) {
                    close = index;
                    break;
                }
            }
        }
        if (close <= open) continue;
        const [pathArg = '', baseArg = ''] = splitArgs(content.slice(open + 1, close));
        if (!ADMIN_BASE_CORE.test(baseArg)) continue;
        add(
            (() => {
                const address = panelAddressOfValue(pathArg.trim());
                return address === undefined
                    ? undefined
                    : { index: match.index ?? 0, address: address.address, open: address.open };
            })()
        );
    }
    for (const match of content.matchAll(
        /(?:\badminUrl|\badminBaseUrl)\s*:\s*('([^'\n]*)'|"([^"\n]*)"|`[^`\n]*`)/g
    )) {
        const address = panelAddressOfValue(match[1] ?? '');
        if (address !== undefined) add({ index: match.index ?? 0, ...address });
    }
    for (const attributeName of ['adminUrl', 'adminBaseUrl'] as const) {
        for (const match of content.matchAll(new RegExp(`\\b${attributeName}\\s*=\\s*\\{`, 'g'))) {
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
            if (close > open) {
                const address = panelAddressOfValue(content.slice(open + 1, close));
                if (address !== undefined) add({ index: match.index ?? 0, ...address });
            }
        }
        // The plain-text attribute form: adminUrl="/billing/ghost", no braces.
        for (const match of content.matchAll(
            new RegExp(`\\b${attributeName}\\s*=\\s*('([^'\\n]*)'|"([^"\\n]*)")`, 'g')
        )) {
            const text = stripAnyOrigin(match[2] ?? match[3] ?? '');
            if (text.includes('/')) {
                add({ index: match.index ?? 0, address: text, open: false });
            }
        }
    }
    for (const match of content.matchAll(
        /\bconst\s+(?:[A-Za-z_$][A-Za-z0-9_$]*)?(?:[aA]dmin(?:Url|BaseUrl)|ADMIN(?:_URL|_BASE_URL))[A-Za-z0-9_$]*\s*=\s*([^;]+);/g
    )) {
        const address = panelAddressOfValue(match[1] ?? '');
        if (address !== undefined) add({ index: match.index ?? 0, ...address });
    }
    return [...seen.values()];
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

/** Where a rule-4 file sits, which decides what counts as a panel address in it. */
export type OutsideSurfaceKind = 'join' | 'panel-guide' | 'guide';

/**
 * One rule-4 candidate: a panel address read outside the panel, with the flag that says
 * whether the line it sits on also names a panel base (`ADMIN_URL`, `adminUrl`, a panel
 * host) — an ambiguous prefix counts only beside one.
 */
export interface OutsideCandidate {
    readonly address: string;
    readonly line: number;
    readonly joined: boolean;
    /** A sum whose continuation is unknown: the join can still produce longer addresses. */
    readonly open: boolean;
    readonly besidePanelBase: boolean;
}

/** Extracts the rule-4 candidates of one file, according to its surface kind. */
export function outsideCandidates(
    content: string,
    kind: OutsideSurfaceKind
): readonly OutsideCandidate[] {
    const candidates: OutsideCandidate[] = [];
    const seen = new Set<string>();
    const add = (candidate: OutsideCandidate): void => {
        if (candidate.address === '/' || candidate.address === '') return;
        const key = `${candidate.line}:${candidate.address}`;
        if (seen.has(key)) return;
        seen.add(key);
        candidates.push(candidate);
    };
    const lineOf = (index: number): number => content.slice(0, index).split('\n').length;
    for (const join of handJoinCandidates(content)) {
        add({
            address: join.address,
            line: lineOf(join.index),
            joined: true,
            open: join.open,
            besidePanelBase: true
        });
    }
    // A whole URL of the panel host — or of the panel's local port (review
    // H3) — is the panel's address too, join or not: `page.goto(
    // 'http://localhost:3000/access/users/1/activity')` is a panel visit.
    for (const match of content.matchAll(PANEL_URL)) {
        const path = match[1];
        if (path !== undefined && path.length > 0) {
            add({
                address: path,
                line: lineOf(match.index ?? 0),
                joined: false,
                open: false,
                besidePanelBase: true
            });
        }
    }
    if (kind === 'join') return candidates;
    // Guides are read LINE BY LINE (review M2): the backtick pair of an
    // inline code must not cross lines, or an odd backtick earlier in the
    // file glues the address to the wrong chunk and the scan stops seeing it.
    const lines = content.split('\n');
    for (let index = 0; index < lines.length; index += 1) {
        const line = lines[index] ?? '';
        const lineNo = index + 1;
        const beside = ADMIN_BASE_CORE.test(line) || PANEL_HOST_LINE.test(line);
        for (const match of line.matchAll(QUOTED_PATH)) {
            const value = match[2];
            if (value === undefined || value.length === 0) continue;
            add({
                address: stripPanelOrigin(value),
                line: lineNo,
                joined: false,
                open: false,
                besidePanelBase: beside
            });
        }
        for (const match of line.matchAll(/`(?:[^`\\]|\\.)*`/g)) {
            const raw = match[0] ?? '';
            const chunks = raw.slice(1, -1).split(/\$\{[^{}]*(?:\{[^{}]*\}[^{}]*)*\}/g);
            const pattern = chunks.join(':param');
            if (pattern.startsWith('/')) {
                add({
                    address: pattern,
                    line: lineNo,
                    joined: false,
                    open: false,
                    besidePanelBase: beside
                });
            }
        }
        for (const match of line.matchAll(PANEL_URL)) {
            const path = match[1];
            if (path !== undefined && path.length > 0) {
                add({
                    address: path,
                    line: lineNo,
                    joined: false,
                    open: false,
                    besidePanelBase: true
                });
            }
        }
    }
    return candidates;
}

/** The names the other surfaces answer to, read from the FIRST real segment of each surface
 * (never from a generated tree, and never from nested names — review H3: a nested folder
 * like `apps/api/src/routes/ai-connection/protected/access.ts` is no web page and no API
 * route of its own, and it used to make `/access` ambiguous): the immediate entries of
 * each root, with a bracket folder (`[lang]`) descended one level because the locale is
 * not a real address segment.
 */
export function collectSurfaceNames(roots: readonly string[]): ReadonlySet<string> {
    const names = new Set<string>();
    const collectDir = (dir: string, descend: boolean): void => {
        if (!existsSync(dir)) return;
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
            if (entry.isDirectory()) {
                if (entry.name === 'node_modules' || entry.name === 'dist') continue;
                if (entry.name.startsWith('[')) {
                    // A parameter folder (the locale) is not a real segment:
                    // its children are the surface's first real segments.
                    if (descend) collectDir(join(dir, entry.name), false);
                    continue;
                }
                if (!entry.name.startsWith('_') && !entry.name.startsWith('-')) {
                    names.add(entry.name);
                }
                continue;
            }
            const base = entry.name.replace(/\.[^.]+$/, '');
            if (
                base.length > 0 &&
                !base.startsWith('[') &&
                !base.startsWith('_') &&
                !base.startsWith('-')
            ) {
                names.add(base);
            }
        }
    };
    for (const root of roots) collectDir(resolve(root), true);
    return names;
}

/** The first literal segment of a retired prefix, or `undefined` when every segment is a slot. */
function firstLiteralSegment(prefix: string): string | undefined {
    return segmentsOf(prefix).find(
        (segment) => !segment.startsWith('$') && !segment.startsWith(':')
    );
}

/** Whether a retired prefix could also name a web page or an API route. */
export function sharedWithOtherSurface(prefix: string, surfaceNames: ReadonlySet<string>): boolean {
    const segment = firstLiteralSegment(prefix);
    return segment !== undefined && surfaceNames.has(segment);
}

/** One frozen entry of the historic reports list. */
export interface HistoricDocEntry {
    readonly file: string;
    readonly address: string;
    readonly motive: string;
    readonly expiresAt: string;
}

/** Reads and validates the frozen historic-reports list; `undefined` when it is absent. */
export function loadHistoricDocs(source: string): readonly HistoricDocEntry[] {
    const parsed: unknown = JSON.parse(source);
    if (
        typeof parsed !== 'object' ||
        parsed === null ||
        !Array.isArray((parsed as { entries?: unknown }).entries)
    ) {
        throw new Error('admin-paths-historic-docs.json must hold an entries array');
    }
    return (parsed as { entries: unknown }).entries.map((entry) => {
        const record = entry as Record<string, unknown>;
        for (const field of ['file', 'address', 'motive', 'expiresAt'] as const) {
            if (typeof record[field] !== 'string' || (record[field] as string).length === 0) {
                throw new Error(`historic-docs entry is missing the ${field} field`);
            }
        }
        if (Number.isNaN(Date.parse(record.expiresAt as string))) {
            throw new Error(
                `historic-docs entry has an unparsable expiresAt: ${String(record.expiresAt)}`
            );
        }
        return record as unknown as HistoricDocEntry;
    });
}

/**
 * Where a guide file sits: `apps/admin/docs` and the admin CLAUDE.md are panel
 * guides — a retired prefix that is also a web or API address counts there —
 * while the rest of `docs/` and `.claude/` count only unambiguous prefixes or
 * ones beside a panel base (review H3: the header promised CLAUDE.md was a
 * panel guide but the split left it with the plain guides).
 */
export function guideKindOf(path: string): OutsideSurfaceKind {
    if (path === ADMIN_CLAUDE_MD) return 'panel-guide';
    if (PANEL_GUIDE_ROOTS.some((root) => path === root || path.startsWith(`${root}/`))) {
        return 'panel-guide';
    }
    return 'guide';
}

/**
 * Rule 4: outside the panel, nothing names a retired panel address. In web and e2e only
 * the joins around a panel base are compared; in guides whole addresses count, with an
 * ambiguous prefix (one the web or the API also answers to) counted only in a panel
 * guide or beside a panel base. A frozen historic entry that matches and has not expired
 * waives its violations.
 */
export function rule4Violations(input: {
    readonly files: readonly ScannedFile[];
    readonly kind: OutsideSurfaceKind;
    readonly retiredPrefixes: readonly string[];
    readonly surfaceNames: ReadonlySet<string>;
    readonly historicDocs: readonly HistoricDocEntry[];
    readonly today?: string;
}): readonly AdminPathViolation[] {
    const violations: AdminPathViolation[] = [];
    const covered = (
        candidateSegments: readonly string[],
        prefixSegments: readonly string[],
        open: boolean
    ): boolean => {
        if (candidateSegments.length >= prefixSegments.length) {
            return prefixSegments.every((segment, index) =>
                segmentMatches(segment, candidateSegments[index] ?? '')
            );
        }
        if (!open) return false;
        return candidateSegments.every((segment, index) =>
            segmentMatches(prefixSegments[index] ?? '', segment)
        );
    };
    const isWaived = (file: string, address: string, today: string): boolean =>
        input.historicDocs.some(
            (entry) =>
                entry.file === file &&
                Date.parse(entry.expiresAt) >= Date.parse(today) &&
                covered(segmentsOf(address), segmentsOf(entry.address), true)
        );
    const today = input.today ?? new Date().toISOString().slice(0, 10);
    for (const file of input.files) {
        for (const candidate of outsideCandidates(file.content, input.kind)) {
            const segments = segmentsOf(candidate.address);
            for (const prefix of input.retiredPrefixes) {
                const ambiguous = sharedWithOtherSurface(prefix, input.surfaceNames);
                const counts =
                    input.kind === 'join' ||
                    input.kind === 'panel-guide' ||
                    candidate.joined ||
                    candidate.besidePanelBase ||
                    !ambiguous;
                if (!counts) continue;
                if (covered(segments, segmentsOf(prefix), candidate.joined && candidate.open)) {
                    if (isWaived(file.path, candidate.address, today)) continue;
                    violations.push({
                        rule: 4,
                        file: file.path,
                        address: candidate.address,
                        reason: `names the retired panel address ${prefix} outside the panel`
                    });
                }
            }
        }
    }
    for (const entry of input.historicDocs) {
        if (Date.parse(entry.expiresAt) < Date.parse(today)) {
            violations.push({
                rule: 4,
                file: entry.file,
                address: entry.address,
                reason: `historic-docs entry expired on ${entry.expiresAt}: ${entry.motive}`
            });
        }
    }
    return violations;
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
    readonly e2eFiles: number;
    readonly webSrcFiles: number;
    readonly guideFiles: number;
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
    floor('files of apps/e2e', measured.e2eFiles, MIN_E2E_FILES);
    floor('files of apps/web/src', measured.webSrcFiles, MIN_WEB_SRC_FILES);
    floor('guide files', measured.guideFiles, MIN_GUIDE_FILES);
    floor('addresses declared by config/ia', measured.iaRouteAddresses, MIN_IA_ROUTE_ADDRESSES);
    floor('basePaths of lists', measured.basePathAddresses, MIN_BASE_PATH_ADDRESSES);
    return floors;
}

/** Runs the four rules over the real trees. */
export function scanAdminPaths(): AdminPathsScan {
    const routesFiles = readTree(ADMIN_ROUTES_ROOT, { skipTests: true });
    const routes = collectRoutePatterns(routesFiles);
    const adminSrcFiles = readTree(ADMIN_SRC_ROOT);
    const adminTestFiles = readTree(ADMIN_TEST_ROOT);
    const iaFiles = readTree(CONFIG_IA_ROOT);
    const apiFiles = readTree(API_SRC_ROOT);
    const notificationsFiles = readTree(NOTIFICATIONS_SRC_ROOT);
    const e2eFiles = readTree(E2E_ROOT, { extensions: ['ts', 'tsx'] });
    const webSrcFiles = readTree(WEB_SRC_ROOT, { extensions: ['ts', 'tsx', 'astro'] });
    const guideFiles: ScannedFile[] = [];
    for (const root of GUIDES_ROOTS)
        guideFiles.push(...readTree(root, { extensions: ['md', 'mdx', 'ts', 'tsx'] }));
    for (const root of PANEL_GUIDE_ROOTS)
        guideFiles.push(...readTree(root, { extensions: ['md', 'mdx', 'ts', 'tsx'] }));
    if (existsSync(ADMIN_CLAUDE_MD)) {
        guideFiles.push({
            path: ADMIN_CLAUDE_MD,
            content: readFileSync(ADMIN_CLAUDE_MD, 'utf8')
        });
    }
    const adminRoutesSource = readFileSync(ADMIN_ROUTES_FILE, 'utf8');
    const declared = collectDeclaredAddresses({ iaFiles, adminSrcFiles });
    const mapScreens = new Set(Object.keys(ADMIN_PANEL_PATHS));
    const surfaceNames = collectSurfaceNames([
        resolve('apps/web/src/pages'),
        resolve(API_ROUTES_ROOT)
    ]);
    const historicSource = existsSync(HISTORIC_DOCS_FILE)
        ? readFileSync(HISTORIC_DOCS_FILE, 'utf8')
        : '{"entries":[]}';
    const historicDocs = loadHistoricDocs(historicSource);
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
        ...rule3Violations({ files: [...apiFiles, ...notificationsFiles], mapScreens }),
        ...rule4Violations({
            files: e2eFiles,
            kind: 'join',
            retiredPrefixes: RETIRED_PREFIXES,
            surfaceNames,
            historicDocs
        }),
        ...rule4Violations({
            files: webSrcFiles,
            kind: 'join',
            retiredPrefixes: RETIRED_PREFIXES,
            surfaceNames,
            historicDocs
        })
    ];
    // A guide under apps/admin/docs — and the admin CLAUDE.md — counts every
    // retired prefix; the rest only the unambiguous ones (or those beside a
    // panel base). Split the two passes.
    const otherGuideFiles = guideFiles.filter((file) => guideKindOf(file.path) === 'guide');
    const panelGuideFiles = guideFiles.filter((file) => guideKindOf(file.path) === 'panel-guide');
    const rule4 = [
        ...rule4Violations({
            files: otherGuideFiles,
            kind: 'guide',
            retiredPrefixes: RETIRED_PREFIXES,
            surfaceNames,
            historicDocs
        }),
        ...rule4Violations({
            files: panelGuideFiles,
            kind: 'panel-guide',
            retiredPrefixes: RETIRED_PREFIXES,
            surfaceNames,
            historicDocs
        })
    ];
    violations.push(...rule4);
    const floors = floorFailures({
        routes: routes.length,
        mapScreens: mapScreens.size,
        adminSrcFiles: adminSrcFiles.length,
        adminTestFiles: adminTestFiles.length,
        configIaFiles: iaFiles.length,
        apiFiles: apiFiles.length,
        notificationsFiles: notificationsFiles.length,
        e2eFiles: e2eFiles.length,
        webSrcFiles: webSrcFiles.length,
        guideFiles: guideFiles.length,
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
