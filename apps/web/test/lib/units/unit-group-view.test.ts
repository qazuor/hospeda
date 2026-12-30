/**
 * HOS-55: what the page of a complex or hotel says about its units, from the public payload.
 */

import type { PublicUnitGroup } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { SupportedLocale } from '../../../src/lib/i18n';
import {
    buildCommonAreas,
    buildUnitGroupSection,
    type UnitGroupCardView,
    type UnitGroupSectionView
} from '../../../src/lib/units/unit-group-view';
import { commonArea, complexUnits, DORM, hostelUnits, unitGroup } from '../../helpers/unit-listing';

const LOCALES: readonly SupportedLocale[] = ['es', 'en', 'pt'];

function section(
    units: Parameters<typeof buildUnitGroupSection>[0]['units'],
    locale: SupportedLocale = 'es'
): UnitGroupSectionView {
    const view = buildUnitGroupSection({ units, locale });
    if (!view) throw new Error('no section');
    return view;
}

/** The card of a single group of a complex of cabins. */
function card(
    changes: Partial<PublicUnitGroup> = {},
    locale: SupportedLocale = 'es'
): UnitGroupCardView {
    const [first] = section(complexUnits({ unitGroups: [unitGroup(changes)] }), locale).groups;
    if (!first) throw new Error('no card');
    return first;
}

/** Intl separates the currency sign with a no-break space. */
const plain = (text: string | undefined): string => (text ?? '').replace(/\s/g, ' ');

describe('buildUnitGroupSection', () => {
    it('draws nothing for a common listing or a complex without visible groups', () => {
        expect(buildUnitGroupSection({ units: undefined, locale: 'es' })).toBeNull();
        expect(
            buildUnitGroupSection({ units: complexUnits({ unitGroups: [] }), locale: 'es' })
        ).toBeNull();
    });

    it('gives one card for each group, in the order of the owner', () => {
        expect(section(complexUnits()).groups.map(({ name }) => name.text)).toEqual([
            'Cabaña Coral',
            'Cabaña Loft'
        ]);
    });

    it.each([
        ['CABIN', 'es', 'Elegí tu cabaña', '6 cabañas para 4, todas en el mismo predio.'],
        [
            'APARTMENT',
            'es',
            'Elegí tu departamento',
            '6 departamentos para 4, todos en el mismo predio.'
        ],
        ['CABIN', 'en', 'Choose your cabin', '6 cabins for 4, all on the same grounds.'],
        ['CABIN', 'pt', 'Escolha sua cabana', '6 cabanas para 4, todas no mesmo terreno.'],
        [
            'APARTMENT',
            'pt',
            'Escolha seu apartamento',
            '6 apartamentos para 4, todos no mesmo terreno.'
        ]
    ] as const)('uses the chosen word: %s in %s (AC-2.9)', (unitNoun, locale, title, summary) => {
        const view = section(complexUnits({ unitNoun, unitGroups: [unitGroup()] }), locale);

        expect(view.title).toBe(title);
        expect(view.summary).toBe(summary);
    });

    it('adds up the units of the same size and lists the different ones', () => {
        const unitGroups = [
            unitGroup({ capacity: 4, operativeCount: 5 }),
            unitGroup({ capacity: 6, operativeCount: 1 }),
            unitGroup({ capacity: 4, operativeCount: 1 })
        ];

        expect(section(complexUnits({ unitGroups })).summary).toBe(
            '6 cabañas para 4 y 1 cabaña para 6, todas en el mismo predio.'
        );
    });

    it('gives only the total when there are too many sizes to read', () => {
        const unitGroups = [1, 2, 3, 4, 5].map((capacity) =>
            unitGroup({ capacity, operativeCount: 2 })
        );

        expect(section(complexUnits({ unitGroups })).summary).toBe(
            '10 cabañas, todas en el mismo predio.'
        );
    });

    it('does not say "todas" of a single unit, nor a size nobody loaded', () => {
        const one = [unitGroup({ operativeCount: 1 })];
        const unsized = [unitGroup({ operativeCount: 1, capacity: null })];

        expect(section(complexUnits({ unitGroups: one })).summary).toBe('1 cabaña para 4.');
        expect(section(complexUnits({ unitGroups: unsized })).summary).toBe('1 cabaña.');
    });

    it('names a hotel without dorms by its rooms', () => {
        const view = section(hostelUnits({ unitGroups: [unitGroup({ capacity: 2 })] }));

        expect(view.title).toBe('Elegí tu habitación');
        expect(view.summary).toBe('6 habitaciones para 2.');
        expect(view.groups[0]?.kindLabel).toBeNull();
    });

    it('never adds up the beds of a hostel with its rooms (AC-8.6)', () => {
        const view = section(hostelUnits());

        expect(view.title).toBe('Elegí tu cama o habitación');
        expect(view.summary).toBe('6 camas en un dormi y 3 habitaciones privadas.');
        expect(section(hostelUnits(), 'en').summary).toBe('6 beds in a dorm and 3 private rooms.');
        expect(section(hostelUnits(), 'pt').summary).toBe(
            '6 camas em um dormitório compartilhado e 3 quartos privativos.'
        );
    });

    it('multiplies the beds by the dorms, and names a hostel of only dorms by its beds', () => {
        const view = section(hostelUnits({ unitGroups: [{ ...DORM, operativeCount: 2 }] }));

        expect(view.title).toBe('Elegí tu cama');
        expect(view.summary).toBe('12 camas en dormis.');
    });
});

describe('the card of a group', () => {
    it('says everything the owner loaded', () => {
        const view = card();

        expect(view).toMatchObject({
            countLabel: 'Hay 6 iguales, 2 dormitorios',
            guestsLabel: 'Hasta 4 personas',
            bedsLabel: '1 cama doble y 2 simples',
            bathroomLabel: '1 baño',
            areaLabel: '45 m²',
            amenities: ['Aire acondicionado'],
            kindLabel: null,
            consultAriaLabel: 'Consultar por Cabaña Coral'
        });
        expect(plain(view.price?.amount)).toBe('$ 70.000');
        expect(view.price?.unit).toBe('por noche');
        expect(view.cover).toEqual({
            url: 'https://photos.example.com/coral.jpg',
            alt: 'Foto de Cabaña Coral'
        });
    });

    it('shows the count the API gives (AC-8.2), and one unit has no equals', () => {
        expect(card({ operativeCount: 5 }).countLabel).toBe('Hay 5 iguales, 2 dormitorios');
        expect(card({ operativeCount: 1 }).countLabel).toBe('Hay 1, 2 dormitorios');
        expect(card({ operativeCount: 1 }, 'en').countLabel).toBe('There is 1, 2 bedrooms');
    });

    it('calls no bedrooms a studio, and says nothing of bedrooms nobody loaded', () => {
        expect(card({ bedrooms: 0 }).countLabel).toBe('Hay 6 iguales, monoambiente');
        expect(card({ bedrooms: 1 }).countLabel).toBe('Hay 6 iguales, 1 dormitorio');
        expect(card({ bedrooms: null }).countLabel).toBe('Hay 6 iguales');
    });

    it('counts the bedrooms of a room only when it has several', () => {
        const label = (bedrooms: number) =>
            section(complexUnits({ unitNoun: 'ROOM', unitGroups: [unitGroup({ bedrooms })] }))
                .groups[0]?.countLabel;

        expect(label(0)).toBe('Hay 6 iguales');
        expect(label(1)).toBe('Hay 6 iguales');
        expect(label(2)).toBe('Hay 6 iguales, 2 dormitorios');
    });

    it('agrees every number in singular', () => {
        expect(
            card({ capacity: 1, bathrooms: 2, beds: [{ kind: 'SINGLE', count: 1 }] })
        ).toMatchObject({
            guestsLabel: 'Hasta 1 persona',
            bathroomLabel: '2 baños',
            bedsLabel: '1 cama simple'
        });
    });

    it('does not shorten a bed that follows one that is not called "cama"', () => {
        const beds: PublicUnitGroup['beds'] = [
            { kind: 'BUNK', count: 2 },
            { kind: 'DOUBLE', count: 1 },
            { kind: 'SOFA_BED', count: 1 }
        ];

        expect(card({ beds }).bedsLabel).toBe('2 cuchetas, 1 cama doble y 1 sofá cama');
        expect(card({ beds }, 'pt').bedsLabel).toBe('2 beliches, 1 cama de casal e 1 sofá-cama');
    });

    it('leaves out what is missing instead of drawing it empty', () => {
        const view = card({
            price: null,
            capacity: null,
            bathrooms: null,
            beds: [],
            areaM2: null,
            description: ' ',
            amenities: [],
            photos: []
        });

        expect(view).toMatchObject({
            price: null,
            guestsLabel: null,
            bathroomLabel: 'Baño privado',
            bedsLabel: null,
            areaLabel: null,
            description: null,
            amenities: [],
            cover: null
        });
        expect(card({ price: 0 }).price).toBeNull();
        expect(card({ bathrooms: 0 }).bathroomLabel).toBeNull();
    });

    it('keeps the cents and the currency of the price', () => {
        const usd = 'USD' as PublicUnitGroup['currency'];

        expect(plain(card({ price: 70_000.5 }).price?.amount)).toBe('$ 70.000,5');
        expect(plain(card({ price: 80, currency: usd }).price?.amount)).toBe('US$ 80');
    });

    it('prefers the text the owner wrote for the photo', () => {
        const [photo] = unitGroup().photos;
        if (!photo) throw new Error('no photo');

        expect(card({ photos: [{ ...photo, alt: 'El deck' }] }).cover?.alt).toBe('El deck');
    });
});

describe('the card of a dorm', () => {
    it.each([
        [
            'es',
            'Dormi de 6 camas',
            '6 camas, se vende por cama',
            '1 persona por cama',
            'por cama y por noche',
            'Baño compartido'
        ],
        [
            'en',
            '6-bed dorm',
            '6 beds, sold by the bed',
            '1 person per bed',
            'per bed, per night',
            'Shared bathroom'
        ],
        [
            'pt',
            'Dormitório compartilhado de 6 camas',
            '6 camas, vendido por cama',
            '1 pessoa por cama',
            'por cama e por noite',
            'Banheiro compartilhado'
        ]
    ] as const)('sells by the bed in %s (AC-8.6, AC-3.10)', (locale, kind, beds, guests, unit, bathroom) => {
        const [dorm] = section(hostelUnits(), locale).groups;

        expect(dorm).toMatchObject({
            kindLabel: kind,
            bedsLabel: beds,
            guestsLabel: guests,
            bathroomLabel: bathroom
        });
        expect(dorm?.price?.unit).toBe(unit);
    });

    it('says when the bathroom is inside, and stands without a number of beds', () => {
        const unitGroups = [
            { ...DORM, bathroomKind: 'PRIVATE' as const, bathrooms: 1, capacity: null }
        ];
        const view = section(hostelUnits({ unitGroups }));

        expect(view.summary).toBe('');
        expect(view.groups[0]).toMatchObject({
            kindLabel: 'Dormi',
            bedsLabel: 'Se vende por cama',
            bathroomLabel: 'Baño en el dormi',
            countLabel: 'Hay 1'
        });
    });

    it('promises no bathroom inside when the dorm has none', () => {
        const unitGroups = [{ ...DORM, bathroomKind: 'PRIVATE' as const, bathrooms: 0 }];

        expect(section(hostelUnits({ unitGroups })).groups[0]?.bathroomLabel).toBeNull();
    });

    it('tells the private rooms of the same hostel apart', () => {
        const [, room] = section(hostelUnits()).groups;

        expect(room?.kindLabel).toBe('Habitación completa');
        expect(room?.price?.unit).toBe('por noche');
    });
});

describe('the language of what the owner wrote (AC-8.10)', () => {
    const nameI18n = { es: 'Cabaña Coral', en: 'Coral cabin', pt: '' };

    it('shows the translation when there is one, and else Spanish, marked as such', () => {
        expect(card({ nameI18n }, 'en').name).toEqual({ text: 'Coral cabin' });
        expect(card({ nameI18n }, 'pt').name).toEqual({ text: 'Cabaña Coral', lang: 'es-AR' });
        expect(card({ nameI18n }, 'es').name).toEqual({ text: 'Cabaña Coral' });
        expect(card({}, 'en').description).toEqual({
            text: 'Con deck y vista al río.',
            lang: 'es-AR'
        });
    });

    it('does the same for a common area', () => {
        const areas = [
            commonArea({
                nameI18n: { es: 'Pileta climatizada', en: 'Heated pool', pt: '' },
                descriptionI18n: { es: 'Con solárium.', en: 'With a sun deck.', pt: '' }
            })
        ];

        expect(buildCommonAreas({ areas, locale: 'en' })[0]).toMatchObject({
            name: { text: 'Heated pool' },
            description: { text: 'With a sun deck.' },
            schedule: { text: 'de 9 a 21', lang: 'es-AR' },
            costLabel: 'Extra cost'
        });
        expect(buildCommonAreas({ areas, locale: 'pt' })[0]?.name).toEqual({
            text: 'Pileta climatizada',
            lang: 'es-AR'
        });
    });
});

describe('buildCommonAreas', () => {
    it('says whether each one is included, and leaves out what is missing', () => {
        const areas = [
            commonArea(),
            commonArea({ isPaidExtra: false, schedule: null, description: null })
        ];

        expect(
            buildCommonAreas({ areas, locale: 'es' }).map(({ costLabel, schedule, cover }) => ({
                costLabel,
                schedule: schedule?.text ?? null,
                cover
            }))
        ).toEqual([
            { costLabel: 'Con costo', schedule: 'de 9 a 21', cover: null },
            { costLabel: 'Incluida', schedule: null, cover: null }
        ]);
    });
});

it.each(LOCALES)('has every label of the cards in %s', (locale) => {
    const everything = JSON.stringify([
        section(complexUnits(), locale),
        section(hostelUnits(), locale),
        buildCommonAreas({ areas: [commonArea()], locale })
    ]);

    expect(everything).not.toMatch(/MISSING|accommodations\.|\{\{|null null|undefined/);
    expect(everything).not.toMatch(/\btipos?\b|\btypes?\b/i);
});
