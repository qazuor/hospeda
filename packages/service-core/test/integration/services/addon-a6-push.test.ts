import {
    addonInstances,
    domainEventModel,
    eq,
    reconciliationInventoryModel,
    reconciliationZeroCallModel
} from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import type { CancelPurgedListingAddonPorts } from '../../../src/services/billing/addon/addon-instance-a6';
import { createListingPurgedAddonCanceller } from '../../../src/services/billing/addon/listing-purged-addon-canceller';
import {
    cancelAddonsOfPurgedListing,
    subscribeListingPurgedAddons
} from '../../../src/services/billing/addon/listing-purged-addons.service';
import { runZeroCallChecks } from '../../../src/services/billing/reconciliation/sweep/zero-call-checks.service';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import { createA6Fixture, retireA6Fixtures } from './support/addon-a6-fixtures';
import { retirePurchaseFixtures } from './support/addon-purchase-fixtures';

/**
 * The committed purge push and the daily safety net, after HOS-2669 (owner decision D12): a
 * purged listing SCHEDULES the end of its recurring add-ons on the end of the paid period. Neither
 * path cancels the add-on or its preapproval; S12 does, when the period ends.
 */
function isolateSweep(instanceId: string): void {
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

async function sweep(
    h: Awaited<ReturnType<typeof createA6Fixture>>,
    ports: CancelPurgedListingAddonPorts = h.ports
): ReturnType<typeof runZeroCallChecks> {
    isolateSweep(h.instanceId);
    return runZeroCallChecks(
        { correlationId: crypto.randomUUID() },
        {
            addonOrphanhood: {
                ...h.f.ports,
                listingPurged: ports.listingPurged,
                listingPurgedAddons: createListingPurgedAddonCanceller(ports)
            }
        }
    );
}

async function cancelledEvents(instanceId: string): Promise<number> {
    const events = await domainEventModel.findByEntity({
        entityType: 'addon_instance',
        entityId: instanceId
    });
    return events.filter(
        (event) =>
            event.eventType === 'addon_instance.status_changed' &&
            event.changes?.some((change) => change.new === 'CANCELLED')
    ).length;
}

afterEach(async () => {
    await retireA6Fixtures();
    await retirePurchaseFixtures();
    vi.restoreAllMocks();
});
afterAll(closeServiceTestPool);

describe('TEST:B10:7 AC:B10:6 purge push and daily safety net schedule the end (HOS-2669, D12)', () => {
    it('the push schedules the end of the active addon and cancels neither it nor the preapproval', async () => {
        const h = await createA6Fixture({ status: 'ACTIVE' });
        const cancel = vi.spyOn(h.f.fake, 'cancel');
        const stop = subscribeListingPurgedAddons(
            { onListingPurged: h.verticals.onListingPurged.bind(h.verticals) },
            h.ports
        );
        try {
            await h.verticals.purgeListing({ listingId: h.listingId });
            expect((await h.readInstance())?.status).toBe('ACTIVE');
            const complement = await h.readComplement();
            expect(complement?.status).toBe('CANCEL_SCHEDULED');
            expect(complement?.serviceEndsAt).toBeInstanceOf(Date);
            expect(cancel).not.toHaveBeenCalled();
            expect(h.beforeCancel).not.toHaveBeenCalled();
            expect(await cancelledEvents(h.instanceId)).toBe(0);
        } finally {
            stop();
        }
    });

    it('schedules the active add-on of this listing, cancels a pending one at once and leaves another listing alone', async () => {
        const active = await createA6Fixture({ status: 'ACTIVE' });
        const pending = await createA6Fixture({ status: 'PENDING_AUTHORIZATION' });
        const other = await createA6Fixture({ status: 'ACTIVE' });
        // Seed only the target id to place a separately purchased pending addon on this listing.
        await getServiceTestDb()
            .update(addonInstances)
            .set({ targetId: active.listingId })
            .where(eq(addonInstances.id, pending.instanceId));
        const stop = subscribeListingPurgedAddons(
            { onListingPurged: active.verticals.onListingPurged.bind(active.verticals) },
            active.ports
        );
        try {
            await active.verticals.purgeListing({ listingId: active.listingId });
            expect((await active.readComplement())?.status).toBe('CANCEL_SCHEDULED');
            // Unpaid: no period to honour, and a purge is permanent, so A6 cancels it at once.
            expect((await pending.readInstance())?.status).toBe('CANCELLED');
            expect((await pending.readComplement())?.status).toBe('CANCELLED');
            expect((await other.readComplement())?.status).toBe('ACTIVE');
        } finally {
            stop();
        }
    });

    it('discards a push while fichaPurgada still answers no', async () => {
        const h = await createA6Fixture({ status: 'ACTIVE' });
        const cancel = vi.spyOn(h.f.fake, 'cancel');
        const stop = subscribeListingPurgedAddons(
            { onListingPurged: h.verticals.onListingPurged.bind(h.verticals) },
            h.ports
        );
        try {
            await h.verticals.emitListingPurged({ event: { listingId: h.listingId } });
            expect(await cancelAddonsOfPurgedListing({ listingId: h.listingId }, h.ports)).toEqual({
                outcome: 'DISCARDED'
            });
            expect((await h.readComplement())?.status).toBe('ACTIVE');
            expect(cancel).toHaveBeenCalledTimes(0);
        } finally {
            stop();
        }
    });

    it('isolates one failed instance and continues with the next live instance', async () => {
        const first = await createA6Fixture({ status: 'ACTIVE' });
        const second = await createA6Fixture({ status: 'ACTIVE' });
        // Seed only the target id to put two separately purchased addons on one listing.
        await getServiceTestDb()
            .update(addonInstances)
            .set({ targetId: first.listingId })
            .where(eq(addonInstances.id, second.instanceId));
        await first.verticals.purgeListing({ listingId: first.listingId });
        let reads = 0;
        const result = await cancelAddonsOfPurgedListing(
            { listingId: first.listingId },
            {
                ...first.ports,
                clock: {
                    now: () => {
                        reads++;
                        if (reads === 2) throw new Error('injected one-row failure');
                        return first.ports.clock.now();
                    }
                }
            }
        );
        expect(result).toEqual({
            examined: 2,
            scheduled: 1,
            cancelled: 0,
            unaffected: 0,
            failed: 1
        });
        const states = [
            (await first.readComplement())?.status,
            (await second.readComplement())?.status
        ].sort();
        expect(states).toEqual(['ACTIVE', 'CANCEL_SCHEDULED']);
    });

    it('examines only instances whose target id is the purged listing', async () => {
        const target = await createA6Fixture({ status: 'ACTIVE' });
        const other = await createA6Fixture({ status: 'ACTIVE' });
        await target.verticals.purgeListing({ listingId: target.listingId });
        expect(
            await cancelAddonsOfPurgedListing({ listingId: target.listingId }, target.ports)
        ).toEqual({ examined: 1, scheduled: 1, cancelled: 0, unaffected: 0, failed: 0 });
        expect((await target.readComplement())?.status).toBe('CANCEL_SCHEDULED');
        expect((await other.readComplement())?.status).toBe('ACTIVE');
    });

    it('recovers a lost push through the B5 safety net, without cancelling', async () => {
        const h = await createA6Fixture({ status: 'ACTIVE' });
        const cancel = vi.spyOn(h.f.fake, 'cancel');
        await h.verticals.purgeListing({ listingId: h.listingId });
        await sweep(h);
        expect((await h.readInstance())?.status).toBe('ACTIVE');
        expect((await h.readComplement())?.status).toBe('CANCEL_SCHEDULED');
        expect(cancel).not.toHaveBeenCalled();
    });

    it.each([
        'push first',
        'sweep first'
    ] as const)('%s leaves one scheduled end and no provider cancellation', async (order) => {
        const h = await createA6Fixture({ status: 'ACTIVE' });
        const cancel = vi.spyOn(h.f.fake, 'cancel');
        let stop = subscribeListingPurgedAddons(
            { onListingPurged: h.verticals.onListingPurged.bind(h.verticals) },
            h.ports
        );
        try {
            if (order === 'push first') {
                await h.verticals.purgeListing({ listingId: h.listingId });
                await sweep(h);
            } else {
                stop();
                await h.verticals.purgeListing({ listingId: h.listingId });
                await sweep(h);
                stop = subscribeListingPurgedAddons(
                    { onListingPurged: h.verticals.onListingPurged.bind(h.verticals) },
                    h.ports
                );
                await h.verticals.emitListingPurged({ event: { listingId: h.listingId } });
            }
            const complement = await h.readComplement();
            expect(complement?.status).toBe('CANCEL_SCHEDULED');
            expect((await h.readInstance())?.status).toBe('ACTIVE');
            expect(cancel).not.toHaveBeenCalled();
            expect(await cancelledEvents(h.instanceId)).toBe(0);
        } finally {
            stop();
        }
    });

    it('parallel push and sweep leave one scheduled end', async () => {
        const h = await createA6Fixture({ status: 'ACTIVE' });
        const cancel = vi.spyOn(h.f.fake, 'cancel');
        await h.verticals.purgeListing({ listingId: h.listingId });
        const [pushed, checked] = await Promise.all([
            cancelAddonsOfPurgedListing({ listingId: h.listingId }, h.ports),
            sweep(h)
        ]);
        expect(pushed).toMatchObject({ failed: 0 });
        expect(
            checked.results.find(({ check }) => check === 'ADDON_LIVE_ON_DEAD_TARGET')
        ).toMatchObject({ resolved: 1 });
        expect((await h.readComplement())?.status).toBe('CANCEL_SCHEDULED');
        expect(cancel).not.toHaveBeenCalled();
    });

    it('a failing listener resolves the push and leaves the addon for the sweep', async () => {
        const h = await createA6Fixture({ status: 'ACTIVE' });
        const stop = subscribeListingPurgedAddons(
            { onListingPurged: h.verticals.onListingPurged.bind(h.verticals) },
            {
                ...h.ports,
                listingPurged: async () => {
                    throw new Error('injected reader failure');
                }
            }
        );
        try {
            await expect(
                h.verticals.purgeListing({ listingId: h.listingId })
            ).resolves.toBeUndefined();
            expect((await h.readComplement())?.status).toBe('ACTIVE');
            await sweep(h);
            expect((await h.readComplement())?.status).toBe('CANCEL_SCHEDULED');
        } finally {
            stop();
        }
    });
});
