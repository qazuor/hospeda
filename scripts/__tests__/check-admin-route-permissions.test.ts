/**
 * Non-vacuity tests for the admin route permission guard (HOS-2808 T-7.5).
 *
 * Each rule has a failing and a passing fixture, run through the real `scanRoutes` over a
 * temporary tree. The table cases are the ones the retired per-route tests pinned
 * (permission value and rendered screen for each route), plus the real-tree state.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    EXPECTED_ROUTES,
    extractBeforeLoadValues,
    MIN_GUARDED_ROUTES,
    NO_PERMISSION_ROUTES,
    PERMISSION_ENUM_PATH,
    parsePermissionMembers,
    ROUTES_DIR,
    readGuardDeclaration,
    run,
    scanRoutes
} from '../check-admin-route-permissions.js';

const BASE_MEMBERS = ['MAINTENANCE_MODE_WRITE', 'LISTING_MODERATE', 'DIRECT_EMAIL_VIEW'];
const ALL_MEMBERS = [
    ...new Set([...BASE_MEMBERS, ...Object.values(EXPECTED_ROUTES).map((r) => r.permission)])
];
const ENUM_SOURCE = `export enum PermissionEnum {
    // comment
${ALL_MEMBERS.map((m) => `    ${m} = 'x.${m.toLowerCase()}', // trailing`).join('\n')}
}
`;
const MEMBERS = new Set(BASE_MEMBERS);

const dirs: string[] = [];
afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
    vi.restoreAllMocks();
});

/** Builds a fixture repo: the enum plus the given route files (relative to the routes dir). */
function fixture(routes: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'admin-route-perms-'));
    dirs.push(root);
    const put = (rel: string, content: string) => {
        const full = join(root, rel);
        mkdirSync(dirname(full), { recursive: true });
        writeFileSync(full, content);
    };
    put(PERMISSION_ENUM_PATH, ENUM_SOURCE);
    for (const [rel, content] of Object.entries(routes)) put(join(ROUTES_DIR, rel), content);
    return root;
}

const messages = (routes: Record<string, string>) =>
    scanRoutes({ rootDir: fixture(routes) }).violations.map((v) => `${v.file}: ${v.message}`);

/** Keeps only the violations that are about the fixture file itself. */
const forFile = (routes: Record<string, string>, file: string) =>
    messages(routes).filter((m) => m.startsWith(`${file}:`));

describe('parsePermissionMembers', () => {
    it('reads member names and ignores comments', () => {
        expect(parsePermissionMembers({ source: ENUM_SOURCE })).toEqual(ALL_MEMBERS);
    });
    it('returns nothing when the enum is missing', () => {
        expect(parsePermissionMembers({ source: 'export enum Other { A = 1 }' })).toEqual([]);
    });
});

describe('extractBeforeLoadValues', () => {
    it.each([
        [
            'arrow expression',
            `x({ beforeLoad: ({ context }) => requireAdminPermission(context, PermissionEnum.A), component })`,
            'requireAdminPermission(context, PermissionEnum.A)'
        ],
        [
            'block body with nested braces',
            `x({ beforeLoad: ({ context }) => { if (a) { throw redirect({ to: '/x' }); } }, component })`,
            'redirect'
        ],
        [
            'a string holding a comma and a brace',
            `x({ beforeLoad: () => fail('a,}b', PermissionEnum.A), other: 1 })`,
            'PermissionEnum.A'
        ]
    ])('%s', (_name, source, contains) => {
        const values = extractBeforeLoadValues({ source });
        expect(values).toHaveLength(1);
        expect(values[0]).toContain(contains);
        expect(values[0]).not.toContain('component');
        expect(values[0]).not.toContain('other');
    });
    it('ignores beforeLoad named in a comment', () => {
        expect(
            extractBeforeLoadValues({
                source: '// beforeLoad: foo(PermissionEnum.A)\n/* beforeLoad: x */'
            })
        ).toEqual([]);
    });
    it('reads two guards in one file', () => {
        expect(
            extractBeforeLoadValues({
                source: 'a({ beforeLoad: () => one() }); b({ beforeLoad: () => two() })'
            })
        ).toHaveLength(2);
    });
});

describe('readGuardDeclaration', () => {
    const read = (value: string) => readGuardDeclaration({ value, members: MEMBERS });
    it.each([
        [
            'requireAdminPermission',
            'requireAdminPermission(context, PermissionEnum.LISTING_MODERATE)',
            ['LISTING_MODERATE']
        ],
        [
            'direct email factory',
            'requireDirectEmailPermission({ permission: PermissionEnum.DIRECT_EMAIL_VIEW })',
            ['DIRECT_EMAIL_VIEW']
        ],
        [
            'inline includes',
            'authState.permissions?.includes(PermissionEnum.MAINTENANCE_MODE_WRITE)',
            ['MAINTENANCE_MODE_WRITE']
        ]
    ])('passing: %s', (_n, value, permissions) => {
        const d = read(value);
        expect(d.permissions).toEqual(permissions);
        expect(d.problems).toEqual([]);
    });
    it('passing: a named gate', () => {
        expect(read('requireAdminApiAccess(context)').gates).toEqual(['requireAdminApiAccess']);
    });
    it.each([
        [
            'an unknown member',
            'requireAdminPermission(context, PermissionEnum.NOPE)',
            /not a member/
        ],
        [
            'a string argument',
            "requireAdminPermission(context, 'listing.moderate')",
            /second argument/
        ],
        ['a variable argument', 'requireAdminPermission(context, perm)', /second argument/],
        ['a missing argument', 'requireAdminPermission(context)', /second argument/]
    ])('failing: %s', (_n, value, pattern) => {
        expect(read(value).problems.join('\n')).toMatch(pattern);
    });
});

describe('scanRoutes: the convention', () => {
    const guarded = `export const Route = createFileRoute('/x')({
    beforeLoad: ({ context }) => requireAdminPermission(context, PermissionEnum.LISTING_MODERATE),
});`;

    it('passes a route that declares a real permission', () => {
        expect(forFile({ '_authed/ok.tsx': guarded }, '_authed/ok.tsx')).toEqual([]);
    });
    it('passes the direct email factory and a named gate', () => {
        const routes = {
            '_authed/a.tsx': `x({ beforeLoad: requireDirectEmailPermission({ permission: PermissionEnum.DIRECT_EMAIL_VIEW }) })`,
            '_authed/b.tsx': `x({ beforeLoad: ({ context }) => requireAdminApiAccess(context) })`
        };
        expect(
            messages(routes).filter(
                (m) => m.startsWith('_authed/a.tsx') || m.startsWith('_authed/b.tsx')
            )
        ).toEqual([]);
    });
    it('passes an inline permission check with a redirect', () => {
        const source = `x({ beforeLoad: ({ context }) => { const s = context as AuthState; if (!s.permissions?.includes(PermissionEnum.MAINTENANCE_MODE_WRITE)) { throw redirect({ to: '/auth/forbidden' }); } } })`;
        expect(forFile({ '_authed/inline.tsx': source }, '_authed/inline.tsx')).toEqual([]);
    });
    it('passes a route with no beforeLoad at all', () => {
        expect(
            forFile({ '_authed/none.tsx': 'export const Route = x({});' }, '_authed/none.tsx')
        ).toEqual([]);
    });
    it('fails a beforeLoad that names no permission', () => {
        const source = `x({ beforeLoad: ({ context }) => { void context; } })`;
        expect(forFile({ '_authed/bare.tsx': source }, '_authed/bare.tsx').join()).toMatch(
            /declares no permission/
        );
    });
    it('fails a beforeLoad whose permission is only in a comment', () => {
        const source = `x({ beforeLoad: ({ context }) => {
            // requireAdminPermission(context, PermissionEnum.LISTING_MODERATE)
            void context;
        } })`;
        expect(forFile({ '_authed/c.tsx': source }, '_authed/c.tsx').join()).toMatch(
            /declares no permission/
        );
    });
    it('fails a beforeLoad with the permission removed (the mutation)', () => {
        const source = `x({ beforeLoad: ({ context }) => requireAdminPermission(context) })`;
        expect(forFile({ '_authed/m.tsx': source }, '_authed/m.tsx').join()).toMatch(
            /second argument/
        );
    });
    it('fails an unknown permission member', () => {
        const source = `x({ beforeLoad: ({ context }) => requireAdminPermission(context, PermissionEnum.RENAMED_AWAY) })`;
        expect(forFile({ '_authed/u.tsx': source }, '_authed/u.tsx').join()).toMatch(
            /not a member/
        );
    });
    it('fails a permission helper called with no beforeLoad', () => {
        const source = `const f = () => requireAdminPermission(ctx, PermissionEnum.LISTING_MODERATE);`;
        expect(forFile({ '_authed/orphan.tsx': source }, '_authed/orphan.tsx').join()).toMatch(
            /declares no beforeLoad/
        );
    });
    it('ignores a helper call in a -components file', () => {
        const source = `export const f = () => requireAdminPermission(ctx, PermissionEnum.LISTING_MODERATE);`;
        expect(forFile({ '_authed/-components/h.ts': source }, '_authed/-components/h.ts')).toEqual(
            []
        );
    });
    it('ignores test files', () => {
        expect(
            forFile({ '_authed/x.test.tsx': 'x({ beforeLoad: () => {} })' }, '_authed/x.test.tsx')
        ).toEqual([]);
    });
});

describe('scanRoutes: the no-permission allowlist', () => {
    it('lets a listed file have a beforeLoad without a permission', () => {
        const file = 'index.tsx';
        expect(
            forFile({ [file]: `x({ beforeLoad: () => { throw redirect({ to: '/a' }); } })` }, file)
        ).toEqual([]);
    });
    it('fails a listed file that now declares a permission', () => {
        const file = 'index.tsx';
        const source = `x({ beforeLoad: ({ context }) => requireAdminPermission(context, PermissionEnum.LISTING_MODERATE) })`;
        expect(forFile({ [file]: source }, file).join()).toMatch(/Remove the entry/);
    });
    it('fails a listed file that is gone or has no beforeLoad', () => {
        const all = messages({ 'index.tsx': 'export const Route = x({});' });
        expect(all.filter((m) => m.startsWith('index.tsx:')).join()).toMatch(
            /gone or has no beforeLoad/
        );
        expect(all.filter((m) => m.startsWith('auth.tsx:')).join()).toMatch(
            /gone or has no beforeLoad/
        );
    });
});

describe('scanRoutes: the table (every case the retired tests pinned)', () => {
    const routeWith = (permission: string, renders: string) =>
        `x({ beforeLoad: ({ context }) => requireAdminPermission(context, PermissionEnum.${permission}), component: () => ${renders} />, })`;

    it.each(
        Object.entries(EXPECTED_ROUTES)
    )('%s declares its permission and renders its screen', (rel, expected) => {
        const source = routeWith(expected.permission, expected.renders);
        expect(forFile({ [rel]: source }, rel)).toEqual([]);
    });

    it.each(
        Object.entries(EXPECTED_ROUTES)
    )('%s fails when the permission is swapped', (rel, expected) => {
        const other =
            expected.permission === 'LISTING_MODERATE' ? 'DIRECT_EMAIL_VIEW' : 'LISTING_MODERATE';
        const msgs = forFile({ [rel]: routeWith(other, expected.renders) }, rel);
        expect(msgs.join()).toMatch(
            new RegExp(`must declare PermissionEnum.${expected.permission}`)
        );
    });

    it.each(
        Object.entries(EXPECTED_ROUTES)
    )('%s fails when the screen is no longer rendered', (rel, expected) => {
        const source = `x({ beforeLoad: () => PermissionEnum.${expected.permission}, c: () => null })`;
        expect(forFile({ [rel]: source }, rel).join()).toMatch(/must still render/);
    });

    it('fails when a table route is gone', () => {
        const rel = Object.keys(EXPECTED_ROUTES)[0] as string;
        expect(forFile({ 'other.tsx': '' }, rel).join()).toMatch(/gone/);
    });

    it('does not accept the permission named only in a comment', () => {
        const [rel, expected] = Object.entries(EXPECTED_ROUTES)[0] as [
            string,
            (typeof EXPECTED_ROUTES)[string]
        ];
        const source = `// PermissionEnum.${expected.permission}\nx({ beforeLoad: () => {}, c: ${expected.renders} />, })`;
        expect(forFile({ [rel]: source }, rel).join()).toMatch(/must declare/);
    });
});

describe('run', () => {
    it('fails closed on a tree with too few guarded routes', () => {
        const err = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        expect(run({ rootDir: fixture({}) })).toBe(1);
        expect(err.mock.calls.flat().join('\n')).toMatch(/untrustworthy scan/);
        expect(MIN_GUARDED_ROUTES).toBeGreaterThan(1);
    });
});

describe('the real tree', () => {
    const root = resolve(import.meta.dirname, '../..');

    it('has no violation', () => {
        expect(scanRoutes({ rootDir: root }).violations).toEqual([]);
    });
    it('exits 0', () => {
        vi.spyOn(console, 'log').mockImplementation(() => undefined);
        expect(run({ rootDir: root })).toBe(0);
    });
    it('keeps every allowlist and table entry on a real file', () => {
        const scan = scanRoutes({ rootDir: root });
        expect(scan.guardedRoutes).toBeGreaterThanOrEqual(MIN_GUARDED_ROUTES);
        expect(Object.keys(NO_PERMISSION_ROUTES).length).toBeGreaterThan(0);
    });
});
