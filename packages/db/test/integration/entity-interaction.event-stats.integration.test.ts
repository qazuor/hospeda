/**
 * Integration tests for the per-event statistics of `entity_interactions`
 * (HOS-2265), against real Postgres.
 *
 * What a mocked model cannot see, asserted here:
 * - `insertEventImpressions` is ONE statement that expands a list of ids into
 *   one row per live event, deduplicated per (visitor, event, local day);
 * - foreign ids never survive the venue filter, and two venues never leak into
 *   each other's aggregates;
 * - `getEventStatsForVenue` returns `total`/`unique` per event and per kind,
 *   with the 30-minute bucket rule for `TICKET_CLICK` and the one-row-per-day
 *   rule for `EVENT_IMPRESSION`;
 * - deleting an event keeps the impression row with `event_id` NULL (ON DELETE
 *   SET NULL) and the venue's read keeps working.
 */
import { PublicationStatusEnum } from '@repo/schemas';
import { and, eq } from 'drizzle-orm';
import { afterAll, describe, expect, it } from 'vitest';
import { EntityInteractionModel } from '../../src/models/entity-interaction/entity-interaction.model.ts';
import { entityInteractions } from '../../src/schemas/entity-interaction/entity_interaction.dbschema.ts';
import { destinations, users, venueEvents, venues } from '../../src/schemas/index.ts';
import type { DrizzleClient } from '../../src/types.ts';
import { closeTestPool, testData, withTestTransaction } from './helpers.ts';

afterAll(async () => closeTestPool());

const model = new EntityInteractionModel();

/** Inserts an owner, a destination, a venue and `eventCount` events; returns ids. */
async function seedVenueWithEvents(
    tx: DrizzleClient,
    input: { readonly eventCount: number }
): Promise<{ readonly venueId: string; readonly eventIds: readonly string[] }> {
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
            slug: `hos2265-v-${uid}`,
            name: 'HOS-2265 venue',
            summary: 'summary of the fixture',
            type: 'RESTAURANT',
            businessLines: ['food'],
            description: 'description of the fixture'
        })
        .returning();
    if (!venue) throw new Error('venue');
    const eventIds: string[] = [];
    for (let i = 0; i < input.eventCount; i += 1) {
        const [event] = await tx
            .insert(venueEvents)
            .values({
                venueId: venue.id,
                title: `Evento ${i}`,
                recurrence: 'once',
                date: '2026-08-15',
                startTime: '21:00',
                displayOrder: i
            })
            .returning();
        if (!event) throw new Error('event');
        eventIds.push(event.id);
    }
    return { venueId: venue.id, eventIds };
}

describe('EntityInteractionModel event stats (HOS-2265)', () => {
    it('expands a list of ids into one deduplicated impression per visitor-event-day', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, eventIds } = await seedVenueWithEvents(tx, { eventCount: 2 });

            const first = await model.insertEventImpressions(
                { entityType: 'VENUE', entityId: venueId, eventIds, visitorHash: 'va' },
                tx
            );
            // Same visitor, same event, same local day: the second pass inserts nothing.
            const second = await model.insertEventImpressions(
                { entityType: 'VENUE', entityId: venueId, eventIds, visitorHash: 'va' },
                tx
            );
            // A different visitor on one of the two events inserts exactly one row.
            const third = await model.insertEventImpressions(
                {
                    entityType: 'VENUE',
                    entityId: venueId,
                    eventIds: [eventIds[0]],
                    visitorHash: 'vb'
                },
                tx
            );

            expect(first).toBe(2);
            expect(second).toBe(0);
            expect(third).toBe(1);
        });
    });

    it('returns per-event totals and uniques for both kinds', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, eventIds } = await seedVenueWithEvents(tx, { eventCount: 2 });

            await model.insertEventImpressions(
                { entityType: 'VENUE', entityId: venueId, eventIds, visitorHash: 'va' },
                tx
            );
            await model.insertEventImpressions(
                {
                    entityType: 'VENUE',
                    entityId: venueId,
                    eventIds: [eventIds[0]],
                    visitorHash: 'vb'
                },
                tx
            );
            // Two taps by the same visitor in one 30-minute bucket count once.
            await model.insertInteraction(
                {
                    entityType: 'VENUE',
                    entityId: venueId,
                    kind: 'TICKET_CLICK',
                    eventId: eventIds[0],
                    visitorHash: 'va'
                },
                tx
            );
            await model.insertInteraction(
                {
                    entityType: 'VENUE',
                    entityId: venueId,
                    kind: 'TICKET_CLICK',
                    eventId: eventIds[0],
                    visitorHash: 'va'
                },
                tx
            );

            const rows = await model.getEventStatsForVenue(
                { entityType: 'VENUE', entityId: venueId, eventIds, windowDays: 90 },
                tx
            );

            const impressionsFor = (eventId: string) =>
                rows.find((row) => row.eventId === eventId && row.kind === 'EVENT_IMPRESSION');
            const clicksFor = (eventId: string) =>
                rows.find((row) => row.eventId === eventId && row.kind === 'TICKET_CLICK');

            expect(impressionsFor(eventIds[0])).toEqual({
                eventId: eventIds[0],
                kind: 'EVENT_IMPRESSION',
                unique: 2,
                total: 2
            });
            expect(impressionsFor(eventIds[1])).toEqual({
                eventId: eventIds[1],
                kind: 'EVENT_IMPRESSION',
                unique: 1,
                total: 1
            });
            expect(clicksFor(eventIds[0])).toEqual({
                eventId: eventIds[0],
                kind: 'TICKET_CLICK',
                unique: 1,
                total: 1
            });
            expect(clicksFor(eventIds[1])).toBeUndefined();
        });
    });

    it('never leaks another venue into the aggregates (venue and event-id filter)', async () => {
        await withTestTransaction(async (tx) => {
            const a = await seedVenueWithEvents(tx, { eventCount: 1 });
            const b = await seedVenueWithEvents(tx, { eventCount: 1 });

            // A batch carrying a foreign id inserts only the venue's own event.
            const written = await model.insertEventImpressions(
                {
                    entityType: 'VENUE',
                    entityId: a.venueId,
                    eventIds: [a.eventIds[0], b.eventIds[0]],
                    visitorHash: 'va'
                },
                tx
            );
            expect(written).toBe(1);

            const bRows = await model.getEventStatsForVenue(
                { entityType: 'VENUE', entityId: b.venueId, eventIds: b.eventIds, windowDays: 90 },
                tx
            );
            expect(bRows).toEqual([]);

            // Reading venue A while passing venue B's event id returns nothing.
            const crossRows = await model.getEventStatsForVenue(
                { entityType: 'VENUE', entityId: a.venueId, eventIds: b.eventIds, windowDays: 90 },
                tx
            );
            expect(crossRows).toEqual([]);
        });
    });

    it('keeps the impression row with event_id NULL when the event is deleted (OQ-3)', async () => {
        await withTestTransaction(async (tx) => {
            const { venueId, eventIds } = await seedVenueWithEvents(tx, { eventCount: 1 });

            await model.insertEventImpressions(
                { entityType: 'VENUE', entityId: venueId, eventIds, visitorHash: 'va' },
                tx
            );
            await tx.delete(venueEvents).where(eq(venueEvents.id, eventIds[0]));

            const [after] = await tx
                .select()
                .from(entityInteractions)
                .where(
                    and(
                        eq(entityInteractions.entityId, venueId),
                        eq(entityInteractions.kind, 'EVENT_IMPRESSION')
                    )
                );
            expect(after?.eventId).toBeNull();

            // The venue's read over its now-empty event set returns nothing, not an error.
            const rows = await model.getEventStatsForVenue(
                { entityType: 'VENUE', entityId: venueId, eventIds: [], windowDays: 90 },
                tx
            );
            expect(rows).toEqual([]);
        });
    });
});
