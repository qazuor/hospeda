/**
 * `ConversationService.getUnreadCount` against a real PostgreSQL database.
 *
 * The count must honour the per-side read stamps: your own messages are never
 * unread to you, and a message from the other side is unread only until you
 * read it. A mocked query builder cannot see the SQL predicate, so this runs
 * the real query.
 */
import { conversations, type DrizzleClient } from '@repo/db';
import { PermissionEnum } from '@repo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConversationService } from '../../../src/services/conversation/conversation.service';
import { createActor, createSuperAdminActor } from '../../factories/actorFactory';
import { createLoggerMock } from '../../utils/modelMockFactory';
import {
    closeServiceTestPool,
    getServiceTestDb,
    seedAccommodation,
    withServiceTestTransaction
} from './helpers';

const T0 = new Date('2026-03-01T10:00:00.000Z');
const T1 = new Date('2026-03-01T11:00:00.000Z');
const T2 = new Date('2026-03-01T12:00:00.000Z');

type Overrides = Partial<typeof conversations.$inferInsert>;

/** Inserts one conversation for the given accommodation and returns its id. */
const seedConversation = async ({
    tx,
    accommodationId,
    overrides = {}
}: {
    readonly tx: DrizzleClient;
    readonly accommodationId: string;
    readonly overrides?: Overrides;
}): Promise<string> => {
    const [row] = await tx
        .insert(conversations)
        .values({
            accommodationId,
            anonymousName: 'Guest',
            anonymousEmail: `guest-${crypto.randomUUID().slice(0, 8)}@example.com`,
            status: 'OPEN',
            lastActivityAt: T0,
            ...overrides
        })
        .returning({ id: conversations.id });
    if (!row) throw new Error('conversation insert returned no row');
    return row.id;
};

describe('ConversationService.getUnreadCount (real DB)', () => {
    let service: ConversationService;
    const actor = createSuperAdminActor();

    beforeAll(() => {
        getServiceTestDb();
        service = new ConversationService(
            { logger: createLoggerMock() },
            {
                authSecret: 'integration-test-secret-at-least-32-characters-long',
                siteUrl: ''
            }
        );
    });

    afterAll(async () => {
        await closeServiceTestPool();
    });

    const ownerCount = async (tx: DrizzleClient, accommodationId: string) => {
        const result = await service.getUnreadCount(
            actor,
            { actorId: actor.id, actorSide: 'OWNER', accommodationIds: [accommodationId] },
            { tx }
        );
        return result.data?.count;
    };

    const guestCount = async (tx: DrizzleClient, userId: string) => {
        const result = await service.getUnreadCount(
            actor,
            { actorId: userId, actorSide: 'GUEST' },
            { tx }
        );
        return result.data?.count;
    };

    describe('OWNER side', () => {
        it('counts a guest message the owner never read', async () => {
            await withServiceTestTransaction(async (tx) => {
                const { accommodationId } = await seedAccommodation(tx);
                await seedConversation({
                    tx,
                    accommodationId,
                    overrides: { lastGuestMessageAt: T1 }
                });

                expect(await ownerCount(tx, accommodationId)).toBe(1);
            });
        });

        it('does not count a conversation the owner read after the guest message', async () => {
            await withServiceTestTransaction(async (tx) => {
                const { accommodationId } = await seedAccommodation(tx);
                await seedConversation({
                    tx,
                    accommodationId,
                    overrides: { lastGuestMessageAt: T1, lastReadAtByOwner: T2 }
                });

                expect(await ownerCount(tx, accommodationId)).toBe(0);
            });
        });

        it('counts again when a new guest message arrives after the owner read', async () => {
            await withServiceTestTransaction(async (tx) => {
                const { accommodationId } = await seedAccommodation(tx);
                await seedConversation({
                    tx,
                    accommodationId,
                    overrides: { lastGuestMessageAt: T2, lastReadAtByOwner: T1 }
                });

                expect(await ownerCount(tx, accommodationId)).toBe(1);
            });
        });

        it("never counts the owner's own message", async () => {
            await withServiceTestTransaction(async (tx) => {
                const { accommodationId } = await seedAccommodation(tx);
                await seedConversation({
                    tx,
                    accommodationId,
                    overrides: { lastOwnerMessageAt: T1 }
                });

                expect(await ownerCount(tx, accommodationId)).toBe(0);
            });
        });

        it('excludes PENDING_VERIFICATION and soft-deleted conversations', async () => {
            await withServiceTestTransaction(async (tx) => {
                const { accommodationId } = await seedAccommodation(tx);
                await seedConversation({
                    tx,
                    accommodationId,
                    overrides: { lastGuestMessageAt: T1, status: 'PENDING_VERIFICATION' }
                });
                await seedConversation({
                    tx,
                    accommodationId,
                    overrides: { lastGuestMessageAt: T1, deletedAt: T2 }
                });

                expect(await ownerCount(tx, accommodationId)).toBe(0);
            });
        });
    });

    describe('GUEST side', () => {
        it('counts an owner message the guest never read', async () => {
            await withServiceTestTransaction(async (tx) => {
                const { accommodationId, userId } = await seedAccommodation(tx);
                await seedConversation({
                    tx,
                    accommodationId,
                    overrides: { userId, lastOwnerMessageAt: T1 }
                });

                expect(await guestCount(tx, userId)).toBe(1);
            });
        });

        it('does not count a conversation the guest read after the owner message', async () => {
            await withServiceTestTransaction(async (tx) => {
                const { accommodationId, userId } = await seedAccommodation(tx);
                await seedConversation({
                    tx,
                    accommodationId,
                    overrides: { userId, lastOwnerMessageAt: T1, lastReadAtByGuest: T2 }
                });

                expect(await guestCount(tx, userId)).toBe(0);
            });
        });

        it('counts again when a new owner message arrives after the guest read', async () => {
            await withServiceTestTransaction(async (tx) => {
                const { accommodationId, userId } = await seedAccommodation(tx);
                await seedConversation({
                    tx,
                    accommodationId,
                    overrides: { userId, lastOwnerMessageAt: T2, lastReadAtByGuest: T1 }
                });

                expect(await guestCount(tx, userId)).toBe(1);
            });
        });

        it("never counts the guest's own message", async () => {
            await withServiceTestTransaction(async (tx) => {
                const { accommodationId, userId } = await seedAccommodation(tx);
                await seedConversation({
                    tx,
                    accommodationId,
                    overrides: { userId, lastGuestMessageAt: T1 }
                });

                expect(await guestCount(tx, userId)).toBe(0);
            });
        });

        it('excludes soft-deleted conversations', async () => {
            await withServiceTestTransaction(async (tx) => {
                const { accommodationId, userId } = await seedAccommodation(tx);
                await seedConversation({
                    tx,
                    accommodationId,
                    overrides: { userId, lastOwnerMessageAt: T1, deletedAt: T2 }
                });

                expect(await guestCount(tx, userId)).toBe(0);
            });
        });
    });

    describe('all conversations (HOS-4518)', () => {
        it('counts unread conversations across every listing, with no ownership scope', async () => {
            await withServiceTestTransaction(async (tx) => {
                const first = await seedAccommodation(tx);
                const second = await seedAccommodation(tx);
                await seedConversation({
                    tx,
                    accommodationId: first.accommodationId,
                    overrides: { lastGuestMessageAt: T1 }
                });
                await seedConversation({
                    tx,
                    accommodationId: second.accommodationId,
                    overrides: { lastGuestMessageAt: T1 }
                });
                await seedConversation({
                    tx,
                    accommodationId: second.accommodationId,
                    overrides: { lastGuestMessageAt: T1, lastReadAtByOwner: T2 }
                });

                const result = await service.getUnreadCount(
                    actor,
                    { actorId: actor.id, actorSide: 'OWNER', allConversations: true },
                    { tx }
                );

                expect(result.data?.count).toBe(2);
            });
        });

        it('refuses the platform-wide count to an actor without CONVERSATION_VIEW_ALL', async () => {
            await withServiceTestTransaction(async (tx) => {
                const ownOnly = createActor({
                    permissions: [PermissionEnum.CONVERSATION_VIEW_OWN]
                });

                await expect(
                    service.getUnreadCount(
                        ownOnly,
                        { actorId: ownOnly.id, actorSide: 'OWNER', allConversations: true },
                        { tx }
                    )
                ).rejects.toMatchObject({ code: 'FORBIDDEN' });
            });
        });
    });
});
