/**
 * @file no-placeholder-tabs.test.ts
 * @description F6.1e (HOS-4178, AC-F6-1.4): no route of the panel shows the
 * "próximamente" card, and the two screens it retired (`/account/data` and the
 * user's `/activity` tab) are really gone, with the menu entry and the tests
 * that pinned them.
 *
 * The security page keeps only the password change: the four deferred features
 * (2FA, active sessions, login history, email change) land with F5.84 and
 * F5.102, and until then the panel does not advertise them.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROUTES_ROOT = resolve(import.meta.dirname, '../../../src/routes');

const routeFiles = readdirSync(ROUTES_ROOT, { recursive: true, encoding: 'utf8' }).filter(
    (file) => /\.(?:ts|tsx)$/.test(file) && !/\.test\.|\.spec\./.test(file)
);

describe('no route shows a coming-soon placeholder (HOS-4178)', () => {
    it('scans the routes tree, never an empty one', () => {
        expect(routeFiles.length).toBeGreaterThan(200);
    });

    it('no route names the coming-soon card keys', () => {
        const offenders = routeFiles.flatMap((file) => {
            const source = readFileSync(resolve(ROUTES_ROOT, file), 'utf8');
            const usesCard =
                source.includes('admin-common.comingSoon') ||
                source.includes('admin-pages.data.comingSoon') ||
                source.includes('comingSoonDesc');
            return usesCard ? [file] : [];
        });
        expect(offenders).toEqual([]);
    });

    it('the retired screens are gone, with nothing pointing at them', () => {
        expect(existsSync(resolve(ROUTES_ROOT, '_authed/account/data.tsx'))).toBe(false);
        expect(
            existsSync(resolve(ROUTES_ROOT, '_authed/clientes/usuarios/$id_.activity.tsx'))
        ).toBe(false);

        const sidebars = readFileSync(
            resolve(import.meta.dirname, '../../../src/config/ia/sidebars.ts'),
            'utf8'
        );
        // The address is written escaped so this scan itself never names it as a live link.
        expect(sidebars).not.toMatch(/route:\s*'\/account\/data'/);

        const pageTabs = readFileSync(
            resolve(import.meta.dirname, '../../../src/components/layout/PageTabs.tsx'),
            'utf8'
        );
        expect(pageTabs).not.toMatch(/href:\s*'\/activity'/);
    });

    it('no route hard-codes a coming-soon sentence or the deferred widget', () => {
        const offenders = routeFiles.flatMap((file) => {
            const source = readFileSync(resolve(ROUTES_ROOT, file), 'utf8')
                // Comments may discuss the retired placeholders; only live code counts.
                .replace(/\/\*[\s\S]*?\*\//g, '')
                .replace(/(^|[^:])\/\/[^\n]*$/gm, '$1');
            const usesCard =
                /Próximamente/i.test(source) ||
                /\bDeferredWidget\b/.test(source) ||
                /coming.?soon/i.test(source);
            return usesCard ? [file] : [];
        });
        expect(offenders).toEqual([]);
    });

    it('the security page keeps only the password change', () => {
        const security = readFileSync(
            resolve(ROUTES_ROOT, '_authed/cuenta/seguridad/index.tsx'),
            'utf8'
        );
        expect(security).toContain('admin-pages.security.changePassword.title');
        expect(security).toContain('to="/cuenta/seguridad/cambiar-clave"');
        expect(security).not.toContain('STUB_FEATURES');
        expect(security).not.toContain('admin-pages.security.stubs');
    });
});
