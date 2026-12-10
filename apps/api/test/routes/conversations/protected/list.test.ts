/**
 * Tests for GET /api/v1/protected/conversations
 *
 * Verifies auth enforcement (401), query-parameter validation (400) and how the
 * validated query reaches the guest-inbox service.
 */

import { MessageModel } from '@repo/db';
import { ConversationService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import {
    ACTOR_ID,
    actorHeaders,
    defineModelMethod,
    UA_HEADERS
} from '../conversation-route-fixtures.js';

describe('GET /api/v1/protected/conversations', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/conversations';

    const mockHeaders = actorHeaders({
        role: 'USER',
        permissions: ['conversation.view.own', 'conversation.reply.own']
    });

    const get = (path: string, headers: Record<string, string> = mockHeaders) =>
        app.request(path, { method: 'GET', headers });

    const emptyPage = (page = 1, pageSize = 20) => ({
        data: { items: [], page, pageSize, total: 0 }
    });

    const restores: Array<() => void> = [];
    let listForGuest: ReturnType<typeof vi.spyOn>;

    beforeAll(async () => {
        app = initApp();
    });

    beforeEach(() => {
        // The `@repo/db` stub has no message enrichment methods.
        restores.push(
            defineModelMethod({
                proto: MessageModel.prototype,
                name: 'getLastMessagePreviews',
                impl: async () => new Map()
            }),
            defineModelMethod({
                proto: MessageModel.prototype,
                name: 'countUnreadForGuestByConversation',
                impl: async () => new Map()
            })
        );
        listForGuest = vi
            .spyOn(ConversationService.prototype, 'listForGuest')
            .mockResolvedValue(emptyPage() as never);
    });

    afterEach(() => {
        vi.restoreAllMocks();
        for (const restore of restores.splice(0)) restore();
    });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const res = await get(base, UA_HEADERS);

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
        expect(listForGuest).not.toHaveBeenCalled();
    });

    it('returns 200 with the paginated shape and the default page window', async () => {
        const res = await get(base);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.items).toEqual([]);
        expect(body.data.pagination).toMatchObject({ page: 1, pageSize: 20, total: 0 });
        expect(listForGuest).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            expect.objectContaining({ userId: ACTOR_ID, page: 1, pageSize: 20 })
        );
    });

    it('forwards valid page/pageSize query parameters', async () => {
        listForGuest.mockResolvedValue(emptyPage(1, 10) as never);

        const res = await get(`${base}?page=1&pageSize=10`);

        expect(res.status).toBe(200);
        expect(listForGuest).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ page: 1, pageSize: 10 })
        );
    });

    it.each([
        ['true', true],
        ['false', false]
    ])('forwards archivedByGuest=%s as a boolean', async (raw, expected) => {
        const res = await get(`${base}?archivedByGuest=${raw}`);

        expect(res.status).toBe(200);
        expect(listForGuest).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ archivedByGuest: expected })
        );
    });

    it('returns 400 VALIDATION_ERROR when pageSize exceeds maximum (100)', async () => {
        const res = await get(`${base}?pageSize=200`);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(listForGuest).not.toHaveBeenCalled();
    });

    it('forwards combined valid query params', async () => {
        listForGuest.mockResolvedValue(emptyPage(2, 20) as never);

        const res = await get(`${base}?page=2&pageSize=20&archivedByGuest=false`);

        expect(res.status).toBe(200);
        expect(listForGuest).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ page: 2, pageSize: 20, archivedByGuest: false })
        );
    });

    it('returns 400 when the service rejects the listing', async () => {
        listForGuest.mockResolvedValue({
            error: { code: 'VALIDATION_ERROR', message: 'bad' }
        } as never);

        const res = await get(base);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    });
});
