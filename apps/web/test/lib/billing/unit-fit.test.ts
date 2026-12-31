/**
 * @file unit-fit.test.ts
 * @description HOS-4118 (AC-14.2): what the plan offers say about the units the owner loaded.
 */
import type { ListingNoticesItem } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { buildUnitFitCopy } from '@/lib/billing/unit-fit';
import { buildUnitUsage, readUnitUsage } from '@/lib/billing/unit-usage';
import type { SupportedLocale } from '@/lib/i18n';
import { commonListing, unitListing } from '../../helpers/unit-usage-fixtures';

const UNLIMITED = 2_147_483_647;

function copy(
    items: readonly ListingNoticesItem[],
    limits: Record<string, number>,
    locale: SupportedLocale = 'es'
) {
    return buildUnitFitCopy({ usage: buildUnitUsage({ items: [...items] }), limits, locale });
}

describe('buildUnitFitCopy', () => {
    const six = [unitListing({ loaded: 6 })];

    it.each([
        ['es', 'Alcanza para tus 6 cabañas'],
        ['en', 'Covers your 6 cabins'],
        ['pt', 'Atende o que você cadastrou: 6 cabanas']
    ] as const)('says the plan is enough in %s', (locale, label) => {
        expect(copy(six, { max_complex_units: 6 }, locale)).toEqual({
            fits: true,
            label,
            details: []
        });
    });

    it.each([
        ['es', 'Alcanza para tu cabaña'],
        ['en', 'Covers your cabin'],
        ['pt', 'Atende o que você cadastrou: cabana']
    ] as const)('uses the singular with one unit in %s', (locale, label) => {
        expect(copy([unitListing({ loaded: 1 })], { max_complex_units: 2 }, locale)?.label).toBe(
            label
        );
    });

    it.each([
        [
            'es',
            'No alcanza: cargaste 6 cabañas',
            'Van a quedar publicadas 2. Las otras 4 se guardan y vuelven si subís de plan.'
        ],
        [
            'en',
            'Not enough: you added 6 cabins',
            '2 will stay published. The other 4 are saved and come back if you upgrade.'
        ],
        [
            'pt',
            'Não é suficiente: você cadastrou 6 cabanas',
            '2 vão ficar publicadas. As outras 4 ficam guardadas e voltam se você mudar para um plano maior.'
        ]
    ] as const)('says how many stay and how many are stored in %s', (locale, label, detail) => {
        expect(copy(six, { max_complex_units: 2 }, locale)).toEqual({
            fits: false,
            label,
            details: [detail]
        });
    });

    it('agrees in number and gender', () => {
        const apartments = [unitListing({ loaded: 2, unitNoun: 'APARTMENT' })];

        expect(copy(apartments, { max_complex_units: 1 })?.details).toEqual([
            'Va a quedar publicado 1. El otro se guarda y vuelve si subís de plan.'
        ]);
    });

    it.each([
        ['absent', {}],
        ['zero', { max_complex_units: 0 }]
    ])('says the plan does not include them with the cap %s', (_case, limits) => {
        expect(copy(six, { max_accommodations: 5, ...limits })).toEqual({
            fits: false,
            label: 'No alcanza: cargaste 6 cabañas',
            details: ['Este plan no incluye cabañas: tu ficha no se va a mostrar.']
        });
    });

    it('is enough for any number without a limit', () => {
        expect(copy([unitListing({ loaded: 80 })], { max_complex_units: UNLIMITED })?.fits).toBe(
            true
        );
    });

    it('does not promise which ones stay while some were never published', () => {
        const drafts = [unitListing({ loaded: 6, underCap: 0, publicationStatus: 'DRAFT' })];

        expect(copy(drafts, { max_complex_units: 2 })?.details).toEqual([
            'Con este plan podés publicar hasta 2 a la vez.'
        ]);
    });

    it.each([
        [
            'es',
            'Van a quedar publicadas 2. Otras 3 se guardan y vuelven si subís de plan.',
            'Van a quedar publicadas 2. Otra se guarda y vuelve si subís de plan.'
        ],
        [
            'en',
            '2 will stay published. 3 more are saved and come back if you upgrade.',
            '2 will stay published. 1 more is saved and comes back if you upgrade.'
        ],
        [
            'pt',
            '2 vão ficar publicadas. Mais 3 ficam guardadas e voltam se você mudar para um plano maior.',
            '2 vão ficar publicadas. Mais 1 fica guardada e volta se você mudar para um plano maior.'
        ]
    ] as const)('warns of the published ones it stores, without the drafts, in %s', (locale, three, one) => {
        const details = (underCap: number) =>
            copy([unitListing({ loaded: 6, underCap })], { max_complex_units: 2 }, locale)?.details;

        expect(details(5)).toEqual([three]);
        expect(details(3)).toEqual([one]);
    });

    it('stores nothing when the published ones fit and only drafts are left over', () => {
        const items = [unitListing({ loaded: 6, underCap: 2 })];

        expect(copy(items, { max_complex_units: 2 })?.details).toEqual([
            'Con este plan podés publicar hasta 2 a la vez.'
        ]);
    });

    it('adds up the listings of one family and keeps the words of the owner', () => {
        const items = [
            unitListing({ loaded: 4 }),
            unitListing({ loaded: 1 }),
            unitListing({ loaded: 3, unitNoun: 'APARTMENT' })
        ];

        expect(copy(items, { max_complex_units: 8 })?.label).toBe(
            'Alcanza para tus 5 cabañas y 3 departamentos'
        );
        expect(copy(items, {})?.details).toEqual([
            'Este plan no incluye cabañas o departamentos: esas fichas no se van a mostrar.'
        ]);
    });

    it('with a complex and a hotel, only complains about what does not fit', () => {
        const both = [unitListing({ loaded: 6 }), unitListing({ family: 'HOTEL', loaded: 12 })];

        expect(copy(both, { max_complex_units: 8, max_hotel_rooms: 8 })).toEqual({
            fits: false,
            label: 'No alcanza: cargaste 12 habitaciones',
            details: [
                '12 habitaciones: Van a quedar publicadas 8. Las otras 4 se guardan y vuelven si subís de plan.'
            ]
        });
    });

    it('says nothing without units, or when they could not be read', () => {
        expect(copy([commonListing()], { max_accommodations: 1 })).toBeNull();
        expect(copy([unitListing({ loaded: 0 })], {})).toBeNull();
        expect(buildUnitFitCopy({ usage: null, limits: {}, locale: 'es' })).toBeNull();
    });
});

describe('buildUnitUsage', () => {
    it('ignores a purged listing', () => {
        const usage = buildUnitUsage({
            items: [unitListing({ loaded: 6, publicationStatus: 'PURGED' })]
        });

        expect(usage).toEqual({ families: [], listings: [], mainFamily: null });
    });

    it('opens on the complex or hotel with most units, before the common listings', () => {
        const items = [
            commonListing(),
            unitListing({ loaded: 6 }),
            unitListing({ family: 'HOTEL', loaded: 12 })
        ];

        expect(buildUnitUsage({ items })?.mainFamily).toBe('HOTEL');
        expect(buildUnitUsage({ items: items.slice(0, 2) })?.mainFamily).toBe('COMPLEX');
        expect(buildUnitUsage({ items: items.slice(0, 1) })?.mainFamily).toBe('SINGLE');
    });

    it('is unknown, never zero, when the read failed or cannot be understood', () => {
        const broken = { ...unitListing({ loaded: 6 }), units: { family: 'COMPLEX' } };

        expect(readUnitUsage({ result: undefined })).toBeNull();
        expect(
            readUnitUsage({ result: { ok: false, error: { status: 500, message: 'x' } } })
        ).toBeNull();
        expect(buildUnitUsage({ items: [broken as never] })).toBeNull();
    });
});
