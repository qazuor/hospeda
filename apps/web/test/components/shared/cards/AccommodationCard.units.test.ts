/**
 * HOS-55: the search card really rendered. The stored props and HTML of the common listing are
 * those of the card before units existed.
 */

import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { toAccommodationCardProps } from '@/lib/api/transforms';
import { type AstroRenderer, createAstroRenderer } from '../../../helpers/render-astro';
import { COMMON_ITEM, complexItem, hostelItem } from '../../../helpers/unit-card-items';

vi.setConfig({ testTimeout: 60_000 });

const WEB_ROOT = resolve(import.meta.dirname, '../../../..');

let renderer: AstroRenderer;
beforeAll(async () => {
    renderer = await createAstroRenderer();
}, 180_000);
afterAll(async () => {
    await renderer?.close();
});

/** Renders the card of a list item, without its islands. */
async function renderCard(input: Parameters<typeof toAccommodationCardProps>[0]) {
    const data = toAccommodationCardProps(input);
    const html = await renderer.render({
        component: '/src/components/shared/cards/AccommodationCard.astro',
        props: { data, locale: input.locale ?? 'es', staticCard: true }
    });
    const document = new JSDOM(html).window.document;
    const texts = (selector: string) =>
        [...document.querySelectorAll(selector)].map((node) =>
            (node.textContent ?? '').replace(/\s+/g, ' ').trim()
        );
    return { data, html, document, texts };
}

describe('the card of a common listing', () => {
    it('keeps the props and the HTML it had', async () => {
        const { data, html } = await renderCard({ item: COMMON_ITEM });
        // Style scopes, CSS module classes and script addresses carry the path of the checkout,
        // which differs per machine, and the hints get a random id.
        const stable = html
            .replaceAll(WEB_ROOT, '')
            .replace(/(?<=[\s"])_([A-Za-z]+)_[\w-]{5}(?=[\s"])/g, '$1')
            .replace(/ data-astro-cid-\w+(="[^"]*")?/g, '')
            .replace(/ data-astro-source-(file|loc)="[^"]*"/g, '')
            .replace(/card-hint-[\w-]+/g, 'card-hint');

        await expect(`${JSON.stringify(data, null, 4)}\n${stable}\n`).toMatchFileSnapshot(
            './__snapshots__/accommodation-card-common.txt'
        );
    });
});

describe('the card of a complex or hotel', () => {
    it('draws the badge, one row per group instead of the summary, and "Desde"', async () => {
        const { texts, document } = await renderCard({ item: complexItem() });

        expect(texts('.units-badge')).toEqual(['Complejo, 12 cabañas']);
        expect(texts('.unit-rows__row')).toEqual([
            'Loft para 2$ 70.000',
            'Cabaña para 4$ 95.000',
            'Cabaña con deck$ 130.000'
        ]);
        expect(document.querySelector('.acc-card__description')).toBeNull();
        expect(document.querySelector('.unit-rows__combined')).toBeNull();
        expect(texts('.card-price-footer__price')).toEqual(['Desde$ 70.000/noche']);
    });

    it('says how many people fit together when no unit is big enough', async () => {
        const { texts } = await renderCard({ item: complexItem(), searchedGuests: 20 });

        expect(texts('.unit-rows__combined')).toEqual(['Hasta 48 personas combinando cabañas']);
    });

    it('says "por cama" in the footer of a hostel whose cheapest place is a bed', async () => {
        const { texts } = await renderCard({ item: hostelItem() });

        expect(texts('.unit-rows__row')).toEqual([
            'Doble con baño$ 60.000',
            'Dormi mixto$ 20.000 por cama',
            'Triple'
        ]);
        expect(texts('.card-price-footer__price')).toEqual(['Desde$ 18.000/noche por cama']);
    });

    it('without groups or price keeps the summary and asks to consult', async () => {
        const { texts } = await renderCard({
            item: complexItem({
                unitCount: 0,
                unitGroupSummaries: [],
                fromPriceSaleMode: null,
                price: undefined
            })
        });

        expect(texts('.units-badge')).toEqual(['Complejo']);
        expect(texts('.acc-card__description')).toEqual(['Una casa frente al río.']);
        expect(texts('.card-price-footer__price')).toEqual(['Consultar precio']);
    });

    it('moves the badge below the "Nuevo" ribbon', async () => {
        const { document } = await renderCard({
            item: complexItem({ isFeatured: false, createdAt: new Date().toISOString() })
        });

        expect(document.querySelector('.acc-card__status-corner')).not.toBeNull();
        expect(document.querySelector('.acc-card__units-badge--below-new')).not.toBeNull();
    });
});

describe('the link to the page', () => {
    const linkOf = async (item: Record<string, unknown>, search: Record<string, string>) => {
        const html = await renderer.render({
            component: '/src/components/shared/cards/AccommodationCard.astro',
            props: {
                data: toAccommodationCardProps({ item }),
                locale: 'es',
                staticCard: true,
                ...search
            }
        });
        const { document } = new JSDOM(html).window;
        const hrefs = [...document.querySelectorAll('a')].map((link) => link.getAttribute('href'));
        return [...new Set(hrefs)];
    };
    const search = {
        linkQuery: 'checkIn=2027-01-10&checkOut=2027-01-14&adults=8',
        unitSearch: 'unidades?minGuests=8&checkIn=2027-01-10&checkOut=2027-01-14'
    };

    it('is the one it was on a common listing', async () => {
        expect(await linkOf(COMMON_ITEM, search)).toEqual([
            `/es/alojamientos/casa-del-rio/?${search.linkQuery}`
        ]);
        expect(await linkOf(COMMON_ITEM, { unitSearch: search.unitSearch })).toEqual([
            '/es/alojamientos/casa-del-rio/'
        ]);
    });

    it('carries the search of a complex in the fragment, out of the cache key', async () => {
        expect(await linkOf(complexItem(), search)).toEqual([
            `/es/alojamientos/cabanas-del-arroyo/#${search.unitSearch}`
        ]);
        expect(await linkOf(complexItem(), {})).toEqual(['/es/alojamientos/cabanas-del-arroyo/']);
    });
});
