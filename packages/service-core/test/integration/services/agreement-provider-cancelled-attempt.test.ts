import { creationSweepModel, eq, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { closeProviderCancelledAttempts } from '../../../src/services/billing/reconciliation/creations/provider-cancelled-attempts-pass.js';
import { closeProviderCancelledAttempt } from '../../../src/services/billing/subscription/close-provider-cancelled-attempt.service.js';
import { closeServiceTestPool, getServiceTestDb } from './helpers.js';
import {
    agreementState,
    linkedAgreement,
    retireAgreements,
    threeLines
} from './support/agreement-lifecycle-fixtures.js';

afterAll(closeServiceTestPool);
afterEach(async () => {
    vi.restoreAllMocks();
    await retireAgreements();
});

describe('S41 excludes the agreement family until an agreement transition is specified', () => {
    it('leaves a provider-cancelled payer, children, offer and notices unchanged', async () => {
        const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
        await f.provider.cancel({ authorizationId: f.authorizationId });
        const before = await agreementState(f);
        const read = vi.spyOn(f.provider, 'readAuthorization');

        const result = await closeProviderCancelledAttempt(
            { subscriptionId: f.payerId, userId: f.userId },
            f
        );

        expect(result).toEqual({
            outcome: 'NOT_APPLICABLE',
            reason: 'NOT_A_LINKED_CARD_ATTEMPT'
        });
        expect(read).not.toHaveBeenCalled();
        expect(await agreementState(f)).toEqual(before);

        // Restrict the real query's results to this fixture, never assume a clean worker.
        const list = creationSweepModel.listPendingCreationPage.bind(creationSweepModel);
        vi.spyOn(creationSweepModel, 'listPendingCreationPage').mockImplementation(async (query) =>
            (await list({ ...query, limit: 10_000 })).filter(
                ({ subscription }) => subscription.userId === f.userId
            )
        );
        expect(await closeProviderCancelledAttempts({}, f)).toMatchObject({
            rowsRead: 0,
            closed: 0,
            failures: []
        });
        expect(read).not.toHaveBeenCalled();
        expect(await agreementState(f)).toEqual(before);
    });

    it('never selects a child as an independent candidate or writes it through the direct check', async () => {
        const f = await linkedAgreement({ state: 'PENDING', lines: threeLines });
        const before = await agreementState(f);
        const rowsBefore = await getServiceTestDb()
            .select()
            .from(subscriptions)
            .where(eq(subscriptions.userId, f.userId));
        const page = await creationSweepModel.listPendingCreationPage({
            now: f.clock.now(),
            limit: 10_000
        });
        expect(
            page
                .filter(({ subscription }) => subscription.userId === f.userId)
                .map(({ subscription }) => subscription.id)
        ).toEqual([f.payerId]);
        const read = vi.spyOn(f.provider, 'readAuthorization');
        for (const childId of f.childIds) {
            expect(
                await closeProviderCancelledAttempt(
                    { subscriptionId: childId, userId: f.userId },
                    f
                )
            ).toEqual({ outcome: 'NOT_APPLICABLE', reason: 'NOT_A_LINKED_CARD_ATTEMPT' });
            await expect(
                closeProviderCancelledAttempt(
                    { subscriptionId: childId, userId: crypto.randomUUID() },
                    f
                )
            ).rejects.toMatchObject({ code: 'NOT_FOUND' });
        }
        expect(read).not.toHaveBeenCalled();
        expect(await agreementState(f)).toEqual(before);
        expect(
            await getServiceTestDb()
                .select()
                .from(subscriptions)
                .where(eq(subscriptions.userId, f.userId))
        ).toEqual(rowsBefore);
    });
});
