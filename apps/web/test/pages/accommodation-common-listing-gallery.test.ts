/**
 * HOS-55 regression (U9.4): the gallery and the photo page of a common listing are the ones they
 * were before the photos of units could be filtered. Both pages are really rendered.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
    COMMON_LISTING,
    NO_UNITS,
    renderAccommodationPage,
    stubPublicApi
} from '../helpers/accommodation-page';
import { type AstroRenderer, createAstroRenderer } from '../helpers/render-astro';

// Rendering a page takes far longer than a unit test on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const LISTING = { ...COMMON_LISTING, ...NO_UNITS };

let renderer: AstroRenderer;
beforeAll(async () => {
    stubPublicApi();
    renderer = await createAstroRenderer();
    // The first render compiles every module of the page: paid here, not by the first test.
    await renderAccommodationPage({ renderer, listing: LISTING });
    await renderAccommodationPage({ renderer, listing: LISTING, subpage: 'fotos' });
}, 180_000);
afterAll(async () => {
    await renderer?.close();
    vi.unstubAllGlobals();
});

/** Drops what depends on where the files are: style scopes and CSS Module hashes. */
const stable = (html: string): string =>
    html
        .replace(/ data-astro-cid-\w+(="[^"]*")?/g, '')
        .replace(/(?<=[" ])_([A-Za-z0-9]+)_[A-Za-z0-9_-]{5}(?=[" ])/g, '$1')
        .replace(/></g, '>\n<');

describe('the gallery of a common listing', () => {
    it('keeps the HTML and the props of the island', async () => {
        const { document } = await renderAccommodationPage({ renderer, listing: LISTING });
        const island = document.querySelector('[data-gallery-root]')?.closest('astro-island');

        await expect(
            `${island?.getAttribute('props')?.replace(/,"data-astro-cid-\w+":\[0,true\]/g, '')}\n${stable(island?.innerHTML ?? 'no gallery')}\n`
        ).toMatchFileSnapshot('./__snapshots__/accommodation-common-gallery.html.txt');
    });

    it('keeps the HTML of the photo page', async () => {
        const { document } = await renderAccommodationPage({
            renderer,
            listing: LISTING,
            subpage: 'fotos'
        });

        await expect(
            `${stable(document.querySelector('.fotos')?.outerHTML ?? 'no photos')}\n`
        ).toMatchFileSnapshot('./__snapshots__/accommodation-common-photos.html.txt');
    });
});
