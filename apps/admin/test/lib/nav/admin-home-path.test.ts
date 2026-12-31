import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { sanitizeSigninRedirect } from '@/lib/auth-signin-redirect';
import { ADMIN_HOME_PATH } from '@/lib/nav/admin-home-path';

it.each([
    'components/layout/header/Header.tsx',
    'components/layout/Breadcrumbs.tsx',
    'components/auth/RoutePermissionGuard.tsx',
    'lib/auth-signin-redirect.ts'
])('%s uses the shared home path instead of a literal', (path) => {
    const source = readFileSync(new URL(`../../../src/${path}`, import.meta.url), 'utf8');
    expect(source).toMatch(/import \{ ADMIN_HOME_PATH \}/);
    expect(source).not.toMatch(/['"`]\/(?:dashboard|pendientes)['"`]/);
});

it('defaults to the pending work inbox and preserves a pending destination', () => {
    expect(ADMIN_HOME_PATH).toBe('/pendientes');
    expect(sanitizeSigninRedirect({ redirect: undefined })).toBe(ADMIN_HOME_PATH);
    expect(sanitizeSigninRedirect({ redirect: '/contenido/eventos/abc?tab=details' })).toBe(
        '/contenido/eventos/abc?tab=details'
    );
});
