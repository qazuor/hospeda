/**
 * Tests for apps/admin/src/config/ia/sidebars.ts (T-008, T-009, T-010, extended T-039)
 *
 * Verifies that all sidebars parse correctly against
 * SidebarSchema, that the pendientesSidebar items have the correct routes,
 * that there are no nested groups, that SUPER_ADMIN-only items carry onMissing:'hide',
 * and that miCuentaSidebar uses real PermissionEnum keys.
 */

import { PermissionEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { type SidebarItemSchema, SidebarSchema } from '@/config/ia/schema';
import { sidebars } from '@/config/ia/sidebars';

/** A label written once: a plain string with some text in it. */
const NON_EMPTY_TEXT = expect.stringMatching(/\S/);

/** Input type for sidebar items (fields with .default() are optional). */
type SidebarItemInput = z.input<typeof SidebarItemSchema>;

// All canonical sidebar IDs
const CANONICAL_SIDEBAR_IDS = [
    'pendientesSidebar',
    'catalogoSidebar',
    'contenidoSidebar',
    'comunicacionSidebar',
    'iaSidebar',
    'clientesSidebar',
    'plataformaSidebar',
    'miCuentaSidebar'
] as const;

// All real PermissionEnum keys for gate validation
const ALL_PERMISSION_KEYS = new Set(Object.keys(PermissionEnum));

/**
 * Recursively collects all link items from sidebar items (including inside groups).
 * Does NOT recurse into nested groups (groups are max 1 level deep by design).
 */
function collectAllLinks(items: SidebarItemInput[]): Array<{ route: string; id: string }> {
    const links: Array<{ route: string; id: string }> = [];
    for (const item of items) {
        if (item.type === 'link') {
            links.push({ route: item.route, id: item.id });
        } else if (item.type === 'group') {
            for (const child of item.items) {
                if (child.type === 'link') {
                    links.push({ route: child.route, id: child.id });
                }
            }
        }
    }
    return links;
}

/**
 * Returns true if any item in the list is a group containing another group
 * (which would violate the 2-level maximum).
 *
 * GroupChildItem is typed as LinkItem | SeparatorItem (no nested groups by schema design),
 * so we cast via `unknown` to perform the runtime invariant check defensively.
 */
function hasNestedGroups(items: SidebarItemInput[]): boolean {
    for (const item of items) {
        if (item.type === 'group') {
            for (const child of item.items) {
                // GroupChildItemSchema excludes groups, but we do a runtime defence check
                const childType = (child as unknown as { type: string }).type;
                if (childType === 'group') {
                    return true;
                }
            }
        }
    }
    return false;
}

/**
 * Collects all items from all levels that have onMissing: 'hide'.
 */
function collectHiddenItems(items: SidebarItemInput[]): SidebarItemInput[] {
    const hidden: SidebarItemInput[] = [];
    for (const item of items) {
        if ('onMissing' in item && item.onMissing === 'hide') {
            hidden.push(item);
        }
        if (item.type === 'group') {
            for (const child of item.items) {
                if ('onMissing' in child && child.onMissing === 'hide') {
                    hidden.push(child);
                }
            }
        }
    }
    return hidden;
}

describe('sidebars', () => {
    describe('registry shape', () => {
        it('should export exactly 8 sidebars', () => {
            expect(Object.keys(sidebars)).toHaveLength(8);
        });

        it('should contain all canonical sidebar IDs', () => {
            const keys = Object.keys(sidebars);
            for (const id of CANONICAL_SIDEBAR_IDS) {
                expect(keys).toContain(id);
            }
        });
    });

    describe('schema validation', () => {
        it('should parse all sidebars against SidebarSchema without errors', () => {
            for (const [key, sidebar] of Object.entries(sidebars)) {
                const result = SidebarSchema.safeParse(sidebar);
                expect(
                    result.success,
                    `sidebar '${key}' failed schema validation: ${JSON.stringify(result.error?.issues)}`
                ).toBe(true);
            }
        });
    });

    describe('comunicacionSidebar', () => {
        it('keeps newsletter and direct email navigation without social publishing', () => {
            const { items } = sidebars.comunicacionSidebar;
            expect(items.map(({ id }) => id)).toEqual([
                'newsletter',
                'direct-emails',
                'announcements',
                'outgoing-mail',
                'email-previews'
            ]);

            const links = collectAllLinks(items);
            expect(links.map(({ route }) => route)).toEqual(
                expect.arrayContaining([
                    '/comunicacion/newsletter/campanas',
                    '/comunicacion/correos'
                ])
            );
            for (const { id, route } of links) {
                expect(id).not.toMatch(/^social(?:-|$)/);
                expect(route).not.toMatch(/^\/social(?:\/|$)/);
            }
        });
    });

    describe('nested groups constraint', () => {
        it('should have no nested groups in any sidebar (max 2 levels)', () => {
            for (const [key, sidebar] of Object.entries(sidebars)) {
                expect(
                    hasNestedGroups(sidebar.items),
                    `sidebar '${key}' has nested groups (violates 2-level max)`
                ).toBe(false);
            }
        });
    });

    describe('link routes', () => {
        it('should have all link routes starting with "/"', () => {
            for (const [key, sidebar] of Object.entries(sidebars)) {
                const links = collectAllLinks(sidebar.items);
                for (const link of links) {
                    expect(
                        link.route,
                        `sidebar '${key}' item '${link.id}' has invalid route`
                    ).toMatch(/^\//);
                }
            }
        });
    });

    describe('SUPER_ADMIN-only items with onMissing: hide', () => {
        it('hides calendar operations and run history without their permissions', () => {
            expect(
                collectHiddenItems(sidebars.plataformaSidebar.items).map((item) => item.id)
            ).toEqual(expect.arrayContaining(['platform-calendars', 'platform-cron-runs']));
        });
        it('should have onMissing: "hide" on plataforma critical-settings item', () => {
            // Arrange
            const hiddenItems = collectHiddenItems(sidebars.plataformaSidebar.items);
            const ids = hiddenItems.map((i) => i.id);

            // Assert — critical settings must be hidden
            expect(ids).toContain('critical-settings');
        });

        it('should have onMissing: "hide" on plataforma audit-log item', () => {
            // Arrange
            const hiddenItems = collectHiddenItems(sidebars.plataformaSidebar.items);
            const ids = hiddenItems.map((i) => i.id);

            // Assert
            expect(ids).toContain('audit-log');
            expect(ids).toContain('platform-errors');
        });

        it('should have onMissing: "hide" on analisis debug item', () => {
            // Arrange
            const hiddenItems = collectHiddenItems(sidebars.plataformaSidebar.items);
            const ids = hiddenItems.map((i) => i.id);

            // Assert
            expect(ids).toContain('debug');
        });
    });

    describe('i18n labels', () => {
        it('should have a non-empty label on all link and group items', () => {
            for (const [sidebarKey, sidebar] of Object.entries(sidebars)) {
                const items = sidebar.items.flatMap((item) =>
                    item.type === 'group' ? [item, ...item.items] : [item]
                );
                for (const item of items) {
                    if (item.type === 'link' || item.type === 'group') {
                        expect(
                            item.label,
                            `${sidebarKey}.${item.id} needs a plain non-empty label`
                        ).toEqual(NON_EMPTY_TEXT);
                    }
                }
            }
        });
    });

    describe('coverage — all old routes accounted for', () => {
        it('should contain /accommodations somewhere', () => {
            const allLinks = Object.values(sidebars).flatMap((s) => collectAllLinks(s.items));
            expect(allLinks.map((l) => l.route)).toContain('/catalogo/alojamientos');
        });

        it('should contain /catalogo/destinos somewhere', () => {
            const allLinks = Object.values(sidebars).flatMap((s) => collectAllLinks(s.items));
            expect(allLinks.map((l) => l.route)).toContain('/catalogo/destinos');
        });

        it('should contain /contenido/blog somewhere', () => {
            const allLinks = Object.values(sidebars).flatMap((s) => collectAllLinks(s.items));
            expect(allLinks.map((l) => l.route)).toContain('/contenido/blog');
        });

        it('should contain /contenido/eventos somewhere', () => {
            const allLinks = Object.values(sidebars).flatMap((s) => collectAllLinks(s.items));
            expect(allLinks.map((l) => l.route)).toContain('/contenido/eventos');
        });

        it('should contain /pendientes/consultas somewhere', () => {
            const allLinks = Object.values(sidebars).flatMap((s) => collectAllLinks(s.items));
            expect(allLinks.map((l) => l.route)).toContain('/pendientes/consultas');
        });

        it('should contain /clientes/usuarios somewhere', () => {
            const allLinks = Object.values(sidebars).flatMap((s) => collectAllLinks(s.items));
            expect(allLinks.map((l) => l.route)).toContain('/clientes/usuarios');
        });

        it('should contain /plataforma/metricas/uso somewhere', () => {
            const allLinks = Object.values(sidebars).flatMap((s) => collectAllLinks(s.items));
            expect(allLinks.map((l) => l.route)).toContain('/plataforma/metricas/uso');
        });

        it('should contain /pendientes (inbox route) in pendientesSidebar', () => {
            const links = collectAllLinks(sidebars.pendientesSidebar.items);
            expect(links.map((l) => l.route)).toContain('/pendientes');
        });
    });

    // -------------------------------------------------------------------------
    // miCuentaSidebar — T-039
    // -------------------------------------------------------------------------

    describe('miCuentaSidebar (T-039 / SPEC-156 T-026 + T-033)', () => {
        it('should have exactly 5 items (profile, preferences, notifications, security, tags) — the data page went away with HOS-4178', () => {
            expect(sidebars.miCuentaSidebar.items).toHaveLength(5);
        });

        it('should parse against SidebarSchema', () => {
            const result = SidebarSchema.safeParse(sidebars.miCuentaSidebar);
            expect(
                result.success,
                `miCuentaSidebar failed: ${JSON.stringify(result.error?.issues)}`
            ).toBe(true);
        });

        it('should contain /cuenta/perfil link', () => {
            const links = collectAllLinks(sidebars.miCuentaSidebar.items);
            expect(links.map((l) => l.route)).toContain('/cuenta/perfil');
        });

        it('should contain /cuenta/preferencias link', () => {
            const links = collectAllLinks(sidebars.miCuentaSidebar.items);
            expect(links.map((l) => l.route)).toContain('/cuenta/preferencias');
        });

        it('should contain /cuenta/notificaciones link (SPEC-156 T-014)', () => {
            const links = collectAllLinks(sidebars.miCuentaSidebar.items);
            expect(links.map((l) => l.route)).toContain('/cuenta/notificaciones');
        });

        it('should link the security entry to the area landing (SPEC-156 T-016)', () => {
            const links = collectAllLinks(sidebars.miCuentaSidebar.items);
            expect(links.map((l) => l.route)).toContain('/cuenta/seguridad');
        });

        it('should contain /cuenta/etiquetas link', () => {
            const links = collectAllLinks(sidebars.miCuentaSidebar.items);
            expect(links.map((l) => l.route)).toContain('/cuenta/etiquetas');
        });

        it('should have all permission gates using real PermissionEnum keys', () => {
            for (const item of sidebars.miCuentaSidebar.items) {
                if ('permissions' in item && item.permissions !== undefined) {
                    for (const perm of item.permissions) {
                        expect(
                            ALL_PERMISSION_KEYS,
                            `miCuentaSidebar references unknown permission key '${perm}'`
                        ).toContain(perm);
                    }
                }
            }
        });
    });
});
