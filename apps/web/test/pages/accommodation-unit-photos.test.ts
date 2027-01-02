/**
 * HOS-55 (AC-8.5): the photos of the units on the real public page and photo page of a complex. No
 * script runs, so this is what a visitor without JavaScript gets.
 */

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import {
    COMMON_LISTING,
    type PublicDetailPayload,
    renderAccommodationPage,
    stubPublicApi
} from '../helpers/accommodation-page';
import { type AstroRenderer, createAstroRenderer } from '../helpers/render-astro';
import { complexUnits, unitGroup } from '../helpers/unit-listing';

// Rendering a page takes far longer than a unit test on a loaded machine.
vi.setConfig({ testTimeout: 60_000 });

// Hosted photos: the structured data drops the ones of sources it does not know.
const PLACE_PHOTO = 'https://res.cloudinary.com/test/image/upload/parque.jpg';
const UNIT_PHOTO = 'https://res.cloudinary.com/test/image/upload/coral.jpg';
const MEDIA = {
    featuredImage: { url: 'https://res.cloudinary.com/test/image/upload/casa.jpg', alt: 'La casa' },
    gallery: [{ url: PLACE_PHOTO, caption: 'El parque' }]
};
const [PHOTO] = unitGroup().photos;
const withPhoto = (url: string) => (PHOTO ? [{ ...PHOTO, url }] : []);
const COMPLEX: PublicDetailPayload = {
    ...COMMON_LISTING,
    media: MEDIA,
    ...complexUnits({
        unitGroups: [
            unitGroup({ photos: withPhoto(UNIT_PHOTO) }),
            unitGroup({
                id: '00000000-0000-4000-8000-000000000002',
                name: 'Cabaña Loft',
                photos: withPhoto('https://res.cloudinary.com/test/image/upload/loft.jpg')
            })
        ]
    })
};
const NO_PHOTOS: PublicDetailPayload = {
    ...COMMON_LISTING,
    ...complexUnits({ unitGroups: [unitGroup({ photos: [] })] })
};

let renderer: AstroRenderer;
beforeAll(async () => {
    stubPublicApi();
    renderer = await createAstroRenderer();
    // The first render compiles every module of the page: paid here, not by the first test.
    await renderAccommodationPage({ renderer, listing: COMPLEX });
    await renderAccommodationPage({ renderer, listing: COMPLEX, subpage: 'fotos' });
}, 180_000);
afterAll(async () => {
    await renderer?.close();
    vi.unstubAllGlobals();
});

const jsonLd = (document: Document): string =>
    [...document.querySelectorAll('script[type="application/ld+json"]')]
        .map((script) => script.textContent)
        .join('');

const gallery = (document: Document): Element => {
    const root = document.querySelector('[data-gallery-root]');
    if (!root) throw new Error('no gallery');
    return root;
};

describe('the page of a complex with photos of its units', () => {
    it('sends the chips and every photo, and keeps the card button hidden', async () => {
        const { document } = await renderAccommodationPage({ renderer, listing: COMPLEX });

        const chips = [...gallery(document).querySelectorAll('[data-photo-filter]')];
        expect(chips.map((chip) => chip.textContent?.replace(/\s+/g, ' ').trim())).toEqual([
            'Todas 4 fotos',
            'El complejo 2 fotos',
            'Cabaña Coral 1 foto',
            'Cabaña Loft 1 foto'
        ]);
        expect(gallery(document).querySelectorAll('section img')).toHaveLength(4);
        const button = document.querySelector('[data-unit-photos]');
        expect(button?.hasAttribute('hidden')).toBe(true);
        expect(button?.getAttribute('aria-label')).toBe('Ver sus fotos: Cabaña Coral');
        expect(button?.textContent?.trim()).toBe('Ver sus fotos');
        // Without JavaScript the chips are not shown.
        expect(document.body.innerHTML).toContain('[data-gallery-filters]');
    });

    it('keeps the structured data and the image to share with the photos of the place', async () => {
        const { document } = await renderAccommodationPage({ renderer, listing: COMPLEX });

        // The addresses may be rewritten: the names of the files are enough.
        expect(jsonLd(document)).toContain('parque.jpg');
        expect(jsonLd(document)).not.toMatch(/coral\.jpg|loft\.jpg/);
        const shared = document.querySelector('meta[property="og:image"]')?.getAttribute('content');
        expect(shared).toContain('casa.jpg');
    });

    it('names the chips in the language of the page', async () => {
        const { document } = await renderAccommodationPage({
            renderer,
            listing: COMPLEX,
            locale: 'en'
        });

        expect(
            gallery(document).querySelector('[data-photo-filter="place"]')?.textContent
        ).toContain('The complex');
        expect(gallery(document).querySelector('[data-photo-filter="all"]')?.textContent).toContain(
            '4 photos'
        );
    });

    it('has neither chips nor button when no unit has a photo', async () => {
        const { document } = await renderAccommodationPage({ renderer, listing: NO_PHOTOS });

        expect(document.querySelector('[data-photo-filter]')).toBeNull();
        expect(document.querySelector('[data-unit-photos]')).toBeNull();
        const props = gallery(document).closest('astro-island')?.getAttribute('props');
        expect(props).not.toContain('unitPhotos');
    });

    it('adds the photos of the units to the photo page, all of them on show', async () => {
        const { document } = await renderAccommodationPage({
            renderer,
            listing: COMPLEX,
            subpage: 'fotos'
        });

        const cells = [...document.querySelectorAll('.fotosCell')];
        expect(cells).toHaveLength(4);
        expect(cells.some((cell) => cell.hasAttribute('hidden'))).toBe(false);
        expect(cells.map((cell) => cell.getAttribute('data-photo-owner')).slice(0, 2)).toEqual([
            'place',
            'place'
        ]);
        expect(document.querySelector('[data-photo-page-filters]')?.hasAttribute('hidden')).toBe(
            true
        );
        // The script owns the viewer here: the one of the layout must not take these links.
        expect(document.querySelector('.fotos [data-glightbox]')).toBeNull();
        expect(document.querySelectorAll('.fotos a[data-photo-slide]')).toHaveLength(4);
        expect(jsonLd(document)).toContain('parque.jpg');
        expect(jsonLd(document)).not.toMatch(/coral\.jpg|loft\.jpg/);
    });
});
