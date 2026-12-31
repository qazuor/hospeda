/**
 * HOS-55 (AC-11.6, AC-11.12): what the card of a complex or hotel says about its units, built in
 * `toAccommodationCardProps` for the search, the map and the related listings alike.
 */

import { describe, expect, it } from 'vitest';
import type { CardUnits } from '@/data/types';
import { toAccommodationCardProps } from '@/lib/api/transforms';
import { COMMON_ITEM, complexItem, hostelItem } from '../../helpers/unit-card-items';

/** The units of a card, with the spaces `Intl` writes made plain. */
function unitsOf(input: Parameters<typeof toAccommodationCardProps>[0]): CardUnits {
    const { units } = toAccommodationCardProps(input);
    if (!units) throw new Error('The card has no units');
    return JSON.parse(JSON.stringify(units).replace(/[\u00a0\u202f]/g, ' ')) as CardUnits;
}

describe('the badge', () => {
    it.each([
        ['es', 'Complejo, 12 cabañas', 'Hostel, 5 habitaciones'],
        ['en', 'Complex, 12 cabins', 'Hostel, 5 rooms'],
        ['pt', 'Complexo, 12 cabanas', 'Hostel, 5 quartos']
    ])('names what it is and its units in %s', (locale, complex, hostel) => {
        expect(unitsOf({ item: complexItem(), locale }).badgeLabel).toBe(complex);
        expect(unitsOf({ item: hostelItem(), locale }).badgeLabel).toBe(hostel);
    });

    it.each([
        ['one unit', { unitCount: 1 }, 'Complejo, 1 cabaña'],
        ['no operative unit', { unitCount: 0 }, 'Complejo'],
        ['no word for the units', { unitNoun: null }, 'Complejo'],
        ['another word', { unitNoun: 'BUNGALOW' }, 'Complejo, 12 bungalows']
    ])('with %s', (_case, changes, label) => {
        expect(unitsOf({ item: complexItem(changes) }).badgeLabel).toBe(label);
    });
});

describe('the groups and the "Desde" price', () => {
    it('lists the first groups with their price', () => {
        expect(unitsOf({ item: complexItem() })).toEqual({
            badgeLabel: 'Complejo, 12 cabañas',
            groups: [
                { name: 'Loft para 2', priceLabel: '$ 70.000' },
                { name: 'Cabaña para 4', priceLabel: '$ 95.000' },
                { name: 'Cabaña con deck', priceLabel: '$ 130.000' }
            ],
            priceLabel: '$ 70.000',
            priceUnitLabel: '/noche'
        });
    });

    it('says "por cama" only of beds, also when the cheapest dorm is not listed', () => {
        const units = unitsOf({ item: hostelItem() });

        expect(units.groups).toEqual([
            { name: 'Doble con baño', priceLabel: '$ 60.000' },
            { name: 'Dormi mixto', priceLabel: '$ 20.000', priceUnitLabel: 'por cama' },
            { name: 'Triple' }
        ]);
        expect(units.priceLabel).toBe('$ 18.000');
        expect(units.priceUnitLabel).toBe('/noche por cama');
        expect(units.bedLabel).toBe('por cama');
    });

    it.each([[undefined], [{ price: 0, currency: 'ARS' }]])('has no price with %j', (price) => {
        expect(unitsOf({ item: complexItem({ price }) })).not.toHaveProperty('priceLabel');
    });

    it('uses the currency of the listing in every row', () => {
        const { groups, priceLabel } = unitsOf({
            item: complexItem({ price: { price: 70, currency: 'USD' } })
        });

        expect(priceLabel).toBe('US$ 70');
        expect(groups[0]?.priceLabel).toBe('US$ 70.000');
    });
});

describe('the combined places (AC-11.12)', () => {
    it.each([
        ['es', 'Hasta 48 personas combinando cabañas'],
        ['en', 'Up to 48 people combining cabins'],
        ['pt', 'Até 48 pessoas combinando cabanas']
    ])('12 cabins for 4 say 48 to a search for 20, in %s', (locale, label) => {
        const item = complexItem();

        expect(unitsOf({ item, locale, searchedGuests: 20 }).combinedLabel).toBe(label);
    });

    it.each([
        ['nobody searched for people', {}, undefined],
        ['one unit is big enough', {}, 4],
        ['the places do not reach', { matchedPlaces: 16 }, 20],
        ['the size of the largest unit is unknown', { extraInfo: {} }, 20],
        ['the units have no word', { unitNoun: null }, 20]
    ])('says nothing when %s', (_case, changes, searchedGuests) => {
        expect(unitsOf({ item: complexItem(changes), searchedGuests })).not.toHaveProperty(
            'combinedLabel'
        );
    });
});

describe('a common listing', () => {
    it.each([
        ['without the fields, as the API sends it', {}],
        ['with family SINGLE', { family: 'SINGLE', unitNoun: null }]
    ])('has no units key %s', (_case, fields) => {
        const card = toAccommodationCardProps({
            item: { ...COMMON_ITEM, ...fields },
            searchedGuests: 20
        });

        expect(Object.keys(card)).not.toContain('units');
        expect(card).toStrictEqual(toAccommodationCardProps({ item: COMMON_ITEM }));
    });
});
