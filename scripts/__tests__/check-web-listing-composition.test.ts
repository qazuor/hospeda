/**
 * @fileoverview `check:web-listing-composition` (HOS-2808 T-7.3): the real tree passes, every
 * rule fails on one overlaid defect, the directory scans fail when their directory is absent
 * or emptied, and the in-file cases of the deleted vitest originals still hold.
 */
import { describe, expect, it } from 'vitest';
import { run, WEB_LISTING_COMPOSITION_RULES } from '../check-web-listing-composition.js';
import {
    findGlyphs,
    importsReplaced,
    RAW_CATALOG_CALL,
    templateOf
} from '../web-source-contracts/rules-listing.js';
import {
    emptied,
    type OverlayEdit,
    overlay,
    SHARED_CACHE
} from './helpers/package-scanners-overlay.js';

const SRC = 'apps/web/src';
const ACCOMMODATION = `${SRC}/pages/[lang]/alojamientos/[slug].astro`;
const EXPERIENCE = `${SRC}/pages/[lang]/experiencias/[slug].astro`;
const PLANT = 'zz-planted-fixture';

/** The violations of one rule over an overlay. */
function violationsOf(id: string, edits: readonly OverlayEdit[]): readonly string[] {
    const rule = WEB_LISTING_COMPOSITION_RULES.find((candidate) => candidate.id === id);
    if (rule === undefined) throw new Error(`no rule ${id}`);
    return (
        run({ rules: [rule], overrides: overlay(edits), cache: SHARED_CACHE }).results[0]
            ?.violations ?? []
    );
}

const sub = (path: string, from: string, to: string, all = false): OverlayEdit => ({
    path,
    from,
    to,
    all
});

/** rule id → the edits that must make it fail. */
const MUTATIONS: Readonly<Record<string, readonly OverlayEdit[]>> = {
    'listing-action-bar-presence': [
        sub(EXPERIENCE, '    <ListingContactBar', '    {hasChannel && (<ListingContactBar')
    ],
    'listing-whatsapp-brand-mark': [
        sub(
            `${SRC}/components/listing/contact/ListingContactActions.tsx`,
            '<WhatsappIcon',
            '<WhatsappLogo'
        )
    ],
    'accommodation-listing-catalog-via-helper': [
        {
            path: `${SRC}/pages/[lang]/alojamientos/${PLANT}.ts`,
            add: 'const items = await amenitiesApi.list({ pageSize: 100 });'
        }
    ],
    'listing-detail-shared-components': [
        { path: `${SRC}/components/venue/VenueAddress.astro`, add: '---\n---\n<address />' }
    ],
    'listing-detail-no-glyph-icons': [
        { path: `${SRC}/components/listing/${PLANT}.astro`, add: '<span>★</span>' }
    ]
};

describe('check:web-listing-composition over the real tree', () => {
    it('passes', () => {
        const { exitCode, results, output } = run({ cache: SHARED_CACHE });
        expect(results.filter((result) => result.violations.length > 0)).toEqual([]);
        expect(exitCode).toBe(0);
        expect(output).toContain(`OK: ${WEB_LISTING_COMPOSITION_RULES.length} rule(s) passed.`);
    });

    it('carries unique ids, each origin an apps/web test path', () => {
        const ids = WEB_LISTING_COMPOSITION_RULES.map((rule) => rule.id);
        expect(new Set(ids).size).toBe(ids.length);
        for (const { origin } of WEB_LISTING_COMPOSITION_RULES)
            expect(origin).toMatch(/^apps\/web\/test\//);
    });
});

describe('one failing fixture per rule', () => {
    it('covers every rule', () => {
        expect(Object.keys(MUTATIONS).sort()).toEqual(
            WEB_LISTING_COMPOSITION_RULES.map((rule) => rule.id).sort()
        );
    });

    it.each(Object.entries(MUTATIONS))('%s fails on its defect', (id, edits) => {
        const violations = violationsOf(id, edits);
        expect(violations.length).toBeGreaterThan(0);
        expect(violations.join('\n')).not.toMatch(/^the rule threw/m);
    });
});

describe.each([
    ['accommodation-listing-catalog-via-helper', `${SRC}/pages/[lang]/alojamientos`],
    ['listing-detail-shared-components', SRC],
    ['listing-detail-no-glyph-icons', `${SRC}/components/listing`]
])('%s over %s', (id, dir) => {
    it('fails when the directory is absent', () => {
        expect(violationsOf(id, [{ path: dir, remove: true }]).length).toBeGreaterThan(0);
    });

    it('fails when the directory is emptied', () => {
        expect(violationsOf(id, emptied(dir)).length).toBeGreaterThan(0);
    });
});

describe('ported cases and branches', () => {
    it('listing-action-bar-presence: a second mount, a per-viewer prop and a Comparar on experience fail', () => {
        expect(
            violationsOf('listing-action-bar-presence', [
                sub(
                    EXPERIENCE,
                    '    <ListingContactBar',
                    '    <ListingContactBar vertical="x" />\n    <ListingContactBar'
                )
            ]).join('\n')
        ).toContain('2 time(s)');
        expect(
            violationsOf('listing-action-bar-presence', [
                sub(
                    EXPERIENCE,
                    '    <ListingContactBar',
                    '    <ListingContactBar\n        compare={x}'
                )
            ]).join('\n')
        ).toContain('only the accommodation bar carries Comparar');
        expect(
            violationsOf('listing-action-bar-presence', [
                sub(
                    ACCOMMODATION,
                    '<ListingContactBar',
                    '<ListingContactBar\n        isFavorited={fav}'
                )
            ]).join('\n')
        ).toContain('a per-viewer value crosses into the bar');
    });

    it('templateOf drops the frontmatter and both comment forms', () => {
        const template = templateOf('---\nconst a = 1;\n---\n<!-- x --><div>{/* y */}</div>');
        expect(template).toBe('\n<div></div>');
    });

    it('accommodation-listing-catalog-via-helper: matches the formatting variants', () => {
        expect(RAW_CATALOG_CALL.test('await amenitiesApi.list({})')).toBe(true);
        expect(RAW_CATALOG_CALL.test('featuresApi\n  .list({})')).toBe(true);
        expect(RAW_CATALOG_CALL.test('amenitiesApi?.list()')).toBe(true);
        expect(RAW_CATALOG_CALL.test("featuresApi['list']()")).toBe(true);
        expect(RAW_CATALOG_CALL.test('fetchAccommodationFilterAmenities()')).toBe(false);
    });

    it('listing-detail-shared-components: an import of a replaced component fails, by alias or relative path', () => {
        expect(
            importsReplaced(
                `${SRC}/pages/x.astro`,
                "import H from '@/components/venue/VenueDetailHeader.astro';"
            )
        ).toBe(true);
        expect(
            importsReplaced(
                `${SRC}/components/venue/x.astro`,
                "import H from './VenueAddress.astro';"
            )
        ).toBe(true);
        expect(
            importsReplaced(`${SRC}/components/venue/x.astro`, "import H from './VenueCard.astro';")
        ).toBe(false);
        expect(
            violationsOf('listing-detail-shared-components', [
                sub(EXPERIENCE, 'buildExperienceLocation({', 'buildLocation({', true)
            ]).join('\n')
        ).toContain('missing buildExperienceLocation({');
    });

    it.each([
        ['a star', '<span>★</span>'],
        ['an emoji', '<span>🎒</span>'],
        ['a check emoji', '<span>✅</span>'],
        ['an arrow', 'label={menuLabel + " ↗"}'],
        ['an entity', '<span>&#9733;</span>'],
        ['a CSS arrow', "content: '→';"],
        ['a CSS escape', "content: '\\2192';"]
    ])('the glyph matcher flags %s', (_label, line) => {
        expect(findGlyphs(line)).toHaveLength(1);
    });

    it('the glyph matcher ignores glyphs inside comments', () => {
        expect(findGlyphs('/* the old ★ */\n<!-- 📍 -->\n// → was here')).toEqual([]);
    });

    it('listing-detail-no-glyph-icons: a glyph in a component the experience page imports fails', () => {
        expect(
            violationsOf('listing-detail-no-glyph-icons', [
                sub(
                    `${SRC}/components/experience/ExperiencePreparation.astro`,
                    '---\n',
                    '---\nconst star = "★";\n'
                )
            ]).join('\n')
        ).toContain('ExperiencePreparation.astro: glyph');
    });
});
