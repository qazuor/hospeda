import { destinations, eventLocations, events, users } from '@repo/db';
import {
    DestinationTypeEnum,
    EventCategoryEnum,
    EventDatePrecisionEnum,
    PermissionEnum
} from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { EventService } from '../../../src/services/event/event.service';
import { createActor } from '../../factories/actorFactory';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';

describe('EventService.adminList by destination (PostgreSQL)', () => {
    afterAll(closeServiceTestPool);

    it('returns only live events at live locations of the requested destination and counts them', async () => {
        await withServiceTestTransaction(async (tx) => {
            const prefix = `admin-events-${crypto.randomUUID()}`;
            const authorId = crypto.randomUUID();
            const destinationId = crypto.randomUUID();
            const otherDestinationId = crypto.randomUUID();
            const emptyDestinationId = crypto.randomUUID();
            await tx.insert(users).values({ id: authorId, email: `${prefix}@example.test` });
            await tx.insert(destinations).values(
                [destinationId, otherDestinationId, emptyDestinationId].map((id) => ({
                    id,
                    slug: `event-destination-${id}`,
                    path: `/event-destination-${id}`,
                    name: 'Event destination',
                    summary: 'Event destination summary',
                    description: 'Event destination description',
                    destinationType: DestinationTypeEnum.CITY,
                    level: 4,
                    location: { state: 'Entre Rios', country: 'Argentina' }
                }))
            );

            const locationId = crypto.randomUUID();
            const otherLocationId = crypto.randomUUID();
            const deletedLocationId = crypto.randomUUID();
            const deletedAt = new Date();
            await tx.insert(eventLocations).values([
                { id: locationId, slug: `${prefix}-main`, destinationId },
                {
                    id: otherLocationId,
                    slug: `${prefix}-other`,
                    destinationId: otherDestinationId
                },
                { id: deletedLocationId, slug: `${prefix}-deleted`, destinationId, deletedAt }
            ]);

            const eventId = crypto.randomUUID();
            const otherEventId = crypto.randomUUID();
            await tx.insert(events).values(
                [
                    { id: eventId, locationId, destinationId: otherDestinationId },
                    { id: otherEventId, locationId: otherLocationId, destinationId },
                    { id: crypto.randomUUID(), locationId: deletedLocationId, destinationId },
                    { id: crypto.randomUUID(), locationId, destinationId, deletedAt }
                ].map((event) => ({
                    slug: `event-${event.id}`,
                    name: 'Destination event',
                    summary: 'Destination event summary',
                    category: EventCategoryEnum.OTHER,
                    date: { start: new Date(), precision: EventDatePrecisionEnum.EXACT },
                    authorId,
                    ...event
                }))
            );

            const actor = createActor({
                id: authorId,
                permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.EVENT_VIEW_ALL]
            });
            const service = new EventService({});
            const ctx = { tx, hookState: {} };

            const selected = await service.adminList(actor, { destinationId }, ctx);
            expect(selected.error).toBeUndefined();
            expect(selected.data?.items.map(({ id }) => id)).toEqual([eventId]);
            expect(selected.data?.total).toBe(1);

            const other = await service.adminList(
                actor,
                { destinationId: otherDestinationId },
                ctx
            );
            expect(other.error).toBeUndefined();
            expect(other.data?.items.map(({ id }) => id)).toEqual([otherEventId]);
            expect(other.data?.total).toBe(1);

            const empty = await service.adminList(
                actor,
                { destinationId: emptyDestinationId },
                ctx
            );
            expect(empty.error).toBeUndefined();
            expect(empty.data).toEqual({ items: [], total: 0 });
        });
    });
});
