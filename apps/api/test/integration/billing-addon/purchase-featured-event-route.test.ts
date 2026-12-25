/**
 * HOS-2288: the purchase route with `eventId` (featured event add-on), against real Postgres.
 * The listing contract and the eligibility answer are injected (they have their own coverage);
 * the catalog, the venue and its events, the title and every refusal are the real ones.
 */
import { addonInstances, destinations, eq, getDb, users, venueEvents, venues } from '@repo/db';
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { injectAddonPurchaseListingForTests } from '../../../src/routes/billing-addon/purchase-ports';
import { injectAddonEligibilityForTests } from '../../../src/utils/addon-eligibility';
import { testDb } from '../../e2e/setup/test-database';
import {
    makePayingPrincipal,
    ownerHeaders,
    ownerInstances,
    purchaseApp,
    purchaseCatalog,
    retirePurchaseRoutes
} from './support/addon-purchase-route-fixtures';

const path = '/api/v1/protected/billing/addons/purchases';

beforeAll(async () => {
    process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
    await testDb.setup();
});
afterEach(retirePurchaseRoutes);
afterAll(async () => testDb.teardown());

async function seedVenue(): Promise<string> {
    const db = getDb();
    const uid = crypto.randomUUID().slice(0, 8);
    const [owner] = await db
        .insert(users)
        .values({
            email: `fe-owner-${uid}@example.test`,
            displayName: 'Venue owner',
            emailVerified: true,
            lifecycleState: 'ACTIVE'
        })
        .returning({ id: users.id });
    if (!owner) throw new Error('owner');
    const [destination] = await db
        .insert(destinations)
        .values({
            slug: `fe-dest-${uid}`,
            name: 'Venue Destination',
            destinationType: 'CITY',
            level: 4,
            path: `/fe/${uid}`,
            summary: 'Destination summary',
            description: 'Destination description',
            location: {
                state: 'Entre Rios',
                zipCode: '3200',
                country: 'Argentina',
                coordinates: { lat: '-32.48', long: '-58.23' }
            },
            media: {
                featuredImage: {
                    moderationState: 'APPROVED',
                    url: 'https://example.com/fe-destination.jpg'
                }
            },
            lifecycleState: 'ACTIVE'
        } as typeof destinations.$inferInsert)
        .returning({ id: destinations.id });
    if (!destination) throw new Error('destination');
    const [venue] = await db
        .insert(venues)
        .values({
            publicationStatus: PublicationStatusEnum.PUBLISHED,
            inactiveSince: new Date(),
            deadlinesVersion: 1,
            ownerId: owner.id,
            destinationId: destination.id,
            slug: `fe-venue-${uid}`,
            name: 'Featured event venue',
            summary: 'Venue summary of the fixture',
            description: 'Venue description of the fixture',
            type: 'RESTAURANT',
            businessLines: ['food']
        })
        .returning({ id: venues.id });
    if (!venue) throw new Error('venue');
    return venue.id;
}

async function seedEvent(venueId: string, date = '2026-10-20'): Promise<string> {
    const [event] = await getDb()
        .insert(venueEvents)
        .values({
            venueId,
            title: 'Noche de musica',
            recurrence: 'once',
            date,
            startTime: '21:00',
            displayOrder: 0
        })
        .returning({ id: venueEvents.id });
    if (!event) throw new Error('event');
    return event.id;
}

async function setup(input: { readonly withPrincipal?: boolean } = {}) {
    const fixture = await purchaseCatalog({
        scopeType: 'LISTING',
        compatibleVerticals: ['venue'],
        grants: { entitlements: ['featured_event'] }
    });
    const { app, fake } = purchaseApp();
    if (input.withPrincipal !== false)
        await makePayingPrincipal({
            ownerId: fixture.ownerId,
            payerEmail: fixture.payerEmail,
            fake,
            vertical: 'venue'
        });
    const venueId = await seedVenue();
    injectAddonPurchaseListingForTests({
        listing: async () => ({
            vertical: VerticalEnum.VENUE,
            ownerId: fixture.ownerId,
            acceptsFeature: true
        })
    });
    injectAddonEligibilityForTests({ addonEligibility: async () => ({ eligible: true }) });
    const post = (body: object) =>
        app.request(path, {
            method: 'POST',
            headers: ownerHeaders(fixture.ownerId),
            body: JSON.stringify(body)
        });
    return { app, fixture, venueId, post };
}

describe('HOS-2288 featured event purchase route', () => {
    it('creates a purchase that stores the event and reads it back (AC-1, HOS-2680)', async () => {
        const { app, fixture, venueId, post } = await setup();
        const eventId = await seedEvent(venueId);
        const request = fixture.request(venueId);

        const created = await post({ ...request, eventId });

        expect(created.status).toBe(201);
        const [instance] = await ownerInstances(fixture.ownerId);
        expect(instance).toMatchObject({ eventId, targetId: venueId });
        const read = await app.request(`${path}/${request.orderRequestId}`, {
            headers: ownerHeaders(fixture.ownerId)
        });
        expect(read.status).toBe(200);
        expect((await read.json()).data).toMatchObject({ eventId, targetId: venueId });
    });

    it('answers 404 ADDON_TARGET_NOT_FOUND for an event of another venue or a missing one (AC-6)', async () => {
        const { fixture, venueId, post } = await setup();
        const foreignEvent = await seedEvent(await seedVenue());

        for (const eventId of [foreignEvent, crypto.randomUUID()]) {
            const refused = await post({ ...fixture.request(venueId), eventId });
            expect(refused.status).toBe(404);
            expect(await refused.json()).toMatchObject({
                error: { code: 'ADDON_TARGET_NOT_FOUND' }
            });
        }
        expect(await ownerInstances(fixture.ownerId)).toEqual([]);
    });

    it('answers 400 when the event is missing for a featured event product', async () => {
        const { fixture, venueId, post } = await setup();

        const refused = await post(fixture.request(venueId));

        expect(refused.status).toBe(400);
        expect(await ownerInstances(fixture.ownerId)).toEqual([]);
    });

    it('answers 409 ADDON_EVENT_ALREADY_FEATURED for an event with a live feature (AC-7)', async () => {
        const { fixture, venueId, post } = await setup();
        const eventId = await seedEvent(venueId);
        const first = await post({ ...fixture.request(venueId), eventId });
        expect(first.status).toBe(201);
        const [instance] = await ownerInstances(fixture.ownerId);
        await getDb()
            .update(addonInstances)
            .set({ status: 'ACTIVE' })
            .where(eq(addonInstances.id, (instance as { id: string }).id));

        const refused = await post({ ...fixture.request(venueId), eventId });

        expect(refused.status).toBe(409);
        expect(await refused.json()).toMatchObject({
            error: { code: 'ADDON_EVENT_ALREADY_FEATURED' }
        });
    });

    it('answers 409 ADDON_NOT_ELIGIBLE when the plan already features the venue (AC-13)', async () => {
        const { fixture, venueId, post } = await setup();
        const eventId = await seedEvent(venueId);
        injectAddonEligibilityForTests({
            addonEligibility: async () => ({ eligible: false, reason: 'ALREADY_GRANTED' })
        });

        const refused = await post({ ...fixture.request(venueId), eventId });

        expect(refused.status).toBe(409);
        expect(await refused.json()).toMatchObject({ error: { code: 'ADDON_NOT_ELIGIBLE' } });
        expect(await ownerInstances(fixture.ownerId)).toEqual([]);
    });

    it('answers 409 ADDON_NO_VALID_TITLE for an owner with no paying title (AC-10)', async () => {
        const { fixture, venueId, post } = await setup({ withPrincipal: false });
        const eventId = await seedEvent(venueId);

        const refused = await post({ ...fixture.request(venueId), eventId });

        expect(refused.status).toBe(409);
        expect(await refused.json()).toMatchObject({ error: { code: 'ADDON_NO_VALID_TITLE' } });
        expect(await ownerInstances(fixture.ownerId)).toEqual([]);
    });
});
