/**
 * HOS-4558 (AC-18.8, AC-19.1, AC-19.4): the claim preview of an account with an unanswered
 * agreement proposal announces no trial at all and says only that a proposal is pending.
 */
import {
    accountClaimModel,
    agreementResponseStates,
    agreements,
    eq,
    getDb,
    type OwnedDraft
} from '@repo/db';
import { AccountClaimViewSchema } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { offered } from '../../../../../packages/service-core/test/integration/services/support/agreement-dry-run-fixtures';
import { seedTitleSubscription } from '../../../../../packages/service-core/test/integration/services/support/agreement-title-fixtures';
import { initApp } from '../../../src/app';
import { viewClaim } from '../../../src/services/account-claim/account-claim.service';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';

vi.mock(
    '../../../src/routes/plan-catalog/public/read-sellable-catalog',
    async (importOriginal) => ({
        ...(await importOriginal<object>()),
        readCurrentTrialPlanDays: async () => 14
    })
);

const now = new Date('2026-12-26T12:00:00Z');
const token = 'a'.repeat(43);

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    initApp({ clock: { now: () => now } });
});
afterEach(() => vi.restoreAllMocks());
afterAll(async () => {
    await testDb.teardown();
});

/**
 * A customer with an offer over venues and two drafts in verticals the offer does not cover.
 * The claim link and the drafts are stubbed; the agreement is read from the database.
 */
async function invited(explicit = false) {
    const offer = await getDb().transaction((tx) => offered(tx));
    const drafts = (['accommodation', 'experience'] as const).map((vertical) => ({
        vertical,
        id: crypto.randomUUID(),
        listingId: crypto.randomUUID(),
        createdAt: new Date(now.getTime() - 86_400_000),
        waitingAgreementId: null,
        resumeDisposition: explicit ? 'EXPLICIT_PUBLICATION_REQUIRED' : null
    }));
    vi.spyOn(accountClaimModel, 'findLiveInvite').mockResolvedValue({
        id: crypto.randomUUID(),
        userId: offer.userId,
        email: 'marta@example.test',
        displayName: 'Marta',
        expiresAt: new Date('2027-01-07T12:00:00Z'),
        provisionedById: null
    } as Awaited<ReturnType<typeof accountClaimModel.findLiveInvite>>);
    vi.spyOn(accountClaimModel, 'listListings').mockResolvedValue(
        drafts as unknown as Awaited<ReturnType<typeof accountClaimModel.listListings>>
    );
    vi.spyOn(accountClaimModel, 'listOwnedListings').mockResolvedValue(
        drafts.map(({ vertical, listingId }) => ({
            id: listingId,
            slug: `${vertical}-draft`,
            name: `Draft ${vertical}`
        })) as unknown as OwnedDraft[]
    );
    return offer;
}

const trialVerticals = async () => {
    const view = await viewClaim({ token, now });
    return {
        pending: view.pendingAgreementResponse,
        trials: view.trials.map(({ vertical }) => vertical)
    };
};
const ALL = ['accommodation', 'experience'];

const pressNeeded = async () =>
    (await viewClaim({ token, now })).listings.map(({ needsPublishPress }) => needsPublishPress);

describe('the claim preview of a customer with a proposal', () => {
    it('announces no trial, not even in verticals outside the offer', async () => {
        await invited();

        expect(await trialVerticals()).toEqual({ pending: true, trials: [] });
    });

    it('returns the ordinary explanation once the proposal is closed', async () => {
        const offer = await invited();
        await getDb()
            .update(agreements)
            .set({ status: 'WITHDRAWN', endReason: 'WITHDRAWN', endedAt: now })
            .where(eq(agreements.id, offer.agreementId));

        expect(await trialVerticals()).toEqual({ pending: false, trials: ALL });
        // Neither draft publishes on its own any more (HOS-4544).
        expect(await pressNeeded()).toEqual([true, true]);
    });

    it('returns the ordinary explanation once the offer expired, before the job runs', async () => {
        const offer = await invited();
        await getDb().insert(agreementResponseStates).values({
            agreementVersionId: offer.versionId,
            waitingForTitles: false,
            responseExpiresAt: now
        });

        expect(await trialVerticals()).toEqual({ pending: false, trials: ALL });
        expect(await pressNeeded()).toEqual([true, true]);
    });

    it('says which drafts wait: not the ones an independent title publishes', async () => {
        const offer = await invited();
        const waiting = async () =>
            (await viewClaim({ token, now })).listings.map(
                ({ vertical, waitsForProposal }) => [vertical, waitsForProposal] as const
            );
        expect(await waiting()).toEqual([
            ['accommodation', true],
            ['experience', true]
        ]);

        await seedTitleSubscription({ userId: offer.userId, vertical: 'accommodation' });

        expect(await waiting()).toEqual([
            ['accommodation', false],
            ['experience', true]
        ]);
    });

    it('says a draft that needs Publish does not wait for a newer proposal', async () => {
        await invited(true);

        const view = await viewClaim({ token, now });

        expect(
            view.listings.map((item) => [item.needsPublishPress, item.waitsForProposal])
        ).toEqual([
            [true, false],
            [true, false]
        ]);
    });

    it('carries the fact only: no id, title nor amount of the proposal', async () => {
        const offer = await invited();

        const view = await viewClaim({ token, now });

        expect(Object.keys(view).sort()).toEqual(Object.keys(AccountClaimViewSchema.shape).sort());
        const sent = JSON.stringify(view);
        for (const secret of [offer.agreementId, offer.versionId, 'Costa Group', 'Photo session'])
            expect(sent).not.toContain(secret);
    });
});
