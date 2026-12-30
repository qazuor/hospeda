/**
 * The rules of the unit groups that need no database (HOS-4472): the code of each refusal, that a
 * refused request writes nothing, and what is recomputed. The real writes are in
 * `test/integration/services/unit-group.integration.test.ts`.
 */
import type { SelectAccommodationUnit, SelectAccommodationUnitGroup } from '@repo/db';
import { AccommodationUnitGroupModel, AccommodationUnitModel } from '@repo/db';
import { PublicationStatusEnum, ServiceErrorCode, type UnitGroupInput } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AccommodationUnitGroupService } from '../../../src/services/accommodation-unit/accommodation-unit-group.service';
import { recomputeUnitDerivedFields } from '../../../src/services/accommodation-unit/recompute-unit-derived-fields';
import { buildUnitNames } from '../../../src/services/accommodation-unit/unit-default-names';
import { syncUnitGroupAmenities } from '../../../src/services/accommodation-unit/unit-group-amenities';
import { lockUnitListing } from '../../../src/services/accommodation-unit/unit-listing-lock';
import { recordListingSubEntityEdit } from '../../../src/services/listing/listing-owner-act';
import { createActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';

const db = vi.hoisted(() => ({ insertedUnits: vi.fn(), lockedGroup: vi.fn() }));

vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    withTransaction: vi.fn(async (operation) =>
        operation({
            insert: () => ({
                values: (rows: readonly object[]) => {
                    db.insertedUnits(rows);
                    return { returning: async () => [...rows] };
                }
            }),
            select: () => ({
                // `limit` looks for a published unit: there is none.
                from: () => ({ where: () => ({ for: db.lockedGroup, limit: async () => [] }) })
            })
        })
    )
}));
vi.mock('../../../src/services/accommodation-unit/recompute-unit-derived-fields', () => ({
    recomputeUnitDerivedFields: vi.fn()
}));
vi.mock('../../../src/services/listing/listing-owner-act', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/services/listing/listing-owner-act')>()),
    recordListingSubEntityEdit: vi.fn()
}));
vi.mock('../../../src/services/accommodation-unit/unit-group-amenities', () => ({
    readUnitGroupAmenityIds: vi.fn(async () => []),
    syncUnitGroupAmenities: vi.fn(async () => false)
}));
vi.mock('../../../src/services/accommodation-unit/unit-listing-lock', async (importOriginal) => ({
    ...(await importOriginal<
        typeof import('../../../src/services/accommodation-unit/unit-listing-lock')
    >()),
    lockUnitListing: vi.fn()
}));

const accommodationId = '55000000-0000-4000-8000-000000000001';
const groupId = '55000000-0000-4000-8000-000000000002';
const actor = createActor({ permissions: [] });

const groupModel = new AccommodationUnitGroupModel();
const unitModel = new AccommodationUnitModel();
const service = new AccommodationUnitGroupService(
    { logger: createLoggerMock() },
    { groupModel, unitModel }
);
const createGroup = vi.spyOn(groupModel, 'create');
const updateGroup = vi.spyOn(groupModel, 'update');
const findGroups = vi.spyOn(groupModel, 'findByAccommodation');
const findUnits = vi.spyOn(unitModel, 'findByAccommodation');

const savedGroup = (values: Partial<SelectAccommodationUnitGroup> = {}) =>
    ({
        id: groupId,
        name: 'Cabaña para 4',
        saleMode: 'UNIT',
        currency: 'ARS',
        priceMinor: 100_000,
        capacity: 4,
        bedrooms: 1,
        bathrooms: 1,
        bathroomKind: 'PRIVATE',
        beds: [{ kind: 'DOUBLE', count: 1 }],
        sortOrder: 0,
        version: 3,
        ...values
    }) as SelectAccommodationUnitGroup;

const units = (count: number) =>
    Array.from({ length: count }, (_, index) => ({
        name: `Unidad ${index}`
    })) as SelectAccommodationUnit[];

const input: UnitGroupInput = { name: 'Cabaña para 4', unitCount: 1 };
const create = (data: Partial<UnitGroupInput> = {}) =>
    service.create({ actor, accommodationId, data: { ...input, ...data } });
const patch = (data: Record<string, unknown>, amenityIds?: readonly string[]) =>
    service.patch({
        actor,
        accommodationId,
        groupId,
        data: { version: 3, ...data },
        ...(amenityIds ? { amenityIds } : {})
    });

function expectNothingWritten() {
    expect(createGroup).not.toHaveBeenCalled();
    expect(updateGroup).not.toHaveBeenCalled();
    expect(db.insertedUnits).not.toHaveBeenCalled();
    expect(recomputeUnitDerivedFields).not.toHaveBeenCalled();
    expect(recordListingSubEntityEdit).not.toHaveBeenCalled();
}

function useFamily(family: 'COMPLEX' | 'HOTEL') {
    vi.mocked(lockUnitListing).mockResolvedValue({
        id: accommodationId,
        ownerId: actor.id,
        name: 'Complejo',
        slug: 'complejo',
        destinationId: groupId,
        family,
        unitNoun: family === 'HOTEL' ? 'ROOM' : 'CABIN',
        publicationStatus: PublicationStatusEnum.DRAFT
    });
}

beforeEach(() => {
    vi.clearAllMocks();
    useFamily('COMPLEX');
    findGroups.mockResolvedValue([]);
    findUnits.mockResolvedValue([]);
    db.lockedGroup.mockResolvedValue([savedGroup()]);
    createGroup.mockImplementation(async (data) => ({ ...savedGroup(), ...data }));
    updateGroup.mockImplementation(async (_where, data) => ({ ...savedGroup(), ...data }));
});

describe('create', () => {
    it.each([
        ['price 0', { price: 0 }],
        ['a negative price', { price: -1 }],
        ['more than two decimals', { price: 10.999 }],
        ['capacity 0', { capacity: 0 }],
        ['no currency on a price', { price: 100, currency: null }]
    ])('refuses %s before reading anything (AC-2.5)', async (_case, data) => {
        const result = await create(data as Partial<UnitGroupInput>);
        expect(result.error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        expect(lockUnitListing).not.toHaveBeenCalled();
        expectNothingWritten();
    });

    it('refuses selling by the bed in a complex (AC-2.7)', async () => {
        const { error } = await create({ saleMode: 'BED' });
        expect(error).toMatchObject({
            code: 'BED_SALE_REQUIRES_HOTEL',
            reason: 'BED_SALE_REQUIRES_HOTEL'
        });
        expectNothingWritten();
    });

    it('creates one unit for a dorm of 6 beds in a hotel (AC-2.8)', async () => {
        useFamily('HOTEL');
        const { data } = await create({ saleMode: 'BED', capacity: 6 });
        expect(data?.units.map(({ name }) => name)).toEqual(['Habitación 1']);
    });

    it('refuses another currency and says which one is used (AC-2.14)', async () => {
        findGroups.mockResolvedValue([savedGroup()]);
        const { error } = await create({ currency: 'USD' as UnitGroupInput['currency'] });
        expect(error).toMatchObject({
            code: 'UNIT_CURRENCY_MISMATCH',
            reason: 'UNIT_CURRENCY_MISMATCH',
            details: { currency: 'ARS' }
        });
        expectNothingWritten();
    });

    it('accepts unit 300 and refuses unit 301 (AC-2.12)', async () => {
        findUnits.mockResolvedValue(units(298));
        expect((await create({ unitCount: 2 })).error).toBeUndefined();
        vi.clearAllMocks();
        const { error } = await create({ unitCount: 3 });
        expect(error).toMatchObject({
            code: 'UNIT_COUNT_EXCEEDED',
            reason: 'UNIT_COUNT_EXCEEDED',
            details: { max: 300 }
        });
        expectNothingWritten();
    });

    it('accepts group 50 and refuses group 51', async () => {
        findGroups.mockResolvedValue(Array.from({ length: 49 }, () => savedGroup()));
        expect((await create()).error).toBeUndefined();
        vi.clearAllMocks();
        findGroups.mockResolvedValue(Array.from({ length: 50 }, () => savedGroup()));
        const { error } = await create();
        expect(error).toMatchObject({ code: 'UNIT_COUNT_EXCEEDED', details: { max: 50 } });
        expectNothingWritten();
    });

    it('stores 0 bathrooms for a shared bathroom that did not say how many', async () => {
        await create({ bathroomKind: 'SHARED' });
        expect(createGroup.mock.calls[0]?.[0]).toMatchObject({
            bathroomKind: 'SHARED',
            bathrooms: 0
        });
    });
});

describe('patch', () => {
    it('refuses an old version and says the current one (AC-2.11)', async () => {
        const { error } = await patch({ version: 2, name: 'Otro' });
        expect(error).toMatchObject({
            code: 'STALE_VERSION',
            reason: 'STALE_VERSION',
            details: { currentVersion: 3 }
        });
        expectNothingWritten();
    });

    it('raises the version and writes only what changed', async () => {
        await patch({ name: 'Otro', capacity: 4 });
        expect(updateGroup.mock.calls[0]?.[1]).toEqual({
            name: 'Otro',
            version: 4,
            updatedAt: expect.any(Date),
            updatedById: actor.id
        });
    });

    it('writes nothing when nothing changes', async () => {
        const { data } = await patch({ capacity: 4, beds: [{ kind: 'DOUBLE', count: 1 }] });
        expect(data?.group.version).toBe(3);
        expectNothingWritten();
    });

    it('clears with null and leaves with undefined', async () => {
        await patch({ price: null });
        expect(updateGroup.mock.calls[0]?.[1]).toMatchObject({ priceMinor: null });
        expect(updateGroup.mock.calls[0]?.[1]).not.toHaveProperty('capacity');
    });

    it.each([
        ['PRICE_EDIT', 'only the price', { price: 2_000 }, undefined],
        ['PRICE_EDIT', 'the price and the capacity', { price: 2_000, capacity: 5 }, undefined],
        ['PRICE_EDIT', 'the price and the amenities', { price: 2_000 }, [groupId]],
        ['PRICE_EDIT', 'the price and the name', { price: 2_000, name: 'Otro' }, undefined],
        ['COMPOSITION', 'the price and the currency', { price: 2_000, currency: 'USD' }, undefined],
        ['COMPOSITION', 'only the name', { name: 'Otro' }, undefined],
        ['COMPOSITION', 'the price is removed', { price: null }, undefined]
    ])('recomputes with %s when %s change', async (cause, _case, data, amenityIds) => {
        vi.mocked(syncUnitGroupAmenities).mockResolvedValueOnce(true);
        await patch(data, amenityIds);
        expect(recomputeUnitDerivedFields).toHaveBeenCalledWith(
            expect.objectContaining({ accommodationId, cause })
        );
    });

    it('recomputes with COMPOSITION when the group gets its first price', async () => {
        db.lockedGroup.mockResolvedValue([savedGroup({ priceMinor: null })]);
        await patch({ price: 2_000 });
        expect(recomputeUnitDerivedFields).toHaveBeenCalledWith(
            expect.objectContaining({ accommodationId, cause: 'COMPOSITION' })
        );
    });

    it('raises the version when only the amenities change', async () => {
        vi.mocked(syncUnitGroupAmenities).mockResolvedValueOnce(true);
        const { data } = await patch({}, [groupId]);
        expect(data?.group.version).toBe(4);
        expect(recordListingSubEntityEdit).toHaveBeenCalledExactlyOnceWith(
            expect.objectContaining({ field: ['unitGroups'] })
        );
    });

    it('refuses own bathrooms on a group saved with a shared one', async () => {
        db.lockedGroup.mockResolvedValue([savedGroup({ bathroomKind: 'SHARED', bathrooms: 0 })]);
        for (const bathrooms of [2, null]) {
            const { error } = await patch({ bathrooms });
            expect(error?.code).toBe(ServiceErrorCode.VALIDATION_ERROR);
        }
        expectNothingWritten();
    });

    it('stores 0 bathrooms when only the kind changes to shared', async () => {
        await patch({ bathroomKind: 'SHARED' });
        expect(updateGroup.mock.calls[0]?.[1]).toMatchObject({
            bathroomKind: 'SHARED',
            bathrooms: 0
        });
    });

    it('changes the currency of the only group, and refuses it with another one', async () => {
        findGroups.mockResolvedValue([savedGroup()]);
        expect((await patch({ currency: 'USD' })).data?.group.currency).toBe('USD');
        vi.clearAllMocks();
        findGroups.mockResolvedValue([savedGroup(), savedGroup({ id: accommodationId })]);
        expect((await patch({ currency: 'USD' })).error).toMatchObject({
            code: 'UNIT_CURRENCY_MISMATCH',
            details: { currency: 'ARS' }
        });
        expect((await patch({ price: 5, currency: null })).error?.code).toBe('VALIDATION_ERROR');
        expectNothingWritten();
    });

    it('refuses changing to a sale by the bed in a complex', async () => {
        expect((await patch({ saleMode: 'BED' })).error?.code).toBe('BED_SALE_REQUIRES_HOTEL');
        expectNothingWritten();
    });

    it('answers NOT_FOUND for a group that is not of the listing', async () => {
        db.lockedGroup.mockResolvedValue([]);
        expect((await patch({ name: 'Otro' })).error?.code).toBe(ServiceErrorCode.NOT_FOUND);
        expectNothingWritten();
    });
});

describe('buildUnitNames', () => {
    it('fills the gaps first and compares without case or outer spaces', () => {
        expect(
            buildUnitNames({
                word: 'cabaña',
                count: 3,
                takenNames: ['Cabaña 1', ' CABAÑA 3 ', 'La del río']
            })
        ).toEqual(['Cabaña 2', 'Cabaña 4', 'Cabaña 5']);
    });
});
