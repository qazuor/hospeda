/**
 * Tests for POST /api/v1/protected/conversations/:id/messages
 *
 * Verifies auth enforcement (401), body validation (400), the ownership check
 * (404, never 403) and the 201 / 422 response contract.
 */

import { ConversationModel } from '@repo/db';
import { ConversationService, MessageService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import {
    ACTOR_ID,
    actorHeaders,
    CONVERSATION_ID,
    JSON_HEADERS,
    makeConversation,
    makeMessage,
    serviceError
} from '../conversation-route-fixtures.js';

describe('POST /api/v1/protected/conversations/:id/messages', () => {
    let app: AppOpenAPI;
    const url = `/api/v1/protected/conversations/${CONVERSATION_ID}/messages`;
    const OTHER_USER_ID = '99999999-9999-4999-8999-999999999999';

    const mockHeaders = actorHeaders({
        role: 'USER',
        permissions: ['conversation.view.own', 'conversation.reply.own'],
        json: true
    });

    const post = (headers: Record<string, string>, body: unknown) =>
        app.request(url, { method: 'POST', headers, body: JSON.stringify(body) });

    let findById: ReturnType<typeof vi.spyOn>;

    const ownedThread = () =>
        vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue({
            data: { conversation: makeConversation(), messages: [], hasMore: false }
        } as never);

    beforeAll(async () => {
        app = initApp();
    });

    beforeEach(() => {
        findById = vi
            .spyOn(ConversationModel.prototype, 'findById')
            .mockResolvedValue(makeConversation() as never);
        vi.spyOn(ConversationModel.prototype, 'findMergedInto').mockResolvedValue(null);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const res = await post(JSON_HEADERS, { body: 'Hello again!' });

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    });

    it('creates a GUEST message and returns 201 for the conversation owner', async () => {
        const getThread = ownedThread();
        const createMessage = vi
            .spyOn(MessageService.prototype, 'createMessage')
            .mockResolvedValue({
                data: makeMessage({ senderType: 'GUEST', body: 'Hello again!' })
            } as never);

        const res = await post(mockHeaders, { body: 'Hello again!' });

        expect(res.status).toBe(201);
        expect((await res.json()).data.body).toBe('Hello again!');
        expect(createMessage).toHaveBeenCalledWith(expect.anything(), {
            conversationId: CONVERSATION_ID,
            senderType: 'GUEST',
            body: 'Hello again!',
            userId: ACTOR_ID
        });
        // Without `markAsRead: false`: replying counts as having read it.
        expect(getThread).toHaveBeenCalledExactlyOnceWith(
            expect.anything(),
            { conversationId: CONVERSATION_ID, actorSide: 'GUEST', limit: 1 },
            []
        );
    });

    describe('an inquiry that a merge of listings joined to another (HOS-55)', () => {
        const joinedInto = (userId: string) => {
            findById.mockResolvedValue(null as never);
            vi.mocked(ConversationModel.prototype.findMergedInto).mockResolvedValue(
                makeConversation({ id: '88888888-8888-4888-8888-888888888888', userId }) as never
            );
        };

        it('is still answered by its guest', async () => {
            joinedInto(ACTOR_ID);
            ownedThread();
            const createMessage = vi
                .spyOn(MessageService.prototype, 'createMessage')
                .mockResolvedValue({
                    data: makeMessage({ senderType: 'GUEST', body: 'Hello again!' })
                } as never);

            const res = await post(mockHeaders, { body: 'Hello again!' });

            expect(res.status).toBe(201);
            expect(createMessage).toHaveBeenCalledOnce();
        });

        it('is 404 for anybody else, without marking it read', async () => {
            joinedInto(OTHER_USER_ID);
            const getThread = ownedThread();
            const createMessage = vi.spyOn(MessageService.prototype, 'createMessage');

            const res = await post(mockHeaders, { body: 'Hello again!' });

            expect(res.status).toBe(404);
            expect(getThread).not.toHaveBeenCalled();
            expect(createMessage).not.toHaveBeenCalled();
        });
    });

    it('returns 422 VALIDATION_ERROR when the service rejects the message', async () => {
        ownedThread();
        vi.spyOn(MessageService.prototype, 'createMessage').mockResolvedValue(
            serviceError('VALIDATION_ERROR') as never
        );

        const res = await post(mockHeaders, { body: 'Hello again!' });

        expect(res.status).toBe(422);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    });

    it('returns 400 VALIDATION_ERROR when body field is missing', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread');

        const res = await post(mockHeaders, {});

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(getThread).not.toHaveBeenCalled();
    });

    it('returns 400 VALIDATION_ERROR when body field is empty string', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread');

        const res = await post(mockHeaders, { body: '' });

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(getThread).not.toHaveBeenCalled();
    });

    it('returns 404 CONVERSATION_NOT_FOUND reason for a non-existent conversation', async () => {
        findById.mockResolvedValue(null as never);
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread');
        const createMessage = vi.spyOn(MessageService.prototype, 'createMessage');

        const res = await post(mockHeaders, { body: 'Hello again, does this route exist?' });

        expect(res.status).toBe(404);
        const body = await res.json();
        expect(body.error.code).toBe('NOT_FOUND');
        expect(body.error.reason).toBe('CONVERSATION_NOT_FOUND');
        expect(getThread).not.toHaveBeenCalled();
        expect(createMessage).not.toHaveBeenCalled();
    });

    it('returns 404 without reading the database when the id is not a UUID', async () => {
        const res = await app.request('/api/v1/protected/conversations/not-a-uuid/messages', {
            method: 'POST',
            headers: mockHeaders,
            body: JSON.stringify({ body: 'Hello again!' })
        });

        expect(res.status).toBe(404);
        expect((await res.json()).error.reason).toBe('CONVERSATION_NOT_FOUND');
        expect(findById).not.toHaveBeenCalled();
    });

    it('returns 404 (not 403) for a conversation owned by somebody else, without marking it read', async () => {
        findById.mockResolvedValue(makeConversation({ userId: OTHER_USER_ID }) as never);
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread');
        const createMessage = vi.spyOn(MessageService.prototype, 'createMessage');

        const res = await post(mockHeaders, { body: 'Hello again!' });

        expect(res.status).toBe(404);
        expect((await res.json()).error.reason).toBe('CONVERSATION_NOT_FOUND');
        expect(getThread).not.toHaveBeenCalled();
        expect(createMessage).not.toHaveBeenCalled();
    });
});
