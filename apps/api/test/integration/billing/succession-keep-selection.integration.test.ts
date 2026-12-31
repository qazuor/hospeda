/**
 * What stays published when a downgrade also changes the billing cycle (HOS-55, U10.6b, AC-16.8).
 * That change is a succession: the owner asks through the route, authorizes another checkout, and
 * the webhook or the cron activates it. Everything is the production wiring but the provider, a fake
 * behind the HTTP adapter. When the choice is checked and which one wins on a retry is in
 * `packages/service-core/test/integration/services/succession-keep-selection.test.ts`.
 */
import { accommodations, accommodationUnits, eq, getDb, inArray, subscriptions } from '@repo/db';
import { LimitKeyEnum, PublicationStatusEnum } from '@repo/schemas';
import type { SurplusStep } from '@repo/service-core';
import { describe, expect, it, vi } from 'vitest';
import { drainListingCoverageRecalculations } from '../../../src/utils/listing-publication/coverage-listener';
import { createOwner } from '../listing-publication/publication-routes.helpers';
import { commonListings } from '../listing-publication/unit-publication.helpers';
import {
    advance,
    authorize,
    clock,
    contentOf,
    DAY,
    fake,
    ownerWithCrossing,
    providerRequests,
    request,
    runWindowCron,
    setUpCrossings,
    statusOf
} from './succession-crossing.helpers';
import {
    agedUnits,
    endPredecessor,
    expectStable,
    inState,
    listingStatus,
    sorted,
    unitsOf
} from './unit-downgrade.helpers';

/** What happens right before the real step, and how many times it ran. */
const step = vi.hoisted(() => ({
    before: undefined as (() => Promise<void>) | undefined,
    runs: 0
}));
vi.mock(
    '../../../src/utils/listing-publication/scheduled-change-surplus-step',
    async (original) => {
        const real = await original<{ createScheduledChangeSurplusStep: () => SurplusStep }>();
        return {
            createScheduledChangeSurplusStep: (): SurplusStep => ({
                reconcile: async (input) => {
                    step.runs += 1;
                    await step.before?.();
                    await real.createScheduledChangeSurplusStep().reconcile(input);
                }
            })
        };
    }
);

const { PUBLISHED, UNPUBLISHED_BY_BILLING } = PublicationStatusEnum;
const LISTINGS = LimitKeyEnum.MAX_ACCOMMODATIONS;
const COMPLEX = LimitKeyEnum.MAX_COMPLEX_UNITS;

setUpCrossings(() => {
    step.before = undefined;
    step.runs = 0;
});

describe('a lower plan with another cycle', () => {
    it('keeps the chosen units, with the cap of the new plan alone (AC-16.8)', async () => {
        const { ownerId, predecessorId, ask } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { listingId, published } = await agedUnits({ ownerId, published: 5 });
        const before = await contentOf(ownerId);
        const chosen = published.slice(3);
        const { subscriptionId, authorizationId } = await ask({ [COMPLEX]: chosen });
        await drainListingCoverageRecalculations();
        expect(await contentOf(ownerId)).toEqual(before);
        // The old one, of 20 units, is still alive when the step runs: it must not add its cap.
        let predecessorAtStep: string | undefined;
        step.before = async () => {
            predecessorAtStep = await statusOf(predecessorId);
        };

        await authorize(authorizationId);

        expect(step.runs).toBe(1);
        expect(predecessorAtStep).toBe('ACTIVE');
        expect(await statusOf(subscriptionId)).toBe('ACTIVE');
        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(chosen));
        expect(await inState(ownerId, 'STORED')).toEqual(sorted(published.slice(0, 3)));
        expect(await listingStatus(listingId)).toBe(PUBLISHED);
        await expectStable(ownerId, advance);
    });

    it('does the same when the cron finds an authorization no notice told about', async () => {
        const { ownerId, ask } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { published } = await agedUnits({ ownerId, published: 5 });
        const chosen = published.slice(3);
        const { subscriptionId, authorizationId } = await ask({ [COMPLEX]: chosen });
        await fake.approve({ authorizationId });
        clock.advance({ ms: 4 * DAY });

        await runWindowCron();

        expect(await statusOf(subscriptionId)).toBe('ACTIVE');
        expect(step.runs).toBe(1);
        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(chosen));
        await expectStable(ownerId, advance);
    });

    it('keeps the chosen ones when the old plan ended before the checkout was authorized', async () => {
        const { ownerId, predecessorId, ask } = await ownerWithCrossing({
            [COMPLEX]: 2,
            [LISTINGS]: 2
        });
        const { listingId, published } = await agedUnits({ ownerId, published: 5, complete: true });
        const listings = await commonListings(ownerId, 4, { complete: true });
        const chosen = published.slice(3);
        // The two oldest: coming back, the newest would go first.
        const keep = { [COMPLEX]: chosen, [LISTINGS]: listings.slice(0, 2) };
        const { subscriptionId, authorizationId } = await ask(keep);
        await endPredecessor({ ownerId, predecessorId, successorId: subscriptionId });
        expect(await listingStatus(listingId)).toBe(UNPUBLISHED_BY_BILLING);

        await authorize(authorizationId);

        expect(await statusOf(subscriptionId)).toBe('ACTIVE');
        expect(step.runs).toBe(1);
        expect(await listingStatus(listingId)).toBe(PUBLISHED);
        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(chosen));
        expect(await Promise.all(listings.map(listingStatus))).toEqual([
            PUBLISHED,
            PUBLISHED,
            UNPUBLISHED_BY_BILLING,
            UNPUBLISHED_BY_BILLING
        ]);
        await expectStable(ownerId, advance);
    });

    it('without a choice keeps the oldest', async () => {
        const { ownerId, ask } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { published } = await agedUnits({ ownerId, published: 5 });
        const { authorizationId } = await ask();

        await authorize(authorizationId);

        expect(step.runs).toBe(0);
        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(published.slice(0, 2)));
        await expectStable(ownerId, advance);
    });

    it('between common plans keeps the chosen listings', async () => {
        const { ownerId, ask } = await ownerWithCrossing({ [LISTINGS]: 2 });
        const listings = await commonListings(ownerId, 4);
        const { authorizationId } = await ask({ [LISTINGS]: listings.slice(2) });

        await authorize(authorizationId);

        expect(await Promise.all(listings.map(listingStatus))).toEqual([
            UNPUBLISHED_BY_BILLING,
            UNPUBLISHED_BY_BILLING,
            PUBLISHED,
            PUBLISHED
        ]);
        await expectStable(ownerId, advance);
    });

    it('ignores a chosen one deleted, hidden or no longer theirs: the oldest stays (AC-16.5)', async () => {
        const { ownerId, ask } = await ownerWithCrossing({ [COMPLEX]: 4 });
        const { published } = await agedUnits({ ownerId, published: 7 });
        const sold = await agedUnits({ ownerId, published: 1 });
        const { id: buyerId } = await createOwner();
        const [, , , hidden = '', deleted = '', , valid = ''] = published;
        const { authorizationId } = await ask({
            [COMPLEX]: [hidden, deleted, valid, ...sold.published]
        });
        const change = (id: string, values: Partial<typeof accommodationUnits.$inferInsert>) =>
            getDb().update(accommodationUnits).set(values).where(eq(accommodationUnits.id, id));
        await change(hidden, { status: 'DRAFT' });
        await change(deleted, { deletedAt: clock.now() });
        await getDb()
            .update(accommodations)
            .set({ ownerId: buyerId })
            .where(eq(accommodations.id, sold.listingId));
        const foreignBefore = await unitsOf(buyerId);

        await authorize(authorizationId);

        const rows = new Map((await unitsOf(ownerId)).map((row) => [row.id, row.status]));
        // The valid one stays, and the three places left go to the oldest.
        expect(published.map((id) => rows.get(id))).toEqual([
            'PUBLISHED',
            'PUBLISHED',
            'PUBLISHED',
            'DRAFT',
            'PUBLISHED',
            'STORED',
            'PUBLISHED'
        ]);
        expect(await unitsOf(buyerId)).toEqual(foreignBefore);
        await expectStable(ownerId, advance);
    });

    it('a repeated notice does not undo what the owner changed later', async () => {
        const { ownerId, ask } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { published } = await agedUnits({ ownerId, published: 4 });
        const { authorizationId } = await ask({ [COMPLEX]: published.slice(2) });
        const { deliver } = await authorize(authorizationId);
        const move = (ids: readonly string[], status: 'PUBLISHED' | 'STORED') =>
            getDb()
                .update(accommodationUnits)
                .set({ status, storedAt: status === 'STORED' ? clock.now() : null })
                .where(inArray(accommodationUnits.id, [...ids]));
        await move(published.slice(2), 'STORED');
        await move(published.slice(0, 2), 'PUBLISHED');

        await deliver();

        expect(step.runs).toBe(1);
        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(published.slice(0, 2)));
    });

    it('the plan changes even if the step fails, and the oldest stay', async () => {
        const { ownerId, ask } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { published } = await agedUnits({ ownerId, published: 4 });
        const { subscriptionId, authorizationId } = await ask({ [COMPLEX]: published.slice(2) });
        step.before = async () => {
            throw new Error('step failed');
        };

        await authorize(authorizationId);

        expect(step.runs).toBe(1);
        expect(await statusOf(subscriptionId)).toBe('ACTIVE');
        expect(await inState(ownerId, 'PUBLISHED')).toEqual(sorted(published.slice(0, 2)));
        await expectStable(ownerId, advance);
    });

    it('an abandoned checkout changes nothing, and its choice is never applied', async () => {
        const { ownerId, predecessorId, ask } = await ownerWithCrossing({
            [COMPLEX]: 2,
            [LISTINGS]: 1
        });
        const { published } = await agedUnits({ ownerId, published: 4 });
        const listings = await commonListings(ownerId, 2);
        const before = await contentOf(ownerId);
        const { subscriptionId } = await ask({
            [COMPLEX]: published.slice(2),
            [LISTINGS]: listings.slice(1)
        });
        clock.advance({ ms: 4 * DAY });

        await runWindowCron();

        expect(await statusOf(subscriptionId)).toBe('ABANDONED');
        expect(await statusOf(predecessorId)).toBe('ACTIVE');
        expect(await contentOf(ownerId)).toEqual(before);
        await expectStable(ownerId, advance);
        expect(step.runs).toBe(0);
    });
});

describe('the route', () => {
    it('refuses a bad choice with 422, without a provider call or a successor', async () => {
        const { ownerId, predecessorId, post } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { published } = await agedUnits({ ownerId, published: 5 });
        const calls = providerRequests();

        const response = await post({ [COMPLEX]: published.slice(0, 3) });

        expect(response.status).toBe(422);
        expect((await response.json()).error).toMatchObject({
            code: 'KEEP_SELECTION_INVALID',
            details: { limitKey: COMPLEX, reason: 'OVER_LIMIT' }
        });
        expect(providerRequests()).toBe(calls);
        expect(
            await getDb()
                .select({ id: subscriptions.id })
                .from(subscriptions)
                .where(eq(subscriptions.userId, ownerId))
        ).toEqual([{ id: predecessorId }]);
    });

    it('never answers the stored choice', async () => {
        const { ownerId, headers, ask } = await ownerWithCrossing({ [COMPLEX]: 2 });
        const { published } = await agedUnits({ ownerId, published: 4 });
        const chosen = published.slice(2);
        const { text, authorizationId } = await ask({ [COMPLEX]: chosen });
        const mine = async () => {
            const response = await request('/api/v1/protected/billing-subscription', {
                headers
            });
            const body = await response.text();
            expect(response.status, body).toBe(200);
            return body;
        };
        const answers = [text, await mine()];
        await authorize(authorizationId);
        answers.push(await mine());

        for (const answer of answers) {
            expect(answer).not.toMatch(/keep_?selection/i);
            for (const id of chosen) expect(answer).not.toContain(id);
        }
    });
});
