/**
 * @file listing-compare-pages.hos3128.test.ts
 * @description Source assertions for the venue and experience comparator
 * wiring (HOS-3128): the comparison pages, the listing pages, the cards and the
 * detail pages. `.astro` files cannot be rendered in Vitest, so, like the
 * accommodation compare-bar test, these read the source.
 */

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(__dirname, '../../src');
const read = (path: string): string => readFileSync(resolve(SRC, path), 'utf8');

const VERTICALS = [
    {
        vertical: 'venue',
        folder: 'comer-y-salir',
        card: 'components/venue/VenueCard.astro',
        islandRule: 'components/venue/VenueCard.css'
    },
    {
        vertical: 'experience',
        folder: 'experiencias',
        card: 'components/experience/ExperienceCard.astro',
        islandRule: 'components/experience/ExperienceCard.astro'
    }
] as const;

describe.each(VERTICALS)('$vertical comparison page', ({ vertical, folder }) => {
    const page = read(`pages/[lang]/${folder}/comparar/index.astro`);

    it('is SSR and noindex, like the accommodation one', () => {
        expect(page).toContain('export const prerender = false;');
        expect(page).toContain('noindex={true}');
        expect(page).toContain('showSidebar={false}');
    });

    it('hydrates the vertical matrix and count client-only', () => {
        expect(page).toContain('<ListingComparisonMatrix');
        expect(page).toContain(`vertical="${vertical}"`);
        expect(page).toContain(
            `<CompareCount client:only="react" locale={locale} vertical="${vertical}" />`
        );
        expect(page).toContain('client:only="react"');
    });

    it('is session-blind: it never reads the session, the user or the cookies', () => {
        expect(page).not.toMatch(
            /Astro\.locals\.(user|session)|Astro\.cookies|Astro\.request\.headers/
        );
    });

    it('reads its copy from the vertical comparison namespace', () => {
        expect(page).toContain(`t('${vertical}.comparison.page.heading')`);
        expect(page).not.toContain('accommodations.comparison');
    });

    it('does not mount the floating bar (the whole selection is on the page)', () => {
        expect(page).not.toContain('<CompareBar');
    });
});

describe.each(VERTICALS)('$vertical listing and card wiring', ({
    vertical,
    folder,
    card,
    islandRule
}) => {
    it('the card mounts the whole-card selection overlay for its own vertical', () => {
        const source = read(card);

        expect(source).toContain(`<CompareCardOverlay vertical="${vertical}"`);
        expect(read('components/shared/compare/CompareCardOverlay.astro')).toContain(
            '<CompareCardSelect\n\tclient:idle'
        );
        // The wrapper collapses out of the flex flow while compare mode is off.
        expect(read(islandRule)).toMatch(/> :global\(astro-island\) \{\s*display: contents;/);
    });

    it.each([
        `pages/[lang]/${folder}/index.astro`,
        folder === 'comer-y-salir'
            ? 'pages/[lang]/comer-y-salir/rubro/[rubro]/index.astro'
            : 'pages/[lang]/experiencias/tipo/[type]/index.astro'
    ])('%s mounts the vertical compare toggle and bar', (path) => {
        const source = read(path);

        expect(source).toContain(`compareVertical="${vertical}"`);
        expect(source).toContain(
            `<CompareModeControls slot="page-header" locale={locale} vertical="${vertical}" />`
        );
    });

    it('the detail page mounts the vertical bar and hands the action bar its compare facts', () => {
        const source = read(`pages/[lang]/${folder}/[slug].astro`);

        expect(source).toContain(
            `<CompareBar locale={locale} vertical="${vertical}" client:idle />`
        );
        expect(source).toContain('compare={{');
        expect(source).toContain('...barComparePlan');
        expect(source).toContain('await readComparePlan()');
    });
});

describe('ListingLayout', () => {
    const layout = read('layouts/ListingLayout.astro');

    it('mounts the compare bar of the page vertical and keeps accommodation as the default', () => {
        expect(layout).toContain(
            '<CompareBar locale={locale} vertical={compareVertical} client:idle />'
        );
        expect(layout).toContain("compareVertical = 'accommodation'");
    });
});

describe('BaseLayout', () => {
    it('still clears compare state outside each section on every page load', () => {
        const layout = read('layouts/BaseLayout.astro');

        expect(layout).toContain('clearCompareModeIfOutsideSection(window.location.pathname);');
    });
});
