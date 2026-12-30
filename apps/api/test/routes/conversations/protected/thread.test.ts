/**
 * Tests for GET /api/v1/protected/conversations/:id
 *
 * Verifies auth enforcement (401), query validation (400), the ownership check
 * (404, never 403) and the thread response.
 */

import { AccommodationModel, ConversationModel } from '@repo/db';
import { ConversationService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import {
    ACCOMMODATION_ID,
    actorHeaders,
    CONVERSATION_ID,
    makeConversation,
    UA_HEADERS
} from '../conversation-route-fixtures.js';

describe('GET /api/v1/protected/conversations/:id', () => {
    let app: AppOpenAPI;
    const url = `/api/v1/protected/conversations/${CONVERSATION_ID}`;
    const OTHER_USER_ID = '99999999-9999-4999-8999-999999999999';

    const mockHeaders = actorHeaders({
        role: 'USER',
        permissions: ['conversation.view.own', 'conversation.reply.own']
    });

    const get = (path: string, headers: Record<string, string> = mockHeaders) =>
        app.request(path, { method: 'GET', headers });

    let findById: ReturnType<typeof vi.spyOn>;
    let getThread: ReturnType<typeof vi.spyOn>;

    beforeAll(async () => {
        app = initApp();
    });

    beforeEach(() => {
        // Ownership pre-check reads the conversation row through the model.
        findById = vi
            .spyOn(ConversationModel.prototype, 'findById')
            .mockResolvedValue(makeConversation() as never);
        vi.spyOn(ConversationModel.prototype, 'findMergedInto').mockResolvedValue(null);
        vi.spyOn(AccommodationModel.prototype, 'findById').mockResolvedValue({
            id: ACCOMMODATION_ID,
            name: 'Casa Azul',
            slug: 'casa-azul',
            ownerId: null
        } as never);
        getThread = vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue({
            data: { conversation: makeConversation(), messages: [], hasMore: false }
        } as never);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const res = await get(url, UA_HEADERS);

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
        expect(findById).not.toHaveBeenCalled();
    });

    it('returns 200 with the enriched GUEST thread for the conversation owner', async () => {
        const res = await get(url);

        expect(res.status).toBe(200);
        const body = (await res.json()).data;
        expect(body.conversation.id).toBe(CONVERSATION_ID);
        expect(body.conversation.accommodationName).toBe('Casa Azul');
        expect(body.messages).toEqual([]);
        expect(body.nextCursor).toBeNull();
        expect(getThread).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                conversationId: CONVERSATION_ID,
                actorSide: 'GUEST',
                limit: 50
            }),
            []
        );
    });

    it('returns 404 CONVERSATION_NOT_FOUND when the conversation does not exist', async () => {
        findById.mockResolvedValue(null as never);

        const res = await get(url);

        expect(res.status).toBe(404);
        const body = await res.json();
        expect(body.error.code).toBe('NOT_FOUND');
        expect(body.error.reason).toBe('CONVERSATION_NOT_FOUND');
        expect(getThread).not.toHaveBeenCalled();
    });

    it('returns 404 (not 403) for a conversation owned by somebody else', async () => {
        findById.mockResolvedValue(makeConversation({ userId: OTHER_USER_ID }) as never);

        const res = await get(url);

        expect(res.status).toBe(404);
        expect((await res.json()).error.reason).toBe('CONVERSATION_NOT_FOUND');
        expect(getThread).not.toHaveBeenCalled();
    });

    describe('the id of an inquiry that was joined to another in a merge (HOS-55)', () => {
        const joined = (userId?: string) => {
            const survivor = makeConversation({
                id: '3b0f8c52-7d4e-4c1a-9f0b-1d2e3f4a5b6c',
                ...(userId && { userId })
            });
            findById.mockResolvedValue(null as never);
            vi.mocked(ConversationModel.prototype.findMergedInto).mockResolvedValue(
                survivor as never
            );
            getThread.mockResolvedValue({
                data: { conversation: survivor, messages: [], hasMore: false }
            } as never);
            return survivor;
        };

        it('opens the one that has the messages for its guest', async () => {
            const survivor = joined();

            const res = await get(url);

            expect(res.status).toBe(200);
            expect((await res.json()).data.conversation.id).toBe(survivor.id);
            expect(ConversationModel.prototype.findMergedInto).toHaveBeenCalledWith(
                CONVERSATION_ID
            );
        });

        it('is 404 for anybody else, and marks nothing as read', async () => {
            joined(OTHER_USER_ID);

            const res = await get(url);

            expect(res.status).toBe(404);
            expect((await res.json()).error.reason).toBe('CONVERSATION_NOT_FOUND');
            // `getThread` is what marks it as read.
            expect(getThread).not.toHaveBeenCalled();
        });
    });

    it('returns 400 VALIDATION_ERROR when limit query param is out of range', async () => {
        const res = await get(`${url}?limit=200`);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(findById).not.toHaveBeenCalled();
    });

    it('forwards a valid limit query param', async () => {
        const res = await get(`${url}?limit=20`);

        expect(res.status).toBe(200);
        expect(getThread).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ limit: 20 }),
            []
        );
    });

    it('forwards a valid cursor query param (ISO datetime) as a Date', async () => {
        const res = await get(`${url}?cursor=2025-04-01T00:00:00.000Z`);

        expect(res.status).toBe(200);
        expect(getThread).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ cursor: new Date('2025-04-01T00:00:00.000Z') }),
            []
        );
    });

    it('returns 400 VALIDATION_ERROR when cursor is not a valid ISO datetime', async () => {
        const res = await get(`${url}?cursor=not-a-date`);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(findById).not.toHaveBeenCalled();
    });
});
