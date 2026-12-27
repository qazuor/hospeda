/**
 * F6.13 (HOS-4241, AC-F6-6.2): no real route of the panel ever falls back to
 * the raw address segment.
 *
 * The test walks EVERY route file under `routes/_authed/` (read from file
 * names, the same rule the route guard uses), builds each route's address
 * with a sampled id, and asks the breadcrumb's label resolution for every
 * prefix of every address. A label is legitimate when it comes from the i18n
 * dictionaries (detail patterns, suffixes, the generic detail label) or from
 * the menu index — a plain-text result for a path the menu does not name is
 * the raw fallback the AC forbids.
 */

import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getLabelForPath } from '@/components/layout/Breadcrumbs';
import { validatedConfig } from '@/config/ia/validate';
import { menuLabelIndex } from '@/lib/nav/menu-label-index';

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

const MENU_LABELS = menuLabelIndex({ config: validatedConfig });

describe('no real route falls back to the raw segment (HOS-4241)', () => {
    it('every prefix of every real route resolves through the menu or a dictionary', () => {
        const files = collectRouteFiles(ROUTES_ROOT, '');
        expect(files.length).toBeGreaterThan(150);

        const failures: string[] = [];
        for (const file of files) {
            const pattern = addressPatternOf(file);
            const address = pattern.replaceAll(':param', SAMPLE_ID);
            for (const path of prefixesOf(address)) {
                const label = getLabelForPath(path);
                // A plain-text result is only legitimate when it IS the name
                // the menu gives that route — the raw fallback capitalizes the
                // segment, which never matches the menu's name.
                const legitimate =
                    label.type === 'i18n' ||
                    (label.type === 'text' && MENU_LABELS.get(path) === label.value);
                if (!legitimate) {
                    failures.push(
                        `${file}: ${path} → "${label.type === 'text' ? label.value : '?'}"`
                    );
                }
            }
        }
        expect(failures).toEqual([]);
    });

    it('reads the routes from file names, not from a generated tree', () => {
        // Spot-check two known addresses to prove the derivation is honest.
        expect(addressPatternOf('billing/subscriptions/$subscriptionId.pause.tsx')).toBe(
            '/billing/subscriptions/:param/pause'
        );
        expect(addressPatternOf('dashboard.lazy.tsx')).toBe('/dashboard');
        expect(collectRouteFiles(join(ROUTES_ROOT, 'ai'), 'ai/')).toContain(
            'ai/whatsapp-link-reviews/index.tsx'
        );
        expect(addressPatternOf('access/users/$id_.edit.tsx')).toBe('/access/users/:param/edit');
    });
});
