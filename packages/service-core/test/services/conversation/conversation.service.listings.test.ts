/**
 * @file conversation.service.listings.test.ts
 *
 * HOS-2186: owner-side ConversationService paths that resolve the listing per
 * vertical (accommodation, venue, experience) instead of a hand-written
 * accommodation scope.
 *
 * - getThread('allVerticals'): owner of the conversation's listing passes; a
 *   foreign, unverified or permission-less read answers NOT_FOUND.
 * - findOwnedListingConversation: 403 without REPLY_OWN before any lookup, null
 *   for an unverified inquiry, the row for an owned one.
 * - listForOwner(listingScope): the scope needs the matching VIEW permission.
 */

vi.mock('@repo/db', async (importOriginal) => {
    const original = await importOriginal<typeof import('@repo/db')>();
    return {
        ...original,
        getDb: vi.fn(),
        readConversationListing: vi.fn(),
        readOwnedListingConversation: vi.fn(),
        conversationOwnerScope: vi.fn(() => 'OWNER_SCOPE'),
        AccommodationModel: vi.fn().mockImplementation(() => ({})),
        ConversationModel: vi.fn().mockImplementation(() => ({})),
        MessageModel: vi.fn().mockImplementation(() => ({}))
    };
});

import type { SelectConversation } from '@repo/db';
import * as dbModule from '@repo/db';
import { PermissionEnum, RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { beforeEach, describe, expect, it, type Mock, vi } from 'vitest';
import type { AccessTokenService } from '../../../src/services/conversation/access-token.service.js';
import { ConversationService } from '../../../src/services/conversation/conversation.service.js';
import type { MessageService } from '../../../src/services/conversation/message.service.js';
import type { NotificationScheduleService } from '../../../src/services/conversation/notification-schedule.service.js';
import { createActor } from '../../factories/actorFactory.js';
import { expectSuccess } from '../../helpers/assertions.js';
import { createLoggerMock } from '../../utils/modelMockFactory.js';

const OWNER_ID = crypto.randomUUID();
const CONVERSATION_ID = crypto.randomUUID();
const VENUE_ID = crypto.randomUUID();

const ownerActor = (permissions: PermissionEnum[]) =>
    createActor({ id: OWNER_ID, roles: [RoleEnum.HOST], permissions });

const venueConversation = (overrides: Partial<SelectConversation> = {}) =>
    ({
        id: CONVERSATION_ID,
        accommodationId: null,
        venueId: VENUE_ID,
        experienceId: null,
        status: 'OPEN',
        deletedAt: null,
        ...overrides
    }) as SelectConversation;

describe('ConversationService — listing per vertical (HOS-2186)', () => {
    let service: ConversationService;
    let conversationModel: { findById: Mock; findMergedInto: Mock; listByAccommodationIds: Mock };
    let messageModel: { findByConversationId: Mock };

    beforeEach(() => {
        vi.clearAllMocks();
        conversationModel = {
            findById: vi.fn(),
            findMergedInto: vi.fn().mockResolvedValue(null),
            listByAccommodationIds: vi.fn().mockResolvedValue({ items: [], total: 0 })
        };
        messageModel = { findByConversationId: vi.fn().mockResolvedValue([]) };
        service = new ConversationService(
            { logger: createLoggerMock() },
            {
                authSecret: 'test-secret-must-be-at-least-32-chars-long!!',
                siteUrl: 'https://x.test'
            },
            conversationModel as never,
            messageModel as never,
            {} as never,
            {} as AccessTokenService,
            {} as NotificationScheduleService,
            {} as MessageService
        );
    });

    describe('getThread with the allVerticals owner scope', () => {
        const read = (actor = ownerActor([PermissionEnum.CONVERSATION_VIEW_OWN])) =>
            service.getThread(
                actor,
                { conversationId: CONVERSATION_ID, actorSide: 'OWNER', markAsRead: false },
                'allVerticals'
            );

        it('returns the thread to the owner of the venue', async () => {
            // Arrange
            conversationModel.findById.mockResolvedValue(venueConversation());
            vi.mocked(dbModule.readConversationListing).mockResolvedValue({
                ownerId: OWNER_ID
            } as never);

            // Act
            const result = await read();

            // Assert
            expectSuccess(result);
            expect(result.data?.conversation.id).toBe(CONVERSATION_ID);
            expect(messageModel.findByConversationId).toHaveBeenCalled();
        });

        it('reads the thread of a PURGED listing (read-only history, HOS-1492/1503 contract)', async () => {
            // Arrange
            conversationModel.findById.mockResolvedValue(venueConversation());
            vi.mocked(dbModule.readConversationListing).mockResolvedValue({
                ownerId: OWNER_ID,
                publicationStatus: 'PURGED'
            } as never);

            // Act
            const result = await read();

            // Assert
            expectSuccess(result);
            expect(result.data?.conversation.id).toBe(CONVERSATION_ID);
        });

        it.each([
            ['another owner holds the venue', { ownerId: crypto.randomUUID() }, {}],
            ['the listing is gone', null, {}],
            [
                'the inquiry is still unverified',
                { ownerId: OWNER_ID },
                { status: 'PENDING_VERIFICATION' }
            ],
            ['the conversation is soft-deleted', { ownerId: OWNER_ID }, { deletedAt: new Date() }]
        ] as const)('answers NOT_FOUND without reading messages when %s', async (_label, listing, overrides) => {
            // Arrange
            conversationModel.findById.mockResolvedValue(
                venueConversation(overrides as Partial<SelectConversation>)
            );
            vi.mocked(dbModule.readConversationListing).mockResolvedValue(listing as never);

            // Act
            const result = await read();

            // Assert
            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
            expect(messageModel.findByConversationId).not.toHaveBeenCalled();
        });

        it('answers NOT_FOUND to an actor without CONVERSATION_VIEW_OWN, even on its own listing', async () => {
            // Arrange
            conversationModel.findById.mockResolvedValue(venueConversation());
            vi.mocked(dbModule.readConversationListing).mockResolvedValue({
                ownerId: OWNER_ID
            } as never);

            // Act
            const result = await read(ownerActor([]));

            // Assert
            expect(result.error?.code).toBe(ServiceErrorCode.NOT_FOUND);
            expect(messageModel.findByConversationId).not.toHaveBeenCalled();
        });
    });

    describe('findOwnedListingConversation', () => {
        it('refuses with FORBIDDEN before any lookup when the actor lacks REPLY_OWN', async () => {
            // Act
            const result = await service.findOwnedListingConversation(
                ownerActor([PermissionEnum.CONVERSATION_VIEW_OWN]),
                { conversationId: CONVERSATION_ID }
            );

            // Assert
            expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
            expect(dbModule.readOwnedListingConversation).not.toHaveBeenCalled();
        });

        it('returns the owned venue conversation, scoped by the actor id', async () => {
            // Arrange
            const row = venueConversation();
            vi.mocked(dbModule.readOwnedListingConversation).mockResolvedValue(row);

            // Act
            const result = await service.findOwnedListingConversation(
                ownerActor([PermissionEnum.CONVERSATION_REPLY_OWN]),
                { conversationId: CONVERSATION_ID }
            );

            // Assert
            expectSuccess(result);
            expect(result.data).toEqual(row);
            expect(dbModule.readOwnedListingConversation).toHaveBeenCalledWith({
                conversationId: CONVERSATION_ID,
                ownerId: OWNER_ID,
                includeDeleted: true
            });
        });

        it('hides an unverified inquiry (null)', async () => {
            // Arrange
            vi.mocked(dbModule.readOwnedListingConversation).mockResolvedValue(
                venueConversation({ status: 'PENDING_VERIFICATION' })
            );

            // Act
            const result = await service.findOwnedListingConversation(
                ownerActor([PermissionEnum.CONVERSATION_REPLY_OWN]),
                { conversationId: CONVERSATION_ID }
            );

            // Assert
            expectSuccess(result);
            expect(result.data).toBeNull();
        });
    });

    describe('owner unread badge (HOS-3109)', () => {
        it('scopes the all-verticals count to non-purged listings and excludes deleted ones', async () => {
            // Arrange
            const where = vi.fn().mockResolvedValue([]);
            vi.mocked(dbModule.getDb).mockReturnValue({
                select: () => ({ from: () => ({ where }) })
            } as never);

            // Act
            const result = await service.getUnreadCount(
                ownerActor([PermissionEnum.CONVERSATION_VIEW_OWN]),
                { actorId: OWNER_ID, actorSide: 'OWNER', allVerticals: true }
            );

            // Assert
            expectSuccess(result);
            expect(dbModule.conversationOwnerScope).toHaveBeenCalledWith({
                db: expect.anything(),
                ownerId: OWNER_ID,
                excludePurged: true
            });
        });
    });

    describe('listForOwner with a listing scope', () => {
        it('scopes an owner to the SQL owner scope of every vertical', async () => {
            // Act
            const result = await service.listForOwner(
                ownerActor([PermissionEnum.CONVERSATION_VIEW_OWN]),
                { userId: OWNER_ID, accommodationIds: [], listingScope: 'own' }
            );

            // Assert
            expectSuccess(result);
            expect(dbModule.conversationOwnerScope).toHaveBeenCalledWith({
                ownerId: OWNER_ID,
                includeDeleted: true,
                db: undefined
            });
            expect(
                vi.mocked(dbModule.conversationOwnerScope).mock.calls[0]?.[0]
            ).not.toHaveProperty('excludePurged');
            expect(conversationModel.listByAccommodationIds).toHaveBeenCalledWith(
                'OWNER_SCOPE',
                expect.anything()
            );
        });

        it.each([
            ['own', [] as PermissionEnum[]],
            ['all', [PermissionEnum.CONVERSATION_VIEW_OWN]]
        ] as const)('refuses the %s scope without its VIEW permission', async (scope, permissions) => {
            // Act
            const result = await service.listForOwner(ownerActor([...permissions]), {
                userId: OWNER_ID,
                accommodationIds: [],
                listingScope: scope
            });

            // Assert
            expect(result.error?.code).toBe(ServiceErrorCode.FORBIDDEN);
            expect(conversationModel.listByAccommodationIds).not.toHaveBeenCalled();
        });
    });
});
