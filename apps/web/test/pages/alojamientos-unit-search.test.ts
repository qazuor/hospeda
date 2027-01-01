/**
 * HOS-55 (AC-9.11, AC-9.12): the real result pages hand their search to the card of a complex.
 */

import { JSDOM } from 'jsdom';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type AstroRenderer, createAstroRenderer } from '../helpers/render-astro';
import { COMMON_ITEM, complexItem } from '../helpers/unit-card-items';

let renderer: AstroRenderer;

beforeAll(async () => {
    vi.stubGlobal('fetch', async (input: string | URL | Request) => {
        const url = new URL(input instanceof Request ? input.url : String(input));
        const items = url.pathname.endsWith('/public/accommodations')
            ? [COMMON_ITEM, complexItem()]
            : [];
        const pagination = { page: 1, pageSize: 20, total: items.length, totalPages: 1 };
        const isPlain = url.pathname.includes('announcements');
        return Response.json({ success: true, data: isPlain ? [] : { items, pagination } });
    });
    renderer = await createAstroRenderer();
}, 120_000);
afterAll(async () => {
    await renderer.close();
    vi.unstubAllGlobals();
});

describe('the cards of the result pages', () => {
    it.each([
        ['/src/pages/[lang]/alojamientos/index.astro', { lang: 'es' }, '/es/alojamientos/'],
        [
            '/src/pages/[lang]/alojamientos/tipo/[type]/index.astro',
            { lang: 'es', type: 'cabana' },
            '/es/alojamientos/tipo/cabana/'
        ]
    ])(
        'carry the search to a complex, and only to it: %s',
        async (component, params, path) => {
            const html = await renderer.render({
                component,
                props: {},
                page: {
                    params,
                    locals: { locale: 'es', user: null, cacheTags: new Set<string>() },
                    url: `http://localhost:4321${path}?adults=8&checkIn=2027-06-10&checkOut=2027-06-14`
                }
            });

            const hrefs = [...new JSDOM(html).window.document.querySelectorAll('a')].map(
                (link) => link.getAttribute('href') ?? ''
            );
            const slug = String(complexItem().slug);
            const toComplex = hrefs.filter((href) => href.startsWith(`/es/alojamientos/${slug}/`));
            expect(new Set(toComplex)).toEqual(
                new Set([
                    `/es/alojamientos/${slug}/#unidades?minGuests=8&checkIn=2027-06-10&checkOut=2027-06-14`
                ])
            );
            const toCommon = hrefs.filter((href) => href.includes(COMMON_ITEM.slug));
            expect(toCommon.length).toBeGreaterThan(0);
            expect(toCommon.join()).not.toContain('#unidades');
        },
        120_000
    );
});
