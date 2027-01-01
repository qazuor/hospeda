/**
 * HOS-55 (US-8): quick facts, "From" price, tabs and amenities subtitle on the real public page of
 * a complex, a hotel and a hostel, and the proof that a common listing did not change.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
    COMMON_LISTING,
    type PublicDetailPayload,
    renderAccommodationPage,
    stubPublicApi
} from '../../helpers/accommodation-page';
import { type AstroRenderer, createAstroRenderer } from '../../helpers/render-astro';

// Rendering a page takes far longer than a unit test on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

/** A common listing with something in every block the units change. */
const SINGLE: PublicDetailPayload = {
    ...COMMON_LISTING,
    amenities: [
        ...(COMMON_LISTING.amenities as readonly object[]),
        { amenityId: 'amenity-3', slug: '24h_reception', icon: null }
    ],
    policies: {
        checkIn: { from: '14:00', to: '22:00' },
        checkOut: { to: '10:00' },
        minNights: 2,
        maxNights: 14
    }
};

let renderer: AstroRenderer;
beforeAll(async () => {
    stubPublicApi();
    renderer = await createAstroRenderer();
    // The first render compiles every module of the page: paid here, not by the first test.
    await renderAccommodationPage({ renderer, listing: SINGLE });
}, 180_000);
afterAll(async () => {
    await renderer?.close();
    vi.unstubAllGlobals();
});

/**
 * Style scopes, CSS module classes, island ids and script addresses carry the path of the
 * checkout, which differs per machine.
 */
const stable = (html: string): string =>
    html
        .replace(/(?<=[\s"])_([A-Za-z-]+)_[\w-]{5,}(?=[\s"])/g, '$1')
        .replace(/ data-astro-cid-\w+(="[^"]*")?/g, '')
        .replace(/data-astro-cid-\w+/g, 'data-astro-cid')
        .replace(/ data-astro-source-(file|loc)="[^"]*"/g, '')
        .replace(/ (uid|component-url|renderer-url|before-hydration-url)="[^"]*"/g, '');

/** The markup of every block this leaf touches, with the props of its islands. */
function blocksOf(document: Document): string {
    const island = (selector: string): Element | null | undefined =>
        document.querySelector(selector)?.closest('astro-island');
    const blocks: ReadonlyArray<readonly [string, Element | null | undefined]> = [
        ['tabs', island('[data-listing-section-tabs]')],
        ['summary', document.querySelector('[data-listing-slot="summary"]')],
        ['amenities', document.querySelector('.amenities-section')],
        ['pricing', document.querySelector('.pricing-sidebar')],
        ['bar', document.querySelector('astro-island[component-export="ListingContactBar"]')]
    ];
    return blocks
        .map(([name, node]) => {
            if (!node) throw new Error(`no ${name} block`);
            return `## ${name}\n${stable(node.outerHTML)}`;
        })
        .join('\n');
}

describe('a common listing', () => {
    it.each([
        'es',
        'en',
        'pt'
    ] as const)('keeps the markup of facts, price, tabs and amenities (%s)', async (locale) => {
        const { document } = await renderAccommodationPage({ renderer, listing: SINGLE, locale });

        await expect(`${blocksOf(document)}\n`).toMatchFileSnapshot(
            `./__snapshots__/accommodation-page-common-${locale}.txt`
        );
    });
});
