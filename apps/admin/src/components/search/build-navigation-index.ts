/**
 * build-navigation-index — the screens and actions the search palette offers
 * (HOS-4208, AC-F6-4.1 and AC-F6-4.2).
 *
 * Pure function over the validated IA config: it walks every section's
 * sidebar (groups included) and the create-action registry, drops every entry
 * the user's permissions do not grant (`isPermissionGateGranted`), and keeps
 * the search text of each entry: its name, its section's name and its
 * `aliases` (the old or alternative names). Comparison is accent- and
 * case-insensitive through {@link normalizeSearchText}.
 *
 * No endpoint, no new dependency: the palette renders what this returns
 * (`CommandDialog` from `components/ui/command`), and the route each entry
 * names keeps enforcing its own permission.
 *
 * @module components/search/build-navigation-index
 * @see apps/admin/src/components/search/CommandPalette.tsx — consumer
 * @see apps/admin/src/lib/nav/permission-visibility.ts     — the gate check
 */

import type { PermissionEnum } from '@repo/schemas';
import { resolveLabel } from '@/config/ia/primitives';
import type { AdminIAConfig } from '@/config/ia/schema';
import { isPermissionGateGranted } from '@/lib/nav/permission-visibility';

/** One searchable entry of the palette. */
export interface NavigationIndexEntry {
    /** The sidebar item id, or the create-action id. */
    readonly id: string;
    /** Whether the entry opens a screen or runs an action. */
    readonly kind: 'screen' | 'action';
    /** Display name (the one the menu uses). */
    readonly label: string;
    /** Name of the section the entry belongs to (empty for actions). */
    readonly section: string;
    /** Where the entry navigates. */
    readonly route: string;
    /** Optional icon id from @repo/icons. */
    readonly icon?: string;
    /** Old or alternative names the entry answers to. */
    readonly aliases: readonly string[];
}

/** The palette's two groups, in the order the spec fixes: Pantallas, Acciones. */
export interface NavigationIndex {
    readonly screens: readonly NavigationIndexEntry[];
    readonly actions: readonly NavigationIndexEntry[];
}

/** Input of {@link buildNavigationIndex}. */
export interface BuildNavigationIndexInput {
    /** The validated IA config (`validatedConfig`). */
    readonly config: AdminIAConfig;
    /** The current user's PermissionEnum values. */
    readonly userPermissions: readonly PermissionEnum[];
}

/**
 * Folds a search text so the comparison ignores accents and case: `Configuración`
 * and `configuracion` read the same. Used for the query and for every term.
 */
export function normalizeSearchText(value: string): string {
    return value
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();
}

/**
 * Builds the palette index from the menu definition and the create actions.
 * An entry the user cannot access is not listed at all: the permission the
 * route enforces is the same one the gate declares (HOS-981).
 */
export function buildNavigationIndex({
    config,
    userPermissions
}: BuildNavigationIndexInput): NavigationIndex {
    const screens: NavigationIndexEntry[] = [];

    const pushScreen = (input: {
        readonly id: string;
        readonly label: string;
        readonly section: string;
        readonly route: string;
        readonly icon?: string;
        readonly aliases?: readonly string[];
    }): void => {
        screens.push({
            id: input.id,
            kind: 'screen',
            label: input.label,
            section: input.section,
            route: input.route,
            icon: input.icon,
            aliases: input.aliases ?? []
        });
    };

    for (const section of Object.values(config.sections)) {
        const sectionLabel = resolveLabel({ label: section.label });
        if (section.sidebar === null) continue;
        const sidebar = config.sidebars[section.sidebar];
        if (!sidebar) continue;
        // The permitted links first (HOS-4208 review H1): the section entry
        // only lands in the palette when at least one of its sidebar links
        // passes the user's gate, and it opens the first of them — a section
        // whose landing route the user cannot open must not offer it.
        const permitted: {
            readonly id: string;
            readonly label: string;
            readonly route: string;
            readonly icon?: string;
            readonly aliases?: readonly string[];
        }[] = [];
        const collect = (items: typeof sidebar.items): void => {
            for (const item of items) {
                if (item.type === 'separator') continue;
                if (item.type === 'group') {
                    collect(item.items);
                    continue;
                }
                if (!isPermissionGateGranted({ gate: item.permissions, userPermissions })) continue;
                permitted.push({
                    id: item.id,
                    label: resolveLabel({ label: item.label }),
                    route: item.route,
                    icon: item.icon,
                    aliases: item.aliases
                });
            }
        };
        collect(sidebar.items);
        if (permitted.length === 0) continue;
        pushScreen({
            id: `section:${section.id}`,
            label: sectionLabel,
            section: sectionLabel,
            route: permitted[0].route
        });
        for (const link of permitted) {
            pushScreen({
                id: link.id,
                label: link.label,
                section: sectionLabel,
                route: link.route,
                icon: link.icon,
                aliases: link.aliases
            });
        }
    }

    const actions: NavigationIndexEntry[] = [];
    for (const action of Object.values(config.createActions)) {
        if (!isPermissionGateGranted({ gate: action.permissions, userPermissions })) continue;
        const label = resolveLabel({ label: action.label });
        actions.push({
            id: action.id,
            kind: 'action',
            label,
            section: '',
            route: action.route,
            icon: action.icon,
            // «Crear destino» left the menu (HOS-4183): it keeps finding «Nuevo destino».
            aliases: [label.replace(/^Nuev[oa] /, 'Crear '), ...(action.aliases ?? [])]
        });
    }

    return { screens, actions };
}

/** Whether one entry answers to the (already normalized) query. */
export function matchesQuery(entry: NavigationIndexEntry, normalizedQuery: string): boolean {
    if (normalizedQuery.length === 0) return true;
    const terms = [entry.label, entry.section, ...entry.aliases];
    return terms.some((term) => normalizeSearchText(term).includes(normalizedQuery));
}
