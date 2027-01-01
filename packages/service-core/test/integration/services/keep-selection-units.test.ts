/**
 * HOS-55, U10.5: a downgrade says how many listings, complex units and hotel rooms are left over,
 * and takes which ones stay published. A refused selection reaches neither the provider nor the
 * queue (AC-16.9), and an accepted one changes nothing before its date (AC-16.2).
 */
import { accommodations, accommodationUnits, eq, inArray, subscriptions } from '@repo/db';
import { PublicationStatusEnum, SubscriptionPlanChangeResponseSchema } from '@repo/schemas';
import {
    allocateUnitCoverage,
    type PublicationListing,
    type PublicationUnit
} from '@repo/verticals';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { requestPlanChange } from '../../../src/services/billing/subscription/request-plan-change.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import { seedDowngrade, seedUnits, times } from './support/downgrade-units-fixtures.js';
import {
    retirePlanChanges,
    seedPlanChange,
    seedPlanChangePublications,
    seedPlanChangeTargetWithLimit
} from './support/plan-change-fixtures.js';
import { scheduledChangesOf } from './support/scheduled-change-fixtures.js';

const LISTINGS = 'max_accommodations';
const COMPLEX = 'max_complex_units';
const HOTEL = 'max_hotel_rooms';
const { PUBLISHED, DRAFT } = PublicationStatusEnum;

afterEach(retirePlanChanges);
afterAll(closeServiceTestPool);

function downgradeOf(result: Awaited<ReturnType<typeof requestPlanChange>>) {
    if (result.path !== 'DOWNGRADE') throw new Error(`Got ${JSON.stringify(result)}`);
    return result;
}

describe('what a downgrade leaves over', () => {
    it('AC-16.1: Complejo Pro with 8 published asks for Básico, keeps the 2 chosen and sees the date', async () => {
        const { seeded, ask, mutate } = await seedDowngrade({
            listings: null,
            units: { [COMPLEX]: 2 }
        });
        const { ids } = await seedUnits({ seeded, family: 'COMPLEX', units: times(8) });
        const chosen = [ids[5]!, ids[7]!];

        const result = downgradeOf(await ask({ [COMPLEX]: chosen }));

        expect(result.effectiveAt).toEqual(seeded.nextChargeAt);
        expect(result.surpluses).toEqual([
            {
                limitKey: COMPLEX,
                targetLimit: 2,
                publishedCount: 8,
                surplusCount: 6,
                willLower: [0, 1, 2, 3, 4, 6].map((index) => ({ id: ids[index] })),
                criterion: 'OLDEST_PUBLISHED_STAY'
            }
        ]);
        expect(mutate).toHaveBeenCalledTimes(1);
        expect((await scheduledChangesOf(seeded.predecessor.id))[0]?.keepSelection).toEqual({
            [COMPLEX]: chosen
        });
        const { path, effectiveAt, ...body } = result;
        expect(
            SubscriptionPlanChangeResponseSchema.safeParse({
                ...body,
                outcome: path,
                effectiveAt: effectiveAt.toISOString()
            }).success
        ).toBe(true);
    });

    it('AC-16.2: changes nothing before the date', async () => {
        const { seeded, ask } = await seedDowngrade({ listings: null, units: { [COMPLEX]: 1 } });
        const { ids, accommodationId } = await seedUnits({
            seeded,
            family: 'COMPLEX',
            units: times(3)
        });
        const read = async () => {
            const db = getServiceTestDb();
            return {
                units: await db
                    .select()
                    .from(accommodationUnits)
                    .where(inArray(accommodationUnits.id, ids))
                    .orderBy(accommodationUnits.id),
                listing: await db
                    .select()
                    .from(accommodations)
                    .where(eq(accommodations.id, accommodationId)),
                subscription: await db
                    .select()
                    .from(subscriptions)
                    .where(eq(subscriptions.id, seeded.predecessor.id))
            };
        };
        const before = await read();

        expect((await ask({ [COMPLEX]: [ids[2]!] })).path).toBe('DOWNGRADE');

        expect(await read()).toEqual(before);
    });

    it('Hotel Premium to Hotel Básico: one surplus per key', async () => {
        const { seeded, ask } = await seedDowngrade({
            listings: null,
            units: { [COMPLEX]: 1, [HOTEL]: 2 }
        });
        const complex = await seedUnits({ seeded, family: 'COMPLEX', units: times(3) });
        const hotel = await seedUnits({ seeded, family: 'HOTEL', units: times(3) });

        const { surpluses } = downgradeOf(await ask({ [HOTEL]: [hotel.ids[2]!] }));

        expect(surpluses).toMatchObject([
            {
                limitKey: COMPLEX,
                surplusCount: 2,
                willLower: [{ id: complex.ids[1] }, { id: complex.ids[2] }]
            },
            // One was chosen, and the oldest of the others takes the place left.
            { limitKey: HOTEL, surplusCount: 1, willLower: [{ id: hotel.ids[1] }] }
        ]);
    });

    it('a plan without the unit limit covers none, and one without the listing limit covers all', async () => {
        const { seeded, ask } = await seedDowngrade({ listings: null });
        await seedPlanChangePublications({
            userId: seeded.user.id,
            statuses: [PUBLISHED, PUBLISHED, PUBLISHED]
        });
        await seedUnits({ seeded, family: 'COMPLEX', units: times(3) });

        const { surplus, surpluses } = downgradeOf(await ask());

        // The complex does not use the cap of common listings.
        expect(surplus).toMatchObject({ targetLimit: null, publishedCount: 3, surplusCount: 0 });
        expect(surpluses).toMatchObject([{ limitKey: COMPLEX, targetLimit: 0, surplusCount: 3 }]);
    });

    it('lists the common listings too when units are left over', async () => {
        const { seeded, ask } = await seedDowngrade({ listings: 1 });
        const listings = await seedPlanChangePublications({
            userId: seeded.user.id,
            statuses: [PUBLISHED, PUBLISHED]
        });
        await seedUnits({ seeded, family: 'HOTEL', units: times(1) });

        const { surplus, surpluses } = downgradeOf(await ask({ [LISTINGS]: [listings[1]!] }));

        expect(surplus).toMatchObject({ surplusCount: 1, willLower: [{ id: listings[0] }] });
        expect(surpluses).toMatchObject([
            {
                limitKey: LISTINGS,
                willLower: [{ id: listings[0] }],
                criterion: 'MOST_RECENTLY_PUBLISHED_FIRST'
            },
            { limitKey: HOTEL, targetLimit: 0, surplusCount: 1 }
        ]);
    });

    it('counts units out of service, and not deleted, stored, draft or foreign ones', async () => {
        const { seeded, ask } = await seedDowngrade({ listings: null, units: { [COMPLEX]: 1 } });
        const { ids } = await seedUnits({
            seeded,
            family: 'COMPLEX',
            units: [
                {},
                { outOfService: true },
                { deletedAt: new Date() },
                { status: 'STORED', storedAt: new Date() },
                { status: 'DRAFT', firstPublishedAt: null }
            ]
        });
        await seedUnits({ seeded, family: 'COMPLEX', units: times(2), status: DRAFT });
        const gone = await seedUnits({ seeded, family: 'COMPLEX', units: times(2) });
        await getServiceTestDb()
            .update(accommodations)
            .set({ deletedAt: new Date() })
            .where(eq(accommodations.id, gone.accommodationId));
        const other = await seedPlanChange({});
        await seedUnits({ seeded: other, family: 'COMPLEX', units: times(2) });

        const { surpluses } = downgradeOf(await ask());

        expect(surpluses).toMatchObject([
            { publishedCount: 2, surplusCount: 1, willLower: [{ id: ids[1] }] }
        ]);
    });

    it('lowers what the publication rules will lower, across listings and with ties', async () => {
        const { seeded, ask } = await seedDowngrade({ listings: null, units: { [COMPLEX]: 3 } });
        const day = (value: number) => ({ firstPublishedAt: new Date(Date.UTC(2026, 1, value)) });
        const seededListings = [
            await seedUnits({ seeded, family: 'COMPLEX', units: [day(9), day(4), day(4)] }),
            await seedUnits({ seeded, family: 'COMPLEX', units: [day(1), day(4), day(8)] })
        ];
        const ids = seededListings.flatMap((listing) => listing.ids);
        const chosen = [ids[0]!];
        const rows = await getServiceTestDb()
            .select()
            .from(accommodationUnits)
            .where(inArray(accommodationUnits.id, ids));
        const outcomes = allocateUnitCoverage({
            listings: seededListings.map(({ accommodationId }) => ({
                listing: {
                    id: accommodationId,
                    publicationStatus: PUBLISHED
                } as PublicationListing,
                units: rows
                    .filter((row) => row.accommodationId === accommodationId)
                    .map((row): PublicationUnit => ({ ...row, missing: [] }))
            })),
            slots: 3,
            keepUnitIds: new Set(chosen)
        });

        const { surpluses } = downgradeOf(await ask({ [COMPLEX]: chosen }));

        const willLower = surpluses?.[0]?.willLower.map(({ id }) => id).sort();
        expect(willLower).toHaveLength(3);
        expect(willLower).toEqual(
            outcomes.flatMap(({ stored }) => stored.map(({ id }) => id)).sort()
        );
    });

    it('answers a common owner exactly as before', async () => {
        const { seeded, target, ask } = await seedDowngrade({ listings: 2 });
        const listings = await seedPlanChangePublications({
            userId: seeded.user.id,
            statuses: [PUBLISHED, PUBLISHED, PUBLISHED]
        });

        const result = await ask({ [LISTINGS]: [listings[2]!] });

        expect(JSON.parse(JSON.stringify(result))).toStrictEqual({
            path: 'DOWNGRADE',
            effectiveAt: seeded.nextChargeAt.toISOString(),
            amountMinor: target.amountMinor,
            surplus: {
                applicable: true,
                limitKey: LISTINGS,
                targetLimit: 2,
                publishedCount: 3,
                surplusCount: 1,
                willLower: [{ id: listings[1] }],
                criterion: 'MOST_RECENTLY_PUBLISHED_FIRST',
                criterionI18nKey: 'listing.notices.surplus.criterion'
            }
        });
    });
});

describe('AC-16.9: a refused selection', () => {
    it.each([
        ['REPEATED', COMPLEX],
        ['NOT_FOUND', COMPLEX],
        ['WRONG_FAMILY', COMPLEX],
        ['NOT_PUBLISHED', COMPLEX],
        ['OVER_LIMIT', COMPLEX],
        ['REPEATED', HOTEL],
        ['NOT_FOUND', HOTEL],
        ['WRONG_FAMILY', HOTEL],
        ['NOT_PUBLISHED', HOTEL],
        ['OVER_LIMIT', HOTEL],
        ['REPEATED', LISTINGS],
        ['NOT_FOUND', LISTINGS],
        ['WRONG_FAMILY', LISTINGS],
        ['NOT_PUBLISHED', LISTINGS],
        ['OVER_LIMIT', LISTINGS]
    ] as const)('%s under %s: no call to the provider and nothing queued', async (reason, limitKey) => {
        const { seeded, mutate, ask } = await seedDowngrade({
            listings: 2,
            units: { [COMPLEX]: 2, [HOTEL]: 2 }
        });
        const listings = await seedPlanChangePublications({
            userId: seeded.user.id,
            statuses: [PUBLISHED, PUBLISHED, PUBLISHED, DRAFT]
        });
        const units = [{}, {}, {}, { status: 'STORED', storedAt: new Date() }] as const;
        const complex = await seedUnits({ seeded, family: 'COMPLEX', units });
        const hotel = await seedUnits({ seeded, family: 'HOTEL', units });
        const other = await seedPlanChange({});
        const foreign = await seedUnits({ seeded: other, family: 'COMPLEX', units: times(1) });
        const own = { [COMPLEX]: complex.ids, [HOTEL]: hotel.ids, [LISTINGS]: listings }[limitKey];
        const elsewhere = {
            [COMPLEX]: hotel.ids[0]!,
            [HOTEL]: complex.ids[0]!,
            [LISTINGS]: complex.accommodationId
        }[limitKey];
        const foreignId = limitKey === LISTINGS ? foreign.accommodationId : foreign.ids[0]!;
        const selections = {
            REPEATED: [[own[0]!, own[0]!]],
            // Of somebody else, missing and not even an id: one answer for the three.
            NOT_FOUND: [[foreignId], [crypto.randomUUID()], ['nope']],
            WRONG_FAMILY: [[own[0]!, elsewhere]],
            NOT_PUBLISHED: [[own[3]!]],
            OVER_LIMIT: [[own[0]!, own[1]!, own[2]!]]
        }[reason];

        for (const ids of selections)
            expect(await ask({ [limitKey]: ids })).toEqual({
                path: 'REJECTED',
                reason: 'KEEP_SELECTION_INVALID',
                details: { limitKey, reason }
            });
        expect(mutate).not.toHaveBeenCalled();
        expect(await scheduledChangesOf(seeded.predecessor.id)).toHaveLength(0);
    });

    it('refuses a key it does not know without repeating it', async () => {
        const { seeded, mutate, ask } = await seedDowngrade({ listings: 1 });
        expect(await ask({ max_venues: [] })).toEqual({
            path: 'REJECTED',
            reason: 'KEEP_SELECTION_INVALID',
            details: { limitKey: null, reason: 'UNKNOWN_LIMIT_KEY' }
        });
        expect(mutate).not.toHaveBeenCalled();
        expect(await scheduledChangesOf(seeded.predecessor.id)).toHaveLength(0);
    });

    it('refuses choosing any unit when the plan covers none', async () => {
        const { seeded, mutate, ask } = await seedDowngrade({ listings: 1 });
        const { ids } = await seedUnits({ seeded, family: 'COMPLEX', units: times(1) });
        expect(await ask({ [COMPLEX]: ids })).toMatchObject({
            details: { limitKey: COMPLEX, reason: 'OVER_LIMIT' }
        });
        expect(mutate).not.toHaveBeenCalled();
    });

    it('checks a selection with nothing left over and does not store it, as with listings', async () => {
        const { seeded, ask } = await seedDowngrade({ listings: 5, units: { [COMPLEX]: 5 } });
        const listings = await seedPlanChangePublications({
            userId: seeded.user.id,
            statuses: [PUBLISHED]
        });
        const { ids } = await seedUnits({ seeded, family: 'COMPLEX', units: times(1) });

        expect(await ask({ [COMPLEX]: ['nope'] })).toMatchObject({ path: 'REJECTED' });
        const result = downgradeOf(await ask({ [COMPLEX]: ids, [LISTINGS]: listings }));

        expect(result).not.toHaveProperty('surpluses', expect.anything());
        expect((await scheduledChangesOf(seeded.predecessor.id))[0]?.keepSelection).toBeNull();
    });
});

describe('asking again', () => {
    async function seedQueued() {
        const context = await seedDowngrade({ listings: null, units: { [COMPLEX]: 1 } });
        const { ids } = await seedUnits({
            seeded: context.seeded,
            family: 'COMPLEX',
            units: times(3)
        });
        expect((await context.ask({ [COMPLEX]: [ids[0]!] })).path).toBe('DOWNGRADE');
        expect(context.mutate).toHaveBeenCalledTimes(1);
        return { ...context, ids };
    }

    it('replaces the choice without calling the provider again', async () => {
        const { seeded, ask, mutate, ids } = await seedQueued();

        const result = downgradeOf(await ask({ [COMPLEX]: [ids[2]!] }));

        expect(result.replaced).toBe(true);
        expect(mutate).toHaveBeenCalledTimes(1);
        const queue = await scheduledChangesOf(seeded.predecessor.id);
        expect(queue.map(({ keepSelection }) => keepSelection)).toEqual([{ [COMPLEX]: [ids[2]] }]);
    });

    it('tells "none in particular" from a choice not made yet (HOS-4114)', async () => {
        const { seeded, ask } = await seedQueued();
        const stored = async () =>
            (await scheduledChangesOf(seeded.predecessor.id)).map((row) => row.keepSelection);

        expect((await ask({})).path).toBe('DOWNGRADE');
        expect(await stored()).toEqual([{ [COMPLEX]: [] }]);

        expect((await ask()).path).toBe('DOWNGRADE');
        expect(await stored()).toEqual([null]);
    });

    it('leaves the queued choice when the new one is refused', async () => {
        const { seeded, ask, mutate, ids } = await seedQueued();

        expect((await ask({ [COMPLEX]: [ids[1]!, ids[2]!] })).path).toBe('REJECTED');

        expect(mutate).toHaveBeenCalledTimes(1);
        expect(await scheduledChangesOf(seeded.predecessor.id)).toMatchObject([
            { keepSelection: { [COMPLEX]: [ids[0]] } }
        ]);
    });

    it('calls the provider when the option changes', async () => {
        const { seeded, ask, mutate } = await seedQueued();
        const other = await seedPlanChangeTargetWithLimit({
            sourcePlanVersionId: seeded.planVersionId,
            targetLimit: null,
            amountMinor: 400000
        });
        seeded.verticals.setPlanPolicy({
            planVersionId: other.planVersionId,
            policy: { graceDays: 10, allowsPause: false, current: true, sellable: true }
        });
        seeded.verticals.setChangeDirection({
            fromPlanVersionId: seeded.planVersionId,
            toPlanVersionId: other.planVersionId,
            direction: 'DOWN'
        });

        const input = { ...seeded.input, billingOptionId: other.billingOptionId };
        const result = downgradeOf(await requestPlanChange(input, seeded.ports));

        expect(result).toMatchObject({ replaced: true, amountMinor: 400000 });
        expect(mutate).toHaveBeenCalledTimes(2);
        expect((await ask()).path).toBe('DOWNGRADE');
        expect(mutate).toHaveBeenCalledTimes(3);
    });

    it('does not touch the provider when the queue moves meanwhile and nothing was sent', async () => {
        const { seeded, target, mutate, ids } = await seedQueued();
        const { limitAfterPlanChange } = seeded.ports;
        let isFirst = true;
        const request = requestPlanChange(
            {
                ...seeded.input,
                billingOptionId: target.billingOptionId,
                keepSelection: { [COMPLEX]: [ids[1]!] }
            },
            {
                ...seeded.ports,
                // Another request wins after this one read the queue.
                limitAfterPlanChange: async (input) => {
                    if (isFirst) {
                        isFirst = false;
                        await requestPlanChange(
                            {
                                ...seeded.input,
                                billingOptionId: target.billingOptionId,
                                keepSelection: { [COMPLEX]: [ids[2]!] }
                            },
                            seeded.ports
                        );
                    }
                    return limitAfterPlanChange(input);
                }
            }
        );

        await expect(request).rejects.toMatchObject({ reason: 'PLAN_CHANGE_STATE_CHANGED' });
        expect(mutate).toHaveBeenCalledTimes(1);
        expect(await scheduledChangesOf(seeded.predecessor.id)).toMatchObject([
            { keepSelection: { [COMPLEX]: [ids[2]] } }
        ]);
    });
});
