/**
 * Tests for POST /api/v1/protected/conversations/owner/:id/messages
 *
 * Verifies auth enforcement (401), permission checks (403), body validation
 * (400), the ownership check (404, never 403) and the 201 / 422 contract.
 */

import { ConversationService, MessageService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../../src/app.js';
import type { AppOpenAPI } from '../../../../../src/types.js';
import {
    ACTOR_ID,
    actorHeaders,
    CONVERSATION_ID,
    JSON_HEADERS,
    makeConversation,
    makeMessage,
    serviceError
} from '../../conversation-route-fixtures.js';

describe('POST /api/v1/protected/conversations/owner/:id/messages', () => {
    let app: AppOpenAPI;
    const url = `/api/v1/protected/conversations/owner/${CONVERSATION_ID}/messages`;

    const ownerHeaders = actorHeaders({
        role: 'HOST',
        permissions: ['conversation.view.own', 'conversation.reply.own'],
        json: true
    });

    const insufficientHeaders = actorHeaders({
        role: 'HOST',
        permissions: ['conversation.view.own'],
        json: true
    });

    const post = (headers: Record<string, string>, body: unknown) =>
        app.request(url, { method: 'POST', headers, body: JSON.stringify(body) });

    const ownsConversation = () =>
        vi
            .spyOn(ConversationService.prototype, 'findOwnedListingConversation')
            .mockResolvedValue({ data: makeConversation() } as never);

    beforeAll(async () => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const res = await post(JSON_HEADERS, { body: 'Hello' });

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    });

    it('returns 403 FORBIDDEN when the actor lacks conversation reply permission', async () => {
        const findOwned = vi.spyOn(ConversationService.prototype, 'findOwnedListingConversation');

        const res = await post(insufficientHeaders, { body: 'Hello' });

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(findOwned).not.toHaveBeenCalled();
    });

    it('creates an OWNER message and returns 201 for an owned conversation', async () => {
        ownsConversation();
        const createMessage = vi
            .spyOn(MessageService.prototype, 'createMessage')
            .mockResolvedValue({ data: makeMessage({ body: 'Hello' }) } as never);

        const res = await post(ownerHeaders, { body: 'Hello' });

        expect(res.status).toBe(201);
        expect((await res.json()).data.body).toBe('Hello');
        expect(createMessage).toHaveBeenCalledWith(expect.anything(), {
            conversationId: CONVERSATION_ID,
            senderType: 'OWNER',
            body: 'Hello',
            userId: ACTOR_ID
        });
    });

    it('returns 422 VALIDATION_ERROR when the service rejects the message', async () => {
        ownsConversation();
        vi.spyOn(MessageService.prototype, 'createMessage').mockResolvedValue(
            serviceError('VALIDATION_ERROR') as never
        );

        const res = await post(ownerHeaders, { body: 'Hello' });

        expect(res.status).toBe(422);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    });

    it('returns a 422 listing-state refusal rather than masking an owned thread as not found', async () => {
        ownsConversation();
        vi.spyOn(MessageService.prototype, 'createMessage').mockResolvedValueOnce({
            error: {
                code: 'VALIDATION_ERROR',
                message: 'Listing removed',
                reason: 'ACCOMMODATION_DELETED'
            }
        } as never);

        const res = await post(ownerHeaders, { body: 'Hello' });

        expect(res.status).toBe(422);
        expect((await res.json()).error).toMatchObject({
            code: 'VALIDATION_ERROR',
            reason: 'CONVERSATION_LISTING_DELETED'
        });
    });

    it('returns 400 VALIDATION_ERROR when the request body is empty', async () => {
        const findOwned = vi.spyOn(ConversationService.prototype, 'findOwnedListingConversation');

        const res = await post(ownerHeaders, {});

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(findOwned).not.toHaveBeenCalled();
    });

    it('returns 400 VALIDATION_ERROR when the body field is an empty string', async () => {
        const findOwned = vi.spyOn(ConversationService.prototype, 'findOwnedListingConversation');

        const res = await post(ownerHeaders, { body: '' });

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(findOwned).not.toHaveBeenCalled();
    });

    it('returns 404 CONVERSATION_NOT_FOUND for a conversation that is not owned by the actor', async () => {
        vi.spyOn(ConversationService.prototype, 'findOwnedListingConversation').mockResolvedValue(
            serviceError('NOT_FOUND') as never
        );
        const createMessage = vi.spyOn(MessageService.prototype, 'createMessage');

        const res = await post(ownerHeaders, { body: 'Hello from owner' });

        expect(res.status).toBe(404);
        const body = await res.json();
        expect(body.error.code).toBe('NOT_FOUND');
        expect(body.error.reason).toBe('CONVERSATION_NOT_FOUND');
        expect(createMessage).not.toHaveBeenCalled();
    });
});
