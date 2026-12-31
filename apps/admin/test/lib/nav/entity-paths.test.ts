/**
 * Every address of `ADMIN_ROUTES` is a route of the panel (HOS-4249).
 *
 * The routes are read from the files under `src/routes`, not from the generated tree, so the
 * test does not depend on a previous build. Files outside the `_authed` layout count too
 * (`auth/signin.tsx` is `/auth/signin`), because `_authed` is a pathless layout.
 */

import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createActions } from '@/config/ia/create-actions';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

const ROUTES_DIR = resolve(__dirname, '../../../src/routes');

/** The address of each page file: `events/$id_.edit.tsx` is `/contenido/eventos/$id/edit`. */
const PANEL_ADDRESSES: ReadonlySet<string> = new Set(
    readdirSync(ROUTES_DIR, { recursive: true, encoding: 'utf8' })
        .filter(
            (file) =>
                file.endsWith('.tsx') && !/(^|\/)-|\.test\.|__tests__|(^|\/)__root\.tsx$/.test(file)
        )
        .map((file) => {
            const segments = file
                .slice(0, -'.tsx'.length)
                .split(/[/.]/)
                .map((segment) => segment.replace(/_$/, ''))
                .filter((segment) => segment !== 'index' && segment !== '_authed');
            return `/${segments.join('/')}`;
        })
);

const ADDRESSES = Object.entries(ADMIN_ROUTES).flatMap(([section, routes]) =>
    Object.entries(routes).map(([kind, address]) => ({ name: `${section}.${kind}`, address }))
);

describe('ADMIN_ROUTES', () => {
    it.each(ADDRESSES)('should point $name to a route that exists: $address', ({ address }) => {
        expect(PANEL_ADDRESSES).toContain(address);
    });

    it('should not repeat an address', () => {
        const all = ADDRESSES.map(({ address }) => address);
        expect(new Set(all).size).toBe(all.length);
    });

    it('should keep the detail and create addresses under their list', () => {
        for (const routes of Object.values(ADMIN_ROUTES))
            for (const address of Object.values(routes))
                expect(address === routes.list || address.startsWith(`${routes.list}/`)).toBe(true);
    });

    it('should hold the address of every create action', () => {
        const known = ADDRESSES.map(({ address }): string => address);
        for (const action of Object.values(createActions)) expect(known).toContain(action.route);
    });
});
