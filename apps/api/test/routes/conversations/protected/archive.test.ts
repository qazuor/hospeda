/**
 * Tests for PATCH /api/v1/protected/conversations/:id/archive
 *
 * Verifies auth enforcement (401), body validation (400), the ownership check
 * (404, never 403) and the GUEST-side archive hand-off.
 */

import { ConversationService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import {
    actorHeaders,
    CONVERSATION_ID,
    JSON_HEADERS,
    makeConversation,
    serviceError
} from '../conversation-route-fixtures.js';

describe('PATCH /api/v1/protected/conversations/:id/archive', () => {
    let app: AppOpenAPI;
    const url = `/api/v1/protected/conversations/${CONVERSATION_ID}/archive`;
    const OTHER_USER_ID = '99999999-9999-4999-8999-999999999999';

    const mockHeaders = actorHeaders({
        role: 'USER',
        permissions: ['conversation.view.own', 'conversation.reply.own'],
        json: true
    });

    const patch = (headers: Record<string, string>, body: unknown) =>
        app.request(url, { method: 'PATCH', headers, body: JSON.stringify(body) });

    /** Makes the ownership pre-check (`getThread`) find a conversation owned by the actor. */
    const ownedThread = () =>
        vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue({
            data: { conversation: makeConversation(), messages: [], hasMore: false }
        } as never);

    beforeAll(async () => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const res = await patch(JSON_HEADERS, { archived: true });

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    });

    it('archives the GUEST side and returns 200 for the conversation owner', async () => {
        const getThread = ownedThread();
        const archive = vi
            .spyOn(ConversationService.prototype, 'archive')
            .mockResolvedValue({ data: makeConversation({ archivedByGuest: true }) } as never);

        const res = await patch(mockHeaders, { archived: true });

        expect(res.status).toBe(200);
        expect((await res.json()).data.archivedByGuest).toBe(true);
        expect(archive).toHaveBeenCalledWith(expect.anything(), {
            conversationId: CONVERSATION_ID,
            side: 'GUEST',
            archived: true,
            guestUserId: makeConversation().userId
        });
        expect(getThread).toHaveBeenCalledExactlyOnceWith(
            expect.anything(),
            expect.objectContaining({ markAsRead: false }),
            []
        );
    });

    it('accepts archived=false (un-archive) and returns 200', async () => {
        ownedThread();
        const archive = vi
            .spyOn(ConversationService.prototype, 'archive')
            .mockResolvedValue({ data: makeConversation({ archivedByGuest: false }) } as never);

        const res = await patch(mockHeaders, { archived: false });

        expect(res.status).toBe(200);
        expect(archive).toHaveBeenCalledWith(expect.anything(), {
            conversationId: CONVERSATION_ID,
            side: 'GUEST',
            archived: false,
            guestUserId: makeConversation().userId
        });
    });

    it('returns 404 CONVERSATION_NOT_FOUND for a non-existent conversation', async () => {
        vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue(
            serviceError('NOT_FOUND') as never
        );
        const archive = vi.spyOn(ConversationService.prototype, 'archive');

        const res = await patch(mockHeaders, { archived: true });

        expect(res.status).toBe(404);
        const body = await res.json();
        expect(body.error.code).toBe('NOT_FOUND');
        expect(body.error.reason).toBe('CONVERSATION_NOT_FOUND');
        expect(archive).not.toHaveBeenCalled();
    });

    it('returns 404 (not 403) for a conversation owned by somebody else, without marking it read', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue({
            data: {
                conversation: makeConversation({ userId: OTHER_USER_ID }),
                messages: [],
                hasMore: false
            }
        } as never);
        const archive = vi.spyOn(ConversationService.prototype, 'archive');

        const res = await patch(mockHeaders, { archived: true });

        expect(res.status).toBe(404);
        expect((await res.json()).error.reason).toBe('CONVERSATION_NOT_FOUND');
        expect(getThread).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ conversationId: CONVERSATION_ID, markAsRead: false }),
            []
        );
        expect(archive).not.toHaveBeenCalled();
    });

    it('returns 400 VALIDATION_ERROR when archived field is missing', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread');

        const res = await patch(mockHeaders, {});

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(getThread).not.toHaveBeenCalled();
    });

    it('returns 400 VALIDATION_ERROR when archived is not a boolean', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread');

        const res = await patch(mockHeaders, { archived: 'yes' });

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(getThread).not.toHaveBeenCalled();
    });
});
