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
import { complexUnits, DORM, hostelUnits, unitGroup } from '../../helpers/unit-listing';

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

const STAY = {
    policies: { checkIn: { from: '14:00', to: '22:00' }, checkOut: { to: '10:00' }, minNights: 2 }
};
const RECEPTION = {
    amenities: [{ amenityId: 'amenity-3', slug: '24h_reception', icon: null }]
};
const COMPLEX: PublicDetailPayload = { ...COMMON_LISTING, ...STAY, ...complexUnits() };
const HOTEL: PublicDetailPayload = {
    ...COMMON_LISTING,
    ...STAY,
    ...RECEPTION,
    type: 'HOTEL',
    ...complexUnits({
        family: 'HOTEL',
        unitNoun: 'ROOM',
        unitGroups: [unitGroup({ name: 'Doble', capacity: 2, operativeCount: 20 })]
    })
};
const HOSTEL: PublicDetailPayload = {
    ...COMMON_LISTING,
    ...STAY,
    type: 'HOSTEL',
    ...hostelUnits()
};

const text = (node: Element | null | undefined): string =>
    (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
const texts = (root: ParentNode, selector: string): string[] =>
    [...root.querySelectorAll(selector)].map((node) => text(node));

/** What each block this leaf touches says. */
async function read(listing: PublicDetailPayload, locale: 'es' | 'en' | 'pt' = 'es') {
    const { html, document } = await renderAccommodationPage({ renderer, listing, locale });
    const pill = (node: Element): string =>
        texts(node, '.quick-facts__value, .quick-facts__label').join(' / ');
    return {
        html,
        document,
        pills: [...document.querySelectorAll('.quick-facts__pill')].map(pill),
        compact: texts(document, '.quick-facts__compact-item'),
        tabs: texts(document, '[data-listing-section-tabs] ul a'),
        priceTitle: text(document.querySelector('.pricing-sidebar .listing-price-card__title')),
        priceUnit: text(document.querySelector('.pricing-sidebar .listing-price-card__price span')),
        summary: text(document.querySelector('.booking-summary .listing-price-card__price')),
        lines: texts(document, '.pricing-sidebar__fact'),
        amenities: text(document.querySelector('.amenities-section__subtitle')),
        barProps:
            document
                .querySelector('astro-island[component-export="ListingContactBar"]')
                ?.getAttribute('props') ?? ''
    };
}

describe('a complex of cabins', () => {
    it('counts the cabins and says they share the grounds (AC-8.1)', async () => {
        const { pills, compact } = await read(COMPLEX);

        expect(pills).toEqual([
            '8 cabañas / En el mismo predio',
            '14:00 / Check-in',
            '10:00 / Check-out'
        ]);
        expect(compact).toEqual(['8 cabañas ·', 'Check-in 14:00 ·', 'Check-out 10:00']);
    });

    it('counts twelve cabins (AC-8.1)', async () => {
        const page = await read({
            ...COMPLEX,
            ...complexUnits({ unitGroups: [unitGroup({ operativeCount: 12 })] })
        });

        expect(page.pills[0]).toBe('12 cabañas / En el mismo predio');
        expect(page.compact[0]).toBe('12 cabañas ·');
    });

    it('says "From" the cheapest group on every price block (AC-8.1)', async () => {
        const { priceTitle, priceUnit, summary, barProps, lines } = await read(COMPLEX);

        expect(priceTitle).toBe('Desde $ 50.000');
        expect(priceUnit).toBe('/noche');
        expect(summary).toBe('Desde $ 50.000/noche');
        expect(barProps).toContain('"amount":[0,50000]');
        expect(lines).toEqual(['8 cabañas, para 2 y 4 personas', 'Estadía mínima 2 noches']);
    });

    it('names its tab with the word of the owner, before the amenities', async () => {
        const { tabs, document } = await read(COMPLEX);

        expect(tabs.slice(0, 4)).toEqual(['Fotos', 'Detalles', 'Cabañas', 'Comodidades']);
        expect(
            document.querySelector('[data-listing-section-tabs] a[href="#unidades"]')
        ).not.toBeNull();
        expect(document.getElementById('unidades')).not.toBeNull();
    });

    it('says the amenities are of the whole complex', async () => {
        expect((await read(COMPLEX)).amenities).toBe('En todo el complejo');
    });

    it.each([
        ['en', '8 cabins / On the same grounds', 'Cabins', 'Throughout the complex'],
        ['pt', '8 cabanas / No mesmo terreno', 'Cabanas', 'Em todo o complexo']
    ] as const)('speaks %s', async (locale, pill, tab, subtitle) => {
        const page = await read(COMPLEX, locale);

        expect(page.pills[0]).toBe(pill);
        expect(page.tabs).toContain(tab);
        expect(page.amenities).toBe(subtitle);
    });
});

describe('a hotel', () => {
    it('counts the rooms and shows the round-the-clock reception', async () => {
        const { pills, compact, lines, tabs, amenities } = await read(HOTEL);

        expect(pills).toEqual([
            '20 habitaciones / En el hotel',
            '14:00 / Check-in',
            '10:00 / Check-out',
            '24 horas / Recepción'
        ]);
        expect(compact).toEqual([
            '20 habitaciones ·',
            'Check-in 14:00 ·',
            'Check-out 10:00 ·',
            'recepción 24 horas'
        ]);
        expect(lines[0]).toBe('20 habitaciones, para 2 personas');
        expect(tabs).toContain('Habitaciones');
        expect(amenities).toBe('En todo el hotel');
    });
});

describe('a hostel with dorms and private rooms', () => {
    it('never adds beds and rooms together (AC-8.6)', async () => {
        const { pills, compact, lines, html } = await read(HOSTEL);

        expect(pills.slice(0, 2)).toEqual(['6 camas / En 1 dormi', '3 privadas / Para 2 personas']);
        expect(compact).toEqual([
            '6 camas en un dormi ·',
            '3 habitaciones privadas ·',
            'Check-in 14:00 ·',
            'Check-out 10:00'
        ]);
        expect(lines).toEqual([
            '6 camas en un dormi y 3 habitaciones privadas',
            'Precio por cama en los dormis',
            'Estadía mínima 2 noches'
        ]);
        expect(html).not.toContain('9 habitaciones');
    });

    it('adds up the beds of dorms of different sizes', async () => {
        const { pills, lines } = await read({
            ...HOSTEL,
            ...hostelUnits({
                unitGroups: [
                    DORM,
                    unitGroup({
                        id: '00000000-0000-4000-8000-000000000005',
                        saleMode: 'BED',
                        capacity: 4,
                        price: 18_000,
                        operativeCount: 2
                    })
                ]
            })
        });

        expect(pills[0]).toBe('14 camas / En 3 dormis');
        expect(lines[0]).toBe('14 camas en dormis');
    });

    it('says "From" per bed when a dorm is the cheapest', async () => {
        const { priceTitle, priceUnit, summary } = await read(HOSTEL);

        expect(priceTitle).toBe('Desde $ 15.000');
        expect(priceUnit).toBe('por cama');
        expect(summary).toBe('Desde $ 15.000por cama');
    });

    it('says per night when a private room is cheaper than a bed', async () => {
        const page = await read({
            ...HOSTEL,
            ...hostelUnits({
                unitGroups: [DORM, unitGroup({ capacity: 2, price: 9_000, operativeCount: 3 })]
            })
        });

        expect(page.priceUnit).toBe('/noche');
    });

    it('names its tab and its amenities as a hostel', async () => {
        const { tabs, amenities } = await read(HOSTEL);

        expect(tabs).toContain('Camas y habitaciones');
        expect(amenities).toBe('En todo el hostel');
    });
});

describe('a complex whose groups have no price', () => {
    it('invents none', async () => {
        const page = await read({
            ...COMPLEX,
            ...complexUnits({ unitGroups: [unitGroup({ price: null })] })
        });

        expect(page.priceTitle).toBe('');
        expect(page.summary).toBe('');
        expect(page.html).not.toContain('Desde $');
    });
});
