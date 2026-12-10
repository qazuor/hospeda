/**
 * Tests for POST /api/v1/protected/conversations/initiate
 *
 * Uses app.request() with mock auth headers (x-mock-actor-*). The conversation
 * service is spied so the tests pin how the route maps request validation and
 * service outcomes to HTTP statuses without a real DB. Analytics capture is
 * covered by `initiate-analytics.test.ts`.
 */

import { ConversationService, MessageService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import {
    ACTOR_ID,
    actorHeaders,
    CONVERSATION_ID,
    JSON_HEADERS,
    makeMessage
} from '../conversation-route-fixtures.js';

describe('POST /api/v1/protected/conversations/initiate', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/conversations/initiate';
    const ACCOMMODATION = '22222222-2222-4222-8222-222222222222';

    const mockHeaders = actorHeaders({
        role: 'USER',
        permissions: ['conversation.view.own', 'conversation.reply.own'],
        json: true
    });

    const post = (headers: Record<string, string>, body: unknown) =>
        app.request(base, { method: 'POST', headers, body: JSON.stringify(body) });

    beforeAll(async () => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const initiate = vi.spyOn(ConversationService.prototype, 'initiateAuthenticated');

        const res = await post(JSON_HEADERS, {
            accommodationId: ACCOMMODATION,
            message: 'Hello, is this place available?'
        });

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
        expect(initiate).not.toHaveBeenCalled();
    });

    it('returns 201 with the new conversation id for a first contact', async () => {
        const initiate = vi
            .spyOn(ConversationService.prototype, 'initiateAuthenticated')
            .mockResolvedValue({ data: { conversationId: CONVERSATION_ID, isNew: true } } as never);
        vi.spyOn(MessageService.prototype, 'getMessages').mockResolvedValue({
            data: { messages: [makeMessage({ senderType: 'GUEST' })] }
        } as never);

        const res = await post(mockHeaders, { accommodationId: ACCOMMODATION, message: 'Hello!' });

        expect(res.status).toBe(201);
        const body = (await res.json()).data;
        expect(body.conversationId).toBe(CONVERSATION_ID);
        expect(body.isNew).toBe(true);
        expect(initiate).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            expect.objectContaining({ accommodationId: ACCOMMODATION, message: 'Hello!' })
        );
    });

    it('returns 400 VALIDATION_ERROR when request body is empty', async () => {
        const initiate = vi.spyOn(ConversationService.prototype, 'initiateAuthenticated');

        const res = await post(mockHeaders, {});

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(initiate).not.toHaveBeenCalled();
    });

    it('returns 400 VALIDATION_ERROR when accommodationId is not a UUID', async () => {
        const initiate = vi.spyOn(ConversationService.prototype, 'initiateAuthenticated');

        const res = await post(mockHeaders, { accommodationId: 'not-a-uuid', message: 'Hello!' });

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(initiate).not.toHaveBeenCalled();
    });

    it('returns 400 VALIDATION_ERROR when message is empty', async () => {
        const initiate = vi.spyOn(ConversationService.prototype, 'initiateAuthenticated');

        const res = await post(mockHeaders, { accommodationId: ACCOMMODATION, message: '' });

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(initiate).not.toHaveBeenCalled();
    });
});
