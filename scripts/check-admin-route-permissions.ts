/**
 * @file check-admin-route-permissions.ts
 * @description GUARD (HOS-2808 / HOS-2799 T-7.5): every admin route that declares a
 * `beforeLoad` guard declares its permission the way the admin app does. It replaces the
 * `expect(source).toContain('requireAdminPermission(context, PermissionEnum.X)')` cases of
 * seven `apps/admin/test/*-route.guard.test.ts` files, each of which read one route file
 * as text. The whole routes tree is read once here instead.
 *
 * ## The convention (what "declares its permission" means)
 *
 * Every `beforeLoad` value in `apps/admin/src/routes/**` must be ONE of:
 *
 * 1. `requireAdminPermission(<context>, PermissionEnum.<MEMBER>)`.
 * 2. `requireDirectEmailPermission({ permission: PermissionEnum.<MEMBER> })`.
 * 3. An inline check that names `PermissionEnum.<MEMBER>` (the older
 *    `authState.permissions?.includes(PermissionEnum.X)` plus a redirect).
 * 4. A call to a named access gate in {@link NAMED_GATES} (`requireAdminApiAccess`, ...),
 *    which derive the permission inside `src/lib`.
 * 5. Nothing, but only for a file listed in {@link NO_PERMISSION_ROUTES} with its reason
 *    (auth pages, the `_authed` layout, redirects).
 *
 * Every `PermissionEnum.<MEMBER>` named must be a real member of the enum
 * (`packages/schemas/src/enums/permission.enum.ts`), and the second argument of
 * `requireAdminPermission` must be exactly such a member, never a string or a variable.
 *
 * ## The table
 *
 * {@link EXPECTED_ROUTES} pins, for the routes the old tests named, which permission the
 * `beforeLoad` declares and that the screen the route exists for is still rendered. Same
 * values as the old tests, but read from inside the `beforeLoad` value, so a permission
 * named in a comment or in the component no longer satisfies it.
 *
 * ## What it does not see
 *
 * - Whether the named permission is the RIGHT one for the screen: only the table routes pin
 *   a value. A route that swaps one real permission for another real one passes.
 * - Whether the guard runs: a `beforeLoad` that never throws (a helper that returns
 *   early, an inline check with an inverted condition) is not evaluated.
 * - Routes that guard in the component or in a parent layout and have no `beforeLoad`
 *   (`$id_.faqs.tsx` relies on its parent). A route with NO `beforeLoad` is not required to
 *   have one; only a permission helper called without any `beforeLoad` is flagged.
 * - A `beforeLoad` built outside the file (`beforeLoad: someImportedHandler`): it is
 *   undeclared unless the file is in {@link NO_PERMISSION_ROUTES}.
 * - A permission passed through a variable or a spread into the helper: reported as
 *   malformed, not resolved.
 * - What the named gates in {@link NAMED_GATES} check inside `src/lib`.
 * - Sidebar entries, breadcrumbs and feature-folder imports: not permission declarations
 *   and still asserted by the remaining admin tests.
 *
 * Fewer than {@link MIN_GUARDED_ROUTES} routes with a `beforeLoad`, or fewer than
 * {@link MIN_PERMISSION_MEMBERS} enum members, is an untrustworthy scan and fails closed.
 *
 * Exit codes: 0 = clean; 1 = a violation or an untrustworthy scan.
 */

import type { Dirent } from 'node:fs';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { stripComments } from './check-permissive-status-asserts.js';
import { invokedDirectly } from './lib/invoked-directly.js';

/** Routes directory, relative to the repo root. */
export const ROUTES_DIR = 'apps/admin/src/routes';

/** The permission enum, relative to the repo root. */
export const PERMISSION_ENUM_PATH = 'packages/schemas/src/enums/permission.enum.ts';

/** Routes with a `beforeLoad` today is 69, rounded down: fewer means the scan misread. */
export const MIN_GUARDED_ROUTES = 55;

/** Enum members today is 784, rounded down. */
export const MIN_PERMISSION_MEMBERS = 500;

/**
 * Access gates that live in `src/lib` and read the permission themselves. Each is a
 * deliberate tier: `requireAdminApiAccess` is "any admin-panel user", the others are
 * per-feature gates whose permission set is owned by the helper.
 */
export const NAMED_GATES: readonly string[] = [
    'requireAdminApiAccess',
    'requireAiAccess',
    'requireAiConversationsAccess',
    'requireDirectEmailPermission',
    'requireAnalyticsViewAccess'
];

/**
 * Route files whose `beforeLoad` legitimately names no permission. Paths are relative to
 * {@link ROUTES_DIR}. An entry that no longer has a `beforeLoad`, or that now declares a
 * permission, fails: the list cannot rot.
 */
export const NO_PERMISSION_ROUTES: Readonly<Record<string, string>> = {
    'index.tsx': 'Root redirect, no data behind it.',
    'auth.tsx': 'Auth layout: redirects an already signed-in user away.',
    'auth/index.tsx': 'Auth index redirect.',
    'auth/change-password.tsx': 'Forced password change: any signed-in user.',
    '_authed.tsx': 'Panel-access gate for the whole subtree (session and admin role check).'
};

/** What the table pins for one route file. */
export interface ExpectedRoute {
    /** Permission member the `beforeLoad` must name. */
    readonly permission: string;
    /** JSX the route must still render (the screen the guard protects). */
    readonly renders: string;
}

/** Routes the retired per-route tests pinned, keyed by path relative to {@link ROUTES_DIR}. */
export const EXPECTED_ROUTES: Readonly<Record<string, ExpectedRoute>> = {
    '_authed/plataforma/errores.tsx': {
        permission: 'SYSTEM_MAINTENANCE_MODE',
        renders: '<SentryIssuesPanel'
    },
    '_authed/clientes/plazos.tsx': {
        permission: 'MAINTENANCE_MODE_WRITE',
        renders: '<DeadlinesScreen'
    },
    '_authed/clientes/suscriptores.tsx': {
        permission: 'BILLING_SUBSCRIPTION_INSPECT',
        renders: '<SubscribersScreen'
    },
    '_authed/clientes/cobros.tsx': {
        permission: 'BILLING_SUBSCRIPTION_INSPECT',
        renders: '<ChargesScreen'
    },
    '_authed/clientes/pruebas.tsx': {
        permission: 'BILLING_SUBSCRIPTION_INSPECT',
        renders: '<TrialsScreen'
    },
    '_authed/clientes/pagos-manuales.tsx': {
        permission: 'BILLING_SUBSCRIPTION_INSPECT',
        renders: '<UnpaidScreen'
    },
    '_authed/clientes/resumen.tsx': {
        permission: 'BILLING_SUBSCRIPTION_INSPECT',
        renders: '<BusinessSummaryScreen'
    },
    '_authed/plataforma/corridas.tsx': {
        permission: 'SYSTEM_MAINTENANCE_MODE',
        renders: '<ScreenShell'
    },
    '_authed/plataforma/calendarios.tsx': {
        permission: 'ACCOMMODATION_UPDATE_ANY',
        renders: '<ScreenShell'
    },
    '_authed/comunicacion/correo-saliente.tsx': {
        permission: 'DIRECT_EMAIL_VIEW',
        renders: '<ScreenShell'
    },
    '_authed/clientes/complementos.tsx': {
        permission: 'BILLING_PUBLISH_ADDON_VERSION',
        renders: '<AddonCatalogScreen'
    },
    '_authed/clientes/planes.tsx': {
        permission: 'MAINTENANCE_MODE_WRITE',
        renders: '<PlanCatalogScreen'
    },
    '_authed/clientes/ajustes-de-cobro.tsx': {
        permission: 'BILLING_SETTINGS_VIEW',
        renders: '<SignupFreezeCard'
    },
    '_authed/clientes/suscripciones/index.tsx': {
        permission: 'BILLING_SUBSCRIPTION_INSPECT',
        renders: '<SubscriptionsListScreen'
    },
    '_authed/clientes/suscripciones/$subscriptionId.index.tsx': {
        permission: 'BILLING_SUBSCRIPTION_INSPECT',
        renders: '<SubscriptionDetailScreen'
    },
    '_authed/pendientes/arreglos/index.tsx': {
        permission: 'LISTING_MODERATE',
        renders: '<FixRequestsScreen'
    },
    '_authed/clientes/aliados/postulaciones/index.tsx': {
        permission: 'PARTNER_RESOLVE_APPLICATION',
        renders: '<PartnerApplicationPanelScreen'
    }
};

/** What one `beforeLoad` value declares. */
export interface GuardDeclaration {
    /** Real permission members named by the value. */
    readonly permissions: readonly string[];
    /** Named gates called by the value. */
    readonly gates: readonly string[];
    /** Problems found in the value (unknown member, malformed helper argument). */
    readonly problems: readonly string[];
}

/**
 * Parses the member names of `PermissionEnum`.
 *
 * @param input.source - Contents of the enum file
 * @returns The member names, in file order
 */
export function parsePermissionMembers({ source }: { readonly source: string }): string[] {
    const start = source.indexOf('export enum PermissionEnum');
    if (start === -1) return [];
    const open = source.indexOf('{', start);
    const close = source.indexOf('\n}', open);
    if (open === -1 || close === -1) return [];
    const body = stripComments({ source: source.slice(open + 1, close) });
    return [...body.matchAll(/^\s*([A-Z][A-Z0-9_]*)\s*=/gm)].map((m) => m[1] as string);
}

/**
 * Returns the source text of every `beforeLoad` value in a route file (property form
 * `beforeLoad: <value>,` or method form `beforeLoad(...) {...}`), comments blanked.
 *
 * @param input.source - Route file contents
 * @returns One string per `beforeLoad`
 */
export function extractBeforeLoadValues({ source }: { readonly source: string }): string[] {
    const text = stripComments({ source });
    const values: string[] = [];
    for (const match of text.matchAll(/\bbeforeLoad\s*([:(])/g)) {
        let i = (match.index ?? 0) + match[0].length - (match[1] === '(' ? 1 : 0);
        const begin = i;
        let depth = 0;
        for (; i < text.length; i += 1) {
            const c = text[i] as string;
            if (c === "'" || c === '"' || c === '`') {
                i += 1;
                while (i < text.length && text[i] !== c) i += text[i] === '\\' ? 2 : 1;
            } else if (c === '(' || c === '[' || c === '{') {
                depth += 1;
            } else if (c === ')' || c === ']' || c === '}') {
                if (depth === 0) break;
                depth -= 1;
                // Method form ends at the closing brace of its body.
                if (match[1] === '(' && depth === 0 && c === '}') {
                    i += 1;
                    break;
                }
            } else if (c === ',' && depth === 0 && match[1] === ':') {
                break;
            }
        }
        values.push(text.slice(begin, i));
    }
    return values;
}

/**
 * Reads what one `beforeLoad` value declares.
 *
 * @param input.value - A value returned by {@link extractBeforeLoadValues}
 * @param input.members - Real `PermissionEnum` member names
 * @returns The permissions, gates and problems of the value
 */
export function readGuardDeclaration({
    value,
    members
}: {
    readonly value: string;
    readonly members: ReadonlySet<string>;
}): GuardDeclaration {
    const permissions: string[] = [];
    const problems: string[] = [];
    for (const m of value.matchAll(/\bPermissionEnum\s*\.\s*([A-Za-z0-9_]+)/g)) {
        const name = m[1] as string;
        if (members.has(name)) permissions.push(name);
        else problems.push(`PermissionEnum.${name} is not a member of the enum`);
    }
    for (const m of value.matchAll(/\brequireAdminPermission\s*\(([^()]*)\)/g)) {
        const args = (m[1] as string).split(',').map((a) => a.trim());
        const second = args[1] ?? '';
        if (!/^PermissionEnum\.[A-Za-z0-9_]+$/.test(second)) {
            problems.push(
                `requireAdminPermission second argument must be PermissionEnum.<MEMBER>, got '${second}'`
            );
        }
    }
    const gates = NAMED_GATES.filter((g) => new RegExp(`\\b${g}\\s*\\(`).test(value));
    return { permissions, gates, problems };
}

/** One violation, printed as `<file>: <message>`. */
export interface Violation {
    /** Path relative to {@link ROUTES_DIR} (or the enum path for scan-level failures). */
    readonly file: string;
    /** What is wrong. */
    readonly message: string;
}

/** Result of {@link scanRoutes}. */
export interface ScanResult {
    /** Everything wrong. */
    readonly violations: readonly Violation[];
    /** Route files that have at least one `beforeLoad`. */
    readonly guardedRoutes: number;
    /** Members parsed from the enum. */
    readonly members: number;
}

/**
 * Lists route source files under a directory (no tests, no declaration files).
 *
 * @param input.dir - Absolute directory to walk
 * @returns Absolute paths, sorted
 */
function listRouteFiles({ dir }: { readonly dir: string }): string[] {
    const out: string[] = [];
    const walk = (current: string): void => {
        let entries: Dirent[];
        try {
            entries = readdirSync(current, { withFileTypes: true });
        } catch {
            return;
        }
        for (const entry of entries) {
            const full = join(current, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (/\.(ts|tsx)$/.test(entry.name) && !/\.(test|d)\.tsx?$/.test(entry.name))
                out.push(full);
        }
    };
    walk(dir);
    return out.sort();
}

/**
 * Checks the whole routes tree against the convention and the table.
 *
 * @param input.rootDir - Repo root
 * @returns The violations and scan sizes
 */
export function scanRoutes({ rootDir }: { readonly rootDir: string }): ScanResult {
    const violations: Violation[] = [];
    const enumPath = join(rootDir, PERMISSION_ENUM_PATH);
    const members = new Set(
        existsSync(enumPath)
            ? parsePermissionMembers({ source: readFileSync(enumPath, 'utf8') })
            : []
    );
    const routesRoot = join(rootDir, ROUTES_DIR);
    const guardedWithDeclaration = new Map<string, GuardDeclaration[]>();
    let guardedRoutes = 0;

    for (const file of listRouteFiles({ dir: routesRoot })) {
        const rel = relative(routesRoot, file).split('\\').join('/');
        const source = readFileSync(file, 'utf8');
        const values = extractBeforeLoadValues({ source });
        const allowed = rel in NO_PERMISSION_ROUTES;
        if (values.length === 0) {
            if (
                /\brequireAdminPermission\s*\(/.test(stripComments({ source })) &&
                !rel.split('/').some((s) => s.startsWith('-'))
            ) {
                violations.push({
                    file: rel,
                    message: 'calls requireAdminPermission but declares no beforeLoad'
                });
            }
            continue;
        }
        guardedRoutes += 1;
        const declarations = values.map((value) => readGuardDeclaration({ value, members }));
        guardedWithDeclaration.set(rel, declarations);
        for (const d of declarations) {
            for (const p of d.problems) violations.push({ file: rel, message: p });
            const declares = d.permissions.length > 0 || d.gates.length > 0;
            if (!declares && !allowed) {
                violations.push({
                    file: rel,
                    message:
                        'beforeLoad declares no permission (use requireAdminPermission(context, PermissionEnum.X) or list the file in NO_PERMISSION_ROUTES with a reason)'
                });
            }
            if (declares && allowed) {
                violations.push({
                    file: rel,
                    message:
                        'listed in NO_PERMISSION_ROUTES but its beforeLoad now declares a permission. Remove the entry.'
                });
            }
        }
    }

    for (const rel of Object.keys(NO_PERMISSION_ROUTES)) {
        if (!guardedWithDeclaration.has(rel)) {
            violations.push({
                file: rel,
                message:
                    'listed in NO_PERMISSION_ROUTES but the file is gone or has no beforeLoad. Remove the entry.'
            });
        }
    }

    for (const [rel, expected] of Object.entries(EXPECTED_ROUTES)) {
        const path = join(routesRoot, rel);
        if (!existsSync(path)) {
            violations.push({
                file: rel,
                message: 'listed in EXPECTED_ROUTES but the file is gone'
            });
            continue;
        }
        const declared = (guardedWithDeclaration.get(rel) ?? []).flatMap((d) => d.permissions);
        if (!declared.includes(expected.permission)) {
            violations.push({
                file: rel,
                message: `beforeLoad must declare PermissionEnum.${expected.permission}, found ${
                    declared.length > 0 ? declared.join(', ') : 'none'
                }`
            });
        }
        if (!stripComments({ source: readFileSync(path, 'utf8') }).includes(expected.renders)) {
            violations.push({ file: rel, message: `must still render ${expected.renders}` });
        }
    }

    return { violations, guardedRoutes, members: members.size };
}

/**
 * Runs the guard.
 *
 * @param input.rootDir - Repo root
 * @returns Process exit code
 */
export function run({ rootDir }: { readonly rootDir: string }): number {
    const scan = scanRoutes({ rootDir });
    const untrusted: string[] = [];
    if (scan.guardedRoutes < MIN_GUARDED_ROUTES) {
        untrusted.push(
            `only ${scan.guardedRoutes} routes with a beforeLoad (expected >= ${MIN_GUARDED_ROUTES})`
        );
    }
    if (scan.members < MIN_PERMISSION_MEMBERS) {
        untrusted.push(
            `only ${scan.members} PermissionEnum members parsed (expected >= ${MIN_PERMISSION_MEMBERS})`
        );
    }
    if (untrusted.length > 0) {
        for (const u of untrusted)
            console.error(`check-admin-route-permissions: untrustworthy scan, ${u}.`);
        return 1;
    }
    if (scan.violations.length > 0) {
        for (const v of scan.violations) console.error(`  ${v.file}: ${v.message}`);
        console.error(
            `\nERROR: ${scan.violations.length} admin route permission violation(s). Every beforeLoad must declare its permission (see the header of scripts/check-admin-route-permissions.ts).`
        );
        return 1;
    }
    console.log(
        `check-admin-route-permissions: OK, ${scan.guardedRoutes} guarded route(s), ${Object.keys(EXPECTED_ROUTES).length} pinned, ${scan.members} permission members.`
    );
    return 0;
}

if (invokedDirectly(import.meta.url)) {
    process.exit(run({ rootDir: process.cwd() }));
}
