/** HOS-55 U13.13 — what the conversion routes take, and what they never answer to an owner. */
import { describe, expect, it } from 'vitest';
import {
    AcceptConversionBodySchema,
    ConversionAdminFilterSchema,
    mergedAccommodationSlug,
    OwnerConversionDetailSchema,
    OwnerConversionRequestBodySchema,
    OwnerConversionRequestResultSchema
} from '../../../src/entities/accommodation-conversion/index.js';

const id = '00000000-0000-4000-8000-000000000001';

describe('OwnerConversionRequestBodySchema', () => {
    it.each([
        ['no origins', { sourceIds: [] }],
        ['a note and a family', { sourceIds: [id], note: 'Hola', targetFamily: 'HOTEL' }],
        ['a null note', { sourceIds: [id], note: null }]
    ])('takes %s', (_name, body) => {
        expect(OwnerConversionRequestBodySchema.parse(body)).toEqual(body);
    });

    it.each([
        ['no list', {}],
        ['something that is not an id', { sourceIds: ['x'] }],
        ['more than 50 origins', { sourceIds: Array.from({ length: 51 }, () => id) }],
        ['a common listing as the family', { sourceIds: [], targetFamily: 'SINGLE' }],
        ['a note over 500 characters', { sourceIds: [], note: 'a'.repeat(501) }],
        ['the target, which is in the path', { sourceIds: [], targetId: id }],
        ['the kind', { sourceIds: [], kind: 'MERGE' }]
    ])('refuses %s', (_name, body) => {
        expect(OwnerConversionRequestBodySchema.safeParse(body).success).toBe(false);
    });
});

describe('AcceptConversionBodySchema', () => {
    it.each([
        {},
        { planHash: '' },
        { planHash: 'a'.repeat(65) },
        { planHash: 'a', force: true }
    ])('refuses %j', (body) => {
        expect(AcceptConversionBodySchema.safeParse(body).success).toBe(false);
    });
});

describe('what an owner is answered', () => {
    it('has no key for the notes, the people nor the copy of the listings', () => {
        const own = [
            'acceptedAt',
            'createdAt',
            'id',
            'kind',
            'status',
            'targetAccommodationId',
            'targetFamily'
        ];
        expect(Object.keys(OwnerConversionRequestResultSchema.shape).sort()).toEqual(
            [...own, 'alreadyExisted'].sort()
        );
        expect(Object.keys(OwnerConversionDetailSchema.shape).sort()).toEqual(
            [...own, 'planHash', 'preview'].sort()
        );
    });
});

it('filters only by a status that exists', () => {
    expect(ConversionAdminFilterSchema.parse({ status: 'SENT' })).toEqual({ status: 'SENT' });
    expect(ConversionAdminFilterSchema.safeParse({ status: 'OPEN' }).success).toBe(false);
});

it('leaves a joined listing with an address of its own', () => {
    expect(mergedAccommodationSlug(id)).toBe(`merged-${id}`);
});
