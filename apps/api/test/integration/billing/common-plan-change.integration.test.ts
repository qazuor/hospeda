/**
 * What stays published when an owner of common listings changes to a plan for complexes that holds
 * fewer of them (HOS-55, U10.10): the change goes through a checkout in the same cycle.
 */
import { eq, getDb, subscriptions } from '@repo/db';
import { LimitKeyEnum, PublicationStatusEnum } from '@repo/schemas';
import { describe, expect, it } from 'vitest';
import { drainListingCoverageRecalculations } from '../../../src/utils/listing-publication/coverage-listener';
import { commonListings } from '../listing-publication/unit-publication.helpers';
import {
    advance,
    authorize,
    clock,
    contentOf,
    DAY,
    ownerWithCrossing,
    providerRequests,
    runWindowCron,
    setUpCrossings,
    statusOf
} from './succession-crossing.helpers';
import { expectStable, listingStatus } from './unit-downgrade.helpers';

const { PUBLISHED, UNPUBLISHED_BY_BILLING } = PublicationStatusEnum;
const LISTINGS = LimitKeyEnum.MAX_ACCOMMODATIONS;
const COMPLEX = LimitKeyEnum.MAX_COMPLEX_UNITS;

setUpCrossings(() => undefined);

describe('from a common plan to one for complexes, in the same cycle (HOS-4115, AC-14.9)', () => {
    const TARGET = { [LISTINGS]: 1, [COMPLEX]: 2 };

    it.each([
        ['the chosen listing', 6],
        ['the oldest one without a choice', null]
    ])('nothing moves until it is authorized, and then only %s stays', async (_label, chosen) => {
        const { ownerId, ask } = await ownerWithCrossing(TARGET, { lateral: true });
        const listings = await commonListings(ownerId, 10);
        const before = await contentOf(ownerId);

        const { subscriptionId, authorizationId, text } = await ask(
            chosen === null ? undefined : { [LISTINGS]: [listings[chosen] ?? ''] }
        );
        expect(JSON.parse(text).data).toMatchObject({ fromCommonPlan: true, creditDays: 0 });
        await drainListingCoverageRecalculations();
        expect(await contentOf(ownerId)).toEqual(before);

        await authorize(authorizationId);

        expect(await statusOf(subscriptionId)).toBe('ACTIVE');
        expect(await Promise.all(listings.map(listingStatus))).toEqual(
            listings.map((_, index) =>
                index === (chosen ?? 0) ? PUBLISHED : UNPUBLISHED_BY_BILLING
            )
        );
        await expectStable(ownerId, advance);
    });

    it('an abandoned checkout keeps the ten published', async () => {
        const { ownerId, predecessorId, ask } = await ownerWithCrossing(TARGET, { lateral: true });
        const listings = await commonListings(ownerId, 10);
        const before = await contentOf(ownerId);
        const { subscriptionId } = await ask({ [LISTINGS]: [listings[6] ?? ''] });
        clock.advance({ ms: 4 * DAY });

        await runWindowCron();

        expect(await statusOf(subscriptionId)).toBe('ABANDONED');
        expect(await statusOf(predecessorId)).toBe('ACTIVE');
        expect(await contentOf(ownerId)).toEqual(before);
    });

    it('refuses a bad choice with 422, without a provider call or a successor', async () => {
        const { ownerId, predecessorId, post } = await ownerWithCrossing(TARGET, { lateral: true });
        const listings = await commonListings(ownerId, 3);
        const calls = providerRequests();

        const response = await post({ [LISTINGS]: listings.slice(0, 2) });

        expect(response.status).toBe(422);
        expect((await response.json()).error).toMatchObject({
            code: 'KEEP_SELECTION_INVALID',
            details: { limitKey: LISTINGS, reason: 'OVER_LIMIT' }
        });
        expect(providerRequests()).toBe(calls);
        expect(
            await getDb()
                .select({ id: subscriptions.id })
                .from(subscriptions)
                .where(eq(subscriptions.userId, ownerId))
        ).toEqual([{ id: predecessorId }]);
    });
});
