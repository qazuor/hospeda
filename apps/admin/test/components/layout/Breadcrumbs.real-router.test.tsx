/**
 * F6.13 (HOS-4241, AC-F6-6.2): no real route of the panel ever falls back to
 * the raw address segment, and every name it shows comes from the sidebar
 * (review H2 of the F6.13 pass).
 *
 * The test walks EVERY route file under `routes/_authed/` (read from file
 * names, the same rule the route guard uses), builds each route's address
 * with a sampled id, and asks the breadcrumb's label resolution for every
 * prefix of every address. The EXPECTATIONS are derived from the raw sidebar
 * config — the labels the sidebar itself shows — never from the index under
 * test: a link's own route must read as its sidebar label, the first step of
 * an address must read as the section of the screen being shown, and a deeper
 * structural prefix must read as the group the link lives under. An i18n
 * result (detail patterns, suffixes, the generic detail label) is legitimate
 * on its own.
 */

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getLabelForPath } from '@/components/layout/Breadcrumbs';
import { resolveLabel } from '@/config/ia/primitives';
import type { SidebarItem } from '@/config/ia/schema';
import { validatedConfig } from '@/config/ia/validate';

const ROUTES_ROOT = join(import.meta.dirname, '../../../src/routes/_authed');
const SAMPLE_ID = '123e4567-e89b-12d3-a456-426614174000';

/** Route files as `{ relative path }` pairs, walking the routes tree. */
function collectRouteFiles(dir: string, prefix: string): readonly string[] {
    const files: string[] = [];
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const relative = `${prefix}${entry.name}`;
        if (entry.isDirectory()) {
            files.push(...collectRouteFiles(join(dir, entry.name), `${relative}/`));
            continue;
        }
        if (!entry.name.endsWith('.tsx')) continue;
        if (/\.test\.|routeTree\.gen/.test(entry.name)) continue;
        if (relative.split('/').some((segment) => segment.startsWith('-'))) continue;
        files.push(relative);
    }
    return files;
}

/** The address a route file serves, from its name alone (the guard's rule). */
function addressPatternOf(relative: string): string {
    const withoutExtension = relative.replace(/\.tsx$/, '').replace(/\.lazy$/, '');
    const segments: string[] = [];
    for (const raw of withoutExtension.split('/')) {
        if (raw.startsWith('_')) continue;
        for (const part of raw.split('.')) {
            if (part === 'index') continue;
            if (part.startsWith('$')) {
                segments.push(':param');
                continue;
            }
            segments.push(part.replace(/_$/, ''));
        }
    }
    return `/${segments.join('/')}`;
}

/** Every prefix of a concrete address: `/a/b/c` → `/a`, `/a/b`, `/a/b/c`. */
function prefixesOf(address: string): readonly string[] {
    const segments = address.split('/').filter(Boolean);
    const paths: string[] = [];
    segments.forEach((_, index) => {
        paths.push(`/${segments.slice(0, index + 1).join('/')}`);
    });
    return paths;
}

// ---------------------------------------------------------------------------
// The expectations, read from the raw sidebar config (never from the index).
// ---------------------------------------------------------------------------

/** Link route → the label its sidebar shows. */
const LINK_LABELS = new Map<string, string>();
/** Link route → the label of the section the link belongs to. */
const LINK_SECTION_LABELS = new Map<string, string>();
/** Structural prefix deeper than the first segment → the group (or section) label. */
const GROUP_PREFIX_LABELS = new Map<string, string>();
/** Deeper prefix of a section address → the section label. */
const SECTION_PREFIX_LABELS = new Map<string, string>();
/** First real segment of a section's territory → the section label. */
const SECTION_FIRST_SEGMENT = new Map<string, string>();
/** Single-word section id hub → the section label. */
const SECTION_HUB = new Map<string, string>();

for (const section of Object.values(validatedConfig.sections)) {
    const sectionLabel = resolveLabel({ label: section.label });
    if (/^[a-z]+$/.test(section.id)) SECTION_HUB.set(`/${section.id}`, sectionLabel);
    for (const route of [section.route, section.defaultRoute]) {
        if (route === undefined) continue;
        const segments = route.split('/').filter(Boolean);
        if (segments.length > 1 && !SECTION_FIRST_SEGMENT.has(`/${segments[0]}`)) {
            SECTION_FIRST_SEGMENT.set(`/${segments[0]}`, sectionLabel);
        }
        let prefix = '';
        for (let index = 0; index < segments.length; index += 1) {
            prefix += `/${segments[index]}`;
            if (index === 0) continue;
            if (!SECTION_PREFIX_LABELS.has(prefix)) SECTION_PREFIX_LABELS.set(prefix, sectionLabel);
        }
    }
    if (section.sidebar === null) continue;
    const sidebar = validatedConfig.sidebars[section.sidebar];
    if (!sidebar) continue;
    const walk = (items: readonly SidebarItem[], groupLabel: string | undefined): void => {
        for (const item of items) {
            if (item.type === 'separator') continue;
            if (item.type === 'group') {
                walk(item.items, resolveLabel({ label: item.label }));
                continue;
            }
            const label = resolveLabel({ label: item.label });
            if (!LINK_LABELS.has(item.route)) LINK_LABELS.set(item.route, label);
            if (!LINK_SECTION_LABELS.has(item.route)) {
                LINK_SECTION_LABELS.set(item.route, sectionLabel);
            }
            const segments = item.route.split('/').filter(Boolean);
            let prefix = '';
            for (let index = 0; index < segments.length; index += 1) {
                prefix += `/${segments[index]}`;
                if (index === 0) continue;
                if (!GROUP_PREFIX_LABELS.has(prefix)) {
                    GROUP_PREFIX_LABELS.set(prefix, groupLabel ?? sectionLabel);
                }
            }
        }
    };
    walk(sidebar.items, undefined);
}

/** The section of a screen address, from the raw config: its longest sidebar link. */
function sectionOfAddress(address: string): string | undefined {
    let best: { readonly depth: number; readonly label: string } | undefined;
    for (const [route, label] of LINK_SECTION_LABELS) {
        if (route !== address && !address.startsWith(`${route}/`)) continue;
        const depth = route.split('/').filter(Boolean).length;
        if (best === undefined || depth > best.depth) best = { depth, label };
    }
    if (best !== undefined) return best.label;
    const segments = address.split('/').filter(Boolean);
    return segments.length > 0 ? SECTION_FIRST_SEGMENT.get(`/${segments[0]}`) : undefined;
}

describe('no real route falls back to the raw segment (HOS-4241)', () => {
    it('every prefix of every real route reads as its sidebar (or dictionary) name', () => {
        const files = collectRouteFiles(ROUTES_ROOT, '');
        expect(files.length).toBeGreaterThan(150);

        const failures: string[] = [];
        for (const file of files) {
            const pattern = addressPatternOf(file);
            const address = pattern.replaceAll(':param', SAMPLE_ID);
            for (const path of prefixesOf(address)) {
                const label = getLabelForPath(path, undefined, address);
                if (label.type === 'i18n') continue;
                // A link's own route reads as the sidebar shows it; a first
                // segment reads as the section of the current screen (its
                // territory's first segment or the id hub back it up); a
                // deeper structural prefix reads as its group (or section).
                const isDeeper = path.slice(1).includes('/');
                const expected =
                    LINK_LABELS.get(path) ??
                    (isDeeper ? undefined : (sectionOfAddress(address) ?? SECTION_HUB.get(path))) ??
                    GROUP_PREFIX_LABELS.get(path) ??
                    SECTION_PREFIX_LABELS.get(path);
                if (expected === undefined || label.value !== expected) {
                    failures.push(
                        `${file}: ${path} → "${label.value}" (expected ${expected ?? 'a dictionary name'})`
                    );
                }
            }
        }
        expect(failures).toEqual([]);
    });

    it('the first step of every sidebar link reads as its section (H2)', () => {
        const failures: string[] = [];
        for (const [route, sectionLabel] of LINK_SECTION_LABELS) {
            const segments = route.split('/').filter(Boolean);
            if (segments.length < 2) continue;
            const firstStep = `/${segments[0]}`;
            const label = getLabelForPath(firstStep, undefined, route);
            // The section owns the first step unless the step is itself a menu
            // page of the same section (its list link): then the menu's name
            // for that page wins, as it wins on its own route.
            const expected = LINK_LABELS.get(firstStep) ?? sectionLabel;
            if (label.type !== 'text' || label.value !== expected) {
                failures.push(
                    `${route}: ${firstStep} → "${label.type === 'text' ? label.value : '?'}" (expected ${expected})`
                );
            }
        }
        // `/platform` is shared by several sections: it follows the screen —
        // the location duplicates page reads «Pendientes», never «Clientes y cobros».
        const shared = getLabelForPath('/platform', undefined, '/platform/location-duplicates');
        expect(shared).toEqual({ type: 'text', value: 'Pendientes' });
        expect(failures).toEqual([]);
    });

    it('a sidebar link reads as its own sidebar label, wherever it is (H2)', () => {
        for (const [route, linkLabel] of LINK_LABELS) {
            const label = getLabelForPath(route, undefined, route);
            expect(label, route).toEqual({ type: 'text', value: linkLabel });
        }
    });

    it('reads the routes from file names, not from a generated tree', () => {
        // Spot-check two known addresses to prove the derivation is honest.
        expect(addressPatternOf('clientes/suscripciones/$subscriptionId.pause.tsx')).toBe(
            '/clientes/suscripciones/:param/pause'
        );
        expect(addressPatternOf('dashboard.lazy.tsx')).toBe('/dashboard');
        expect(collectRouteFiles(join(ROUTES_ROOT, 'ai'), 'ai/')).toContain(
            'ai/whatsapp-link-reviews/index.tsx'
        );
        expect(addressPatternOf('access/users/$id_.edit.tsx')).toBe('/access/users/:param/edit');
    });
});
