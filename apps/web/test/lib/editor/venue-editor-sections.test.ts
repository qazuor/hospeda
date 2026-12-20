/**
 * @file venue-editor-sections.test.ts
 * @description Guards the venue editor's section registry (HOS-1080,
 * HOS-895, HOS-1041, HOS-1042).
 *
 * The registry is the single source the nav, the hub and the breadcrumbs all
 * read, so a mistake here is a mistake on three surfaces at once. The one that
 * matters most is the vertical split: a section a restaurant has no fields for
 * must not merely be hidden from its nav, it must not exist for it, or the
 * route stays reachable by typing the URL.
 */

import { describe, expect, it } from 'vitest';
import { buildEditorHubUrl, findEditorSectionBySlug } from '@/lib/editor/editor-registry';
import {
    buildListingEditorRegistry,
    buildListingEditorSections
} from '@/lib/editor/listing-editor-registry';
import {
    LISTING_EDITOR_GROUP_LABEL_KEYS,
    LISTING_EDITOR_SECTION_GROUPS
} from '@/lib/editor/listing-editor-sections';

/** Empty state map: every catalog section is present (the API always sends all ids). */
const sectionStates = {};

const venue = buildListingEditorSections({ vertical: 'venue', sectionStates });
const experience = buildListingEditorSections({ vertical: 'experience', sectionStates });

describe('buildVenueEditorSections: the vertical split', () => {
    it('should give a restaurant NEITHER of the experience-only sections', () => {
        // Not "hidden": absent. `findEditorSectionBySlug` then misses, and the
        // resolver's unknown-slug branch redirects to the hub, which stops a
        // typed URL from rendering a page whose every field the API strips.
        expect(venue.map((section) => section.id)).not.toContain('meetingPoint');
        expect(venue.map((section) => section.id)).not.toContain('practicalInfo');
    });

    it('should make the experience-only slugs unresolvable on a venue registry', () => {
        const registry = buildListingEditorRegistry({ vertical: 'venue', sectionStates });

        expect(findEditorSectionBySlug({ registry, slug: 'punto-de-encuentro' })).toBeUndefined();
        expect(findEditorSectionBySlug({ registry, slug: 'datos-practicos' })).toBeUndefined();
    });

    it('should give a restaurant the three sections only it has', () => {
        expect(venue.map((section) => section.id)).toContain('menu');
        expect(venue.map((section) => section.id)).toContain('dailySpecials');
        expect(venue.map((section) => section.id)).toContain('venueEvents');
    });

    it('should differ from the experience list by exactly the venue-only sections', () => {
        const extra = venue
            .map((section) => section.id)
            .filter((id) => !experience.some((section) => section.id === id));

        // Asserted as an exact list rather than N `toContain`s so a FOURTH cannot
        // be added without this failing and someone deciding whether an
        // experience should have it. `promotions` is shared since HOS-2705.
        // HOS-2275: `reservations`; HOS-2277/2278: `birthday` (venue only, last in the catalog order).
        expect(extra).toEqual([
            'location',
            'menu',
            'dailySpecials',
            'venueEvents',
            'nightInfo',
            'reservations',
            'birthday'
        ]);
    });

    it('should place the venue-only run in order, ending at the FAQ page', () => {
        const ids = venue.map((section) => section.id);

        expect(ids.indexOf('menu')).toBe(ids.indexOf('dailySpecials') - 1);
        expect(ids.indexOf('dailySpecials')).toBe(ids.indexOf('venueEvents') - 1);
        expect(ids.indexOf('venueEvents')).toBe(ids.indexOf('promotions') - 1);
        expect(ids.indexOf('promotions')).toBe(ids.indexOf('faqs') - 1);
    });

    it('should place nightInfo after the FAQ page and in the property group', () => {
        const ids = venue.map((section) => section.id);
        const nightInfo = venue.find((section) => section.id === 'nightInfo');

        expect(ids.indexOf('nightInfo')).toBe(ids.indexOf('faqs') + 1);
        expect(nightInfo?.group).toBe('property');
    });

    it('should resolve the menú-del-día slug on a venue registry', () => {
        const registry = buildListingEditorRegistry({ vertical: 'venue', sectionStates });

        expect(findEditorSectionBySlug({ registry, slug: 'menu-del-dia' })?.id).toBe(
            'dailySpecials'
        );
    });
});

describe('buildVenueEditorSections: registry shape', () => {
    it('should give every section a distinct id and a distinct slug', () => {
        expect(new Set(venue.map((section) => section.id)).size).toBe(venue.length);
        expect(new Set(venue.map((section) => section.slug)).size).toBe(venue.length);
    });

    it('should give every section an i18n label key, never a literal', () => {
        for (const section of venue) {
            expect(section.labelKey).toMatch(/^listing\.owner\.editor\./);
        }
    });

    it('should use URL-safe, lowercase slugs', () => {
        for (const section of venue) {
            expect(section.slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
        }
    });

    it('should put every section in a declared group', () => {
        for (const section of venue) {
            expect(LISTING_EDITOR_SECTION_GROUPS).toContain(section.group);
        }
    });

    it('should label every declared group', () => {
        for (const group of LISTING_EDITOR_SECTION_GROUPS) {
            expect(LISTING_EDITOR_GROUP_LABEL_KEYS[group]).toMatch(
                /^listing\.owner\.editor\.group\./
            );
        }
    });

    it('should carry no runtime visibility key', () => {
        for (const section of venue) {
            expect(section.visibilityKey).toBeUndefined();
        }
    });
});

describe('buildVenueEditorRegistry: paths', () => {
    it('should put the hub under the venue vertical', () => {
        expect(
            buildEditorHubUrl({
                locale: 'es',
                registry: buildListingEditorRegistry({ vertical: 'venue', sectionStates }),
                entityId: 'abc'
            })
        ).toBe('/es/mi-cuenta/comercio/venue/abc/editar/');
    });

    it('should point the breadcrumb index at the list of its own vertical (HOS-2559)', () => {
        const venue = buildListingEditorRegistry({ vertical: 'venue', sectionStates });
        expect(venue.indexPath).toBe('mi-cuenta/comercio?vertical=venue');
        expect(venue.indexLabelKey).toBe('account.nav.myVenues');
        const experience = buildListingEditorRegistry({ vertical: 'experience', sectionStates });
        expect(experience.indexPath).toBe('mi-cuenta/comercio?vertical=experience');
        expect(experience.indexLabelKey).toBe('account.nav.myExperiences');
    });
});

describe('HOS-2101 — the AI questions page', () => {
    it('should close the list as a content page on both verticals', () => {
        for (const vertical of ['venue', 'experience'] as const) {
            const sections = buildListingEditorSections({ vertical, sectionStates });

            expect(sections.at(-1)).toEqual({
                id: 'aiQuestions',
                slug: 'preguntas-ia',
                group: 'content',
                labelKey: 'listing.owner.editor.sectionNav.aiQuestions',
                saveModel: 'auto'
            });
        }
    });
});
