/**
 * Tests for GET /api/v1/admin/conversations/:id
 *
 * Verifies auth enforcement (401), permission checks (403), query validation
 * (400) and the thread response / 404 mapping.
 */

import { AccommodationModel, MessageModel } from '@repo/db';
import { ConversationService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import {
    ACCOMMODATION_ID,
    actorHeaders,
    CONVERSATION_ID,
    defineModelMethod,
    makeConversation,
    serviceError,
    UA_HEADERS
} from '../conversation-route-fixtures.js';

describe('GET /api/v1/admin/conversations/:id', () => {
    let app: AppOpenAPI;
    const url = `/api/v1/admin/conversations/${CONVERSATION_ID}`;

    const adminViewAnyHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.panelAdmin', 'conversation.view.own', 'conversation.view.any']
    });

    const insufficientHeaders = actorHeaders({
        role: 'HOST',
        permissions: ['access.panelAdmin', 'accommodation.create']
    });

    const get = (path: string, headers: Record<string, string>) =>
        app.request(path, { method: 'GET', headers });

    beforeAll(async () => {
        app = initApp();
    });

    const restores: Array<() => void> = [];

    beforeEach(() => {
        vi.spyOn(AccommodationModel.prototype, 'findById').mockResolvedValue({
            id: ACCOMMODATION_ID,
            name: 'Casa Azul'
        } as never);
        restores.push(
            defineModelMethod({
                proto: MessageModel.prototype,
                name: 'countUnreadForOwnerByConversation',
                impl: async () => new Map()
            })
        );
    });

    afterEach(() => {
        vi.restoreAllMocks();
        for (const restore of restores.splice(0)) restore();
    });

    /** An anonymous-guest conversation: no registered user lookup is needed. */
    const anonymousConversation = () =>
        makeConversation({
            userId: null,
            anonymousName: 'Ana',
            anonymousEmail: 'ana@example.com'
        });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const res = await get(url, UA_HEADERS);

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    });

    it('returns 403 FORBIDDEN when actor lacks conversation view permission', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread');

        const res = await get(url, insufficientHeaders);

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(getThread).not.toHaveBeenCalled();
    });

    it('returns 200 with the enriched thread for a view.any actor', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue({
            data: { conversation: anonymousConversation(), messages: [], hasMore: false }
        } as never);

        const res = await get(url, adminViewAnyHeaders);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.conversation.id).toBe(CONVERSATION_ID);
        expect(body.data.conversation.accommodation).toEqual({
            id: ACCOMMODATION_ID,
            vertical: 'accommodation',
            name: 'Casa Azul'
        });
        expect(body.data.messages).toEqual([]);
        expect(body.data.olderCursor).toBeNull();
        expect(getThread).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                conversationId: CONVERSATION_ID,
                actorSide: 'OWNER',
                limit: 50
            }),
            []
        );
    });

    it('reads without marking the thread read for the owner when staff opens it', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue({
            data: { conversation: anonymousConversation(), messages: [], hasMore: false }
        } as never);

        await get(url, adminViewAnyHeaders);

        // objectContaining is blind to a missing key, so read the flag itself.
        const input = getThread.mock.calls[0]?.[1] as { markAsRead?: boolean } | undefined;
        expect(input?.markAsRead).toBe(false);
    });

    it('returns 404 NOT_FOUND when the service cannot find the conversation', async () => {
        vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue(
            serviceError('NOT_FOUND') as never
        );

        const res = await get(url, adminViewAnyHeaders);

        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe('NOT_FOUND');
    });

    it('passes a valid limit query param to the service', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue({
            data: { conversation: anonymousConversation(), messages: [], hasMore: false }
        } as never);

        const res = await get(`${url}?limit=10`, adminViewAnyHeaders);

        expect(res.status).toBe(200);
        expect(getThread).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ limit: 10 }),
            []
        );
    });

    it('returns 400 VALIDATION_ERROR when limit exceeds maximum', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread');

        const res = await get(`${url}?limit=200`, adminViewAnyHeaders);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(getThread).not.toHaveBeenCalled();
    });

    it('returns 400 VALIDATION_ERROR when cursor is not a valid ISO datetime', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread');

        const res = await get(`${url}?cursor=not-a-date`, adminViewAnyHeaders);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(getThread).not.toHaveBeenCalled();
    });

    it('accepts a valid ISO datetime as cursor and forwards it as a Date', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue({
            data: { conversation: anonymousConversation(), messages: [], hasMore: false }
        } as never);

        const res = await get(`${url}?cursor=2025-04-01T00:00:00.000Z`, adminViewAnyHeaders);

        expect(res.status).toBe(200);
        expect(getThread).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ cursor: new Date('2025-04-01T00:00:00.000Z') }),
            []
        );
    });
});
