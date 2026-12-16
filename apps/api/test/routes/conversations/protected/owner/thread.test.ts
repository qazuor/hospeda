/**
 * Tests for GET /api/v1/protected/conversations/owner/:id
 *
 * Verifies auth enforcement (401), permission checks (403), query validation
 * (400), the ownership check (404, never 403) and the owner thread response.
 */

import { AccommodationModel, getDb } from '@repo/db';

vi.mock('@repo/db', async (_importOriginal) => {
    const { createDbMock } = await import('../../../../helpers/mocks/db-mock.js');
    const mock = createDbMock();
    return {
        ...mock,
        readConversationListing: (fields: { accommodationId: string }) =>
            new mock.AccommodationModel().findById(fields.accommodationId)
    };
});

import { ConversationService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../../src/app.js';
import type { AppOpenAPI } from '../../../../../src/types.js';
import {
    ACCOMMODATION_ID,
    actorHeaders,
    CONVERSATION_ID,
    makeConversation,
    serviceError,
    UA_HEADERS
} from '../../conversation-route-fixtures.js';

describe('GET /api/v1/protected/conversations/owner/:id', () => {
    let app: AppOpenAPI;
    const url = `/api/v1/protected/conversations/owner/${CONVERSATION_ID}`;
    const _OTHER_ACCOMMODATION_ID = '88888888-8888-4888-8888-888888888888';

    const ownerHeaders = actorHeaders({
        role: 'HOST',
        permissions: ['conversation.view.own', 'conversation.reply.own']
    });

    const insufficientHeaders = actorHeaders({
        role: 'HOST',
        permissions: ['accommodation.create']
    });

    const get = (path: string, headers: Record<string, string> = ownerHeaders) =>
        app.request(path, { method: 'GET', headers });

    /** Makes the owner's accommodation lookup return one listing. */
    const ownerHasAccommodation = () =>
        vi.mocked(getDb).mockReturnValueOnce({
            select: () => ({
                from: () => ({ where: async () => [{ id: ACCOMMODATION_ID }] })
            })
        } as never);

    const threadOf = (overrides: Record<string, unknown> = {}) => ({
        data: {
            conversation: makeConversation({
                userId: null,
                anonymousName: 'Ana',
                ...overrides
            }),
            messages: [],
            hasMore: false
        }
    });

    beforeAll(async () => {
        app = initApp();
    });

    beforeEach(() => {
        vi.spyOn(AccommodationModel.prototype, 'findById').mockResolvedValue({
            id: ACCOMMODATION_ID,
            name: 'Casa Azul'
        } as never);
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const res = await get(url, UA_HEADERS);

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    });

    it('returns 403 FORBIDDEN when the actor lacks conversation view permission', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread');

        const res = await get(url, insufficientHeaders);

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(getThread).not.toHaveBeenCalled();
    });

    it('returns 200 with the owner thread for a conversation in the owner listings', async () => {
        ownerHasAccommodation();
        const getThread = vi
            .spyOn(ConversationService.prototype, 'getThread')
            .mockResolvedValue(threadOf() as never);

        const res = await get(url);

        expect(res.status).toBe(200);
        const body = (await res.json()).data;
        expect(body.conversation.id).toBe(CONVERSATION_ID);
        expect(body.conversation.accommodationName).toBe('Casa Azul');
        expect(body.conversation.guestName).toBe('Ana');
        expect(body.messages).toEqual([]);
        expect(body.nextCursor).toBeNull();
        expect(getThread).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                conversationId: CONVERSATION_ID,
                actorSide: 'OWNER',
                limit: 50
            }),
            'allVerticals'
        );
    });

    it('marks a PURGED (not soft-deleted) listing as deleted and GONE in the owner thread', async () => {
        ownerHasAccommodation();
        vi.spyOn(AccommodationModel.prototype, 'findById').mockResolvedValue({
            id: ACCOMMODATION_ID,
            name: 'Casa Azul',
            ownerId: 'owner-id',
            deletedAt: null,
            publicationStatus: 'PURGED'
        } as never);
        vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue(threadOf() as never);

        const res = await get(url);

        const body = await res.json();
        expect(res.status, JSON.stringify(body)).toBe(200);
        expect(body.data.conversation.listingDeleted).toBe(true);
        expect(body.data.listingAvailability).toBe('GONE');
    });

    it('returns 404 CONVERSATION_NOT_FOUND for a non-existent conversation', async () => {
        ownerHasAccommodation();
        vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue(
            serviceError('NOT_FOUND') as never
        );

        const res = await get(url);

        expect(res.status).toBe(404);
        const body = await res.json();
        expect(body.error.code).toBe('NOT_FOUND');
        expect(body.error.reason).toBe('CONVERSATION_NOT_FOUND');
    });

    it('returns 404 (not 403) when the service answers FORBIDDEN for a foreign conversation', async () => {
        ownerHasAccommodation();
        vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue(
            serviceError('FORBIDDEN') as never
        );

        const res = await get(url);

        expect(res.status).toBe(404);
        expect((await res.json()).error.reason).toBe('CONVERSATION_NOT_FOUND');
    });

    it('forwards a valid limit query param', async () => {
        ownerHasAccommodation();
        const getThread = vi
            .spyOn(ConversationService.prototype, 'getThread')
            .mockResolvedValue(threadOf() as never);

        const res = await get(`${url}?limit=10`);

        expect(res.status).toBe(200);
        expect(getThread).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ limit: 10 }),
            'allVerticals'
        );
    });

    it('returns 400 VALIDATION_ERROR when limit is out of range', async () => {
        const getThread = vi.spyOn(ConversationService.prototype, 'getThread');

        const res = await get(`${url}?limit=200`);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(getThread).not.toHaveBeenCalled();
    });
});
