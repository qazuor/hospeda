/**
 * @file AccommodationTypeBadge.test.ts
 * @description Source-reading tests for the shared AccommodationTypeBadge —
 * the single source of truth for the accommodation-type pill across the app.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { getAccommodationTypeLabel } from '../../../../src/lib/colors';
import { createTranslations } from '../../../../src/lib/i18n';

const src = readFileSync(
    resolve(__dirname, '../../../../src/components/shared/ui/AccommodationTypeBadge.astro'),
    'utf8'
);

describe('AccommodationTypeBadge.astro', () => {
    it.each([
        ['es', 'Departamento'],
        ['en', 'Apartment'],
        ['pt', 'Apartamento']
    ] as const)('resolves the %s apartment label as %s', (locale, expected) => {
        const { t } = createTranslations(locale);

        const label = getAccommodationTypeLabel({ type: 'apartment', t });

        expect(label).toBe(expected);
    });

    describe('imports + helpers', () => {
        it('imports getAccommodationTypeIcon (per-type icon)', () => {
            expect(src).toContain('getAccommodationTypeIcon');
        });

        it('imports getAccommodationTypeLabel (i18n label)', () => {
            expect(src).toContain('getAccommodationTypeLabel');
        });

        it('imports createTranslations from i18n', () => {
            expect(src).toContain('createTranslations');
        });
    });

    describe('props contract', () => {
        it('declares a Props interface', () => {
            expect(src).toContain('interface Props');
        });

        it('accepts a readonly type prop (string, case-insensitive)', () => {
            expect(src).toContain('readonly type: string');
        });

        it('accepts a readonly locale prop typed as SupportedLocale', () => {
            expect(src).toContain('readonly locale: SupportedLocale');
        });

        it('accepts an optional size prop limited to xs | sm', () => {
            expect(src).toMatch(/readonly size\?:\s*'xs'\s*\|\s*'sm'/);
        });

        it('accepts an optional class prop for ancestor-driven overrides', () => {
            expect(src).toContain('readonly class?:');
        });

        it('accepts an optional href prop (renders as <a> when present)', () => {
            expect(src).toContain('readonly href?: string');
        });
    });

    describe('anchor mode', () => {
        it('renders an <a> element when href is provided', () => {
            expect(src).toMatch(/href \? \(\s*<a/);
        });

        it('renders a <span> when no href is provided', () => {
            expect(src).toMatch(/\) : \(\s*<span/);
        });

        it('adds the interactive modifier class when href is set', () => {
            expect(src).toContain("'acc-type-badge--interactive'");
        });

        it('defines tap-target min-height + hover lift for the anchor variant', () => {
            expect(src).toMatch(/a\.acc-type-badge[\s\S]*?min-height/);
            expect(src).toMatch(/a\.acc-type-badge:hover[\s\S]*?translateY/);
        });

        it('exposes a focus-visible outline for keyboard navigation', () => {
            expect(src).toMatch(/a\.acc-type-badge:focus-visible[\s\S]*?outline/);
        });
    });

    describe('rendering', () => {
        it('renders the leading icon resolved from the type (decorative span variant)', () => {
            expect(src).toMatch(/<Icon\s+size=\{iconSize\}/);
            expect(src).toContain('weight="bold"');
        });

        it('marks the icon as decorative via aria-hidden', () => {
            expect(src).toMatch(/<Icon[\s\S]*?aria-hidden="true"/);
        });

        it('lowercases the type before resolving icon and label', () => {
            expect(src).toContain('type.toLowerCase()');
        });

        it('renders the base class plus the shared type-badge look (HOS-2962)', () => {
            expect(src).toContain("'acc-type-badge'");
            expect(src).toContain("'type-badge'");
        });

        it('uses smaller icon (14px) for the xs density and 16px for sm', () => {
            expect(src).toMatch(/iconSize\s*=\s*size === 'xs' \? 14 : 16/);
        });
    });

    describe('shared type-badge look (HOS-2962)', () => {
        const styles = src.split('<style>')[1] ?? '';

        it('declares no surface of its own for the decorative variant', () => {
            expect(styles).not.toMatch(/^\s*\.acc-type-badge\s*\{/m);
            expect(styles).not.toContain('--brand-primary-dark');
            expect(styles).not.toContain('uppercase');
        });

        it('does not import the per-type colour helper', () => {
            expect(src).not.toContain('getAccommodationTypeColorSolid');
        });
    });

    describe('a11y / motion', () => {
        it('disables transitions under prefers-reduced-motion', () => {
            expect(src).toMatch(/prefers-reduced-motion:\s*reduce[\s\S]*?transition:\s*none/);
        });
    });

    describe('BETA-113 — quick-filter chip visual unification (interactive anchor variant)', () => {
        it('restores the leading per-type icon in the interactive anchor branch (owner decision: icon on every chip)', () => {
            // The anchor branch (href ? ( <a> ... </a> )) must render both the
            // <Icon> and the label span, same as the decorative span branch.
            // Slice the source between the two branch markers to assert on the
            // anchor branch in isolation.
            const anchorBranchStart = src.indexOf('href ? (');
            const anchorBranchEnd = src.indexOf(') : (');
            expect(anchorBranchStart).toBeGreaterThan(-1);
            expect(anchorBranchEnd).toBeGreaterThan(anchorBranchStart);
            const anchorBranch = src.slice(anchorBranchStart, anchorBranchEnd);
            expect(anchorBranch).toContain('<Icon');
            expect(anchorBranch).toContain('acc-type-badge__label');
        });

        it('uses the canonical size (font-size + padding) for the anchor variant, matching FilterChips/destinos', () => {
            expect(src).toMatch(/a\.acc-type-badge\s*\{[^}]*font-size:\s*var\(--text-body-sm\)/);
            expect(src).toMatch(/a\.acc-type-badge\s*\{[^}]*padding:\s*6px 16px/);
        });

        it('uses the canonical neutral --core-card surface at rest for the anchor variant', () => {
            expect(src).toMatch(
                /a\.acc-type-badge\s*\{[^}]*background-color:\s*var\(--core-card\)/
            );
        });

        it('uses a subtle --border token for the anchor variant (not the solid brand-primary pill)', () => {
            expect(src).toMatch(/a\.acc-type-badge\s*\{[^}]*border:\s*1px solid var\(--border/);
        });

        it('uses the canonical solid --brand-accent surface on hover for the anchor variant', () => {
            expect(src).toMatch(
                /a\.acc-type-badge:hover\s*\{[^}]*background-color:\s*var\(--brand-accent\)/
            );
            expect(src).toMatch(
                /a\.acc-type-badge:hover\s*\{[^}]*color:\s*var\(--accent-foreground/
            );
        });

        it('drops the uppercase/bold decorative treatment for the anchor variant', () => {
            expect(src).toMatch(/a\.acc-type-badge\s*\{[^}]*text-transform:\s*none/);
            expect(src).toMatch(/a\.acc-type-badge\s*\{[^}]*font-weight:\s*500/);
        });
    });
});
