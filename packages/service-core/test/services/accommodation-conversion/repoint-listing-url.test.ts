/** HOS-55 U13.11 — the address of a printed code when its listing is joined to another one. */
import { describe, expect, it } from 'vitest';
import { repointListingUrl } from '../../../src/services/accommodation-conversion/steps/move-related-records';

const repoint = (targetUrl: string) =>
    repointListingUrl({
        targetUrl,
        oldSlugs: new Set(['cabana-1', 'cabaña-vieja']),
        newSlug: 'las-cabanas'
    });

describe('repointListingUrl', () => {
    it.each([
        [
            'the slug of now, with its language and its query',
            'https://hospeda.test/en/alojamientos/cabana-1/?utm_source=qr',
            'https://hospeda.test/en/alojamientos/las-cabanas/?utm_source=qr'
        ],
        [
            'a page of the listing',
            'https://hospeda.test/es/alojamientos/cabana-1/fotos/',
            'https://hospeda.test/es/alojamientos/las-cabanas/fotos/'
        ],
        [
            'a slug it had',
            'https://hospeda.test/es/alojamientos/caba%C3%B1a-vieja/',
            'https://hospeda.test/es/alojamientos/las-cabanas/'
        ]
    ])('changes %s', (_what, before, after) => {
        expect(repoint(before)).toBe(after);
    });

    it.each([
        ['of another listing', 'https://hospeda.test/es/alojamientos/cabana-10/'],
        ['of another section with the same slug', 'https://hospeda.test/es/eventos/cabana-1/'],
        ['of the list', 'https://hospeda.test/es/alojamientos'],
        ['that is not an address', 'cabana-1'],
        ['that is empty', '']
    ])('leaves one %s', (_what, address) => {
        expect(repoint(address)).toBe(address);
    });
});
