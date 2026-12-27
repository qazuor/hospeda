/**
 * menu-label-index — `route → menu name` read from the validated IA config
 * (HOS-4241, AC-F6-6.2 and AC-F6-6.3).
 *
 * The breadcrumbs, the search palette and the phone bar all need the name the
 * menu uses for a screen; this index is the one place that derives it, so a
 * menu rename changes breadcrumbs by itself (no second label list to keep in
 * step). Registration order:
 *
 * 1. each section's route (and its prefixes) with the section's name — the
 *    section lands there, and a prefix that serves no page of its own (like
 *    `/billing`) still reads as the section in the breadcrumbs;
 * 2. every sidebar link (groups recursed) with its own name, and its
 *    structural prefixes with the group's name (or the section's, for
 *    top-level links);
 * 3. a single-word section id that is itself the address of the section's hub
 *    page (`marketing` → `/marketing`).
 *
 * @module lib/nav/menu-label-index
 * @see apps/admin/src/components/layout/Breadcrumbs.tsx — consumer
 */

import { resolveLabel } from '@/config/ia/primitives';
import type { AdminIAConfig, SidebarItem } from '@/config/ia/schema';

/** Input of {@link menuLabelIndex}. */
export interface MenuLabelIndexInput {
    /** The validated IA config (`validatedConfig`). */
    readonly config: AdminIAConfig;
}

/** Registers a route and, first-wins, every structural prefix before it. */
const registerWithPrefixes = (
    labels: Map<string, string>,
    route: string,
    routeLabel: string,
    prefixLabel: string
): void => {
    if (!labels.has(route)) labels.set(route, routeLabel);
    const segments = route.split('/').filter(Boolean);
    let prefix = '';
    for (const segment of segments) {
        prefix += `/${segment}`;
        if (!labels.has(prefix)) labels.set(prefix, prefixLabel);
    }
};

/**
 * Builds the menu label index: sections, their structural prefixes, every
 * sidebar link with the name the menu shows, and the group names for the
 * prefixes the links live under.
 */
export function menuLabelIndex({ config }: MenuLabelIndexInput): ReadonlyMap<string, string> {
    const labels = new Map<string, string>();

    const registerLink = (
        item: SidebarItem,
        sectionLabel: string,
        groupLabel: string | undefined
    ): void => {
        if (item.type === 'separator') return;
        if (item.type === 'group') {
            const label = resolveLabel({ label: item.label });
            for (const child of item.items) {
                registerLink(child, sectionLabel, label);
            }
            return;
        }
        registerWithPrefixes(
            labels,
            item.route,
            resolveLabel({ label: item.label }),
            groupLabel ?? sectionLabel
        );
    };

    for (const section of Object.values(config.sections)) {
        const sectionLabel = resolveLabel({ label: section.label });
        for (const route of [section.route, section.defaultRoute]) {
            if (route !== undefined) {
                registerWithPrefixes(labels, route, sectionLabel, sectionLabel);
            }
        }
        // A single-word section id doubles as the address of the section's
        // hub page (e.g. `marketing` → `/marketing`).
        if (/^[a-z]+$/.test(section.id) && !labels.has(`/${section.id}`)) {
            labels.set(`/${section.id}`, sectionLabel);
        }
        if (section.sidebar === null) continue;
        const sidebar = config.sidebars[section.sidebar];
        if (!sidebar) continue;
        for (const item of sidebar.items) {
            registerLink(item, sectionLabel, undefined);
        }
    }

    return labels;
}
