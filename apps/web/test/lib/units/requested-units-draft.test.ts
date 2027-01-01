/** HOS-55 (US-10): what the contact panel offers to ask about, and how each option reads. */
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import { buildRequestableUnits } from '../../../src/lib/units/requestable-units';
import {
    buildUnitOptions,
    GENERAL_INQUIRY,
    type RequestableUnits,
    readUnitSuggestions,
    resolveUnitChoice,
    toRequestedUnits
} from '../../../src/lib/units/requested-units-draft';
import { buildUnitGroupSection } from '../../../src/lib/units/unit-group-view';
import { complexUnits, unitGroup } from '../../helpers/unit-listing';

const UNITS: RequestableUnits = {
    noun: { singular: 'cabaña', plural: 'cabañas' },
    groups: [
        { id: 'coral', name: 'Cabaña Coral', saleMode: 'UNIT' },
        { id: 'loft', name: 'Loft', saleMode: 'UNIT' },
        { id: 'dorm', name: 'Dormi mixto', saleMode: 'BED' }
    ]
};
const TWO_CORAL = [{ groupId: 'coral', count: 2 }];
const MIXED = [
    { groupId: 'coral', count: 2 },
    { groupId: 'loft', count: 1 }
];

const labels = (input: Partial<Parameters<typeof buildUnitOptions>[0]> = {}): string[] =>
    buildUnitOptions({
        units: UNITS,
        guests: undefined,
        suggestions: [],
        choice: GENERAL_INQUIRY,
        locale: 'es',
        ...input
    }).map(({ label }) => label);

describe('buildUnitOptions', () => {
    it('offers not knowing, the suggested combinations and each group, in that order', () => {
        expect(labels({ guests: 10, suggestions: [{ guests: 10, items: MIXED }] })).toEqual([
            'Todavía no sé',
            '2 cabañas "Cabaña Coral" y 1 cabaña "Loft"',
            '1 cabaña "Cabaña Coral"',
            '1 cabaña "Loft"',
            '10 camas en "Dormi mixto"'
        ]);
    });

    it('invents no people: one bed until somebody says how many they are', () => {
        expect(labels().at(-1)).toBe('1 cama en "Dormi mixto"');
    });

    it('asks for no more beds than an inquiry admits', () => {
        expect(labels({ guests: 150 }).at(-1)).toBe('100 camas en "Dormi mixto"');
    });

    it('drops the combinations of another party size, but never the chosen one', () => {
        const suggestions = [
            { guests: 8, items: TWO_CORAL },
            { guests: 8, items: MIXED }
        ];

        expect(labels({ guests: 5, suggestions })).toHaveLength(4);
        expect(labels({ guests: 5, suggestions, choice: JSON.stringify(MIXED) })[1]).toBe(
            '2 cabañas "Cabaña Coral" y 1 cabaña "Loft"'
        );
    });

    it('leaves out a combination that only repeats a group, or names one it does not know', () => {
        expect(
            labels({
                suggestions: [
                    { guests: 5, items: [{ groupId: 'dorm', count: 5 }] },
                    { guests: 5, items: [{ groupId: 'gone', count: 5 }] }
                ]
            })
        ).toHaveLength(4);
    });
});

describe('resolveUnitChoice', () => {
    it.each([
        ['one unit', { guests: 8, items: [{ groupId: 'coral', count: 1 }] }, 'coral'],
        ['a bed for each', { guests: 3, items: [{ groupId: 'dorm', count: 3 }] }, 'dorm'],
        ['a bed, nobody counted', { items: [{ groupId: 'dorm', count: 1 }] }, 'dorm'],
        ['a combination', { guests: 8, items: TWO_CORAL }, JSON.stringify(TWO_CORAL)],
        ['nothing in particular', { guests: 25, items: [] }, GENERAL_INQUIRY],
        ['a foreign group', { items: [{ groupId: 'gone', count: 1 }] }, GENERAL_INQUIRY]
    ] as const)('opens with %s', (_name, requested, expected) => {
        expect(resolveUnitChoice({ units: UNITS, requested })).toBe(expected);
    });
});

it('reads the combinations the page suggests, and not the cards', () => {
    const { document } = new JSDOM(`
        <a data-unit-group-consult data-unit-group-id="coral"></a>
        <a data-unit-group-consult data-unit-guests="8" data-unit-items='${JSON.stringify(MIXED)}'></a>`)
        .window;

    expect(readUnitSuggestions({ document })).toEqual([{ guests: 8, items: MIXED }]);
});

it('sends no units at all for a general inquiry (AC-10.3)', () => {
    expect(toRequestedUnits({ items: [] })).toBeUndefined();
    expect(toRequestedUnits({ items: TWO_CORAL })).toEqual([{ unitGroupId: 'coral', count: 2 }]);
});

describe('buildRequestableUnits', () => {
    it('names the units like their cards, in the language of the page', () => {
        const units = complexUnits({
            unitGroups: [unitGroup({ nameI18n: { es: 'Cabaña Coral', en: 'Coral Cabin', pt: '' } })]
        });
        const section = buildUnitGroupSection({ units, locale: 'en' });

        expect(buildRequestableUnits({ units, section, locale: 'en' })).toEqual({
            noun: { singular: 'cabin', plural: 'cabins' },
            groups: [{ id: unitGroup().id, name: 'Coral Cabin', saleMode: 'UNIT' }]
        });
    });

    it('is nothing on a common listing', () => {
        expect(buildRequestableUnits({ units: undefined, section: null, locale: 'es' })).toBeNull();
    });
});
