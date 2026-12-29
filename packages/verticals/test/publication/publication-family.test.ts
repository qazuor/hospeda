/**
 * HOS-55 (U4.2): the listing cap counts common listings only. Starting a trial
 * still looks at any published listing, and losing coverage lowers them all.
 */
import type { CoverageSource } from '@repo/billing-verticals-contract';
import type { AccommodationFamily } from '@repo/schemas';
import { PublicationStatusEnum as S } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { recalculateCoverage } from '../../src/publication/coverage-recalculation';
import { liftModeration } from '../../src/publication/lift-moderation';
import { publishListing } from '../../src/publication/publish-listing';
import {
    at,
    clock,
    emailPseudonym,
    event,
    listingId,
    makeHarness,
    userId,
    vertical
} from './support';

const COMMON = '00000000-0000-4000-8000-000000000011';
const COMPLEX = '00000000-0000-4000-8000-000000000012';
const HOTEL = '00000000-0000-4000-8000-000000000013';

/** A listing of the owner. */
function record(id: string, publicationStatus: S, family?: AccommodationFamily) {
    return { id, ownerId: userId, publicationStatus, createdAt: at, inactiveSince: at, family };
}

const storedUnit = (id: string) => ({
    id,
    status: 'STORED' as const,
    outOfService: false,
    firstPublishedAt: at,
    missing: []
});

function publish(harness: ReturnType<typeof makeHarness>) {
    return publishListing({
        ...harness,
        clock,
        userId,
        vertical,
        listingId,
        event,
        emailPseudonym,
        correlationId: 'family'
    });
}

function recalculate(harness: ReturnType<typeof makeHarness>) {
    return recalculateCoverage({
        ...harness,
        clock,
        userId,
        vertical,
        correlationId: 'family'
    });
}

describe('publishing and the listing cap (HOS-55)', () => {
    it('AC-4.8: a covered complex publishes with the common cap full', async () => {
        const harness = makeHarness({
            limit: 1,
            family: 'COMPLEX',
            listings: [record(listingId, S.DRAFT, 'COMPLEX'), record(COMMON, S.PUBLISHED)]
        });

        expect(await publish(harness)).toMatchObject({ published: true });
        expect(harness.getStatus()).toBe(S.PUBLISHED);
    });

    it('a published complex leaves the slot of the common listing free', async () => {
        const harness = makeHarness({
            limit: 1,
            listings: [record(listingId, S.DRAFT), record(COMPLEX, S.PUBLISHED, 'COMPLEX')]
        });

        expect(await publish(harness)).toMatchObject({ published: true });
    });

    it('a second common listing is still refused at the cap', async () => {
        const harness = makeHarness({
            limit: 1,
            listings: [record(listingId, S.DRAFT), record(COMMON, S.PUBLISHED)]
        });

        expect(await publish(harness)).toEqual({ published: false, reason: 'LIMIT_REACHED' });
    });

    it('AC-15.2: a complex published during the trial neither restarts nor ends it', async () => {
        const trial: CoverageSource = {
            type: 'TRIAL',
            reference: { kind: 'PLAN_VERSION', planVersionId: listingId },
            scope: 'VERTICAL',
            target: null,
            since: at,
            until: new Date('2026-11-01T00:00:00.000Z'),
            charged: null,
            floor: null
        };
        const harness = makeHarness({
            limit: 1,
            family: 'COMPLEX',
            sources: [trial],
            userHasTrialRow: true,
            listings: [record(listingId, S.DRAFT, 'COMPLEX'), record(COMMON, S.PUBLISHED)]
        });

        expect(await publish(harness)).toMatchObject({
            published: true,
            trialStarted: false,
            trialConsumed: false
        });
        expect(harness.calls).not.toContain('trial');
    });

    it('without coverage, a published complex counts for the start of the trial', async () => {
        const harness = makeHarness({
            covered: false,
            listings: [record(listingId, S.DRAFT), record(COMPLEX, S.PUBLISHED, 'COMPLEX')]
        });

        expect(await publish(harness)).toEqual({
            published: false,
            reason: 'TRIAL_LIMIT_REACHED'
        });
    });
});

describe('coverage recalculation by family (HOS-55)', () => {
    it('cap 1 with one common, one complex and one hotel published lowers none', async () => {
        const harness = makeHarness({
            limit: 1,
            listings: [
                record(COMPLEX, S.PUBLISHED, 'COMPLEX'),
                record(COMMON, S.PUBLISHED),
                record(HOTEL, S.PUBLISHED, 'HOTEL')
            ]
        });

        const result = await recalculate(harness);

        expect(result.lowered).toEqual([]);
        // The coverage fact is stamped on every listing, whatever its family.
        expect([...result.stamped].sort()).toEqual([COMMON, COMPLEX, HOTEL]);
    });

    it('the surplus and the restoration only touch common listings', async () => {
        const archivedComplex = '00000000-0000-4000-8000-000000000014';
        const harness = makeHarness({
            limit: 2,
            listings: [
                record(COMPLEX, S.PUBLISHED, 'COMPLEX'),
                record(HOTEL, S.UNPUBLISHED_BY_BILLING, 'HOTEL'),
                record(archivedComplex, S.ARCHIVED, 'COMPLEX'),
                record(COMMON, S.UNPUBLISHED_BY_BILLING),
                record(listingId, S.UNPUBLISHED_BY_BILLING)
            ],
            archiveOrigins: new Map([[archivedComplex, S.PUBLISHED]])
        });

        const result = await recalculate(harness);

        expect([...result.restored].sort()).toEqual([listingId, COMMON].sort());
        expect(result.restoredFromArchived).toEqual([]);
        expect(result.lowered).toEqual([]);
    });

    it('with room to spare, complexes and hotels still do not come back by the common cap', async () => {
        const harness = makeHarness({
            limit: 5,
            listings: [
                record(HOTEL, S.UNPUBLISHED_BY_BILLING, 'HOTEL'),
                record(COMPLEX, S.ARCHIVED, 'COMPLEX'),
                record(COMMON, S.UNPUBLISHED_BY_BILLING)
            ],
            unitLimit: 0,
            unitsByListing: {
                [HOTEL]: [storedUnit('room')],
                [COMPLEX]: [storedUnit('cabin')]
            },
            archiveOrigins: new Map([[COMPLEX, S.PUBLISHED]])
        });

        const result = await recalculate(harness);

        expect(result.restored).toEqual([COMMON]);
        expect(result.restoredFromArchived).toEqual([]);
    });

    it('losing coverage lowers every family', async () => {
        const harness = makeHarness({
            covered: false,
            listings: [record(COMMON, S.PUBLISHED), record(COMPLEX, S.PUBLISHED, 'COMPLEX')]
        });

        expect([...(await recalculate(harness)).lowered].sort()).toEqual([COMMON, COMPLEX]);
    });
});

describe('lifting a moderation by family (HOS-55)', () => {
    const lift = (harness: ReturnType<typeof makeHarness>) =>
        liftModeration({
            ...harness,
            clock,
            adminId: '00000000-0000-4000-8000-000000000099',
            ownerId: userId,
            vertical,
            listingId,
            reason: 'Fixed',
            correlationId: 'family',
            keepFixRequest: false
        });
    const moderationOrigin = { from: S.PUBLISHED, archiveOrigin: null };

    it.each([1, 5])('a complex stays unpublished without blaming the cap (cap %i)', async (cap) => {
        const harness = makeHarness({
            status: S.MODERATED,
            family: 'COMPLEX',
            limit: cap,
            declaredLimit: cap,
            moderationOrigin,
            listings: [record(listingId, S.MODERATED, 'COMPLEX'), record(COMMON, S.PUBLISHED)]
        });

        expect(await lift(harness)).toMatchObject({
            ok: true,
            publicationStatus: S.UNPUBLISHED_BY_BILLING
        });
        expect(harness.listingNotices[0]?.payload).not.toHaveProperty('quotaFull');
    });

    it('a published complex does not fill the cap of a lifted common listing', async () => {
        const harness = makeHarness({
            status: S.MODERATED,
            limit: 1,
            declaredLimit: 1,
            moderationOrigin,
            listings: [record(listingId, S.MODERATED), record(COMPLEX, S.PUBLISHED, 'COMPLEX')]
        });

        expect(await lift(harness)).toMatchObject({ ok: true, publicationStatus: S.PUBLISHED });
    });
});
