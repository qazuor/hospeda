/**
 * Tests for apps/admin/src/config/ia/sidebars.ts (T-008, T-009, T-010, extended T-039)
 *
 * Verifies that all sidebars parse correctly against
 * SidebarSchema, that the inicioSidebar has exactly 2 items with the correct routes,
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

// All canonical sidebar IDs (7 original + miCuenta + marketing)
const CANONICAL_SIDEBAR_IDS = [
    'inicioSidebar',
    'catalogoSidebar',
    'editorialSidebar',
    'marketingSidebar',
    'comunidadSidebar',
    'comercialSidebar',
    'plataformaSidebar',
    'analisisSidebar',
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
        it('should export exactly 9 sidebars (7 original + miCuenta + marketing)', () => {
            expect(Object.keys(sidebars)).toHaveLength(9);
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

    describe('marketingSidebar', () => {
        it('keeps newsletter and direct email navigation without social publishing', () => {
            const { items } = sidebars.marketingSidebar;
            expect(items.map(({ id }) => id)).toEqual([
                'newsletter',
                'sep-direct-emails-mk',
                'direct-emails'
            ]);

            const links = collectAllLinks(items);
            expect(links.map(({ route }) => route)).toEqual(
                expect.arrayContaining(['/newsletter/campaigns', '/direct-emails'])
            );
            for (const { id, route } of links) {
                expect(id).not.toMatch(/^social(?:-|$)/);
                expect(route).not.toMatch(/^\/social(?:\/|$)/);
            }
        });
    });

    describe('inicioSidebar', () => {
        it('should have exactly 2 items', () => {
            // Arrange + Act
            const items = sidebars.inicioSidebar.items;

            // Assert
            expect(items).toHaveLength(2);
        });

        it('should have first item as link to /dashboard', () => {
            // Arrange
            const first = sidebars.inicioSidebar.items[0];

            // Assert
            expect(first?.type).toBe('link');
            if (first?.type === 'link') {
                expect(first.route).toBe('/dashboard');
                expect(first.id).toBe('dashboard');
            }
        });

        it('should have second item as inbox link to /notifications', () => {
            // Arrange
            const second = sidebars.inicioSidebar.items[1];

            // Assert
            expect(second?.type).toBe('link');
            if (second?.type === 'link') {
                expect(second.route).toBe('/notifications');
                expect(second.id).toBe('inbox');
            }
        });

        it('should have inbox item containing "(beta)"', () => {
            // Arrange
            const second = sidebars.inicioSidebar.items[1];

            // Assert
            if (second?.type === 'link') {
                expect(second.label).toContain('beta');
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
        });

        it('should have onMissing: "hide" on analisis debug item', () => {
            // Arrange
            const hiddenItems = collectHiddenItems(sidebars.analisisSidebar.items);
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
            expect(allLinks.map((l) => l.route)).toContain('/accommodations');
        });

        it('should contain /destinations somewhere', () => {
            const allLinks = Object.values(sidebars).flatMap((s) => collectAllLinks(s.items));
            expect(allLinks.map((l) => l.route)).toContain('/destinations');
        });

        it('should contain /posts somewhere', () => {
            const allLinks = Object.values(sidebars).flatMap((s) => collectAllLinks(s.items));
            expect(allLinks.map((l) => l.route)).toContain('/posts');
        });

        it('should contain /events somewhere', () => {
            const allLinks = Object.values(sidebars).flatMap((s) => collectAllLinks(s.items));
            expect(allLinks.map((l) => l.route)).toContain('/events');
        });

        it('should contain /conversations somewhere', () => {
            const allLinks = Object.values(sidebars).flatMap((s) => collectAllLinks(s.items));
            expect(allLinks.map((l) => l.route)).toContain('/conversations');
        });

        it('should contain /access/users somewhere', () => {
            const allLinks = Object.values(sidebars).flatMap((s) => collectAllLinks(s.items));
            expect(allLinks.map((l) => l.route)).toContain('/access/users');
        });

        it('should contain /analytics/usage somewhere', () => {
            const allLinks = Object.values(sidebars).flatMap((s) => collectAllLinks(s.items));
            expect(allLinks.map((l) => l.route)).toContain('/analytics/usage');
        });

        it('should contain /notifications (inbox route) in inicioSidebar', () => {
            const links = collectAllLinks(sidebars.inicioSidebar.items);
            expect(links.map((l) => l.route)).toContain('/notifications');
        });
    });

    // -------------------------------------------------------------------------
    // miCuentaSidebar — T-039
    // -------------------------------------------------------------------------

    describe('miCuentaSidebar (T-039 / SPEC-156 T-026 + T-033)', () => {
        it('should have exactly 6 items (profile, preferences, notifications, security, data, tags)', () => {
            expect(sidebars.miCuentaSidebar.items).toHaveLength(6);
        });

        it('should parse against SidebarSchema', () => {
            const result = SidebarSchema.safeParse(sidebars.miCuentaSidebar);
            expect(
                result.success,
                `miCuentaSidebar failed: ${JSON.stringify(result.error?.issues)}`
            ).toBe(true);
        });

        it('should contain /account/profile link', () => {
            const links = collectAllLinks(sidebars.miCuentaSidebar.items);
            expect(links.map((l) => l.route)).toContain('/account/profile');
        });

        it('should contain /account/preferences link', () => {
            const links = collectAllLinks(sidebars.miCuentaSidebar.items);
            expect(links.map((l) => l.route)).toContain('/account/preferences');
        });

        it('should contain /account/notifications link (SPEC-156 T-014)', () => {
            const links = collectAllLinks(sidebars.miCuentaSidebar.items);
            expect(links.map((l) => l.route)).toContain('/account/notifications');
        });

        it('should link the security entry to the area landing (SPEC-156 T-016)', () => {
            const links = collectAllLinks(sidebars.miCuentaSidebar.items);
            expect(links.map((l) => l.route)).toContain('/account/security');
        });

        it('should contain /account/data link (SPEC-156 T-017)', () => {
            const links = collectAllLinks(sidebars.miCuentaSidebar.items);
            expect(links.map((l) => l.route)).toContain('/account/data');
        });

        it('should contain /account/tags link', () => {
            const links = collectAllLinks(sidebars.miCuentaSidebar.items);
            expect(links.map((l) => l.route)).toContain('/account/tags');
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
