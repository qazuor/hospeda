/**
 * Integration tests for the WhatsApp assistant history retention model
 * (HOS-2185 M3, spec 6.3 R-8). They COMMIT real rows, so every user created
 * here is deleted in `afterEach` (conversations and messages cascade).
 */
import { eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { setDb } from '../../src/client.ts';
import { WhatsappAssistantHistoryModel } from '../../src/models/whatsapp/whatsapp-assistant-history.model.ts';
import { aiConversations } from '../../src/schemas/ai/ai_conversations.dbschema.ts';
import { aiMessages } from '../../src/schemas/ai/ai_messages.dbschema.ts';
import { users } from '../../src/schemas/user/user.dbschema.ts';
import { closeTestPool, getTestDb, testData } from './helpers.ts';

const history = new WhatsappAssistantHistoryModel();
const createdUserIds: string[] = [];

const FEATURE = 'whatsapp_assistant';
const CHANNEL = 'whatsapp';
const DAY_MS = 86_400_000;
const NOW = Date.now();
const CUTOFF = new Date(NOW - 30 * DAY_MS);
const OLD = new Date(NOW - 40 * DAY_MS);
const RECENT = new Date(NOW - 2 * DAY_MS);

beforeAll(() => {
    setDb(getTestDb());
});

afterEach(async () => {
    if (createdUserIds.length > 0) {
        await getTestDb().delete(users).where(inArray(users.id, createdUserIds));
        createdUserIds.length = 0;
    }
});

afterAll(async () => {
    await closeTestPool();
});

/** Creates a user with one conversation of `feature`, tracked for cleanup. */
async function seedConversation(input: { feature: string; createdAt: Date }) {
    const db = getTestDb();
    const user = testData.user();
    await db.insert(users).values(user);
    createdUserIds.push(user.id);
    const [conversation] = await db
        .insert(aiConversations)
        .values({ userId: user.id, feature: input.feature, createdAt: input.createdAt })
        .returning({ id: aiConversations.id });
    if (!conversation) throw new Error('conversation not created');
    return conversation.id;
}

/** Inserts a message and returns its id. */
async function seedMessage(input: {
    conversationId: string;
    createdAt: Date;
    channel?: string | null;
}) {
    const [row] = await getTestDb()
        .insert(aiMessages)
        .values({
            conversationId: input.conversationId,
            role: 'user',
            content: 'hola',
            channel: input.channel === undefined ? CHANNEL : input.channel,
            createdAt: input.createdAt
        })
        .returning({ id: aiMessages.id });
    if (!row) throw new Error('message not created');
    return row.id;
}

const messageExists = async (id: string): Promise<boolean> =>
    (await getTestDb().select({ id: aiMessages.id }).from(aiMessages).where(eq(aiMessages.id, id)))
        .length > 0;

const conversationExists = async (id: string): Promise<boolean> =>
    (
        await getTestDb()
            .select({ id: aiConversations.id })
            .from(aiConversations)
            .where(eq(aiConversations.id, id))
    ).length > 0;

describe('WhatsappAssistantHistoryModel.deleteMessagesOlderThan', () => {
    it('deletes only old whatsapp-channel messages of the assistant feature', async () => {
        // Arrange
        const conversation = await seedConversation({ feature: FEATURE, createdAt: OLD });
        const oldMessage = await seedMessage({ conversationId: conversation, createdAt: OLD });
        const recentMessage = await seedMessage({
            conversationId: conversation,
            createdAt: RECENT
        });
        const otherChannel = await seedMessage({
            conversationId: conversation,
            createdAt: OLD,
            channel: 'web'
        });
        const noChannel = await seedMessage({
            conversationId: conversation,
            createdAt: OLD,
            channel: null
        });
        const listingChat = await seedConversation({ feature: 'listing_chat', createdAt: OLD });
        const listingMessage = await seedMessage({ conversationId: listingChat, createdAt: OLD });

        // Act
        const deleted = await history.deleteMessagesOlderThan({
            cutoff: CUTOFF,
            feature: FEATURE,
            channel: CHANNEL
        });

        // Assert
        expect(deleted).toBeGreaterThanOrEqual(1);
        expect(await messageExists(oldMessage)).toBe(false);
        expect(await messageExists(recentMessage)).toBe(true);
        expect(await messageExists(otherChannel)).toBe(true);
        expect(await messageExists(noChannel)).toBe(true);
        expect(await messageExists(listingMessage)).toBe(true);
    });

    it('works through several batches and reports the total', async () => {
        // Arrange
        const conversation = await seedConversation({ feature: FEATURE, createdAt: OLD });
        const ids = [
            await seedMessage({ conversationId: conversation, createdAt: OLD }),
            await seedMessage({ conversationId: conversation, createdAt: OLD }),
            await seedMessage({ conversationId: conversation, createdAt: OLD })
        ];

        // Act
        const deleted = await history.deleteMessagesOlderThan({
            cutoff: CUTOFF,
            feature: FEATURE,
            channel: CHANNEL,
            batchSize: 2
        });

        // Assert
        expect(deleted).toBeGreaterThanOrEqual(3);
        for (const id of ids) expect(await messageExists(id)).toBe(false);
    });

    it('is idempotent', async () => {
        // Arrange
        const conversation = await seedConversation({ feature: FEATURE, createdAt: OLD });
        await seedMessage({ conversationId: conversation, createdAt: OLD });
        const input = { cutoff: CUTOFF, feature: FEATURE, channel: CHANNEL } as const;
        await history.deleteMessagesOlderThan(input);

        // Act
        const second = await history.deleteMessagesOlderThan(input);

        // Assert
        expect(second).toBe(0);
    });
});

describe('WhatsappAssistantHistoryModel.deleteEmptyConversations', () => {
    it('deletes old empty conversations of the feature and keeps the rest', async () => {
        // Arrange
        const emptyOld = await seedConversation({ feature: FEATURE, createdAt: OLD });
        const emptyRecent = await seedConversation({ feature: FEATURE, createdAt: RECENT });
        const withMessage = await seedConversation({ feature: FEATURE, createdAt: OLD });
        await seedMessage({ conversationId: withMessage, createdAt: RECENT });
        const otherFeature = await seedConversation({ feature: 'listing_chat', createdAt: OLD });

        // Act
        const deleted = await history.deleteEmptyConversations({
            cutoff: CUTOFF,
            feature: FEATURE
        });

        // Assert
        expect(deleted).toBeGreaterThanOrEqual(1);
        expect(await conversationExists(emptyOld)).toBe(false);
        expect(await conversationExists(emptyRecent)).toBe(true);
        expect(await conversationExists(withMessage)).toBe(true);
        expect(await conversationExists(otherFeature)).toBe(true);
    });

    it('empties then removes a conversation whose messages all expired', async () => {
        // Arrange
        const conversation = await seedConversation({ feature: FEATURE, createdAt: OLD });
        await seedMessage({ conversationId: conversation, createdAt: OLD });

        // Act
        await history.deleteMessagesOlderThan({
            cutoff: CUTOFF,
            feature: FEATURE,
            channel: CHANNEL
        });
        await history.deleteEmptyConversations({ cutoff: CUTOFF, feature: FEATURE });

        // Assert
        expect(await conversationExists(conversation)).toBe(false);
    });
});
