import type {
    AccommodationModel,
    AccommodationUnitGroupModel,
    EntityInteractionModel,
    ExperienceModel,
    VenueEventModel,
    VenueModel
} from '@repo/db';
import { EntityInteractionKindEnum, EntityTypeEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    type CaptureInteractionInput,
    EntityInteractionService
} from '../../../src/services/entityInteraction/entityInteraction.service';

const VENUE_ID = '550e8400-e29b-41d4-a716-446655440000';
const EVENT_ID = '660e8400-e29b-41d4-a716-446655440000';
const OWNER_ID = '770e8400-e29b-41d4-a716-446655440000';

const publishedVenue = {
    id: VENUE_ID,
    ownerId: OWNER_ID,
    publicationStatus: 'PUBLISHED',
    deletedAt: null,
    // A venue that publishes every channel a venue can tap (HOS-2187: venue channels are
    // checked against what the venue offers, like the other verticals).
    contactInfo: { mobilePhone: '+5493442123456', website: 'https://example.com' },
    socialNetworks: { instagram: 'https://instagram.com/venue' },
    location: { street: 'Calle 1', number: '10', coordinates: { lat: '-32.48', long: '-58.23' } }
};

describe('EntityInteractionService.capture', () => {
    const insertInteraction = vi.fn();
    const insertEventImpressions = vi.fn();
    const findVenue = vi.fn();
    const findAccommodation = vi.fn();
    const findExperience = vi.fn();
    const findEvent = vi.fn();
    const findAllEvent = vi.fn();
    const findGroup = vi.fn();
    const insertUnitGroupView = vi.fn();
    const logger = { error: vi.fn(), info: vi.fn(), warn: vi.fn(), debug: vi.fn() };
    let service: EntityInteractionService;

    const input: CaptureInteractionInput = {
        entityType: EntityTypeEnum.VENUE,
        entityId: VENUE_ID,
        kind: EntityInteractionKindEnum.PHONE_CLICK,
        visitorHash: 'hash',
        actorUserId: null
    };

    beforeEach(() => {
        vi.clearAllMocks();
        insertInteraction.mockResolvedValue({ id: 'row' });
        insertEventImpressions.mockResolvedValue(2);
        findVenue.mockResolvedValue(publishedVenue);
        findEvent.mockResolvedValue({
            id: EVENT_ID,
            ticketUrl: 'https://tickets.example/e',
            isActive: true,
            recurrence: 'weekly',
            startTime: '20:00'
        });
        findAllEvent.mockResolvedValue({ items: [] });
        service = new EntityInteractionService({
            logger: logger as never,
            model: {
                insertInteraction,
                insertEventImpressions,
                insertUnitGroupView
            } as unknown as EntityInteractionModel,
            venueModel: { findOne: findVenue } as unknown as VenueModel,
            accommodationModel: { findOne: findAccommodation } as unknown as AccommodationModel,
            experienceModel: { findOne: findExperience } as unknown as ExperienceModel,
            eventModel: { findOne: findEvent, findAll: findAllEvent } as unknown as VenueEventModel,
            unitGroupModel: { findOne: findGroup } as unknown as AccommodationUnitGroupModel
        });
    });

    it('inserts a row for a published venue (AC-1)', async () => {
        const result = await service.capture(input);

        expect(result).toEqual({ recorded: true });
        expect(insertInteraction).toHaveBeenCalledWith({
            entityType: 'VENUE',
            entityId: VENUE_ID,
            kind: 'PHONE_CLICK',
            eventId: undefined,
            visitorHash: 'hash'
        });
    });

    it.each([
        ['no ticket URL', { id: EVENT_ID, ticketUrl: null }],
        ['an unsafe ticket URL', { id: EVENT_ID, ticketUrl: 'javascript:alert(1)' }],
        ['a relative ticket URL', { id: EVENT_ID, ticketUrl: '/entradas' }]
    ])('drops a ticket tap on an event with %s: the page renders no button (HOS-2187)', async (_n, event) => {
        findEvent.mockResolvedValue(event);

        const result = await service.capture({
            ...input,
            kind: EntityInteractionKindEnum.TICKET_CLICK,
            eventId: EVENT_ID
        });

        expect(result).toEqual({ recorded: false, reason: 'CHANNEL_NOT_OFFERED' });
        expect(insertInteraction).not.toHaveBeenCalled();
    });

    it.each([
        ['inactive', { isActive: false, recurrence: 'weekly' }],
        ['expired', { isActive: true, recurrence: 'once', date: '2020-01-01' }]
    ])('drops a ticket tap on an %s event even when its URL is safe', async (_name, event) => {
        findEvent.mockResolvedValue({
            id: EVENT_ID,
            startTime: '20:00',
            ticketUrl: 'https://tickets.example/e',
            ...event
        });

        const result = await service.capture({
            ...input,
            kind: EntityInteractionKindEnum.TICKET_CLICK,
            eventId: EVENT_ID
        });

        expect(result).toEqual({ recorded: false, reason: 'CHANNEL_NOT_OFFERED' });
        expect(insertInteraction).not.toHaveBeenCalled();
    });

    it('stores the event id of a ticket click when the event belongs to the venue (AC-4)', async () => {
        const result = await service.capture({
            ...input,
            kind: EntityInteractionKindEnum.TICKET_CLICK,
            eventId: EVENT_ID
        });

        expect(result).toEqual({ recorded: true });
        expect(findEvent).toHaveBeenCalledWith({ id: EVENT_ID, venueId: VENUE_ID });
        expect(insertInteraction).toHaveBeenCalledWith(
            expect.objectContaining({ eventId: EVENT_ID })
        );
    });

    it('drops an event of another venue without inserting (AC-4)', async () => {
        findEvent.mockResolvedValue(null);

        const result = await service.capture({
            ...input,
            kind: EntityInteractionKindEnum.TICKET_CLICK,
            eventId: EVENT_ID
        });

        expect(result).toEqual({ recorded: false, reason: 'EVENT_NOT_OF_LISTING' });
        expect(insertInteraction).not.toHaveBeenCalled();
    });

    it.each([
        ['does not exist', null, 'LISTING_NOT_FOUND'],
        ['is soft deleted', { ...publishedVenue, deletedAt: new Date() }, 'LISTING_NOT_FOUND'],
        ['is a draft', { ...publishedVenue, publicationStatus: 'DRAFT' }, 'LISTING_NOT_PUBLISHED']
    ])('drops the interaction when the venue %s (AC-7)', async (_n, venue, reason) => {
        findVenue.mockResolvedValue(venue);

        const result = await service.capture(input);

        expect(result).toEqual({ recorded: false, reason });
        expect(insertInteraction).not.toHaveBeenCalled();
    });

    it("drops the owner's own interaction (AC-8)", async () => {
        const result = await service.capture({ ...input, actorUserId: OWNER_ID });

        expect(result).toEqual({ recorded: false, reason: 'OWNER_INTERACTION' });
        expect(insertInteraction).not.toHaveBeenCalled();
    });

    it('counts a logged-in visitor who is not the owner', async () => {
        const result = await service.capture({ ...input, actorUserId: 'someone-else' });

        expect(result).toEqual({ recorded: true });
    });

    it('returns a typed DB_ERROR, logs without the visitor hash, and never throws (AC-9)', async () => {
        insertInteraction.mockRejectedValue(new Error('db down'));

        const result = await service.capture(input);

        expect(result).toEqual({ recorded: false, reason: 'DB_ERROR' });
        expect(logger.error).toHaveBeenCalledOnce();
        expect(JSON.stringify(logger.error.mock.calls)).not.toContain('hash"');
    });

    describe('EVENT_IMPRESSION batch (HOS-2265)', () => {
        const EVENT_2 = '770e8400-e29b-41d4-a716-446655440000';
        const EVENT_3 = '880e8400-e29b-41d4-a716-446655440000';

        it('records a batch of live events in one call', async () => {
            findAllEvent.mockResolvedValue({
                items: [
                    { id: EVENT_ID, isActive: true, recurrence: 'weekly', startTime: '20:00' },
                    { id: EVENT_2, isActive: true, recurrence: 'weekly', startTime: '21:00' }
                ]
            });

            const result = await service.capture({
                ...input,
                kind: EntityInteractionKindEnum.EVENT_IMPRESSION,
                eventIds: [EVENT_ID, EVENT_2]
            });

            expect(result).toEqual({ recorded: true });
            expect(insertEventImpressions).toHaveBeenCalledWith({
                entityType: 'VENUE',
                entityId: VENUE_ID,
                eventIds: [EVENT_ID, EVENT_2],
                visitorHash: 'hash'
            });
            expect(insertInteraction).not.toHaveBeenCalled();
        });

        it('keeps only the live events of the venue and drops foreign/non-live ids (partial batch)', async () => {
            findAllEvent.mockResolvedValue({
                items: [
                    { id: EVENT_ID, isActive: true, recurrence: 'weekly', startTime: '20:00' },
                    { id: EVENT_2, isActive: false, recurrence: 'weekly', startTime: '20:00' }
                ]
            });

            const result = await service.capture({
                ...input,
                kind: EntityInteractionKindEnum.EVENT_IMPRESSION,
                eventIds: [EVENT_ID, EVENT_2, EVENT_3]
            });

            expect(result).toEqual({ recorded: true });
            expect(insertEventImpressions).toHaveBeenCalledWith(
                expect.objectContaining({ eventIds: [EVENT_ID] })
            );
        });

        it('drops the whole batch when no id is a live event of the venue', async () => {
            findAllEvent.mockResolvedValue({ items: [] });

            const result = await service.capture({
                ...input,
                kind: EntityInteractionKindEnum.EVENT_IMPRESSION,
                eventIds: [EVENT_ID]
            });

            expect(result).toEqual({ recorded: false, reason: 'EVENT_NOT_OF_LISTING' });
            expect(insertEventImpressions).not.toHaveBeenCalled();
        });

        it("drops the owner's own batch impression", async () => {
            findAllEvent.mockResolvedValue({
                items: [{ id: EVENT_ID, isActive: true, recurrence: 'weekly', startTime: '20:00' }]
            });

            const result = await service.capture({
                ...input,
                kind: EntityInteractionKindEnum.EVENT_IMPRESSION,
                eventIds: [EVENT_ID],
                actorUserId: OWNER_ID
            });

            expect(result).toEqual({ recorded: false, reason: 'OWNER_INTERACTION' });
            expect(insertEventImpressions).not.toHaveBeenCalled();
        });

        it('records a single EVENT_IMPRESSION via eventId only when the event is live', async () => {
            findEvent.mockResolvedValue({
                id: EVENT_ID,
                isActive: false,
                recurrence: 'weekly',
                startTime: '20:00'
            });

            const result = await service.capture({
                ...input,
                kind: EntityInteractionKindEnum.EVENT_IMPRESSION,
                eventId: EVENT_ID
            });

            expect(result).toEqual({ recorded: false, reason: 'EVENT_NOT_OF_LISTING' });
            expect(insertInteraction).not.toHaveBeenCalled();
        });

        it('sends a single-eventId impression through the deduplicating path', async () => {
            findAllEvent.mockResolvedValue({
                items: [{ id: EVENT_ID, isActive: true, recurrence: 'weekly', startTime: '20:00' }]
            });
            const single = {
                ...input,
                kind: EntityInteractionKindEnum.EVENT_IMPRESSION,
                eventId: EVENT_ID
            } as const;

            const first = await service.capture(single);
            const second = await service.capture(single);

            expect(first).toEqual({ recorded: true });
            expect(second).toEqual({ recorded: true });
            expect(insertEventImpressions).toHaveBeenCalledTimes(2);
            expect(insertEventImpressions).toHaveBeenCalledWith({
                entityType: 'VENUE',
                entityId: VENUE_ID,
                eventIds: [EVENT_ID],
                visitorHash: 'hash'
            });
            expect(insertInteraction).not.toHaveBeenCalled();
        });
    });

    describe('unit groups (HOS-4128)', () => {
        const LISTING_ID = '880e8400-e29b-41d4-a716-446655440000';
        const GROUP_ID = '990e8400-e29b-41d4-a716-446655440000';
        // No phone and no website: opening the photos needs no contact channel.
        const listing = {
            id: LISTING_ID,
            ownerId: OWNER_ID,
            publicationStatus: 'PUBLISHED',
            deletedAt: null,
            contactInfo: null
        };
        const view: CaptureInteractionInput = {
            entityType: EntityTypeEnum.ACCOMMODATION,
            entityId: LISTING_ID,
            kind: EntityInteractionKindEnum.UNIT_GROUP_VIEW,
            unitGroupId: GROUP_ID,
            visitorHash: 'hash',
            actorUserId: null
        };

        beforeEach(() => {
            findAccommodation.mockResolvedValue(listing);
            findGroup.mockResolvedValue({ id: GROUP_ID, deletedAt: null });
            insertUnitGroupView.mockResolvedValue(1);
        });

        it('records the view of an anonymous visitor through the deduplicating insert', async () => {
            expect(await service.capture(view)).toEqual({ recorded: true });
            expect(findGroup).toHaveBeenCalledWith({ id: GROUP_ID, accommodationId: LISTING_ID });
            expect(insertUnitGroupView).toHaveBeenCalledExactlyOnceWith({
                accommodationId: LISTING_ID,
                unitGroupId: GROUP_ID,
                visitorHash: 'hash'
            });
            expect(insertInteraction).not.toHaveBeenCalled();
        });

        it.each([
            ['foreign or missing', null],
            ['deleted', { id: GROUP_ID, deletedAt: new Date() }]
        ])('drops the view of a %s group', async (_name, group) => {
            findGroup.mockResolvedValue(group);

            expect(await service.capture(view)).toEqual({
                recorded: false,
                reason: 'UNIT_GROUP_NOT_OF_LISTING'
            });
            expect(insertUnitGroupView).not.toHaveBeenCalled();
            expect(insertInteraction).not.toHaveBeenCalled();
        });

        it("drops the owner's own view", async () => {
            expect(await service.capture({ ...view, actorUserId: OWNER_ID })).toEqual({
                recorded: false,
                reason: 'OWNER_INTERACTION'
            });
            expect(insertUnitGroupView).not.toHaveBeenCalled();
        });

        it.each([
            ['its own', { id: GROUP_ID, deletedAt: null }, GROUP_ID],
            ['a foreign', null, undefined],
            ['a deleted', { id: GROUP_ID, deletedAt: new Date() }, undefined]
        ])('keeps the WhatsApp tap of %s group', async (_name, group, stored) => {
            findAccommodation.mockResolvedValue({
                ...listing,
                contactInfo: { whatsapp: '+5493442123456' }
            });
            findGroup.mockResolvedValue(group);

            const result = await service.capture({
                ...view,
                kind: EntityInteractionKindEnum.WHATSAPP_CLICK,
                actorUserId: 'viewer'
            });

            expect(result).toEqual({ recorded: true });
            expect(insertInteraction).toHaveBeenCalledOnce();
            expect(insertInteraction.mock.calls[0]?.[0].unitGroupId).toBe(stored);
        });
    });

    describe('accommodations and experiences (HOS-2187)', () => {
        const ACCOMMODATION_ID = '880e8400-e29b-41d4-a716-446655440000';
        const publishedAccommodation = {
            id: ACCOMMODATION_ID,
            ownerId: OWNER_ID,
            publicationStatus: 'PUBLISHED',
            deletedAt: null,
            contactInfo: { mobilePhone: '+5493442123456', website: 'https://example.com' }
        };
        const accommodationInput: CaptureInteractionInput = {
            ...input,
            entityType: EntityTypeEnum.ACCOMMODATION,
            entityId: ACCOMMODATION_ID
        };

        beforeEach(() => {
            findAccommodation.mockResolvedValue(publishedAccommodation);
            findExperience.mockResolvedValue({
                ...publishedAccommodation,
                contactInfo: { workPhone: '+5493442123456' }
            });
        });

        it('records a phone tap on a published accommodation and never reads the venue table', async () => {
            const result = await service.capture(accommodationInput);

            expect(result).toEqual({ recorded: true });
            expect(findAccommodation).toHaveBeenCalledWith({ id: ACCOMMODATION_ID });
            expect(findVenue).not.toHaveBeenCalled();
            expect(insertInteraction).toHaveBeenCalledWith(
                expect.objectContaining({ entityType: 'ACCOMMODATION', kind: 'PHONE_CLICK' })
            );
        });

        it('records a website tap on an experience that publishes a website', async () => {
            findExperience.mockResolvedValue({
                ...publishedAccommodation,
                contactInfo: { website: 'https://example.com' }
            });

            const result = await service.capture({
                ...accommodationInput,
                entityType: EntityTypeEnum.EXPERIENCE,
                kind: EntityInteractionKindEnum.WEBSITE_CLICK
            });

            expect(result).toEqual({ recorded: true });
            expect(findExperience).toHaveBeenCalledOnce();
        });

        it('records a signed-in WhatsApp tap on an experience that publishes a number (HOS-2973)', async () => {
            findExperience.mockResolvedValue({
                ...publishedAccommodation,
                contactInfo: { whatsapp: '+5493442123456' }
            });

            const result = await service.capture({
                ...accommodationInput,
                entityType: EntityTypeEnum.EXPERIENCE,
                kind: EntityInteractionKindEnum.WHATSAPP_CLICK,
                actorUserId: 'viewer'
            });

            expect(result).toEqual({ recorded: true });
            expect(insertInteraction).toHaveBeenCalledWith(
                expect.objectContaining({ entityType: 'EXPERIENCE', kind: 'WHATSAPP_CLICK' })
            );
        });

        it.each([
            ['phone', EntityInteractionKindEnum.PHONE_CLICK, { website: 'https://example.com' }],
            ['website', EntityInteractionKindEnum.WEBSITE_CLICK, { mobilePhone: '+5493442123456' }],
            [
                'whatsapp',
                EntityInteractionKindEnum.WHATSAPP_CLICK,
                { mobilePhone: '+5493442123456' }
            ]
        ])('drops a %s tap when the listing does not publish that channel', async (_n, kind, contactInfo) => {
            findAccommodation.mockResolvedValue({ ...publishedAccommodation, contactInfo });

            const result = await service.capture({
                ...accommodationInput,
                kind,
                actorUserId: 'viewer'
            });

            expect(result).toEqual({ recorded: false, reason: 'CHANNEL_NOT_OFFERED' });
            expect(insertInteraction).not.toHaveBeenCalled();
        });

        it('drops an anonymous WhatsApp tap on an accommodation (the link is signed-in only)', async () => {
            findAccommodation.mockResolvedValue({
                ...publishedAccommodation,
                contactInfo: { whatsapp: '+5493442123456' }
            });

            const result = await service.capture({
                ...accommodationInput,
                kind: EntityInteractionKindEnum.WHATSAPP_CLICK
            });

            expect(result).toEqual({ recorded: false, reason: 'SIGN_IN_REQUIRED' });
            expect(insertInteraction).not.toHaveBeenCalled();
        });

        it('counts a signed-in WhatsApp tap on an accommodation', async () => {
            findAccommodation.mockResolvedValue({
                ...publishedAccommodation,
                contactInfo: { whatsapp: '+5493442123456' }
            });

            const result = await service.capture({
                ...accommodationInput,
                kind: EntityInteractionKindEnum.WHATSAPP_CLICK,
                actorUserId: 'viewer'
            });

            expect(result).toEqual({ recorded: true });
        });

        it('drops an anonymous venue WhatsApp tap and keeps a signed-in one (HOS-2709)', async () => {
            findVenue.mockResolvedValue({
                ...publishedVenue,
                contactInfo: { whatsapp: '+5493442123456' }
            });
            const dropped = await service.capture({
                ...input,
                kind: EntityInteractionKindEnum.WHATSAPP_CLICK
            });
            expect(insertInteraction).not.toHaveBeenCalled();
            const signedIn = await service.capture({
                ...input,
                kind: EntityInteractionKindEnum.WHATSAPP_CLICK,
                actorUserId: 'viewer'
            });

            expect(dropped).toEqual({ recorded: false, reason: 'SIGN_IN_REQUIRED' });
            expect(signedIn).toEqual({ recorded: true });
            expect(insertInteraction).toHaveBeenCalledTimes(1);
        });

        it.each([
            [{}],
            [{ whatsapp: '12' }]
        ])('drops venue WhatsApp taps when there is no usable number (%j)', async (contactInfo) => {
            findVenue.mockResolvedValue({ ...publishedVenue, contactInfo });

            const result = await service.capture({
                ...input,
                kind: EntityInteractionKindEnum.WHATSAPP_CLICK,
                actorUserId: 'viewer'
            });

            expect(result).toEqual({ recorded: false, reason: 'CHANNEL_NOT_OFFERED' });
            expect(insertInteraction).not.toHaveBeenCalled();
        });

        it("drops the accommodation owner's own tap and a draft listing", async () => {
            const own = await service.capture({ ...accommodationInput, actorUserId: OWNER_ID });
            findAccommodation.mockResolvedValue({
                ...publishedAccommodation,
                publicationStatus: 'DRAFT'
            });
            const draft = await service.capture(accommodationInput);

            expect(own).toEqual({ recorded: false, reason: 'OWNER_INTERACTION' });
            expect(draft).toEqual({ recorded: false, reason: 'LISTING_NOT_PUBLISHED' });
        });

        it.each([
            [EntityInteractionKindEnum.PHONE_CLICK, { contactInfo: {} }],
            [EntityInteractionKindEnum.WEBSITE_CLICK, { contactInfo: {}, socialNetworks: {} }],
            [EntityInteractionKindEnum.INSTAGRAM_CLICK, { socialNetworks: {} }],
            [EntityInteractionKindEnum.MAP_CLICK, { location: null }],
            // The page renders the map link only with a street line AND a usable pin.
            [
                EntityInteractionKindEnum.MAP_CLICK,
                { location: { street: 'Calle 1', number: '10' } }
            ],
            [
                EntityInteractionKindEnum.MAP_CLICK,
                { location: { street: '', coordinates: { lat: '-32.48', long: '-58.23' } } }
            ],
            [
                EntityInteractionKindEnum.MAP_CLICK,
                { location: { street: 'Calle 1', coordinates: { lat: 'x', long: 'y' } } }
            ],
            [
                EntityInteractionKindEnum.MAP_CLICK,
                { location: { street: '   ', coordinates: { lat: '-32.48', long: '-58.23' } } }
            ],
            [
                EntityInteractionKindEnum.MAP_CLICK,
                { location: { street: 'Calle 1', coordinates: { lat: ' ', long: '-58.23' } } }
            ]
        ])('drops a venue %s tap when the venue does not publish that channel', async (kind, patch) => {
            findVenue.mockResolvedValue({ ...publishedVenue, ...patch });

            const result = await service.capture({ ...input, kind });

            expect(result).toEqual({ recorded: false, reason: 'CHANNEL_NOT_OFFERED' });
            expect(insertInteraction).not.toHaveBeenCalled();
        });

        it('counts a venue website tap when the website is only in its social networks', async () => {
            findVenue.mockResolvedValue({
                ...publishedVenue,
                contactInfo: {},
                socialNetworks: { website: 'https://venue.example' }
            });

            const result = await service.capture({
                ...input,
                kind: EntityInteractionKindEnum.WEBSITE_CLICK
            });

            expect(result).toEqual({ recorded: true });
        });

        it.each([
            EntityInteractionKindEnum.PHONE_CLICK,
            EntityInteractionKindEnum.WEBSITE_CLICK,
            EntityInteractionKindEnum.INSTAGRAM_CLICK,
            EntityInteractionKindEnum.MAP_CLICK
        ])('still counts a venue %s tap on a venue that publishes it', async (kind) => {
            const result = await service.capture({ ...input, kind });

            expect(result).toEqual({ recorded: true });
        });
    });
});
