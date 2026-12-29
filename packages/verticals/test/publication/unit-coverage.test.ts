/**
 * The pass of complexes and hotels inside the coverage recalculation and the lift of a moderation
 * (HOS-4487). Who keeps a place is in `unit-coverage-allocation.test.ts`; the real ports are in
 * `apps/api/test/integration/listing-publication/unit-coverage.integration.test.ts`.
 */
import type { AccommodationFamily, UnitStatus } from '@repo/schemas';
import { PublicationStatusEnum as S } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { PublicationUnit } from '../../src/publication';
import {
    recalculateCoverage,
    recalculateCoverageAfterRepair
} from '../../src/publication/coverage-recalculation';
import { liftModeration } from '../../src/publication/lift-moderation';
import { takeDownListing } from '../../src/publication/moderate-listing';
import { at, clock, listingId, makeHarness, userId, vertical } from './support';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';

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

const record = (id: string, publicationStatus: S, family: AccommodationFamily = 'COMPLEX') => ({
    id,
    ownerId: userId,
    publicationStatus,
    createdAt: at,
    inactiveSince: at,
    family
});

type Harness = ReturnType<typeof makeHarness>;

const recalculate = (harness: Harness, keepUnitIds?: ReadonlySet<string>) =>
    recalculateCoverage({
        ...harness,
        clock,
        userId,
        vertical,
        correlationId: 'units',
        ...(keepUnitIds ? { keepUnitIds } : {})
    });

describe('recalculating the coverage', () => {
    it('without coverage hides the listing, recomputes it and leaves its units (AC-15.4)', async () => {
        const harness = makeHarness({
            covered: false,
            listings: [record(A, S.PUBLISHED), record(C, S.PUBLISHED, 'SINGLE')],
            unitsByListing: { [A]: [unit('a1', 1), unit('a2', 2, 'STORED')] }
        });

        expect((await recalculate(harness)).lowered).toEqual([A, C]);
        expect(harness.unitsIn('PUBLISHED')).toEqual(['a1']);
        expect(harness.unitsIn('STORED')).toEqual(['a2']);
        expect(harness.recomputed).toEqual([A]);
        expect(harness.calls).toContain('recompute:UNPUBLISHED_BY_BILLING');
    });

    it('an absent listing cap does nothing to common ones and does not stop the units', async () => {
        const harness = makeHarness({
            declaredLimit: null,
            unitLimit: 0,
            listings: [record(A, S.PUBLISHED), record(C, S.PUBLISHED, 'SINGLE')],
            unitsByListing: { [A]: [unit('a1', 1)] }
        });

        const result = await recalculate(harness);

        expect(result).toMatchObject({ lowered: [A], loweredBySurplus: [A], stamped: [C] });
        expect(harness.statusOf(C)).toBe(S.PUBLISHED);
        expect(harness.unitsIn('STORED')).toEqual(['a1']);
    });

    it('takes the choice of units', async () => {
        const harness = makeHarness({
            unitLimit: 1,
            listings: [record(A, S.PUBLISHED)],
            unitsByListing: { [A]: [unit('a1', 1), unit('a2', 2)] }
        });
        await recalculate(harness, new Set(['a2']));
        expect(harness.unitsIn('PUBLISHED')).toEqual(['a2']);
    });

    it('each family has its own places', async () => {
        const harness = makeHarness({
            unitLimit: 1,
            listings: [record(A, S.PUBLISHED), record(B, S.PUBLISHED, 'HOTEL')],
            unitsByListing: { [A]: [unit('a1', 1)], [B]: [unit('b1', 2)] }
        });
        expect((await recalculate(harness)).lowered).toEqual([]);
        expect(harness.unitsIn('PUBLISHED')).toEqual(['a1', 'b1']);
    });

    it('names every listing that came back in one notice and in the revalidation', async () => {
        const harness = makeHarness({
            limit: 5,
            unitLimit: 1,
            listings: [
                record(C, S.UNPUBLISHED_BY_BILLING, 'SINGLE'),
                record(A, S.ARCHIVED),
                record(B, S.UNPUBLISHED_BY_BILLING)
            ],
            archiveOrigins: new Map([[A, S.UNPUBLISHED_BY_BILLING]]),
            unitsByListing: { [A]: [unit('a1', 1)], [B]: [unit('b1', 2)] }
        });

        const result = await recalculate(harness);

        expect(result).toMatchObject({ restored: [C, A], restoredFromArchived: [A] });
        expect(harness.restitutionNotices).toHaveLength(1);
        expect(harness.restitutionNotices[0]?.payload).toMatchObject({
            restoredListingIds: [C, A],
            notRestoredListingIds: [B]
        });
        expect(harness.afterCommit.revalidate).toHaveBeenCalledWith({
            vertical,
            listingIds: [C, A]
        });
        expect(harness.unitsIn('STORED')).toEqual(['b1']);
    });

    it('a second run changes nothing and tells nobody (AC-16.12)', async () => {
        const harness = makeHarness({
            unitLimit: 2,
            listings: [record(A, S.PUBLISHED), record(B, S.UNPUBLISHED_BY_BILLING)],
            unitsByListing: {
                [A]: [unit('a1', 3), unit('a2', 4)],
                [B]: [unit('b1', 1), unit('b2', 2, 'STORED')]
            }
        });
        expect((await recalculate(harness)).restored).toEqual([B]);
        const writes = () => harness.calls.filter((call) => /^(units:|recompute|set$)/.test(call));
        const before = writes();

        expect(await recalculate(harness)).toMatchObject({ lowered: [], restored: [] });

        expect(writes()).toEqual(before);
        expect(harness.restitutionNotices).toHaveLength(1);
    });

    it('one that cannot come back spends no places (AC-16.16)', async () => {
        const harness = makeHarness({
            unitLimit: 1,
            listings: [
                record(listingId, S.UNPUBLISHED_BY_BILLING),
                record(A, S.ARCHIVED),
                record(B, S.UNPUBLISHED_BY_BILLING)
            ],
            archiveOrigins: new Map([[A, S.DRAFT]]),
            missingByListing: { [listingId]: ['mainImage'], [B]: ['readyUnit'] },
            unitsByListing: {
                [listingId]: [unit('incomplete', 1)],
                [A]: [unit('draft-origin', 2)],
                [B]: [unit('b1', 3)]
            }
        });

        expect((await recalculate(harness)).restored).toEqual([B]);
        expect(harness.statusOf(A)).toBe(S.ARCHIVED);
        // Set aside: their units are not touched either.
        expect(harness.unitsIn('PUBLISHED')).toEqual(['incomplete', 'draft-origin', 'b1']);
    });

    it('having every unit in repair does not set a listing aside (AC-16.17)', async () => {
        const harness = makeHarness({
            unitLimit: 2,
            listings: [record(A, S.UNPUBLISHED_BY_BILLING), record(B, S.PUBLISHED)],
            missingByListing: { [A]: ['readyUnit'] },
            unitsByListing: {
                [A]: [unit('a1', 1, 'PUBLISHED', { outOfService: true })],
                [B]: [unit('b1', 2), unit('b2', 3, 'STORED')]
            }
        });
        await recalculate(harness);
        expect(harness.unitsIn('PUBLISHED')).toEqual(['a1', 'b1']);
        expect(harness.unitsIn('STORED')).toEqual(['b2']);
        expect(harness.restitutionNotices).toEqual([]);
    });

    it('hands the places of a refused address to the next ones, until nobody is refused', async () => {
        const taken = { key: 'same', exempt: false };
        const harness = makeHarness({
            unitLimit: 1,
            listings: [
                record(A, S.UNPUBLISHED_BY_BILLING),
                record(B, S.UNPUBLISHED_BY_BILLING),
                record(C, S.UNPUBLISHED_BY_BILLING),
                record(listingId, S.PUBLISHED, 'SINGLE')
            ],
            locations: new Map([
                [A, taken],
                [B, taken],
                [listingId, taken]
            ]),
            unitsByListing: {
                [A]: [unit('a1', 1)],
                [B]: [unit('b1', 2)],
                [C]: [unit('c1', 3)]
            }
        });

        expect((await recalculate(harness)).restored).toEqual([C]);
        // Set aside: their units are left as they were.
        expect(harness.unitsIn('PUBLISHED')).toEqual(['a1', 'b1', 'c1']);
        expect(harness.restitutionNotices[0]?.payload.notRestoredListingIds).toEqual([A, B]);
        expect(harness.recomputed).toEqual([C]);
    });

    it('a refused listing does not hide the one that would have given it the place', async () => {
        const harness = makeHarness({
            unitLimit: 1,
            setReturnsFalseFor: [A],
            listings: [record(A, S.UNPUBLISHED_BY_BILLING), record(B, S.PUBLISHED)],
            unitsByListing: { [A]: [unit('a1', 1)], [B]: [unit('b1', 2)] }
        });
        expect(await recalculate(harness)).toMatchObject({ lowered: [], restored: [] });
        expect(harness.unitsIn('STORED')).toEqual([]);
    });
});

describe('ending a repair', () => {
    const repaired = (harness: Harness) =>
        recalculateCoverageAfterRepair({
            ...harness,
            clock,
            userId,
            vertical,
            listingId: A,
            correlationId: 'repair'
        });

    it('brings the listing back and leaves the common ones alone', async () => {
        const harness = makeHarness({
            limit: 5,
            unitLimit: 2,
            listings: [
                record(C, S.UNPUBLISHED_BY_BILLING, 'SINGLE'),
                record(A, S.UNPUBLISHED_BY_BILLING),
                record(B, S.PUBLISHED)
            ],
            unitsByListing: { [A]: [unit('a1', 1)], [B]: [unit('b1', 2), unit('b2', 3)] }
        });

        await repaired(harness);

        expect([A, B, C].map(harness.statusOf)).toEqual([
            S.PUBLISHED,
            S.PUBLISHED,
            S.UNPUBLISHED_BY_BILLING
        ]);
        expect(harness.stampWrites).toEqual([]);
        expect(harness.restitutionNotices.map(({ payload }) => payload)).toMatchObject([
            { restoredListingIds: [A], notRestoredListingIds: [] }
        ]);
        // The other complex kept its status and shows one unit less.
        expect(harness.unitsIn('STORED')).toEqual(['b2']);
        expect(harness.afterCommit.revalidate).toHaveBeenCalledExactlyOnceWith({
            vertical,
            listingIds: [B, A]
        });
        expect(harness.calls.indexOf('revalidate')).toBeGreaterThan(
            harness.calls.indexOf('commit')
        );
    });

    it('does nothing when the coverage was lost meanwhile', async () => {
        const harness = makeHarness({
            covered: false,
            listings: [record(A, S.UNPUBLISHED_BY_BILLING)],
            unitsByListing: { [A]: [unit('a1', 1)] }
        });
        await repaired(harness);
        expect(harness.statusOf(A)).toBe(S.UNPUBLISHED_BY_BILLING);
        expect(harness.afterCommit.revalidate).not.toHaveBeenCalled();
    });
});

describe('moderating and lifting it', () => {
    const common = {
        clock,
        adminId: '00000000-0000-4000-8000-000000000099',
        ownerId: userId,
        vertical,
        listingId,
        reason: 'Reason',
        correlationId: 'moderation'
    };
    const lift = (harness: Harness) =>
        liftModeration({ ...harness, ...common, keepFixRequest: false });
    const moderated = {
        status: S.MODERATED,
        family: 'COMPLEX',
        moderationOrigin: { from: S.PUBLISHED, archiveOrigin: null }
    } as const;

    it('taking it down recomputes what it shows, once it is not published', async () => {
        const harness = makeHarness({ status: S.PUBLISHED, family: 'COMPLEX' });
        expect(await takeDownListing({ ...harness, ...common })).toMatchObject({ ok: true });
        expect(harness.calls.filter((call) => call.startsWith('recompute'))).toEqual([
            'recompute:MODERATED'
        ]);
    });

    it('a common listing recomputes nothing in either direction', async () => {
        const down = makeHarness({ status: S.PUBLISHED });
        await takeDownListing({ ...down, ...common });
        const up = makeHarness({ ...moderated, family: 'SINGLE' });
        await lift(up);
        expect([...down.recomputed, ...up.recomputed]).toEqual([]);
        expect(up.calls).not.toContain('lockUnits');
    });

    it('lifting it shows it in the same transaction with the units that fit', async () => {
        const harness = makeHarness({
            ...moderated,
            unitLimit: 3,
            unitsElsewhere: 1,
            units: [unit('u3', 3), unit('u1', 1), unit('u2', 2)]
        });
        expect(await lift(harness)).toMatchObject({ ok: true, publicationStatus: S.PUBLISHED });
        expect(harness.unitsIn('PUBLISHED')).toEqual(['u1', 'u2']);
        expect(harness.unitsIn('STORED')).toEqual(['u3']);
        expect(harness.calls.lastIndexOf('recompute:PUBLISHED')).toBeLessThan(
            harness.calls.indexOf('commit')
        );
        expect(harness.calls).toContain('recompute:PUBLISHED');
        expect(harness.afterCommit.revalidate).toHaveBeenCalledWith({
            vertical,
            listingIds: [listingId]
        });
    });

    it('with the cap full it stores its units and takes none from the others', async () => {
        const harness = makeHarness({
            ...moderated,
            unitLimit: 2,
            unitsElsewhere: 2,
            units: [unit('u1', 1)]
        });
        expect(await lift(harness)).toMatchObject({ publicationStatus: S.UNPUBLISHED_BY_BILLING });
        expect(harness.unitsIn('STORED')).toEqual(['u1']);
        expect(harness.afterCommit.revalidate).not.toHaveBeenCalled();
    });

    it('without coverage it stays hidden and its units do not change', async () => {
        const harness = makeHarness({ ...moderated, covered: false, units: [unit('u1', 1)] });
        expect(await lift(harness)).toMatchObject({ publicationStatus: S.UNPUBLISHED_BY_BILLING });
        expect(harness.unitsIn('PUBLISHED')).toEqual(['u1']);
        expect(harness.recomputed).toEqual([listingId]);
    });

    it('an address in use leaves it hidden instead of failing the lift', async () => {
        const harness = makeHarness({
            ...moderated,
            listings: [record(listingId, S.MODERATED), record(A, S.PUBLISHED, 'SINGLE')],
            locations: new Map([
                [listingId, { key: 'same', exempt: false }],
                [A, { key: 'same', exempt: false }]
            ]),
            units: [unit('u1', 1)]
        });
        expect(await lift(harness)).toMatchObject({
            ok: true,
            publicationStatus: S.UNPUBLISHED_BY_BILLING
        });
        expect(harness.unitsIn('PUBLISHED')).toEqual(['u1']);
    });
});
