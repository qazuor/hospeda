import {
    type DrizzleClient,
    destinations,
    eventLocations,
    eventOrganizers,
    events,
    users
} from '@repo/db';
import { EventDatePrecisionEnum } from '@repo/schemas';

/** Seed the event FK chain without the unrelated globally-unique system tag. */
export async function seedNewsletterEvent(
    tx: DrizzleClient,
    overrides: { readonly destinationId?: string } = {}
): Promise<{
    readonly authorId: string;
    readonly destinationId: string;
    readonly locationId: string;
    readonly organizerId: string;
    readonly eventId: string;
}> {
    const authorId = crypto.randomUUID();
    const destinationId = overrides.destinationId ?? crypto.randomUUID();
    const locationId = crypto.randomUUID();
    const organizerId = crypto.randomUUID();
    const eventId = crypto.randomUUID();
    const uid = crypto.randomUUID().slice(0, 8);
    await tx.insert(users).values({
        id: authorId,
        email: `newsletter-event-${uid}@example.com`,
        displayName: 'Newsletter Event Author',
        emailVerified: true,
        lifecycleState: 'ACTIVE'
    });
    if (!overrides.destinationId) {
        await tx.insert(destinations).values({
            id: destinationId,
            slug: `newsletter-event-dest-${uid}`,
            name: 'Event Destination',
            destinationType: 'CITY',
            level: 4,
            path: `/newsletter/event-dest-${uid}`,
            summary: 'Event destination summary',
            description: 'Event destination description',
            location: {
                state: 'Entre Rios',
                country: 'Argentina',
                coordinates: { lat: '-32.48', long: '-58.23' }
            },
            lifecycleState: 'ACTIVE'
        });
    }
    await tx.insert(eventLocations).values({
        id: locationId,
        slug: `newsletter-event-loc-${uid}`,
        destinationId,
        placeName: 'Seed Event Venue',
        lifecycleState: 'ACTIVE'
    });
    await tx.insert(eventOrganizers).values({
        id: organizerId,
        slug: `newsletter-event-org-${uid}`,
        name: 'Seed Event Organizer',
        description: 'Seed organizer description',
        lifecycleState: 'ACTIVE'
    });
    await tx.insert(events).values({
        id: eventId,
        slug: `newsletter-event-${uid}`,
        name: 'Seed Event',
        summary: 'Seed event summary',
        description: 'Seed event description',
        category: 'OTHER',
        date: { start: new Date(), precision: EventDatePrecisionEnum.EXACT },
        authorId,
        locationId,
        organizerId,
        destinationId,
        lifecycleState: 'ACTIVE'
    });
    return { authorId, destinationId, locationId, organizerId, eventId };
}
