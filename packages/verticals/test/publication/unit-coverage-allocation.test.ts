/** Which units and listings a cap leaves published (HOS-4487). Pure: no transaction. */
import type { UnitStatus } from '@repo/schemas';
import { PublicationStatusEnum as S } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { PublicationUnit, UnitCoverageListing } from '../../src/publication';
import { allocateUnitCoverage } from '../../src/publication';
import { at, userId } from './support';

/** A unit first published on that day of 2026. */
const unit = (
    id: string,
    day: number,
    status: UnitStatus = 'PUBLISHED',
    more: Partial<PublicationUnit> = {}
): PublicationUnit => ({
    id,
    status,
    outOfService: false,
    firstPublishedAt: new Date(Date.UTC(2026, 0, day)),
    missing: [],
    ...more
});

const place = (
    id: string,
    publicationStatus: S,
    ...units: readonly PublicationUnit[]
): UnitCoverageListing => ({
    listing: {
        id,
        ownerId: userId,
        publicationStatus,
        createdAt: at,
        inactiveSince: at,
        family: 'COMPLEX'
    },
    units
});

type Args = Omit<Parameters<typeof allocateUnitCoverage>[0], 'listings'>;

const allocate = (listings: readonly UnitCoverageListing[], args: Args) =>
    Object.fromEntries(
        allocateUnitCoverage({ listings, ...args }).map((outcome) => [
            outcome.listing.id,
            [
                outcome.to,
                outcome.published.map(({ id }) => id).join(),
                outcome.stored.map(({ id }) => id).join()
            ]
        ])
    );

/** The same listings, as they are after applying the result. */
function applied(listings: readonly UnitCoverageListing[], args: Args) {
    const outcomes = new Map(
        allocateUnitCoverage({ listings, ...args }).map((outcome) => [outcome.listing.id, outcome])
    );
    return listings.map((entry): UnitCoverageListing => {
        const outcome = outcomes.get(entry.listing.id);
        if (!outcome) return entry;
        const inPlace = new Set(outcome.published);
        const out = new Set(outcome.stored);
        return {
            listing: { ...entry.listing, publicationStatus: outcome.to },
            units: entry.units.map((own) =>
                inPlace.has(own)
                    ? { ...own, status: 'PUBLISHED' }
                    : out.has(own)
                      ? { ...own, status: 'STORED' }
                      : own
            )
        };
    });
}

describe('which units keep a place', () => {
    const five = place(
        'a',
        S.PUBLISHED,
        unit('new', 9),
        unit('old', 1),
        unit('mid', 5),
        unit('kept', 2, 'STORED'),
        unit('draft', 1, 'DRAFT')
    );

    it('going down, the oldest stay and a visible one goes before a stored one', () => {
        expect(allocate([five], { slots: 2 })).toEqual({
            a: [S.PUBLISHED, 'old,mid', 'new,kept']
        });
    });

    it('the chosen ones go first, and a hidden or unknown one is ignored (AC-16.5)', () => {
        const keepUnitIds = new Set(['new', 'draft', 'gone']);
        expect(allocate([five], { slots: 2, keepUnitIds })).toEqual({
            a: [S.PUBLISHED, 'new,old', 'mid,kept']
        });
    });

    it('going up, the stored ones come back oldest first, and never a draft (AC-16.6)', () => {
        const units = [
            unit('p', 9),
            unit('s3', 3, 'STORED'),
            unit('s1', 1, 'STORED'),
            unit('s2', 2, 'STORED'),
            unit('d', 1, 'DRAFT')
        ];
        expect(allocate([place('a', S.PUBLISHED, ...units)], { slots: 3 })).toEqual({
            a: [S.PUBLISHED, 'p,s1,s2', 's3']
        });
        expect(
            allocate([place('a', S.PUBLISHED, ...units)], { slots: Number.POSITIVE_INFINITY }).a
        ).toEqual([S.PUBLISHED, 'p,s3,s1,s2', '']);
    });

    it('without places everything is stored and the listing is hidden (AC-16.7)', () => {
        expect(allocate([five], { slots: 0 })).toEqual({
            a: [S.UNPUBLISHED_BY_BILLING, '', 'new,old,mid,kept']
        });
    });

    it('the places are of the owner, not of each listing', () => {
        const listings = [
            place('a', S.PUBLISHED, unit('a1', 3), unit('a2', 4)),
            place('b', S.PUBLISHED, unit('b1', 1), unit('b2', 2))
        ];
        expect(allocate(listings, { slots: 3 })).toEqual({
            b: [S.PUBLISHED, 'b1,b2', ''],
            a: [S.PUBLISHED, 'a1', 'a2']
        });
        expect(Object.keys(allocate(listings, { slots: 3 }))).toEqual(['b', 'a']);
    });
});

describe('which listings are shown', () => {
    it('a hidden or archived one comes back with a unit in service (AC-16.15)', () => {
        const listings = [
            place('hidden', S.UNPUBLISHED_BY_BILLING, unit('h', 1)),
            place('archived', S.ARCHIVED, unit('x', 2), unit('y', 3))
        ];
        expect(allocate(listings, { slots: 2 })).toEqual({
            hidden: [S.PUBLISHED, 'h', ''],
            archived: [S.PUBLISHED, 'x', 'y']
        });
    });

    it('an archived one with nothing to show stays archived', () => {
        const listing = place('a', S.ARCHIVED, unit('x', 1, 'PUBLISHED', { outOfService: true }));
        expect(allocate([listing], { slots: 1 })).toEqual({ a: [S.ARCHIVED, 'x', ''] });
    });

    it('a unit out of service keeps its place, also when that hides its listing (AC-16.17)', () => {
        const listings = [
            place('x', S.PUBLISHED, unit('broken', 1, 'PUBLISHED', { outOfService: true })),
            place('y', S.PUBLISHED, unit('shown', 2), unit('waiting', 3, 'STORED'))
        ];
        const expected = {
            x: [S.UNPUBLISHED_BY_BILLING, 'broken', ''],
            y: [S.PUBLISHED, 'shown', 'waiting']
        };
        expect(allocate(listings, { slots: 2 })).toEqual(expected);
        expect(allocate(applied(listings, { slots: 2 }), { slots: 2 })).toEqual(expected);
    });

    it('an incomplete group stops a unit from coming back, not one that is shown', () => {
        const missing = { missing: ['photo'] };
        const listings = [
            place('shown', S.PUBLISHED, unit('s1', 1, 'PUBLISHED', missing)),
            place('mixed', S.PUBLISHED, unit('m1', 2), unit('m2', 1, 'STORED', missing)),
            place('hidden', S.UNPUBLISHED_BY_BILLING, unit('h1', 1, 'PUBLISHED', missing)),
            place(
                'partial',
                S.UNPUBLISHED_BY_BILLING,
                unit('p1', 1, 'PUBLISHED', missing),
                unit('p2', 3)
            )
        ];
        expect(allocate(listings, { slots: 9 })).toEqual({
            shown: [S.PUBLISHED, 's1', ''],
            mixed: [S.PUBLISHED, 'm1', 'm2'],
            partial: [S.PUBLISHED, 'p2', 'p1']
        });
    });
});

it('applied to its own result it changes nothing (AC-16.12)', () => {
    const broken = { outOfService: true };
    const listings = [
        place('a', S.PUBLISHED, unit('a1', 8), unit('a2', 3, 'STORED'), unit('a3', 1, 'DRAFT')),
        place('b', S.UNPUBLISHED_BY_BILLING, unit('b1', 2, 'PUBLISHED', broken), unit('b2', 9)),
        place('c', S.ARCHIVED, unit('c1', 4, 'STORED'), unit('c2', 5)),
        place('d', S.PUBLISHED, unit('d1', 6), unit('d2', 7, 'PUBLISHED', { missing: ['photo'] }))
    ];
    for (let slots = 0; slots <= 9; slots += 1) {
        // The choice only counts in the change that brings it: the next run does not have it.
        const once = applied(listings, { slots, keepUnitIds: new Set(['b2', 'c1']) });
        expect(applied(once, { slots })).toEqual(once);
    }
});
