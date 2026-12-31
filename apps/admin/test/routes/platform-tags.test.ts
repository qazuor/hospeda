/**
 * @file platform-tags.test.ts
 * @description Source-based tests for the internal + system tag CRUD pages
 * Verifies the route registrations and list <-> create <-> edit navigation
 * after the move to Contenido.
 *
 * NOTE (SPEC-185 T-014): The `internal` index route was migrated onto
 * `createEntityListPage`. The Link references for create/edit navigation
 * moved from `index.tsx` into the columns config file. The assertions for
 * those routes now scan the columns config instead of the route index.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ADMIN_ROUTES } from '@/lib/nav/entity-paths';

const namespaces = ['internas', 'sistema'] as const;

/** The source with each `ADMIN_ROUTES.section.kind` replaced by the address it holds. */
const withAddresses = (source: string): string =>
    source.replace(/ADMIN_ROUTES\.(\w+)\.(\w+)/g, (reference, section, kind) => {
        const routes: Readonly<Record<string, Readonly<Record<string, string>>>> = ADMIN_ROUTES;
        const address = routes[section]?.[kind];
        return address === undefined ? reference : `'${address}'`;
    });

describe('contenido/etiquetas/{internas,sistema}', () => {
    for (const ns of namespaces) {
        describe(`namespace: ${ns}`, () => {
            const indexSrc = readFileSync(
                resolve(__dirname, `../../src/routes/_authed/contenido/etiquetas/${ns}/index.tsx`),
                'utf8'
            );
            const newSrc = readFileSync(
                resolve(__dirname, `../../src/routes/_authed/contenido/etiquetas/${ns}/new.tsx`),
                'utf8'
            );
            const editSrc = readFileSync(
                resolve(
                    __dirname,
                    `../../src/routes/_authed/contenido/etiquetas/${ns}/$id_.edit.tsx`
                ),
                'utf8'
            );

            // For the 'internal' namespace the index is migrated to the framework
            // (SPEC-185 T-014) — create link lives in the config file, edit link
            // in the columns config. For 'system' (not yet migrated) both stay in index.tsx.
            const internalConfigSrc =
                ns === 'internas'
                    ? readFileSync(
                          resolve(
                              __dirname,
                              '../../src/features/tags/internal/config/internal-tags.config.ts'
                          ),
                          'utf8'
                      )
                    : null;
            const internalColumnsSrc =
                ns === 'internas'
                    ? readFileSync(
                          resolve(
                              __dirname,
                              '../../src/features/tags/internal/config/internal-tags.columns.ts'
                          ),
                          'utf8'
                      )
                    : null;
            // Combined source for nav assertions (index + config + columns for migrated lists)
            const listNavSrc =
                ns === 'internas'
                    ? withAddresses(`${internalConfigSrc ?? ''}\n${internalColumnsSrc ?? ''}`)
                    : indexSrc;

            it('registers the index route at the new path', () => {
                expect(indexSrc).toContain(
                    `createFileRoute('/_authed/contenido/etiquetas/${ns}/')`
                );
            });

            it('registers the create route at the new path', () => {
                expect(newSrc).toContain(
                    `createFileRoute('/_authed/contenido/etiquetas/${ns}/new')`
                );
            });

            it('registers the edit route at the new path', () => {
                expect(editSrc).toContain(
                    `createFileRoute('/_authed/contenido/etiquetas/${ns}/$id_/edit')`
                );
            });

            it('list -> create Link points at the new namespace path', () => {
                // For migrated lists the link lives in the columns config (createElement
                // calls use single-quoted TS strings); for un-migrated, JSX double-quoted.
                const createLinkJsx = `to="/contenido/etiquetas/${ns}/new"`;
                const createLinkTs = `'/contenido/etiquetas/${ns}/new'`;
                expect(
                    listNavSrc.includes(createLinkJsx) || listNavSrc.includes(createLinkTs)
                ).toBe(true);
            });

            it('list -> edit Link uses the new namespace path with $id placeholder', () => {
                // For migrated lists the link lives in the columns config (single-quoted TS);
                // for un-migrated, JSX double-quoted.
                const editLinkJsx = `to="/contenido/etiquetas/${ns}/$id/edit"`;
                const editLinkTs = `'/contenido/etiquetas/${ns}/$id/edit'`;
                expect(listNavSrc.includes(editLinkJsx) || listNavSrc.includes(editLinkTs)).toBe(
                    true
                );
            });

            it('create cancel + post-submit redirect target the new list path', () => {
                expect(newSrc).toContain(`to: '/contenido/etiquetas/${ns}'`);
                expect(newSrc).toContain(`to="/contenido/etiquetas/${ns}"`);
            });

            it('edit cancel + post-submit redirect target the new list path', () => {
                expect(editSrc).toContain(`to: '/contenido/etiquetas/${ns}'`);
                expect(editSrc).toContain(`to="/contenido/etiquetas/${ns}"`);
            });
        });
    }
});
