/**
 * HOS-55 (US-2, US-3, US-8): the units and common areas on the real public page of a complex and of
 * a hostel. The page is really rendered and no script runs, so this is what a visitor without
 * JavaScript gets.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { SupportedLocale } from '../../../../src/lib/i18n';
import {
    COMMON_LISTING,
    type PublicDetailPayload,
    renderAccommodationPage,
    stubPublicApi
} from '../../../helpers/accommodation-page';
import { type AstroRenderer, createAstroRenderer } from '../../../helpers/render-astro';
import { commonArea, complexUnits, hostelUnits, unitGroup } from '../../../helpers/unit-listing';

// Rendering a page takes far longer than a unit test on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

const COMPLEX: PublicDetailPayload = { ...COMMON_LISTING, ...complexUnits() };
const HOSTEL: PublicDetailPayload = { ...COMMON_LISTING, ...hostelUnits() };

let renderer: AstroRenderer;
beforeAll(async () => {
    stubPublicApi();
    renderer = await createAstroRenderer();
    // The first render compiles every module of the page: paid here, not by the first test.
    await renderAccommodationPage({ renderer, listing: COMPLEX });
}, 180_000);
afterAll(async () => {
    await renderer?.close();
    vi.unstubAllGlobals();
});

const text = (node: Element | null | undefined): string =>
    (node?.textContent ?? '').replace(/\s+/g, ' ').trim();
const texts = (root: ParentNode, selector: string): string[] =>
    [...root.querySelectorAll(selector)].map((node) => text(node));

async function render(
    listing: PublicDetailPayload,
    locale: SupportedLocale = 'es'
): Promise<{ html: string; document: Document; units: Element; cards: Element[] }> {
    const { html, document } = await renderAccommodationPage({ renderer, listing, locale });
    const units = document.getElementById('unidades');
    if (!units) throw new Error('no units section');
    return { html, document, units, cards: [...units.querySelectorAll('article')] };
}

describe('the units of a complex', () => {
    it('shows one card for each group with its price and amenities, all visible (AC-8.1, AC-8.9)', async () => {
        const { units, cards } = await render(COMPLEX);

        expect(text(units.querySelector('h2'))).toBe('Elegí tu cabaña');
        expect(text(units.querySelector('[data-units-summary]'))).toBe(
            '6 cabañas para 4 y 2 cabañas para 2, todas en el mismo predio.'
        );
        expect(cards.map((card) => text(card.querySelector('h3')))).toEqual([
            'Cabaña Coral',
            'Cabaña Loft'
        ]);
        expect(cards.map((card) => text(card.querySelector('[data-unit-price]')))).toEqual([
            '$ 70.000 por noche',
            '$ 50.000 por noche'
        ]);
        expect(texts(cards[0] as Element, '[data-unit-facts] li')).toEqual([
            'Hasta 4 personas',
            '1 cama doble y 2 simples',
            '1 baño',
            '45 m²'
        ]);
        expect(texts(cards[0] as Element, '[data-unit-amenities] li')).toEqual([
            'Aire acondicionado'
        ]);
        // Only "See its photos" waits: the gallery shows it once it can answer (HOS-55).
        expect(units.querySelector('[hidden]:not([data-unit-photos])')).toBeNull();
    });

    it('says how many are left when one is being repaired (AC-8.2)', async () => {
        const { cards } = await render({
            ...COMMON_LISTING,
            ...complexUnits({ unitGroups: [unitGroup({ operativeCount: 5 })] })
        });

        expect(text(cards[0]?.querySelector('[data-unit-count]'))).toBe(
            'Hay 5 iguales, 2 dormitorios'
        );
    });

    it('uses the word the owner chose (AC-2.9)', async () => {
        const { units } = await render({
            ...COMMON_LISTING,
            ...complexUnits({ unitNoun: 'APARTMENT' })
        });

        expect(text(units.querySelector('h2'))).toBe('Elegí tu departamento');
        expect(text(units.querySelector('[data-units-summary]'))).toContain('departamentos');
    });

    it('sits before the amenities, and the common areas right after them', async () => {
        const { document, units } = await render(COMPLEX);
        const amenities = document.querySelector('.amenities-section');
        const areas = document.querySelector('[data-common-areas]');
        if (!amenities || !areas) throw new Error('missing block');

        expect(units.closest('[data-listing-slot]')?.id).toBe('listing-description');
        expect(areas.closest('[data-listing-slot]')?.id).toBe('listing-offers');
        expect(units.compareDocumentPosition(amenities)).toBe(4);
        expect(amenities.compareDocumentPosition(areas)).toBe(4);
    });

    it('sends "Consultar" to the contact block, with a name of its own for each group', async () => {
        const { document, cards } = await render(COMPLEX);

        const links = cards.map((card) => card.querySelector('a[data-unit-group-consult]'));

        expect(links.map((link) => link?.getAttribute('href'))).toEqual(['#contact', '#contact']);
        expect(document.getElementById('contact')).not.toBeNull();
        expect(links.map((link) => link?.getAttribute('aria-label'))).toEqual([
            'Consultar por Cabaña Coral',
            'Consultar por Cabaña Loft'
        ]);
        expect(links.map((link) => link?.getAttribute('data-unit-group-id'))).toEqual(
            cards.map((card) => card.getAttribute('data-unit-group-id'))
        );
    });

    it('tells the contact panel what can be asked about, and nothing new on a common listing (HOS-4045)', async () => {
        const readPanelProps = (document: Document): string =>
            document
                .querySelector('#contact astro-island[component-url*="ListingContactPanel"]')
                ?.getAttribute('props') ?? '';
        const { document, cards } = await render(HOSTEL);
        const common = await renderAccommodationPage({ renderer, listing: COMMON_LISTING });

        const panel = JSON.parse(readPanelProps(document));
        expect(JSON.stringify(panel.units)).toContain('Dormi mixto');
        expect(JSON.stringify(panel.units)).toContain('habitaciones');
        expect(
            cards.map((card) =>
                card
                    .querySelector('a[data-unit-group-consult]')
                    ?.getAttribute('data-unit-sale-mode')
            )
        ).toEqual(['BED', 'UNIT']);
        expect(JSON.parse(readPanelProps(common.document))).not.toHaveProperty('units');
    });

    it('brings the finder hidden without JavaScript, and loaded only when it is seen', async () => {
        const { units, cards } = await render(COMPLEX);
        const finder = units.querySelector('[data-unit-finder]');

        expect(finder?.closest('astro-island')?.getAttribute('client')).toBe('visible');
        expect(units.querySelector('noscript')?.innerHTML).toMatch(
            /\[data-unit-finder\]\s*\{\s*display:\s*none !important/
        );
        expect(finder?.querySelector('[role="spinbutton"]')?.getAttribute('aria-valuetext')).toBe(
            'Sin indicar'
        );
        // The amenity of the whole place has another id in these fixtures, so this one is listed.
        expect(texts(units, '[data-unit-finder] [aria-pressed]')).toEqual(['Aire acondicionado']);
        expect(cards.some((card) => finder?.contains(card))).toBe(false);
    });

    it('has no finder when there is a single unit, nor on a common listing', async () => {
        const { units } = await render({
            ...COMMON_LISTING,
            ...complexUnits({ unitGroups: [unitGroup({ operativeCount: 1 })] })
        });
        const common = await renderAccommodationPage({ renderer, listing: COMMON_LISTING });

        expect(units.querySelector('[data-unit-finder], astro-island, noscript')).toBeNull();
        expect(common.html).not.toMatch(/unit-finder|UnitFinder/);
    });

    it('has no date picker and never says "tipo" (AC-8.7)', async () => {
        const { units } = await render(COMPLEX);

        expect(units.querySelector('input, select')).toBeNull();
        expect(units.textContent).not.toMatch(/\btipos?\b|fecha/i);
    });

    it('says the same with or without a session (AC-8.8)', async () => {
        const anonymous = await render(COMPLEX);
        const signedIn = await renderAccommodationPage({
            renderer,
            listing: COMPLEX,
            user: { id: 'user-1', name: 'Ana', email: 'ana@example.com' }
        });

        // The whole slots, not the page: the site header has its own hint of who is signed in.
        for (const id of ['listing-description', 'listing-offers']) {
            const slot = signedIn.document.getElementById(id)?.outerHTML;
            expect(slot).toBeTruthy();
            expect(slot).toBe(anonymous.document.getElementById(id)?.outerHTML);
        }
        expect(signedIn.document.getElementById('unidades')).not.toBeNull();
    });

    it('draws a card with nothing optional loaded, without holes', async () => {
        const bare = unitGroup({
            price: null,
            photos: [],
            beds: [],
            amenities: [],
            description: null,
            areaM2: null
        });
        const { cards } = await render({
            ...COMMON_LISTING,
            ...complexUnits({ unitGroups: [bare] })
        });
        const card = cards[0] as Element;

        expect(card.querySelector('img, [data-unit-price], [data-unit-amenities]')).toBeNull();
        expect(texts(card, '[data-unit-facts] li')).toEqual(['Hasta 4 personas', '1 baño']);
        expect(card.innerHTML).not.toMatch(/null|undefined|NaN|\$\s*0/);
        expect(text(card.querySelector('a'))).toBe('Consultar');
    });

    it('writes what the owner typed as text, never as HTML', async () => {
        const typed = '**Lindo** <img src=x onerror=alert(1)>';
        const { units, document } = await render({
            ...COMMON_LISTING,
            ...complexUnits({
                unitGroups: [unitGroup({ name: typed, description: typed, photos: [] })],
                commonAreas: [commonArea({ name: typed, description: typed })]
            })
        });

        for (const block of [units, document.querySelector('[data-common-areas]')]) {
            expect(block?.querySelector('img, strong')).toBeNull();
            expect(text(block?.querySelector('h3'))).toBe(typed);
            expect(text(block)).toContain(`${typed}`);
        }
    });

    it('draws neither section when there is nothing to show', async () => {
        const { document } = await renderAccommodationPage({
            renderer,
            listing: { ...COMMON_LISTING, ...complexUnits({ unitGroups: [], commonAreas: [] }) }
        });

        expect(document.getElementById('unidades')).toBeNull();
        expect(document.querySelector('[data-common-areas]')).toBeNull();
    });

    it('draws no card on a common listing, whatever units come with it', async () => {
        const { document } = await renderAccommodationPage({
            renderer,
            listing: { ...COMPLEX, family: 'SINGLE', unitNoun: null }
        });

        expect(document.querySelector('#unidades, [data-unit-group-id]')).toBeNull();
        expect(document.querySelector('[data-common-area]')).toBeNull();
    });

    it('shows its units even when it has no description', async () => {
        const { document } = await render({
            ...COMPLEX,
            summary: '',
            description: '',
            amenities: [],
            features: []
        });

        expect(document.querySelector('.listing-about__title')).toBeNull();
        expect(document.querySelectorAll('[data-common-area]')).toHaveLength(1);
    });
});

describe('the common areas (AC-3.8)', () => {
    it('shows an area once, with its hours and its cost, and does not count it as a unit', async () => {
        const { document, units } = await render(COMPLEX);

        const areas = [...document.querySelectorAll('[data-common-area]')];

        expect(areas).toHaveLength(1);
        expect(text(areas[0])).toBe('Pileta climatizadaHorario: de 9 a 21Con costoCon solárium.');
        expect(document.body.textContent?.match(/Pileta climatizada/g)).toHaveLength(1);
        expect(units.textContent).not.toContain('Pileta');
        expect(text(units.querySelector('[data-units-summary]'))).toMatch(/^6 .* 2 /);
    });
});

describe('the units of a hostel', () => {
    it('sells the dorm by the bed and the private room whole (AC-8.6, AC-3.10)', async () => {
        const { units, cards } = await render(HOSTEL);

        expect(text(units.querySelector('h2'))).toBe('Elegí tu cama o habitación');
        expect(texts(units, '[data-unit-kind]')).toEqual([
            'Dormi de 6 camas',
            'Habitación completa'
        ]);
        expect(text(cards[0]?.querySelector('[data-unit-price]'))).toBe(
            '$ 15.000 por cama y por noche'
        );
        expect(text(cards[1]?.querySelector('[data-unit-price]'))).toBe('$ 70.000 por noche');
        expect(texts(cards[0] as Element, '[data-unit-facts] li')).toEqual([
            '1 persona por cama',
            '6 camas, se vende por cama',
            'Baño compartido'
        ]);
    });
});

describe('in another language (AC-8.10)', () => {
    const listing: PublicDetailPayload = {
        ...COMMON_LISTING,
        ...complexUnits({
            unitGroups: [
                unitGroup({ nameI18n: { es: 'Cabaña Coral', en: 'Coral cabin', pt: '' } })
            ],
            commonAreas: [
                commonArea({ nameI18n: { es: 'Pileta climatizada', en: 'Heated pool', pt: '' } })
            ]
        })
    };

    it('shows the translation when it is loaded', async () => {
        const { document, units, cards } = await render(listing, 'en');

        expect(text(units.querySelector('h2'))).toBe('Choose your cabin');
        expect(text(cards[0]?.querySelector('h3'))).toBe('Coral cabin');
        expect(cards[0]?.querySelector('h3')?.hasAttribute('lang')).toBe(false);
        expect(text(document.querySelector('[data-common-area] h3'))).toBe('Heated pool');
        expect(units.textContent).not.toContain('Cabaña Coral');
    });

    it('shows the Spanish text, marked as Spanish, when it is not', async () => {
        const { document, units, cards } = await render(listing, 'pt');

        expect(text(units.querySelector('h2'))).toBe('Escolha sua cabana');
        expect(text(cards[0]?.querySelector('h3'))).toBe('Cabaña Coral');
        expect(cards[0]?.querySelector('h3')?.getAttribute('lang')).toBe('es-AR');
        expect(text(document.querySelector('[data-common-area] h3'))).toBe('Pileta climatizada');
    });
});
