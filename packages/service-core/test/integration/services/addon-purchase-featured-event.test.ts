import { addonInstances, eq, venueEvents } from '@repo/db';
import { ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import { purchaseAddon } from '../../../src/services/billing/addon/purchase-addon.service';
import { closeServiceTestPool, getServiceTestDb, seedVenue } from './helpers';
import {
    principalFixture,
    purchaseFixture,
    purchaseNow,
    retirePurchaseFixtures
} from './support/addon-purchase-fixtures';

afterEach(retirePurchaseFixtures);
afterAll(closeServiceTestPool);

type Fixture = Awaited<ReturnType<typeof purchaseFixture>>;

/** The fixture's ports, with a policy that carries the `featured_event` key. */
function featuredPorts(f: Fixture): Fixture['ports'] {
    return {
        ...f.ports,
        addonPolicy: async (args) => ({
            ...(await f.ports.addonPolicy(args)),
            entitlementKeys: ['featured_event']
        })
    };
}

async function seedEvent(input: {
    readonly venueId: string;
    readonly order: number;
    readonly recurrence?: 'once' | 'weekly';
    readonly date?: string | null;
    readonly isActive?: boolean;
}): Promise<string> {
    const recurrence = input.recurrence ?? 'once';
    const [event] = await getServiceTestDb()
        .insert(venueEvents)
        .values({
            venueId: input.venueId,
            title: `Event ${input.order}`,
            recurrence,
            date: recurrence === 'once' ? (input.date ?? '2026-10-20') : null,
            weekday: recurrence === 'weekly' ? 2 : null,
            startTime: '21:00',
            isActive: input.isActive ?? true,
            displayOrder: input.order
        })
        .returning({ id: venueEvents.id });
    if (!event) throw new Error('event fixture missing');
    return event.id;
}

/** A venue the buyer owns (contract listing), with a credited venue principal. */
async function venueBuyer() {
    const f = await purchaseFixture({ scopeType: 'LISTING', verticals: ['venue'] });
    await principalFixture({ ownerId: f.ownerId, vertical: 'venue', credited: true });
    const { venueId } = await getServiceTestDb().transaction(async (tx) => seedVenue(tx));
    f.setListing(venueId, {
        vertical: VerticalEnum.VENUE,
        ownerId: f.ownerId,
        acceptsFeature: true
    });
    return { f, venueId, ports: featuredPorts(f) };
}

const buy = (
    f: Fixture,
    ports: Fixture['ports'],
    target: string,
    eventId: string | null | undefined
) => purchaseAddon({ ...f.input(crypto.randomUUID(), target), eventId }, ports);

describe('HOS-2288 featured event purchase (eventId)', () => {
    it('creates a PENDING instance that stores the chosen event', async () => {
        const { f, venueId, ports } = await venueBuyer();
        const eventId = await seedEvent({ venueId, order: 0 });

        const result = await buy(f, ports, venueId, eventId);

        expect(result).toMatchObject({ outcome: 'CREATED' });
        const [instance] = await getServiceTestDb()
            .select()
            .from(addonInstances)
            .where(eq(addonInstances.ownerId, f.ownerId));
        expect(instance).toMatchObject({
            eventId,
            targetId: venueId,
            status: 'PENDING_AUTHORIZATION'
        });
    });

    it('accepts a weekly event (it never goes past)', async () => {
        const { f, venueId, ports } = await venueBuyer();
        const eventId = await seedEvent({ venueId, order: 0, recurrence: 'weekly' });

        expect(await buy(f, ports, venueId, eventId)).toMatchObject({ outcome: 'CREATED' });
    });

    it('hides an event of another venue behind TARGET_NOT_FOUND', async () => {
        const { f, venueId, ports } = await venueBuyer();
        const { venueId: foreignVenue } = await getServiceTestDb().transaction(async (tx) =>
            seedVenue(tx)
        );
        const foreignEvent = await seedEvent({ venueId: foreignVenue, order: 0 });

        expect(await buy(f, ports, venueId, foreignEvent)).toEqual({
            outcome: 'REFUSED',
            reason: 'TARGET_NOT_FOUND'
        });
        expect(await buy(f, ports, venueId, crypto.randomUUID())).toEqual({
            outcome: 'REFUSED',
            reason: 'TARGET_NOT_FOUND'
        });
    });

    it('refuses an inactive event with TARGET_NOT_FOUND', async () => {
        const { f, venueId, ports } = await venueBuyer();
        const eventId = await seedEvent({ venueId, order: 0, isActive: false });

        expect(await buy(f, ports, venueId, eventId)).toEqual({
            outcome: 'REFUSED',
            reason: 'TARGET_NOT_FOUND'
        });
    });

    it('refuses a one-off event already past with TARGET_NOT_FOUND', async () => {
        const { f, venueId, ports } = await venueBuyer();
        const eventId = await seedEvent({ venueId, order: 0, date: '2026-10-01' });
        expect(purchaseNow.toISOString()).toBe('2026-10-13T12:00:00.000Z');

        expect(await buy(f, ports, venueId, eventId)).toEqual({
            outcome: 'REFUSED',
            reason: 'TARGET_NOT_FOUND'
        });
    });

    it('requires an eventId for a featured event product (400)', async () => {
        const { f, venueId, ports } = await venueBuyer();

        await expect(buy(f, ports, venueId, undefined)).rejects.toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR
        });
    });

    it('refuses an eventId on a product without the featured_event key (400)', async () => {
        const { f, venueId } = await venueBuyer();
        const eventId = await seedEvent({ venueId, order: 0 });

        await expect(buy(f, f.ports, venueId, eventId)).rejects.toMatchObject({
            code: ServiceErrorCode.VALIDATION_ERROR
        });
        expect(await buy(f, f.ports, venueId, undefined)).toMatchObject({ outcome: 'CREATED' });
    });

    it('refuses an event that already has a live feature (EVENT_ALREADY_FEATURED)', async () => {
        const { f, venueId, ports } = await venueBuyer();
        const eventId = await seedEvent({ venueId, order: 0 });
        const first = await buy(f, ports, venueId, eventId);
        if (first.outcome !== 'CREATED') throw new Error('Expected the first purchase');
        await getServiceTestDb()
            .update(addonInstances)
            .set({ status: 'ACTIVE' })
            .where(eq(addonInstances.id, first.instanceId));

        expect(await buy(f, ports, venueId, eventId)).toEqual({
            outcome: 'REFUSED',
            reason: 'EVENT_ALREADY_FEATURED'
        });
    });

    it('lets two different events of one venue be bought in parallel (D10)', async () => {
        const { f, venueId, ports } = await venueBuyer();
        const eventA = await seedEvent({ venueId, order: 0 });
        const eventB = await seedEvent({ venueId, order: 1 });

        const results = await Promise.all([
            buy(f, ports, venueId, eventA),
            buy(f, ports, venueId, eventB)
        ]);

        expect(results.map(({ outcome }) => outcome)).toEqual(['CREATED', 'CREATED']);
        const instances = await getServiceTestDb()
            .select()
            .from(addonInstances)
            .where(eq(addonInstances.ownerId, f.ownerId));
        expect(instances.map((row) => row.eventId).sort()).toEqual([eventA, eventB].sort());
    });

    it('collides a same-event second request that arrives with a new order id', async () => {
        const { f, venueId, ports } = await venueBuyer();
        const eventId = await seedEvent({ venueId, order: 0 });
        const first = await buy(f, ports, venueId, eventId);
        const second = await buy(f, ports, venueId, eventId);

        expect(first).toMatchObject({ outcome: 'CREATED' });
        // The same owner coming back to pay resumes the pending purchase (HOS-2179 T-6), it is not
        // answered as a taken event.
        expect(second).toMatchObject({
            outcome: 'EXISTING',
            instanceId: first.outcome === 'CREATED' ? first.instanceId : ''
        });
        const instances = await getServiceTestDb()
            .select()
            .from(addonInstances)
            .where(eq(addonInstances.ownerId, f.ownerId));
        expect(instances).toHaveLength(1);
    });

    it('replays the same order id into the same instance', async () => {
        const { f, venueId, ports } = await venueBuyer();
        const eventId = await seedEvent({ venueId, order: 0 });
        const input = { ...f.input(crypto.randomUUID(), venueId), eventId };

        const first = await purchaseAddon(input, ports);
        const second = await purchaseAddon(input, ports);

        expect(first).toMatchObject({ outcome: 'CREATED' });
        expect(second).toMatchObject({ outcome: 'EXISTING' });
    });

    it('refuses an order id replayed for another event (ORDER_REQUEST_REUSED)', async () => {
        const { f, venueId, ports } = await venueBuyer();
        const eventA = await seedEvent({ venueId, order: 0 });
        const eventB = await seedEvent({ venueId, order: 1 });
        const orderRequestId = crypto.randomUUID();
        await purchaseAddon({ ...f.input(orderRequestId, venueId), eventId: eventA }, ports);

        expect(
            await purchaseAddon({ ...f.input(orderRequestId, venueId), eventId: eventB }, ports)
        ).toEqual({ outcome: 'REFUSED', reason: 'ORDER_REQUEST_REUSED' });
    });
});
