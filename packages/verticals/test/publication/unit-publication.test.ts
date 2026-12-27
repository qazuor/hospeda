import type { UnitStatus } from '@repo/schemas';
import { PublicationStatusEnum, UNLIMITED_LIMIT_VALUE } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { PublicationListing, PublicationTransaction } from '../../src/publication';
import { applyUnitVisibility, type PublicationUnit } from '../../src/publication';
import { at, clock, listingId, userId } from './support';

const unit = (
    id: string,
    status: UnitStatus,
    more: Partial<PublicationUnit> = {}
): PublicationUnit => ({
    id,
    status,
    outOfService: false,
    firstPublishedAt: null,
    missing: [],
    ...more
});

/** Runs one request over units kept in memory. */
async function apply(args: {
    readonly units: readonly PublicationUnit[];
    readonly publish?: readonly string[];
    readonly hide?: readonly string[];
    readonly limit?: number;
    /** Units that use the cap in other listings of the owner. */
    readonly others?: number;
    readonly listing?: Partial<PublicationListing>;
}) {
    const writes: { readonly status: UnitStatus; readonly unitIds: readonly string[] }[] = [];
    const calls: string[] = [];
    const tx = {
        lockUnits: async () => args.units,
        countPublishedUnits: async (input: object) => {
            calls.push('count');
            expect(input).toEqual({
                ownerId: userId,
                family: args.listing?.family ?? 'COMPLEX',
                exceptListingId: listingId
            });
            return args.others ?? 0;
        },
        readUnitLimit: async () => args.limit ?? 0,
        writeUnitStatuses: async (input: (typeof writes)[number] & { readonly at: Date }) => {
            expect(input.at).toEqual(at);
            writes.push({ status: input.status, unitIds: input.unitIds });
        },
        recomputeDerivedFields: async () => {
            calls.push(`recompute after ${writes.length}`);
        }
    } as unknown as PublicationTransaction;
    const result = await applyUnitVisibility({
        tx,
        clock,
        listing: {
            id: listingId,
            ownerId: userId,
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            createdAt: at,
            inactiveSince: at,
            family: 'COMPLEX',
            ...args.listing
        },
        publish: args.publish ?? [],
        hide: args.hide ?? []
    });
    if (!result.applied)
        expect({ writes, calls: calls.filter((c) => c !== 'count') }).toEqual({
            writes: [],
            calls: []
        });
    return { result, writes, calls };
}

describe('what may be asked', () => {
    it('refuses a unit of another listing, in either list', async () => {
        const units = [unit('a', 'PUBLISHED')];
        expect((await apply({ units, publish: ['x'], limit: 9 })).result).toEqual({
            applied: false,
            reason: 'NOT_FOUND'
        });
        expect((await apply({ units, hide: ['x'] })).result).toMatchObject({ reason: 'NOT_FOUND' });
    });

    it('a common listing has no units', async () => {
        const { result } = await apply({
            units: [],
            publish: ['a'],
            listing: { family: 'SINGLE' }
        });
        expect(result).toEqual({ applied: false, reason: 'NOT_FOUND' });
    });

    it('refuses the same unit in both lists', async () => {
        await expect(
            apply({ units: [unit('a', 'DRAFT')], publish: ['a'], hide: ['a'] })
        ).rejects.toThrow('published and hidden');
    });

    it('writes nothing when every unit is already as asked, even over the cap', async () => {
        const { result, writes, calls } = await apply({
            units: [unit('a', 'PUBLISHED'), unit('b', 'DRAFT')],
            publish: ['a'],
            hide: ['b']
        });
        expect(result).toEqual({ applied: true, changed: false });
        expect({ writes, calls }).toEqual({ writes: [], calls: [] });
    });

    it('names what each incomplete unit is missing, before looking at the cap', async () => {
        const { result } = await apply({
            units: [
                unit('a', 'DRAFT', { missing: ['price', 'photo'] }),
                unit('b', 'DRAFT'),
                unit('c', 'PUBLISHED')
            ],
            publish: ['a', 'b']
        });
        expect(result).toEqual({
            applied: false,
            reason: 'UNIT_INCOMPLETE',
            units: [{ id: 'a', missing: ['price', 'photo'] }]
        });
    });
});

describe('the cap', () => {
    const full = [unit('a', 'PUBLISHED'), unit('b', 'PUBLISHED'), unit('c', 'DRAFT')];

    it('counts the other listings of the owner (AC-4.6)', async () => {
        const request = { units: full, publish: ['c'], limit: 8 };
        expect((await apply({ ...request, others: 5 })).result.applied).toBe(true);
        expect((await apply({ ...request, others: 6 })).result).toEqual({
            applied: false,
            reason: 'LIMIT_REACHED',
            limitKey: 'max_complex_units',
            currentCount: 8,
            maxAllowed: 8
        });
    });

    it('uses the key of the family (AC-4.7)', async () => {
        const { result } = await apply({
            units: full,
            publish: ['c'],
            limit: 2,
            listing: { family: 'HOTEL' }
        });
        expect(result).toMatchObject({ reason: 'LIMIT_REACHED', limitKey: 'max_hotel_rooms' });
    });

    it('is 0 without a plan that has units, and has no end when unlimited', async () => {
        const request = { units: [unit('a', 'DRAFT')], publish: ['a'] };
        expect((await apply(request)).result).toMatchObject({ currentCount: 0, maxAllowed: 0 });
        expect(
            (
                await apply({
                    ...request,
                    limit: UNLIMITED_LIMIT_VALUE,
                    others: UNLIMITED_LIMIT_VALUE
                })
            ).result.applied
        ).toBe(true);
    });

    it('swaps one unit for another with the cap full (AC-5.3)', async () => {
        const { result, writes, calls } = await apply({
            units: full,
            publish: ['c'],
            hide: ['a'],
            limit: 2
        });
        expect(result).toEqual({ applied: true, changed: true });
        expect(writes).toEqual([
            { status: 'DRAFT', unitIds: ['a'] },
            { status: 'PUBLISHED', unitIds: ['c'] }
        ]);
        expect(calls).toEqual(['count', 'recompute after 2']);
    });

    it('lets an owner over the cap hide (AC-5.1)', async () => {
        expect((await apply({ units: full, hide: ['a'], limit: 0 })).result.applied).toBe(true);
    });

    it('brings a stored unit back only when there is room (AC-5.10)', async () => {
        const request = { units: [unit('a', 'PUBLISHED'), unit('s', 'STORED')], publish: ['s'] };
        expect((await apply({ ...request, limit: 1 })).result).toMatchObject({
            reason: 'LIMIT_REACHED'
        });
        expect((await apply({ ...request, limit: 2 })).writes).toEqual([
            { status: 'PUBLISHED', unitIds: ['s'] }
        ]);
    });

    it('a unit out of service uses its place', async () => {
        const { result } = await apply({
            units: [
                unit('a', 'PUBLISHED'),
                unit('b', 'PUBLISHED', { outOfService: true }),
                unit('c', 'DRAFT')
            ],
            publish: ['c'],
            limit: 2
        });
        expect(result).toMatchObject({ reason: 'LIMIT_REACHED', currentCount: 2 });
    });
});

describe('the last operative unit', () => {
    const units = [
        unit('a', 'PUBLISHED'),
        unit('b', 'PUBLISHED', { outOfService: true }),
        unit('c', 'DRAFT')
    ];

    it('cannot be hidden in a published listing (AC-5.2)', async () => {
        expect((await apply({ units, hide: ['a'] })).result).toEqual({
            applied: false,
            reason: 'LAST_OPERATIVE_UNIT'
        });
    });

    it('can be hidden when another one takes its place (AC-5.3)', async () => {
        expect((await apply({ units, hide: ['a'], publish: ['c'], limit: 2 })).result.applied).toBe(
            true
        );
    });

    it('can be hidden in a listing that is not published', async () => {
        const listing = { publicationStatus: PublicationStatusEnum.DRAFT };
        expect((await apply({ units, hide: ['a'], listing })).result.applied).toBe(true);
    });
});

it('hides a stored unit into a draft', async () => {
    const { writes } = await apply({
        units: [unit('a', 'PUBLISHED'), unit('s', 'STORED')],
        hide: ['s']
    });
    expect(writes).toEqual([{ status: 'DRAFT', unitIds: ['s'] }]);
});
