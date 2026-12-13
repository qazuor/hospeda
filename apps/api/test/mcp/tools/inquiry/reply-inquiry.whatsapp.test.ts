/**
 * HOS-2185 T-032 (OQ-5) — `reply_inquiry` from the WhatsApp channel.
 *
 * The WhatsApp channel calls the tool with the reserved client id
 * `channel:whatsapp`. The token binds `{ userId, clientId, conversationId,
 * text }`, so a WhatsApp token works only from WhatsApp, an MCP token only
 * from its own OAuth client, and MCP still refuses without a client id.
 * Same scaffolding as `reply-inquiry.test.ts`: services spied on their
 * prototypes, the token store real against an in-memory Redis fake.
 *
 * @module test/mcp/tools/inquiry/reply-inquiry.whatsapp
 */

import { ConversationStatusEnum, PermissionEnum } from '@repo/schemas';
import { type Actor, ConversationService, MessageService } from '@repo/service-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { threadContext, redisHolder } = vi.hoisted(() => ({
    threadContext: vi.fn(),
    redisHolder: { redis: undefined as unknown }
}));

vi.mock('../../../../src/mcp/tools/inquiry/inquiry-readers', () => ({
    readOwnerAccommodationIds: vi.fn(),
    readInquiryListContext: vi.fn(),
    readInquiryThreadContext: threadContext
}));
vi.mock('../../../../src/utils/redis', () => ({
    getRedisClient: vi.fn(async () => redisHolder.redis)
}));

import { replyInquiryTool } from '../../../../src/mcp/tools/inquiry/reply-inquiry';
import { runTool } from '../../../../src/mcp/tools/run-tool';
import type { ToolContext } from '../../../../src/mcp/tools/tool-definition';
import { buildWhatsAppToolContext } from '../../../../src/whatsapp/agent/channel-context';

const OWNER_ID = '1f2e3d4c-5b6a-4789-8abc-def012345678';
const OWN_ACC = 'a1111111-1111-4111-8111-111111111111';
const CONV_OWN = 'c1111111-1111-4111-8111-111111111111';
const MCP_CONTEXT: ToolContext = {
    channel: 'mcp',
    clientId: 'https://claude.ai/oauth/mcp-client-metadata'
};
const WHATSAPP_CONTEXT = buildWhatsAppToolContext({ locale: 'es' });
const TEXT = 'Hola Lucía, sí tenemos lugar.';

const owner = {
    id: OWNER_ID,
    roles: ['HOST'],
    permissions: [PermissionEnum.CONVERSATION_REPLY_OWN],
    emailVerified: true
} as unknown as Actor;

type OwnedResult = Awaited<ReturnType<ConversationService['findOwnedConversation']>>;
type CreatedResult = Awaited<ReturnType<MessageService['createMessage']>>;

/** In-memory Redis fake: SET with TTL and atomic GETDEL. */
function makeFakeRedis() {
    const data = new Map<string, string>();
    return {
        set: vi.fn(async (key: string, value: string) => {
            data.set(key, value);
            return 'OK';
        }),
        getdel: vi.fn(async (key: string) => {
            const value = data.get(key) ?? null;
            data.delete(key);
            return value;
        })
    };
}

describe('reply_inquiry from the whatsapp channel (OQ-5)', () => {
    let createMessage: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        redisHolder.redis = makeFakeRedis();
        threadContext.mockResolvedValue({ accommodationName: 'Cabañas del Río', guestName: null });
        vi.spyOn(ConversationService.prototype, 'findOwnedConversation').mockResolvedValue({
            data: {
                id: CONV_OWN,
                accommodationId: OWN_ACC,
                userId: null,
                anonymousName: 'Lucía',
                status: ConversationStatusEnum.PENDING_OWNER
            }
        } as unknown as OwnedResult);
        vi.spyOn(MessageService.prototype, 'assertMessageBodyAllowed').mockResolvedValue(undefined);
        vi.spyOn(ConversationService.prototype, 'markReadByOwner').mockResolvedValue({
            data: { conversationId: CONV_OWN }
        });
        createMessage = vi.spyOn(MessageService.prototype, 'createMessage').mockImplementation(
            async (_actor, input) =>
                ({
                    data: {
                        id: 'msg-1',
                        conversationId: input.conversationId,
                        body: input.body,
                        createdAt: new Date('2026-12-05T12:00:00Z')
                    }
                }) as unknown as CreatedResult
        );
    });

    afterEach(() => {
        vi.restoreAllMocks();
        threadContext.mockReset();
    });

    const run = (input: Record<string, unknown>, context: ToolContext) =>
        runTool({ definition: replyInquiryTool, actor: owner, input, context });

    async function previewToken(context: ToolContext, text = TEXT): Promise<string> {
        const outcome = await run({ inquiryId: CONV_OWN, text }, context);
        if (!outcome.ok) {
            throw new Error(`expected a preview, got ${outcome.failure.message}`);
        }
        return (outcome.data as { confirmationToken: string }).confirmationToken;
    }

    it('previews on whatsapp and sends the exact text with that token', async () => {
        // Arrange
        const token = await previewToken(WHATSAPP_CONTEXT);

        // Act
        const outcome = await run(
            { inquiryId: CONV_OWN, text: TEXT, confirmationToken: token },
            WHATSAPP_CONTEXT
        );

        // Assert
        expect(outcome.ok).toBe(true);
        expect(createMessage).toHaveBeenCalledTimes(1);
        expect(createMessage.mock.calls[0]?.[1]).toMatchObject({ body: TEXT });
    });

    it('rejects a whatsapp token presented from an MCP client', async () => {
        // Arrange
        const token = await previewToken(WHATSAPP_CONTEXT);

        // Act
        const outcome = await run(
            { inquiryId: CONV_OWN, text: TEXT, confirmationToken: token },
            MCP_CONTEXT
        );

        // Assert
        expect(outcome.ok).toBe(false);
        expect(createMessage).not.toHaveBeenCalled();
    });

    it('rejects an MCP token presented from whatsapp', async () => {
        // Arrange
        const token = await previewToken(MCP_CONTEXT);

        // Act
        const outcome = await run(
            { inquiryId: CONV_OWN, text: TEXT, confirmationToken: token },
            WHATSAPP_CONTEXT
        );

        // Assert
        expect(outcome.ok).toBe(false);
        expect(createMessage).not.toHaveBeenCalled();
    });

    it('rejects step 2 when the text changed after the preview', async () => {
        // Arrange
        const token = await previewToken(WHATSAPP_CONTEXT);

        // Act
        const outcome = await run(
            { inquiryId: CONV_OWN, text: `${TEXT} (editado)`, confirmationToken: token },
            WHATSAPP_CONTEXT
        );

        // Assert
        expect(outcome.ok).toBe(false);
        expect(createMessage).not.toHaveBeenCalled();
    });

    it('still refuses an MCP call without a client id (regression)', async () => {
        // Act
        const outcome = await run({ inquiryId: CONV_OWN, text: TEXT }, { channel: 'mcp' });

        // Assert
        expect(outcome.ok).toBe(false);
        expect(createMessage).not.toHaveBeenCalled();
    });
});
