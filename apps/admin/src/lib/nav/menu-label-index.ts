/**
 * menu-label-index — `route → menu name` read from the validated IA config
 * (HOS-4241, AC-F6-6.2 and AC-F6-6.3).
 *
 * The breadcrumbs, the search palette and the phone bar all need the name the
 * menu uses for a screen; this index is the one place that derives it, so a
 * menu rename changes breadcrumbs by itself (no second label list to keep in
 * step). Registration order (review H2 of the F6.13 pass):
 *
 * 1. every sidebar link first — a link wins for its own route, so
 *    `/access/users` reads «Todos los usuarios» (the name the menu shows) even
 *    where the section lands on it, and its deeper prefixes read as the group
 *    the link lives under;
 * 2. every section afterwards — its route, its deeper prefixes and its
 *    single-word id hub read as the section wherever no link took them.
 *
 * The FIRST segment of an address is shared territory (several sections can
 * put links under `/platform`, `/content` or `/tags`), so it is not fixed at
 * build time: the consumer asks {@link MenuLabelIndex.sectionLabelFor} with
 * the screen it is standing on, and a shared prefix reads as the section of
 * the current screen — `/platform/location-duplicates` reads «Pendientes», never the
 * first section that happened to register under `/platform`.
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

/** What the index answers: exact labels and the section that owns a screen. */
export interface MenuLabelIndex {
    /**
     * The label the menu shows for an exact route (a link's own route wins),
     * or for a structural prefix deeper than the first segment.
     */
    get(path: string): string | undefined;
    /**
     * The name of the section that owns a screen address: the section whose
     * sidebar holds the longest link route that prefixes it (its own routes
     * back the answer when no link does).
     */
    sectionLabelFor(path: string): string | undefined;
}

/** Whether `path` is `route` itself or sits under it at a segment boundary. */
const isWithin = (path: string, route: string): boolean =>
    route === path || path.startsWith(`${route}/`);

/**
 * Builds the menu label index: sidebar links first (a link beats the section
 * for its own route), sections afterwards, and the section-ownership lookup
 * that resolves shared first segments per current screen.
 */
export function menuLabelIndex({ config }: MenuLabelIndexInput): MenuLabelIndex {
    const labels = new Map<string, string>();
    const sectionLabels = new Map<string, string>();
    /** Every sidebar link with the section it belongs to. */
    const linkOwners: { readonly route: string; readonly sectionId: string }[] = [];
    /** Every section address (`route` and `defaultRoute`). */
    const sectionAddresses: { readonly route: string; readonly sectionId: string }[] = [];

    /** Registers the structural prefixes of `route`; the first segment stays open. */
    const registerPrefixes = (route: string, deeperLabel: string): void => {
        const segments = route.split('/').filter(Boolean);
        let prefix = '';
        for (let index = 0; index < segments.length; index += 1) {
            prefix += `/${segments[index]}`;
            // The first segment is shared territory: it is not fixed here.
            if (index === 0) continue;
            if (!labels.has(prefix)) labels.set(prefix, deeperLabel);
        }
    };

    // 1. The links: a link wins for its own route (H2). Their prefixes wait for the last link,
    //    so a link of another section never loses its own route to one of them.
    const linkPrefixes: { readonly route: string; readonly label: string }[] = [];
    for (const section of Object.values(config.sections)) {
        const sectionLabel = resolveLabel({ label: section.label });
        sectionLabels.set(section.id, sectionLabel);
        if (section.sidebar === null) continue;
        const sidebar = config.sidebars[section.sidebar];
        if (!sidebar) continue;
        const walk = (items: readonly SidebarItem[], groupLabel: string | undefined): void => {
            for (const item of items) {
                if (item.type === 'separator') continue;
                if (item.type === 'group') {
                    walk(item.items, resolveLabel({ label: item.label }));
                    continue;
                }
                if (!labels.has(item.route)) {
                    labels.set(item.route, resolveLabel({ label: item.label }));
                }
                linkOwners.push({ route: item.route, sectionId: section.id });
                linkPrefixes.push({ route: item.route, label: groupLabel ?? sectionLabel });
            }
        };
        walk(sidebar.items, undefined);
    }
    for (const { route, label } of linkPrefixes) registerPrefixes(route, label);

    // 2. The sections: their address reads as the section wherever no link
    //    took it first, their deeper prefixes back the group labels, and the
    //    first real segment of their territory backs the shared first segment
    //    when no link of the section prefixes the screen (an orphan page like
    //    `/plataforma/flags` still reads «Plataforma»).
    for (const section of Object.values(config.sections)) {
        const sectionLabel = sectionLabels.get(section.id);
        if (sectionLabel === undefined) continue;
        for (const route of [section.route, section.defaultRoute]) {
            if (route === undefined) continue;
            if (!labels.has(route)) labels.set(route, sectionLabel);
            sectionAddresses.push({ route, sectionId: section.id });
            const segments = route.split('/').filter(Boolean);
            if (segments.length > 1) {
                const firstSegment = `/${segments[0]}`;
                if (!sectionAddresses.some((owner) => owner.route === firstSegment)) {
                    sectionAddresses.push({ route: firstSegment, sectionId: section.id });
                }
            }
            registerPrefixes(route, sectionLabel);
        }
        // A single-word section id doubles as the address of the section's
        // hub page (e.g. `marketing` → `/marketing`).
        if (/^[a-z]+$/.test(section.id) && !labels.has(`/${section.id}`)) {
            labels.set(`/${section.id}`, sectionLabel);
        }
    }

    /** The section owning `path` by the longest matching route of `owners`. */
    const longestOwner = (
        path: string,
        owners: readonly { readonly route: string; readonly sectionId: string }[]
    ): string | undefined => {
        let best: { readonly depth: number; readonly sectionId: string } | undefined;
        for (const { route, sectionId } of owners) {
            if (!isWithin(path, route)) continue;
            const depth = route.split('/').filter(Boolean).length;
            if (best === undefined || depth > best.depth) best = { depth, sectionId };
        }
        return best?.sectionId;
    };

    return {
        get: (path: string): string | undefined => labels.get(path),
        sectionLabelFor: (path: string): string | undefined => {
            const sectionId =
                longestOwner(path, linkOwners) ?? longestOwner(path, sectionAddresses);
            return sectionId === undefined ? undefined : sectionLabels.get(sectionId);
        }
    };
}
