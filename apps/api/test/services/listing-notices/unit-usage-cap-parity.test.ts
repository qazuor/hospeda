/**
 * What the web tells the owner with `fitForPlan` over the listing-notices counts, against what the
 * publication rules really do with the same units when a plan's cap is applied (HOS-4118).
 */
import type { ListingNoticeRow } from '@repo/db';
import { PublicationStatusEnum as S, UNLIMITED_LIMIT_VALUE, type UnitStatus } from '@repo/schemas';
import { fitForPlan } from '@repo/utils';
import { describe, expect, it } from 'vitest';
import { allocateUnitCoverage } from '../../../../../packages/verticals/src/publication/unit-coverage-allocation';
import { buildListingNoticeItems } from '../../../src/services/listing-notices/listing-notices.builder';

const NOW = new Date('2026-10-13T12:00:00.000Z');

interface Unit {
    readonly status: UnitStatus;
    readonly outOfService?: boolean;
}
interface Listing {
    readonly status: S;
    readonly from?: S;
    readonly units: readonly Unit[];
}

const many = (count: number, unit: Unit): readonly Unit[] =>
    Array.from({ length: count }, () => unit);
const published = (count: number) => many(count, { status: 'PUBLISHED' });

/** The statuses the recalculation hands to the allocation, as `recalculateUnitFamily` does. */
const participates = ({ status, from }: Listing): boolean =>
    status === S.PUBLISHED ||
    status === S.UNPUBLISHED_BY_BILLING ||
    (status === S.ARCHIVED && (from === S.PUBLISHED || from === S.UNPUBLISHED_BY_BILLING));

function compare({
    listings,
    cap
}: {
    readonly listings: readonly Listing[];
    readonly cap: number;
}) {
    const facts = listings.map((listing, index) => ({
        ...listing,
        id: `listing-${index}`,
        units: listing.units.map((unit, position) => ({
            id: `unit-${index}-${position}`,
            outOfService: false,
            firstPublishedAt: unit.status === 'DRAFT' ? null : NOW,
            missing: [],
            ...unit
        }))
    }));
    const outcomes = allocateUnitCoverage({
        listings: facts.filter(participates).map(({ id, status, units }) => ({
            listing: {
                id,
                ownerId: 'owner',
                publicationStatus: status,
                createdAt: NOW,
                inactiveSince: NOW,
                family: 'COMPLEX' as const
            },
            units
        })),
        slots: cap === UNLIMITED_LIMIT_VALUE ? Number.POSITIVE_INFINITY : cap
    });
    const items = buildListingNoticeItems({
        rows: facts.map(
            ({ id, status, from }) =>
                ({
                    id,
                    name: id,
                    family: 'COMPLEX',
                    unitNoun: 'CABIN',
                    publicationStatus: status,
                    deletionAnnouncedAt: null,
                    enteredCurrentStatus: from ? { from } : null,
                    lastLift: null,
                    openFixRequest: null
                }) as unknown as ListingNoticeRow
        ),
        coverage: { covered: false, sources: [] },
        now: NOW,
        units: facts.flatMap(({ id, units }) =>
            units.map(({ status }) => ({ accommodationId: id, status }))
        )
    });
    const sum = (read: (units: { loaded: number; underCap: number }) => number) =>
        items.reduce((total, item) => total + (item.units ? read(item.units) : 0), 0);
    const told = fitForPlan({
        usage: { singles: 0, complexUnits: sum((units) => units.underCap), hotelRooms: 0 },
        planLimits: { complexUnits: cap }
    });
    return {
        told: { stays: told.stays.complexUnits, stored: told.stored.complexUnits },
        done: {
            stays: outcomes.reduce((total, { published: kept }) => total + kept.length, 0),
            stored: outcomes.reduce((total, { stored }) => total + stored.length, 0)
        },
        loaded: sum((units) => units.loaded)
    };
}

const CASES: readonly (readonly [string, readonly Listing[]])[] = [
    ['six published', [{ status: S.PUBLISHED, units: published(6) }]],
    [
        'two complexes share the cap',
        [
            { status: S.PUBLISHED, units: published(4) },
            { status: S.PUBLISHED, units: published(3) }
        ]
    ],
    [
        'units out of service hold a place',
        [
            {
                status: S.PUBLISHED,
                units: [...published(3), ...many(3, { status: 'PUBLISHED', outOfService: true })]
            }
        ]
    ],
    [
        'units stored before come back',
        [{ status: S.PUBLISHED, units: [...published(2), ...many(4, { status: 'STORED' })] }]
    ],
    [
        'draft units never take a place',
        [{ status: S.PUBLISHED, units: [...published(3), ...many(3, { status: 'DRAFT' })] }]
    ],
    [
        'a hidden and an archived listing that come back',
        [
            { status: S.UNPUBLISHED_BY_BILLING, units: published(3) },
            { status: S.ARCHIVED, from: S.PUBLISHED, units: published(3) }
        ]
    ],
    [
        'a moderated listing and one archived from a draft stay out',
        [
            { status: S.PUBLISHED, units: published(2) },
            { status: S.MODERATED, units: published(2) },
            { status: S.ARCHIVED, from: S.DRAFT, units: published(2) }
        ]
    ]
];

describe('fitForPlan says what the publication rules do', () => {
    it.each(
        CASES.flatMap(([name, listings]) =>
            [0, 2, 5, 6, 7, UNLIMITED_LIMIT_VALUE].map((cap) => [name, cap, listings] as const)
        )
    )('%s, cap %s', (_name, cap, listings) => {
        const { told, done } = compare({ listings, cap });

        expect(told).toEqual(done);
    });

    it('counts as loaded every unit, drafts and out of service included', () => {
        const { loaded } = compare({
            cap: 2,
            listings: [
                {
                    status: S.PUBLISHED,
                    units: [
                        ...published(1),
                        { status: 'DRAFT' },
                        { status: 'STORED' },
                        { status: 'PUBLISHED', outOfService: true }
                    ]
                }
            ]
        });

        expect(loaded).toBe(4);
    });
});
