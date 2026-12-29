/** Publishing a complex or hotel publishes its units (HOS-4481). */
import type { CoverageSource } from '@repo/billing-verticals-contract';
import type { UnitStatus } from '@repo/schemas';
import { PublicationStatusEnum as S } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import type { PublicationUnit } from '../../src/publication';
import { publishListing } from '../../src/publication/publish-listing';
import { unpublishListing } from '../../src/publication/unpublish-listing';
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

const unit = (
    id: string,
    status: UnitStatus = 'DRAFT',
    more: Partial<PublicationUnit> = {}
): PublicationUnit => ({
    id,
    status,
    outOfService: false,
    firstPublishedAt: null,
    missing: [],
    ...more
});

const drafts = (count: number) => Array.from({ length: count }, (_, index) => unit(`u${index}`));

type HarnessArgs = NonNullable<Parameters<typeof makeHarness>[0]>;

/** Publishes the listing, and checks that a refusal wrote nothing. */
async function publish(args: HarnessArgs, unitIds?: readonly string[]) {
    const harness = makeHarness({ family: 'COMPLEX', ...args });
    const result = await publishListing({
        ...harness,
        clock,
        userId,
        vertical,
        listingId,
        event,
        emailPseudonym,
        correlationId: 'units',
        ...(unitIds ? { unitIds } : {})
    });
    if (!result.published) {
        const writes = /^(units:|recompute|set$|event$|trial$|consumedTrial$|campaign$)/;
        expect(harness.calls.filter((call) => writes.test(call))).toEqual([]);
    }
    return { harness, result };
}

describe('which units go out', () => {
    it('without a choice, every complete draft (AC-4.2)', async () => {
        const { harness, result } = await publish({
            units: [...drafts(3), unit('x', 'DRAFT', { missing: ['photo'] }), unit('s', 'STORED')]
        });
        expect(result).toMatchObject({ published: true });
        expect(harness.unitsIn('PUBLISHED')).toEqual(['u0', 'u1', 'u2']);
        expect(harness.unitsIn('DRAFT')).toEqual(['x']);
        expect(harness.unitsIn('STORED')).toEqual(['s']);
    });

    it('without a choice, only the ones already published when there are (AC-4.12)', async () => {
        const units = [unit('a', 'PUBLISHED'), unit('b'), unit('s', 'STORED')];
        const { harness, result } = await publish({ units, unitLimit: 1 });
        expect(result).toMatchObject({ published: true });
        expect(harness.unitsIn('PUBLISHED')).toEqual(['a']);
        expect(harness.unitsIn('DRAFT')).toEqual(['b']);
        expect(harness.calls).not.toContain('units:PUBLISHED');
        // Being published changes what the listing shows, even with the same units.
        expect(harness.calls).toContain(`recompute:${S.PUBLISHED}`);
    });

    it('checks the cap again on the ones already published (AC-4.12)', async () => {
        const units = [unit('a', 'PUBLISHED'), unit('b', 'PUBLISHED')];
        const { result } = await publish({ units, unitLimit: 1 });
        expect(result).toMatchObject({ reason: 'LIMIT_REACHED', currentCount: 0, maxAllowed: 1 });
    });

    it('a choice is the whole set: the rest goes to draft, a stored one stays', async () => {
        const units = [unit('a', 'PUBLISHED'), unit('b'), unit('s', 'STORED'), unit('t', 'STORED')];
        const { harness, result } = await publish({ units, unitLimit: 2 }, ['b', 's']);
        expect(result).toMatchObject({ published: true });
        expect(harness.unitsIn('PUBLISHED')).toEqual(['b', 's']);
        expect(harness.unitsIn('DRAFT')).toEqual(['a']);
        expect(harness.unitsIn('STORED')).toEqual(['t']);
    });

    it('refuses a unit of another listing, and names what a chosen one is missing', async () => {
        const units = [unit('a'), unit('b', 'DRAFT', { missing: ['price', 'photo'] })];
        // Neither the plan nor the trial is looked at before.
        const args = { units, covered: false, userHasTrialRow: true };
        expect((await publish(args, ['a', 'x'])).result).toEqual({
            published: false,
            reason: 'NOT_FOUND'
        });
        expect((await publish(args, ['a', 'b'])).result).toEqual({
            published: false,
            reason: 'UNIT_INCOMPLETE',
            units: [{ id: 'b', missing: ['price', 'photo'] }]
        });
    });

    it.each([true, false])('needs a unit in service (covered: %s)', async (covered) => {
        const broken = [unit('a', 'DRAFT', { outOfService: true })];
        for (const [units, unitIds] of [
            [broken, undefined],
            [drafts(1), []],
            [[unit('s', 'STORED')], undefined]
        ] as const) {
            expect((await publish({ units, covered }, unitIds)).result).toEqual({
                published: false,
                reason: 'LAST_OPERATIVE_UNIT'
            });
        }
    });

    it.each([S.DRAFT, S.UNPUBLISHED_BY_BILLING])('from %s, checks the cap', async (status) => {
        const { result } = await publish({ status, units: drafts(2), unitLimit: 1 });
        expect(result).toMatchObject({ reason: 'LIMIT_REACHED' });
    });
});

describe('the cap of the family', () => {
    it('refuses the five with a cap of two, and publishes nothing (AC-4.3)', async () => {
        const { harness, result } = await publish({ units: drafts(5), unitLimit: 2 });
        expect(result).toEqual({
            published: false,
            reason: 'LIMIT_REACHED',
            limitKey: 'max_complex_units',
            currentCount: 0,
            maxAllowed: 2
        });
        expect(harness.unitsIn('PUBLISHED')).toEqual([]);
        expect(harness.getStatus()).toBe(S.DRAFT);
    });

    it('is 0 with a common plan (AC-4.4)', async () => {
        const { result } = await publish({ units: drafts(1), unitLimit: 0 });
        expect(result).toMatchObject({ reason: 'LIMIT_REACHED', currentCount: 0, maxAllowed: 0 });
    });

    it('counts the other listings of the family, by its own key', async () => {
        const args = { family: 'HOTEL', units: drafts(3), unitsElsewhere: 5 } as const;
        expect((await publish({ ...args, unitLimit: 8 })).result.published).toBe(true);
        expect((await publish({ ...args, unitLimit: 7 })).result).toEqual({
            published: false,
            reason: 'LIMIT_REACHED',
            limitKey: 'max_hotel_rooms',
            currentCount: 5,
            maxAllowed: 7
        });
    });

    it('does not look at the cap of common listings (AC-4.8)', async () => {
        const { result } = await publish({ units: drafts(2), unitLimit: 2, limit: 0 });
        expect(result.published).toBe(true);
    });
});

describe('the trial', () => {
    it('starts with 20 units and no cap (AC-15.1)', async () => {
        const { harness, result } = await publish({
            covered: false,
            units: drafts(20),
            unitLimit: 0
        });
        expect(result).toMatchObject({ published: true, trialStarted: true });
        expect(harness.insertedRows).toHaveLength(1);
        expect(harness.unitsIn('PUBLISHED')).toHaveLength(20);
    });

    it('already running, it is left as it was (AC-15.2)', async () => {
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
        const { harness, result } = await publish({
            sources: [trial],
            userHasTrialRow: true,
            units: drafts(2)
        });
        expect(result).toMatchObject({ published: true, trialStarted: false });
        expect(harness.insertedRows).toEqual([]);
    });

    it('already used and without a plan, publishes nothing (AC-15.3)', async () => {
        const { result } = await publish({
            covered: false,
            userHasTrialRow: true,
            units: drafts(1)
        });
        expect(result).toEqual({ published: false, reason: 'USER_ALREADY_HAS_TRIAL_ROW' });
    });
});

it('an unchanged status throws, so that the transaction undoes the units', async () => {
    await expect(publish({ units: drafts(1), setReturnsFalse: true })).rejects.toThrow(
        'publication status changed'
    );
});

it('a common listing ignores the choice and never reads units', async () => {
    const { harness, result } = await publish({ family: 'SINGLE' }, ['x']);
    expect(result).toMatchObject({ published: true });
    expect(harness.calls.filter((call) => /unit|recompute/i.test(call))).toEqual([]);
});

it.each([
    ['COMPLEX', [`recompute:${S.DRAFT}`]],
    ['SINGLE', []]
] as const)('unpublishing a %s keeps its units as they were', async (family, expected) => {
    const harness = makeHarness({
        family,
        status: S.PUBLISHED,
        units: [unit('a', 'PUBLISHED'), unit('b')]
    });
    const result = await unpublishListing({
        ...harness,
        clock,
        userId,
        vertical,
        listingId,
        correlationId: 'units'
    });
    expect(result).toMatchObject({ unpublished: true });
    expect(harness.unitsIn('PUBLISHED')).toEqual(['a']);
    expect(harness.calls.filter((call) => /units:|recompute/.test(call))).toEqual(expected);
});
