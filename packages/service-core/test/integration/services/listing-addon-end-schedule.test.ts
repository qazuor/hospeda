/**
 * HOS-2669, owner decision D12 (option 1): a per-listing recurring add-on whose listing leaves
 * service (archived, unpublished by billing, purged) is NOT cancelled at once. Its complement
 * goes to `CANCEL_SCHEDULED` on the end of the paid period and the provider is not called, because
 * a cancelled preapproval cannot be reactivated. A listing that returns before that date takes the
 * end back; with the listing still out when the date arrives, S12 ends it and cancels at the provider.
 */
import { and, domainEventModel, eq, subscriptions } from '@repo/db';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import {
    reconcileListingAddonEnds,
    scheduleListingAddonEnd,
    unscheduleListingAddonEnd
} from '../../../src/services/billing/addon/listing-addon-end-schedule';
import { createListingPurgedAddonCanceller } from '../../../src/services/billing/addon/listing-purged-addon-canceller';
import { cancelAddonsOfPurgedListing } from '../../../src/services/billing/addon/listing-purged-addons.service';
import { recordProviderCancellationDecided } from '../../../src/services/billing/reconciliation/provider-cancellation-decision';
import { endScheduledServices } from '../../../src/services/billing/subscription/end-scheduled-services.service';
import { closeServiceTestPool, getServiceTestDb } from './helpers';
import { createA6Fixture, retireA6Fixtures } from './support/addon-a6-fixtures';
import { retirePurchaseFixtures } from './support/addon-purchase-fixtures';

const DAY = 86_400_000;

afterEach(async () => {
    await retireA6Fixtures();
    await retirePurchaseFixtures();
    vi.restoreAllMocks();
});
afterAll(closeServiceTestPool);

/** A live recurring add-on on a listing whose paid period ends 20 days after `start`. */
async function liveAddon() {
    const h = await createA6Fixture({ status: 'ACTIVE' });
    const start = h.f.ports.clock.now();
    const periodEnd = new Date(start.getTime() + 20 * DAY);
    await getServiceTestDb()
        .update(subscriptions)
        .set({ nextChargeAt: periodEnd })
        .where(eq(subscriptions.id, h.complementId as string));
    // The fixture clock drives the fake provider too, so moving it moves both.
    h.f.advanceTo(new Date(start.getTime() + DAY));
    const clock = h.f.ports.clock;
    let outOfService = false;
    const listingOutOfService = async () => ({ outOfService });
    const cancel = vi.spyOn(h.f.fake, 'cancel');
    return {
        h,
        periodEnd,
        cancel,
        clock,
        setTime: (value: Date) => h.f.advanceTo(value),
        setOutOfService: (value: boolean) => {
            outOfService = value;
        },
        reconcile: () => reconcileListingAddonEnds({ limit: 50 }, { clock, listingOutOfService }),
        endServices: () =>
            endScheduledServices(
                { limit: 50 },
                {
                    clock,
                    provider: h.f.fake,
                    beforeCancelNotice: h.ports.beforeCancelNotice,
                    coverageNotices: h.ports.coverageNotices,
                    addonPolicy: h.f.ports.addonPolicy,
                    listing: h.ports.listing
                }
            )
    };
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

describe('HOS-2669 D12: a per-listing add-on ends with its paid period', () => {
    it('archiving the listing schedules the end on the paid period and cancels nothing', async () => {
        const w = await liveAddon();
        w.setOutOfService(true);

        const summary = await w.reconcile();

        expect(summary).toMatchObject({ examined: 1, scheduled: 1, failed: 0 });
        const complement = await w.h.readComplement();
        expect(complement?.status).toBe('CANCEL_SCHEDULED');
        expect(complement?.serviceEndsAt?.getTime()).toBe(w.periodEnd.getTime());
        // The add-on still covers the listing and the preapproval is still alive.
        expect((await w.h.readInstance())?.status).toBe('ACTIVE');
        expect(w.cancel).not.toHaveBeenCalled();
        // A second pass writes nothing.
        expect(await w.reconcile()).toMatchObject({ scheduled: 0 });
    });

    it('deleting the listing schedules the end instead of cancelling at once', async () => {
        const w = await liveAddon();
        await w.h.verticals.purgeListing({ listingId: w.h.listingId });

        const result = await cancelAddonsOfPurgedListing(
            { listingId: w.h.listingId },
            { ...w.h.ports, clock: w.clock }
        );

        expect(result).toEqual({
            examined: 1,
            scheduled: 1,
            cancelled: 0,
            unaffected: 0,
            failed: 0
        });
        expect((await w.h.readInstance())?.status).toBe('ACTIVE');
        const complement = await w.h.readComplement();
        expect(complement?.status).toBe('CANCEL_SCHEDULED');
        expect(complement?.serviceEndsAt?.getTime()).toBe(w.periodEnd.getTime());
        expect(w.cancel).not.toHaveBeenCalled();
        expect(await cancelledEvents(w.h.instanceId)).toBe(0);
    });

    it('restoring the listing before the period ends takes the scheduled end back', async () => {
        const w = await liveAddon();
        w.setOutOfService(true);
        await w.reconcile();
        w.setOutOfService(false);

        const summary = await w.reconcile();

        expect(summary).toMatchObject({ unscheduled: 1, failed: 0 });
        const complement = await w.h.readComplement();
        expect(complement?.status).toBe('ACTIVE');
        expect(complement?.serviceEndsAt).toBeNull();
        // Even past the old date nothing ends it: the add-on is alive and the preapproval too.
        w.setTime(new Date(w.periodEnd.getTime() + DAY));
        await w.endServices();
        expect((await w.h.readInstance())?.status).toBe('ACTIVE');
        expect(w.cancel).not.toHaveBeenCalled();
    });

    it('the period ending with the listing still archived cancels the add-on and the preapproval', async () => {
        const w = await liveAddon();
        w.setOutOfService(true);
        await w.reconcile();

        // Before the date: S12 leaves it alone and the provider is not called.
        await w.endServices();
        expect((await w.h.readInstance())?.status).toBe('ACTIVE');
        expect(w.cancel).not.toHaveBeenCalled();

        w.setTime(new Date(w.periodEnd.getTime() + 60_000));
        await w.reconcile();
        const run = await w.endServices();

        expect(run.complements).toEqual({ cancelled: 1, failed: 0 });
        expect((await w.h.readComplement())?.status).toBe('CANCELLED');
        expect((await w.h.readInstance())?.status).toBe('CANCELLED');
        expect(w.cancel).toHaveBeenCalledTimes(1);
        expect(w.h.beforeCancel.mock.invocationCallOrder[0]).toBeLessThan(
            w.cancel.mock.invocationCallOrder[0] ?? Number.POSITIVE_INFINITY
        );
        const decisions = (
            await domainEventModel.findByEntity({
                entityType: 'subscription',
                entityId: w.h.complementId as string
            })
        ).filter(({ eventType }) => eventType === 'subscription.provider_cancellation_decided');
        expect(decisions.map(({ reason }) => reason)).toEqual(['S12']);
        // A second run cancels nothing again.
        await w.endServices();
        expect(w.cancel).toHaveBeenCalledTimes(1);
    });

    it('restoring the listing after the period ended does not bring the add-on back', async () => {
        const w = await liveAddon();
        w.setOutOfService(true);
        await w.reconcile();
        w.setTime(new Date(w.periodEnd.getTime() + 60_000));
        w.setOutOfService(false);

        const summary = await w.reconcile();

        expect(summary).toMatchObject({ unscheduled: 0 });
        expect((await w.h.readComplement())?.status).toBe('CANCEL_SCHEDULED');
        await w.endServices();
        expect((await w.h.readInstance())?.status).toBe('CANCELLED');
    });

    it('never takes back a cancellation that was really decided at the provider', async () => {
        const w = await liveAddon();
        await getServiceTestDb().transaction(async (tx) => {
            await scheduleListingAddonEnd({ tx, instanceId: w.h.instanceId, now: w.clock.now() });
            await recordProviderCancellationDecided({
                subscriptionId: w.h.complementId as string,
                transition: 'S11',
                decidedAt: w.clock.now(),
                actor: { type: 'job' },
                correlationId: crypto.randomUUID(),
                tx
            });
        });

        const result = await getServiceTestDb().transaction((tx) =>
            unscheduleListingAddonEnd({ tx, instanceId: w.h.instanceId, now: w.clock.now() })
        );

        expect(result).toEqual({ outcome: 'PROVIDER_CANCELLED' });
        expect((await w.h.readComplement())?.status).toBe('CANCEL_SCHEDULED');
    });

    it('does not schedule an add-on whose complement is not active yet', async () => {
        const h = await createA6Fixture({ status: 'PENDING_AUTHORIZATION' });
        const result = await getServiceTestDb().transaction((tx) =>
            scheduleListingAddonEnd({ tx, instanceId: h.instanceId, now: h.f.ports.clock.now() })
        );
        expect(result).toEqual({ outcome: 'NOT_SCHEDULABLE' });
    });

    it('never restores an end the owner or support scheduled, with or without a provider decision', async () => {
        const w = await liveAddon();
        // The owner's cancellation (S11) put the complement in CANCEL_SCHEDULED: no marker of ours.
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'CANCEL_SCHEDULED', serviceEndsAt: w.periodEnd })
            .where(eq(subscriptions.id, w.h.complementId as string));
        w.setOutOfService(true);
        await w.reconcile();
        w.setOutOfService(false);

        const summary = await w.reconcile();

        expect(summary).toMatchObject({ unscheduled: 0 });
        expect((await w.h.readComplement())?.status).toBe('CANCEL_SCHEDULED');
    });

    it('does not take back its own end once an owner cancellation came after the restore marker', async () => {
        const w = await liveAddon();
        w.setOutOfService(true);
        await w.reconcile();
        w.setOutOfService(false);
        await w.reconcile();
        expect((await w.h.readComplement())?.status).toBe('ACTIVE');
        // The owner now cancels (CANCEL_SCHEDULED, no marker): a later restore must leave it.
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'CANCEL_SCHEDULED', serviceEndsAt: w.periodEnd })
            .where(eq(subscriptions.id, w.h.complementId as string));
        await w.reconcile();
        expect((await w.h.readComplement())?.status).toBe('CANCEL_SCHEDULED');
    });

    it('does not revive an add-on whose base plan lapsed while the listing was out', async () => {
        const w = await liveAddon();
        w.setOutOfService(true);
        await w.reconcile();
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'SUSPENDED' })
            .where(
                and(eq(subscriptions.userId, w.h.f.ownerId), eq(subscriptions.class, 'PRINCIPAL'))
            );
        w.setOutOfService(false);

        const summary = await w.reconcile();

        expect(summary).toMatchObject({ unscheduled: 0 });
        expect((await w.h.readComplement())?.status).toBe('CANCEL_SCHEDULED');
    });

    it('reaches an add-on that needs action even when more add-ons than the page size precede it', async () => {
        const first = await liveAddon();
        const second = await liveAddon();
        const third = await liveAddon();
        const all = [first, second, third];
        const ids = await Promise.all(
            all.map(async (w) => (await w.h.readInstance())?.id as string)
        );
        const last = [...ids].sort().at(-1) as string;
        const target = all[ids.indexOf(last)];
        if (!target) throw new Error('fixture missing');
        const summary = await reconcileListingAddonEnds(
            { limit: 1 },
            {
                clock: first.clock,
                listingOutOfService: async ({ listingId }) => ({
                    outOfService: listingId === target.h.listingId
                })
            }
        );
        expect(summary.scheduled).toBe(1);
        expect((await target.h.readComplement())?.status).toBe('CANCEL_SCHEDULED');
    });
});

describe('HOS-2669 a purged listing never keeps a chargeable complement without a paid period', () => {
    it.each([
        'GRACE_PERIOD',
        'PAUSED',
        'SUSPENDED'
    ] as const)('cancels at once an add-on whose complement is %s', async (status) => {
        const h = await createA6Fixture({ status: 'ACTIVE' });
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status })
            .where(eq(subscriptions.id, h.complementId as string));
        await h.verticals.purgeListing({ listingId: h.listingId });

        const result = await cancelAddonsOfPurgedListing({ listingId: h.listingId }, h.ports);

        expect(result).toMatchObject({ cancelled: 1, scheduled: 0, failed: 0 });
        expect((await h.readInstance())?.status).toBe('CANCELLED');
        expect((await h.readComplement())?.status).toBe('CANCELLED');
    });

    it('cancels at once an add-on still awaiting authorization', async () => {
        const h = await createA6Fixture({ status: 'PENDING_AUTHORIZATION' });
        await h.verticals.purgeListing({ listingId: h.listingId });

        await cancelAddonsOfPurgedListing({ listingId: h.listingId }, h.ports);

        expect((await h.readInstance())?.status).toBe('CANCELLED');
        expect((await h.readComplement())?.status).toBe('CANCELLED');
    });

    it('B5 safety net cancels such a row too instead of counting it resolved while it stays live', async () => {
        const h = await createA6Fixture({ status: 'ACTIVE' });
        await getServiceTestDb()
            .update(subscriptions)
            .set({ status: 'PAUSED' })
            .where(eq(subscriptions.id, h.complementId as string));
        await h.verticals.purgeListing({ listingId: h.listingId });

        await createListingPurgedAddonCanceller(h.ports).cancelPurgedListingAddon({
            instanceId: h.instanceId,
            correlationId: crypto.randomUUID()
        });

        expect((await h.readComplement())?.status).toBe('CANCELLED');
    });
});
