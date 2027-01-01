/** One notice of the units a recalculation stored or brought back (HOS-4114). */
import type { AccommodationFamily, UnitStatus } from '@repo/schemas';
import { PublicationStatusEnum as S } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import {
    buildUnitChangeFamily,
    type PublicationUnit,
    UNIT_DOWNGRADE_APPLIED_TEMPLATE
} from '../../src/publication';
import {
    recalculateCoverage,
    recalculateCoverageAfterRepair
} from '../../src/publication/coverage-recalculation';
import { at, clock, makeHarness, userId, vertical } from './support';

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';

const unit = (id: string, day: number, status: UnitStatus = 'PUBLISHED'): PublicationUnit => ({
    id,
    status,
    outOfService: false,
    firstPublishedAt: new Date(Date.UTC(2026, 0, day)),
    missing: []
});
const record = (id: string, publicationStatus: S, family: AccommodationFamily = 'COMPLEX') => ({
    id,
    ownerId: userId,
    publicationStatus,
    createdAt: at,
    inactiveSince: at,
    family
});
const recalculate = (
    harness: ReturnType<typeof makeHarness>,
    keepUnitIds?: ReadonlySet<string>,
    correlationId = 'units'
) =>
    recalculateCoverage({
        ...harness,
        clock,
        userId,
        vertical,
        correlationId,
        ...(keepUnitIds ? { keepUnitIds } : {})
    });

describe('the notice of stored units', () => {
    it('tells what stayed and what was stored, once (AC-16.4, AC-16.12)', async () => {
        const harness = makeHarness({
            unitLimit: 2,
            listings: [record(A, S.PUBLISHED), record(B, S.PUBLISHED)],
            unitsByListing: {
                [A]: [unit('a1', 1), unit('a2', 2), unit('a3', 3)],
                [B]: [unit('b1', 4)]
            }
        });

        await recalculate(harness);
        // The listener and the reconciler run after the step, each with its own correlation.
        await recalculate(harness, undefined, 'listener');
        await recalculate(harness, undefined, 'reconciler');

        expect(harness.listingNotices).toEqual([
            {
                template: UNIT_DOWNGRADE_APPLIED_TEMPLATE,
                recipientUserId: userId,
                correlationId: 'units',
                occurrenceKey: 'units',
                payload: {
                    families: [
                        {
                            family: 'COMPLEX',
                            limit: 2,
                            keptBy: 'OLDEST',
                            listings: [
                                {
                                    listingId: A,
                                    publishedUnitIds: ['a1', 'a2'],
                                    storedUnitIds: ['a3'],
                                    returnedUnitIds: []
                                },
                                {
                                    listingId: B,
                                    publishedUnitIds: [],
                                    storedUnitIds: ['b1'],
                                    returnedUnitIds: []
                                }
                            ]
                        }
                    ]
                }
            }
        ]);
    });

    it('a change of two families is one notice', async () => {
        const harness = makeHarness({
            unitLimit: 1,
            listings: [record(A, S.PUBLISHED), record(B, S.PUBLISHED, 'HOTEL')],
            unitsByListing: {
                [A]: [unit('a1', 1), unit('a2', 2)],
                [B]: [unit('b1', 1), unit('b2', 2)]
            }
        });
        await recalculate(harness);
        expect(harness.listingNotices).toHaveLength(1);
        expect(harness.listingNotices[0]?.payload).toMatchObject({
            families: [{ family: 'COMPLEX' }, { family: 'HOTEL' }]
        });
    });

    it('going up tells which ones came back', async () => {
        const harness = makeHarness({
            unitLimit: 3,
            listings: [record(A, S.PUBLISHED)],
            unitsByListing: { [A]: [unit('a1', 1), unit('a2', 2, 'STORED')] }
        });
        await recalculate(harness);
        expect(harness.listingNotices[0]?.payload).toMatchObject({
            families: [
                {
                    keptBy: null,
                    listings: [{ publishedUnitIds: ['a1', 'a2'], returnedUnitIds: ['a2'] }]
                }
            ]
        });
    });

    it.each([
        { title: 'the whole coverage is lost', covered: false, unitLimit: 0 },
        { title: 'every unit still fits', covered: true, unitLimit: 2 }
    ])('sends nothing when $title', async ({ covered, unitLimit }) => {
        const harness = makeHarness({
            covered,
            unitLimit,
            listings: [record(A, S.PUBLISHED)],
            unitsByListing: { [A]: [unit('a1', 1), unit('a2', 2)] }
        });
        await recalculate(harness);
        expect(harness.listingNotices).toEqual([]);
    });
});

describe('who kept the places', () => {
    const family = (publishedUnitIds: readonly string[], keep: readonly string[]) =>
        buildUnitChangeFamily({
            family: 'COMPLEX',
            slots: 2,
            listings: [
                { listingId: A, publishedUnitIds, storedUnitIds: ['x'], returnedUnitIds: [] }
            ],
            keepUnitIds: new Set(keep)
        })?.keptBy;

    it('is the choice, the choice and the oldest, or the oldest', () => {
        expect(family(['a', 'b'], ['a', 'b'])).toBe('CHOSEN');
        expect(family(['a', 'b'], ['b'])).toBe('CHOSEN_THEN_OLDEST');
        expect(family(['a', 'b'], ['gone'])).toBe('OLDEST');
    });
});

describe('the restitution notice', () => {
    it('says which listings have units', async () => {
        const harness = makeHarness({
            limit: 5,
            unitLimit: 1,
            listings: [
                record(C, S.UNPUBLISHED_BY_BILLING, 'SINGLE'),
                record(A, S.UNPUBLISHED_BY_BILLING),
                record(B, S.UNPUBLISHED_BY_BILLING)
            ],
            unitsByListing: { [A]: [unit('a1', 1)], [B]: [unit('b1', 2)] }
        });
        await recalculate(harness);
        expect(harness.restitutionNotices[0]?.payload).toMatchObject({
            restoredListingIds: [C, A],
            notRestoredListingIds: [B],
            unitListingIds: [A, B]
        });
    });

    it('after a repair too', async () => {
        const harness = makeHarness({
            unitLimit: 1,
            listings: [record(A, S.UNPUBLISHED_BY_BILLING)],
            unitsByListing: { [A]: [unit('a1', 1)] }
        });
        await recalculateCoverageAfterRepair({
            ...harness,
            clock,
            userId,
            vertical,
            listingId: A,
            correlationId: 'repair'
        });
        expect(harness.restitutionNotices[0]?.payload.unitListingIds).toEqual([A]);
    });

    it('keeps the payload of an account without units as it was', async () => {
        const harness = makeHarness({
            limit: 5,
            listings: [record(C, S.UNPUBLISHED_BY_BILLING, 'SINGLE')]
        });
        await recalculate(harness);
        expect(harness.restitutionNotices.map(({ payload }) => payload)).toEqual([
            {
                vertical,
                restoredListingIds: [C],
                notRestoredListingIds: [],
                criterion: 'LAST_FELL_FIRST_BACK'
            }
        ]);
        expect(harness.listingNotices).toEqual([]);
    });
});
