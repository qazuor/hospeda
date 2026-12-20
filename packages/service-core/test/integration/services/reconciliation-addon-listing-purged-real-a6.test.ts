import {
    domainEventModel,
    eq,
    reconciliationInventoryModel,
    reconciliationMarks,
    reconciliationZeroCallModel
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { createListingPurgedAddonCanceller } from '../../../src/services/billing/addon/listing-purged-addon-canceller';
import { runZeroCallChecks } from '../../../src/services/billing/reconciliation/sweep/zero-call-checks.service';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import { createA6Fixture, retireA6Fixtures } from './support/addon-a6-fixtures';
import { retirePurchaseFixtures } from './support/addon-purchase-fixtures';

function isolateUnrelatedChecks(instanceId: string): void {
    vi.spyOn(
        reconciliationZeroCallModel,
        'listOpenSuccessionsOnDeadPredecessorsPage'
    ).mockResolvedValue([]);
    vi.spyOn(
        reconciliationZeroCallModel,
        'listDeferredCourtesiesWithActiveSuccessorPage'
    ).mockResolvedValue([]);
    vi.spyOn(reconciliationInventoryModel, 'listLiveAddonInstanceIdsPage').mockImplementation(
        async ({ afterInstanceId }) => (afterInstanceId ? [] : [{ id: instanceId }])
    );
}

afterEach(async () => {
    await retireA6Fixtures();
    await retirePurchaseFixtures();
    vi.restoreAllMocks();
});
afterAll(closeServiceTestPool);

describe('TEST:B10:12 AC:B10:10 B5 fourth check schedules the end of a purged listing add-on (HOS-2669, D12)', () => {
    it('recovers a lost PURGED push once, schedules the end and leaves no ADDON_SIN_APAGAR mark', async () => {
        const h = await createA6Fixture({ status: 'ACTIVE' });
        await h.verticals.purgeListing({ listingId: h.listingId });
        isolateUnrelatedChecks(h.instanceId);
        const cancel = vi.spyOn(h.f.fake, 'cancel');
        const addonOrphanhood = {
            ...h.f.ports,
            listingPurged: h.ports.listingPurged,
            listingPurgedAddons: createListingPurgedAddonCanceller(h.ports)
        };
        const first = await runZeroCallChecks(
            { correlationId: crypto.randomUUID() },
            { addonOrphanhood }
        );
        expect(
            first.results.find(({ check }) => check === 'ADDON_LIVE_ON_DEAD_TARGET')?.resolved
        ).toBeGreaterThanOrEqual(1);
        // The add-on keeps covering until its paid period ends; nothing reached the provider.
        expect((await h.readInstance())?.status).toBe('ACTIVE');
        expect((await h.readComplement())?.status).toBe('CANCEL_SCHEDULED');
        expect(cancel).not.toHaveBeenCalled();
        expect(h.beforeCancel).not.toHaveBeenCalled();
        const decisions = await domainEventModel.findByEntity({
            entityType: 'subscription',
            entityId: h.complementId as string
        });
        expect(
            decisions.filter(
                ({ eventType }) => eventType === 'subscription.provider_cancellation_decided'
            )
        ).toEqual([]);
        expect(
            await getServiceTestDb()
                .select({ id: reconciliationMarks.id })
                .from(reconciliationMarks)
                .where(eq(reconciliationMarks.subscriptionId, h.complementId as string))
        ).toEqual([]);
        await runZeroCallChecks({ correlationId: crypto.randomUUID() }, { addonOrphanhood });
        expect(cancel).not.toHaveBeenCalled();
    });

    it('opens ADDON_SIN_APAGAR when scheduling the end fails', async () => {
        const h = await createA6Fixture({ status: 'ACTIVE' });
        await h.verticals.purgeListing({ listingId: h.listingId });
        isolateUnrelatedChecks(h.instanceId);
        const failed = createListingPurgedAddonCanceller({
            ...h.ports,
            clock: {
                now: () => {
                    throw new Error('scheduling failed');
                }
            }
        });
        const summary = await runZeroCallChecks(
            { correlationId: crypto.randomUUID() },
            {
                addonOrphanhood: {
                    ...h.f.ports,
                    listingPurged: h.ports.listingPurged,
                    listingPurgedAddons: failed
                }
            }
        );
        expect(
            summary.results.find(({ check }) => check === 'ADDON_LIVE_ON_DEAD_TARGET')?.marksOpened
        ).toBeGreaterThanOrEqual(1);
        expect((await h.readInstance())?.status).toBe('ACTIVE');
        expect((await h.readComplement())?.status).toBe('ACTIVE');
        expect(
            (
                await getServiceTestDb()
                    .select({ reason: reconciliationMarks.reason })
                    .from(reconciliationMarks)
                    .where(eq(reconciliationMarks.subscriptionId, h.complementId as string))
            ).map(({ reason }) => reason)
        ).toEqual(['ADDON_SIN_APAGAR']);
    });
});
