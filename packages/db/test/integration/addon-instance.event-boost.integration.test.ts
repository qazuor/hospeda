/**
 * Integration tests for `addon_instance.event_id` and `findActiveEventBoosts` (HOS-2288),
 * against real Postgres: the FK `ON DELETE SET NULL`, the partial unique index
 * `uq_addon_instance_active_event`, the widened purchase identity, and the boost read.
 */
import { PublicationStatusEnum } from '@repo/schemas';
import { eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { AddonInstanceModel } from '../../src/models/addon-instance/addon-instance.model.ts';
import { destinations, users, venueEvents, venues } from '../../src/schemas/index.ts';
import {
    addons,
    addonVersionEntitlements,
    addonVersions
} from '../../src/schemas/vertical/addon-catalog.dbschema.ts';
import {
    addonInstances,
    addonProducts
} from '../../src/schemas/vertical/addon-product.dbschema.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const model = new AddonInstanceModel();
const NOW = new Date('2026-12-20T12:00:00.000Z');
const FUTURE = new Date('2026-12-25T12:00:00.000Z');
const PAST = new Date('2026-12-19T12:00:00.000Z');

async function seed(tx: DrizzleClient, input: { readonly key: string }) {
    const [owner] = await tx
        .insert(users)
        .values(testData.user({ role: 'HOST' }))
        .returning();
    if (!owner) throw new Error('owner');
    const [destination] = await tx
        .insert(destinations)
        .values(testData.destination({ ownerId: owner.id }))
        .returning();
    if (!destination) throw new Error('destination');
    const uid = crypto.randomUUID().slice(0, 8);
    const [venue] = await tx
        .insert(venues)
        .values({
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            inactiveSince: new Date(),
            deadlinesVersion: 1,
            ownerId: owner.id,
            destinationId: destination.id,
            slug: `hos2288-v-${uid}`,
            name: 'HOS-2288 venue',
            summary: 'summary of the fixture',
            type: 'RESTAURANT',
            businessLines: ['food'],
            description: 'description of the fixture'
        })
        .returning();
    if (!venue) throw new Error('venue');
    const events: string[] = [];
    for (const [index, title] of ['A', 'B'].entries()) {
        const [event] = await tx
            .insert(venueEvents)
            .values({
                venueId: venue.id,
                title,
                recurrence: 'once',
                date: '2026-12-24',
                startTime: '21:00',
                displayOrder: index
            })
            .returning();
        if (!event) throw new Error('event');
        events.push(event.id);
    }
    const [addon] = await tx
        .insert(addons)
        .values({ slug: `hos2288-${uid}`, name: 'fixture' })
        .returning();
    if (!addon) throw new Error('addon');
    const [version] = await tx
        .insert(addonVersions)
        .values({
            addonId: addon.id,
            validity: 'FIXED_DAYS',
            validityDays: 7,
            scopeType: 'LISTING'
        })
        .returning();
    if (!version) throw new Error('version');
    await tx
        .insert(addonVersionEntitlements)
        .values({ addonVersionId: version.id, key: input.key });
    const [product] = await tx
        .insert(addonProducts)
        .values({
            addonId: addon.id,
            versionId: version.id,
            price: 300000,
            currency: 'ARS',
            chargeKind: 'UNA_VEZ',
            compatibleVerticals: ['venue']
        })
        .returning();
    if (!product) throw new Error('product');
    return {
        ownerId: owner.id,
        venueId: venue.id,
        eventA: events[0] as string,
        eventB: events[1] as string,
        versionId: version.id,
        productId: product.id
    };
}

type Fixture = Awaited<ReturnType<typeof seed>>;

async function insertInstance(
    tx: DrizzleClient,
    f: Fixture,
    over: {
        readonly eventId: string | null;
        readonly status?: string;
        readonly endsAt?: Date;
    }
) {
    return tx
        .insert(addonInstances)
        .values({
            productId: f.productId,
            addonVersionId: f.versionId,
            ownerId: f.ownerId,
            targetId: f.venueId,
            eventId: over.eventId,
            status: over.status ?? 'PENDING_AUTHORIZATION',
            endsAt: over.endsAt,
            orderRequestId: crypto.randomUUID()
        })
        .returning();
}

describe('addon_instance.event_id (HOS-2288)', () => {
    it('sets event_id to NULL when the event is deleted, keeping the instance', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx, { key: 'featured_event' });
            const [row] = await insertInstance(tx, f, { eventId: f.eventA });
            if (!row) throw new Error('row');
            await tx.delete(venueEvents).where(eq(venueEvents.id, f.eventA));
            const [after] = await tx
                .select()
                .from(addonInstances)
                .where(eq(addonInstances.id, row.id));
            expect(after?.eventId).toBeNull();
        });
    });

    it('rejects a second live row for the same event', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx, { key: 'featured_event' });
            await insertInstance(tx, f, { eventId: f.eventA, status: 'ACTIVE' });
            await expect(
                insertInstance(tx, f, { eventId: f.eventA, status: 'ACTIVE' })
            ).rejects.toThrow();
        });
    });

    it('lets a finished row and a live row share the same event', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx, { key: 'featured_event' });
            await insertInstance(tx, f, { eventId: f.eventA, status: 'EXPIRED' });
            const rows = await insertInstance(tx, f, { eventId: f.eventA, status: 'ACTIVE' });
            expect(rows).toHaveLength(1);
        });
    });

    it('lets two PENDING rows with the same owner/product/target and different events coexist', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx, { key: 'featured_event' });
            await insertInstance(tx, f, { eventId: f.eventA });
            const rows = await insertInstance(tx, f, { eventId: f.eventB });
            expect(rows).toHaveLength(1);
        });
    });

    it('still collides two PENDING rows with no event (identity unchanged for other add-ons)', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx, { key: 'featured_event' });
            await insertInstance(tx, f, { eventId: null });
            await expect(insertInstance(tx, f, { eventId: null })).rejects.toThrow();
        });
    });
});

describe('AddonInstanceModel.findActiveEventBoosts (HOS-2288)', () => {
    it('returns only active, unexpired boosts of the asked events carrying featured_event', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx, { key: 'featured_event' });
            await insertInstance(tx, f, { eventId: f.eventA, status: 'ACTIVE', endsAt: FUTURE });
            const result = await model.findActiveEventBoosts({
                eventIds: [f.eventA, f.eventB],
                now: NOW,
                tx
            });
            expect(result).toEqual([f.eventA]);
        });
    });

    it('ignores an expired row (ends_at <= now) and a non-active status', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx, { key: 'featured_event' });
            await insertInstance(tx, f, { eventId: f.eventA, status: 'ACTIVE', endsAt: PAST });
            await insertInstance(tx, f, { eventId: f.eventB, status: 'CANCELLED', endsAt: FUTURE });
            const result = await model.findActiveEventBoosts({
                eventIds: [f.eventA, f.eventB],
                now: NOW,
                tx
            });
            expect(result).toEqual([]);
        });
    });

    it('ignores an add-on that does not carry the featured_event key', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx, { key: 'featured_listing' });
            await insertInstance(tx, f, { eventId: f.eventA, status: 'ACTIVE', endsAt: FUTURE });
            const result = await model.findActiveEventBoosts({
                eventIds: [f.eventA],
                now: NOW,
                tx
            });
            expect(result).toEqual([]);
        });
    });

    it('ignores an event that was not asked for', async () => {
        await withTestTransaction(async (tx) => {
            const f = await seed(tx, { key: 'featured_event' });
            await insertInstance(tx, f, { eventId: f.eventA, status: 'ACTIVE', endsAt: FUTURE });
            const result = await model.findActiveEventBoosts({
                eventIds: [f.eventB],
                now: NOW,
                tx
            });
            expect(result).toEqual([]);
        });
    });
});
