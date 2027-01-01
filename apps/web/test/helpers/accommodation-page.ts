/**
 * @file accommodation-page.ts
 * @description Renders the real public page of an accommodation (`alojamientos/[slug].astro`) for
 * a test, with the API answered from memory. What comes back is what the server sends: no script
 * runs. Start the renderer with `createAstroRenderer` and call {@link stubPublicApi} first.
 */

import { resolve } from 'node:path';
import { JSDOM } from 'jsdom';
import { vi } from 'vitest';
import type { SupportedLocale } from '../../src/lib/i18n';
import type { AstroRenderer } from './render-astro';

/** Where the app lives: in development the server writes it in the address of every script. */
const WEB_ROOT = resolve(import.meta.dirname, '../..');

/** A public detail payload, as `GET /public/accommodations/slug/:slug` answers it. */
export type PublicDetailPayload = Readonly<Record<string, unknown>>;

/** A published listing of the common kind, with something in every slot its units could touch. */
export const COMMON_LISTING: PublicDetailPayload = {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'casa-del-rio',
    name: 'Casa del Río',
    summary: 'Una casa frente al río para toda la familia.',
    description: 'Tiene **parque** propio, quincho y bajada a la playa.',
    type: 'HOUSE',
    createdAt: '2026-01-10T12:00:00.000Z',
    updatedAt: '2026-02-10T12:00:00.000Z',
    price: { price: 45_000, currency: 'ARS' },
    extraInfo: { capacity: 6, bedrooms: 3, beds: 5, bathrooms: 2 },
    contactInfo: { mobilePhone: '+5493442000000', personalEmail: 'casa@example.com' },
    owner: { id: 'owner-1', name: 'Ana', createdAt: '2025-03-01T12:00:00.000Z' },
    cityDestination: { id: 'destination-1', slug: 'colon', name: 'Colón', path: '/colon' },
    amenities: [
        { amenityId: 'amenity-1', slug: 'wifi', icon: 'WifiIcon' },
        { amenityId: 'amenity-2', slug: 'air_conditioning', icon: null }
    ],
    features: [{ featureId: 'feature-1', slug: 'river_front', icon: null }],
    media: {
        featuredImage: { url: 'https://photos.example.com/casa.jpg', alt: 'La casa' },
        gallery: [{ url: 'https://photos.example.com/parque.jpg', caption: 'El parque' }]
    }
};

/** The five public unit fields of a common listing. */
export const NO_UNITS: PublicDetailPayload = {
    family: 'SINGLE',
    unitNoun: null,
    unitCount: 0,
    unitGroups: [],
    commonAreas: []
};

let detail: PublicDetailPayload = COMMON_LISTING;

/** Answer every API read from memory: the detail with the listing to render, the rest empty. */
export function stubPublicApi(): void {
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
        const url = input instanceof Request ? input.url : String(input);
        const isDetail = /\/public\/accommodations\/slug\/[^/]+$/.test(url);
        return Response.json({ success: true, data: isDetail ? detail : [] });
    });
}

/**
 * Render the page.
 *
 * @param input.renderer - A running renderer.
 * @param input.listing - What the API answers for the listing.
 * @param input.locale - The language of the page.
 * @param input.user - The session the middleware found, if any.
 * @param input.subpage - `fotos` renders the photo page of the listing instead.
 * @returns The HTML and its parsed document.
 */
export async function renderAccommodationPage({
    renderer,
    listing,
    locale = 'es',
    user = null,
    subpage
}: {
    readonly renderer: AstroRenderer;
    readonly listing: PublicDetailPayload;
    readonly locale?: SupportedLocale;
    readonly user?: object | null;
    readonly subpage?: 'fotos';
}): Promise<{ readonly html: string; readonly document: Document }> {
    detail = listing;
    const slug = String(listing.slug);
    const rendered = await renderer.render({
        component: subpage
            ? `/src/pages/[lang]/alojamientos/[slug]/${subpage}.astro`
            : '/src/pages/[lang]/alojamientos/[slug].astro',
        props: {},
        page: {
            params: { lang: locale, slug },
            locals: { locale, user, cacheTags: new Set<string>() },
            url: `http://localhost:4321/${locale}/alojamientos/${slug}/${subpage ? `${subpage}/` : ''}`
        }
    });
    // Astro numbers the islands of the whole process: not part of what the page says.
    const html = rendered.replace(/ prefix="r\d+"/g, '').replaceAll(WEB_ROOT, '');
    return { html, document: new JSDOM(html).window.document };
}
