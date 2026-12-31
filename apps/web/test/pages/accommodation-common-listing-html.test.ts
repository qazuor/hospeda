/**
 * HOS-55 regression: the page of a common listing is the one it was before units existed. The page
 * is really rendered. The stored HTML is that of the two slots the units and common areas live in.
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

let renderer: AstroRenderer;
beforeAll(async () => {
    stubPublicApi();
    renderer = await createAstroRenderer();
    // The first render compiles every module of the page: paid here, not by the first test.
    await renderAccommodationPage({ renderer, listing: COMMON_LISTING });
}, 180_000);
afterAll(async () => {
    await renderer?.close();
    vi.unstubAllGlobals();
});

describe('the page of a common listing', () => {
    it('keeps the HTML of its description and of what it offers', async () => {
        const { document } = await renderAccommodationPage({
            renderer,
            listing: { ...COMMON_LISTING, ...NO_UNITS }
        });

        // The style scope of a component is a hash of where its file is, not of what it says.
        const slots = ['listing-description', 'listing-offers'].map((id) =>
            (document.getElementById(id)?.outerHTML ?? `no #${id}`).replace(
                / data-astro-cid-\w+="[^"]*"/g,
                ''
            )
        );

        await expect(`${slots.join('\n')}\n`).toMatchFileSnapshot(
            './__snapshots__/accommodation-common-listing.html'
        );
    });

    it('is the same whether or not the API says it has no units', async () => {
        const before = await renderAccommodationPage({ renderer, listing: COMMON_LISTING });
        const now = await renderAccommodationPage({
            renderer,
            listing: { ...COMMON_LISTING, ...NO_UNITS }
        });

        expect(now.html).toBe(before.html);
        expect(now.document.getElementById('unidades')).toBeNull();
    });
});
