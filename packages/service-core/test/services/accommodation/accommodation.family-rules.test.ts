/**
 * HOS-55 U3.8 (HOS-4470): who can create a complex or hotel, and which class each family accepts.
 */
import {
    type Accommodation,
    type AccommodationCreateInput,
    AccommodationTypeEnum,
    ServiceErrorCode
} from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { canUse } = vi.hoisted(() => ({ canUse: vi.fn() }));
vi.mock('../../../src/services/accommodation-unit/accommodation-families-flag', () => ({
    canUseAccommodationFamilies: canUse
}));

import {
    assertFamilyOnCreate,
    assertTypeOnUpdate
} from '../../../src/services/accommodation/accommodation.family-rules';

const OWNER = '11111111-1111-4111-8111-111111111111';
const HOTEL_CLASSES = [
    AccommodationTypeEnum.HOTEL,
    AccommodationTypeEnum.HOSTEL,
    AccommodationTypeEnum.APART_HOTEL,
    AccommodationTypeEnum.MOTEL,
    AccommodationTypeEnum.RESORT
];

const create = (data: Partial<AccommodationCreateInput>) =>
    assertFamilyOnCreate({
        data: {
            type: AccommodationTypeEnum.CABIN,
            ownerId: OWNER,
            ...data
        } as AccommodationCreateInput
    });
const complex = { family: 'COMPLEX', unitNoun: 'CABIN' } as const;

beforeEach(() => {
    canUse.mockReset().mockResolvedValue(false);
});

describe('assertFamilyOnCreate', () => {
    it('AC-22.1: rejects a complex or hotel while the owner does not have the function', async () => {
        await expect(create(complex)).rejects.toMatchObject({
            code: ServiceErrorCode.FAMILY_NOT_AVAILABLE
        });
        await expect(
            create({ family: 'HOTEL', unitNoun: 'ROOM', type: AccommodationTypeEnum.HOTEL })
        ).rejects.toMatchObject({ code: ServiceErrorCode.FAMILY_NOT_AVAILABLE });
    });

    it('AC-22.2: asks for the owner of the listing', async () => {
        canUse.mockImplementation(async ({ userId }) => userId === OWNER);

        await expect(create(complex)).resolves.toBeUndefined();
        await expect(create({ ...complex, ownerId: 'other' })).rejects.toMatchObject({
            code: ServiceErrorCode.FAMILY_NOT_AVAILABLE
        });
    });

    it('rejects a class that does not fit the family, naming the ones that do', async () => {
        canUse.mockResolvedValue(true);

        await expect(
            create({ ...complex, type: AccommodationTypeEnum.CAMPING })
        ).rejects.toMatchObject({
            code: ServiceErrorCode.TYPE_NOT_ALLOWED_FOR_FAMILY,
            details: { allowed: ['CABIN', 'APARTMENT', 'HOUSE'] }
        });
    });

    it.each(
        HOTEL_CLASSES
    )('AC-1.4: %s as a common listing depends on the function', async (type) => {
        await expect(create({ type })).resolves.toBeUndefined();

        canUse.mockResolvedValue(true);
        await expect(create({ type })).rejects.toMatchObject({
            code: ServiceErrorCode.TYPE_NOT_ALLOWED_FOR_FAMILY
        });
    });

    it('does not even ask for the function in the common path', async () => {
        await create({});

        expect(canUse).not.toHaveBeenCalled();
    });

    it.each([
        ['no word', { family: 'COMPLEX' }],
        ['a price', { ...complex, price: { price: 100, currency: 'ARS' } }],
        ['a capacity', { ...complex, extraInfo: { capacity: 4 } }],
        ['beds', { ...complex, extraInfo: { beds: 4 } }],
        ['a word in a common listing', { unitNoun: 'CABIN' }]
    ])('answers 400 for %s, whoever calls the service', async (_case, data) => {
        canUse.mockResolvedValue(true);

        await expect(create(data as Partial<AccommodationCreateInput>)).rejects.toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR
        });
    });
});

describe('assertTypeOnUpdate', () => {
    const listing = (type: AccommodationTypeEnum, family?: string) =>
        ({ type, ...(family ? { family } : {}) }) as unknown as Accommodation;

    it.each(HOTEL_CLASSES)('AC-1.10: an old common %s keeps its class', (type) => {
        const current = listing(type, 'SINGLE');

        expect(() => assertTypeOnUpdate({ current, nextType: undefined })).not.toThrow();
        expect(() => assertTypeOnUpdate({ current, nextType: type })).not.toThrow();
    });

    it.each(HOTEL_CLASSES)('AC-1.11: another common listing cannot become %s', (nextType) => {
        for (const current of [
            listing(AccommodationTypeEnum.CABIN, 'SINGLE'),
            listing(AccommodationTypeEnum.CABIN)
        ]) {
            expect(() => assertTypeOnUpdate({ current, nextType })).toThrow(
                expect.objectContaining({ code: ServiceErrorCode.TYPE_NOT_ALLOWED_FOR_FAMILY })
            );
        }
    });

    it('checks a complex against its own classes', () => {
        const current = listing(AccommodationTypeEnum.CABIN, 'COMPLEX');

        expect(() =>
            assertTypeOnUpdate({ current, nextType: AccommodationTypeEnum.HOUSE })
        ).not.toThrow();
        expect(() =>
            assertTypeOnUpdate({ current, nextType: AccommodationTypeEnum.ROOM })
        ).toThrow();
    });
});
