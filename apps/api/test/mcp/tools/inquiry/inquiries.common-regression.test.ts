/**
 * HOS-4129 — an inquiry that names no units (every inquiry to a common listing)
 * is answered byte for byte as before the tools learned to read the units asked
 * about. The snapshots were written by the code of that moment: never update them
 * to make a change pass.
 *
 * @module test/mcp/tools/inquiry/inquiries.common-regression
 */

import { ConversationStatusEnum, MessageSenderTypeEnum, PermissionEnum } from '@repo/schemas';
import { type Actor, ConversationService } from '@repo/service-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../../src/mcp/tools/inquiry/inquiry-readers', () => ({
    readOwnerAccommodationIds: async () => ['a1111111-1111-4111-8111-111111111111'],
    readInquiryListContext: async () => ({
        accommodationNames: new Map([['a1111111-1111-4111-8111-111111111111', 'Cabañas del Río']]),
        guestNames: new Map(),
        lastMessages: new Map([['c1111111-1111-4111-8111-111111111111', '¿Tienen cochera?']]),
        unreadCounts: new Map([['c1111111-1111-4111-8111-111111111111', 2]])
    }),
    readInquiryThreadContext: async () => ({
        accommodationName: 'Cabañas del Río',
        guestName: null
    })
}));

import { getInquiryTool } from '../../../../src/mcp/tools/inquiry/get-inquiry';
import { listInquiriesTool } from '../../../../src/mcp/tools/inquiry/list-inquiries';
import { runTool } from '../../../../src/mcp/tools/run-tool';

const CONVERSATION_ID = 'c1111111-1111-4111-8111-111111111111';
const actor = {
    id: '1f2e3d4c-5b6a-4789-8abc-def012345678',
    roles: ['HOST'],
    permissions: [PermissionEnum.CONVERSATION_VIEW_OWN],
    emailVerified: true
} as unknown as Actor;
const context = { channel: 'mcp' } as const;

const conversation = {
    id: CONVERSATION_ID,
    accommodationId: 'a1111111-1111-4111-8111-111111111111',
    userId: null,
    anonymousName: 'Lucía',
    anonymousEmail: 'lucia@example.com',
    status: ConversationStatusEnum.PENDING_OWNER,
    lastActivityAt: new Date('2026-11-10T12:00:00Z'),
    createdAt: new Date('2026-11-09T08:00:00Z')
};

describe('inquiries without units', () => {
    afterEach(() => {
        vi.restoreAllMocks();
    });

    describe.each([
        ['no column', {}],
        ['a null column', { requestedUnits: null }]
    ])('a row with %s', (_name, overrides) => {
        const row = { ...conversation, ...overrides };

        beforeEach(() => {
            vi.spyOn(ConversationService.prototype, 'findOwnedConversation').mockResolvedValue({
                data: row
            } as never);
            vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue({
                data: {
                    conversation: row,
                    messages: [
                        {
                            id: 'm1',
                            senderType: MessageSenderTypeEnum.GUEST,
                            body: '¿Tienen cochera?',
                            createdAt: new Date('2026-11-09T08:00:00Z')
                        }
                    ],
                    hasMore: false
                }
            } as never);
            vi.spyOn(ConversationService.prototype, 'listForOwner').mockResolvedValue({
                data: { items: [row], total: 1, page: 1, pageSize: 20 }
            } as never);
        });

        it('get_inquiry answers as before', async () => {
            const outcome = await runTool({
                definition: getInquiryTool,
                actor,
                input: { id: CONVERSATION_ID },
                context
            });
            expect(outcome.ok).toBe(true);
            expect(JSON.stringify(outcome)).toMatchSnapshot();
        });

        it('list_inquiries answers as before', async () => {
            const outcome = await runTool({
                definition: listInquiriesTool,
                actor,
                input: {},
                context
            });
            expect(outcome.ok).toBe(true);
            expect(JSON.stringify(outcome)).toMatchSnapshot();
        });
    });
});
