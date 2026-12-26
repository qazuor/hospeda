/**
 * HOS-55 U3.8 (HOS-4470): what the creation bodies accept for a complex or hotel, and that a common
 * listing keeps the body, the errors and the domain input it had.
 */
import { describe, expect, it } from 'vitest';
import {
    AccommodationCreateDraftHttpSchema,
    AccommodationCreateHttpSchema,
    AccommodationUpdateHttpSchema,
    httpToDomainAccommodationCreate,
    httpToDomainAccommodationCreateDraft
} from '../../../src/index.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const DESTINATION = '22222222-2222-4222-8222-222222222222';

const draft = {
    name: 'Cabañas del río',
    summary: 'Seis cabañas frente al río Uruguay',
    type: 'CABIN',
    destinationId: DESTINATION
};
const full = {
    ...draft,
    description: 'Seis cabañas con parrilla, pileta y bajada propia al río.',
    address: 'Costanera 123',
    latitude: -32.48,
    longitude: -58.23,
    ownerId: OWNER
};
const singleFields = { maxGuests: 4, bedrooms: 2, bathrooms: 1, basePrice: 120 };
const complex = { family: 'COMPLEX', unitNoun: 'CABIN', plannedUnitCount: 6 };

const problems = (result: {
    readonly error?: {
        readonly issues: ReadonlyArray<{
            readonly path: readonly PropertyKey[];
            readonly message: string;
        }>;
    };
}) => (result.error?.issues ?? []).map(({ path, message }) => `${path.join('.')}: ${message}`);

describe('a complex or hotel', () => {
    it.each([
        ['draft', AccommodationCreateDraftHttpSchema, draft],
        ['full', AccommodationCreateHttpSchema, full]
    ])('is accepted by the %s creation without price, capacity nor rooms', (_n, schema, base) => {
        const parsed = schema.safeParse({ ...base, ...complex });

        expect(problems(parsed)).toEqual([]);
        expect(parsed.data).toMatchObject(complex);
    });

    it.each([
        ['draft', AccommodationCreateDraftHttpSchema, draft],
        ['full', AccommodationCreateHttpSchema, full]
    ])('needs its word in the %s creation', (_n, schema, base) => {
        expect(problems(schema.safeParse({ ...base, family: 'HOTEL', type: 'HOTEL' }))).toEqual([
            'unitNoun: zodError.accommodation.unitNoun.required'
        ]);
    });

    it.each([
        ...['maxGuests', 'bedrooms', 'bathrooms', 'basePrice'].map(
            (field) => [field, AccommodationCreateHttpSchema, full] as const
        ),
        ...['maxGuests', 'bedrooms', 'bathrooms', 'beds', 'basePrice'].map(
            (field) => [field, AccommodationCreateDraftHttpSchema, draft] as const
        )
    ])('rejects %s, which comes from its units', (field, schema, base) => {
        expect(problems(schema.safeParse({ ...base, ...complex, [field]: 2 }))).toEqual([
            `${field}: zodError.accommodation.family.derivedFromUnits`
        ]);
    });

    it.each([0, 301, 1.5])('rejects %s planned units', (plannedUnitCount) => {
        expect(
            problems(
                AccommodationCreateDraftHttpSchema.safeParse({
                    ...draft,
                    ...complex,
                    plannedUnitCount
                })
            )
        ).toEqual(['plannedUnitCount: zodError.accommodation.plannedUnitCount.range']);
    });

    it('reaches the domain input through both converters, without the derived fields', () => {
        const fromDraft = httpToDomainAccommodationCreateDraft(
            AccommodationCreateDraftHttpSchema.parse({ ...draft, ...complex }),
            OWNER
        );
        const fromFull = httpToDomainAccommodationCreate(
            AccommodationCreateHttpSchema.parse({ ...full, ...complex })
        );

        expect(fromDraft).toMatchObject(complex);
        expect(fromFull).toMatchObject(complex);
        expect(fromFull).not.toHaveProperty('price');
        for (const key of ['capacity', 'bedrooms', 'bathrooms']) {
            expect(fromFull.extraInfo).not.toHaveProperty(key);
        }
    });
});

describe('a common listing', () => {
    it('stays valid without family, and its domain input carries nothing new', () => {
        const fromDraft = httpToDomainAccommodationCreateDraft(
            AccommodationCreateDraftHttpSchema.parse(draft),
            OWNER
        );
        const fromFull = httpToDomainAccommodationCreate(
            AccommodationCreateHttpSchema.parse({ ...full, ...singleFields })
        );

        for (const input of [fromDraft, fromFull]) {
            for (const key of Object.keys(complex)) expect(input).not.toHaveProperty(key);
        }
        expect(fromFull.price).toEqual({ price: 120, currency: 'ARS' });
        expect(fromFull.extraInfo).toMatchObject({ capacity: 4, bedrooms: 2, bathrooms: 1 });
    });

    it('still needs capacity, rooms and price in the full creation, next to any other error', () => {
        const fields = (body: object) =>
            (AccommodationCreateHttpSchema.safeParse(body).error?.issues ?? []).map(({ path }) =>
                path.join('.')
            );

        expect(fields(full).sort()).toEqual(['basePrice', 'bathrooms', 'bedrooms', 'maxGuests']);
        expect(fields({ ...full, ...singleFields, bedrooms: undefined, name: '' })).toEqual(
            expect.arrayContaining(['name', 'bedrooms'])
        );
    });

    it.each(['unitNoun', 'plannedUnitCount'] as const)('rejects %s', (field) => {
        const value = { [field]: complex[field] };

        for (const result of [
            AccommodationCreateDraftHttpSchema.safeParse({ ...draft, ...value }),
            AccommodationCreateHttpSchema.safeParse({ ...full, ...singleFields, ...value })
        ]) {
            expect(problems(result)).toEqual([
                `${field}: zodError.accommodation.${field}.onlyWithUnits`
            ]);
        }
    });

    it.each([null, 'text', undefined])('answers a schema error, not a crash, for %s', (body) => {
        expect(AccommodationCreateHttpSchema.safeParse(body).success).toBe(false);
        expect(AccommodationCreateDraftHttpSchema.safeParse(body).success).toBe(false);
    });
});

describe('an edit', () => {
    it('never carries the family fields', () => {
        for (const key of Object.keys(complex)) {
            expect(AccommodationUpdateHttpSchema.shape).not.toHaveProperty(key);
        }
    });
});
