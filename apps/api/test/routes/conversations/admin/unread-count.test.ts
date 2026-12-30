/**
 * Tests for GET /api/v1/admin/conversations/unread-count
 *
 * Verifies auth enforcement (401), permission checks (403), the `{ count }`
 * response and that the literal path is not swallowed by `/:id`.
 */

import { ConversationService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import { ACTOR_ID, actorHeaders, UA_HEADERS } from '../conversation-route-fixtures.js';

describe('GET /api/v1/admin/conversations/unread-count', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/admin/conversations/unread-count';

    const viewOwnHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.panelAdmin', 'conversation.view.own', 'conversation.reply.own']
    });

    const insufficientHeaders = actorHeaders({
        role: 'HOST',
        permissions: ['access.panelAdmin', 'accommodation.create']
    });

    beforeAll(async () => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const res = await app.request(base, { method: 'GET', headers: UA_HEADERS });

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    });

    it('returns 403 FORBIDDEN when actor lacks conversation view permission', async () => {
        const res = await app.request(base, { method: 'GET', headers: insufficientHeaders });

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
    });

    it('resolves before the /:id wildcard and answers the OWNER-side count', async () => {
        const getUnreadCount = vi
            .spyOn(ConversationService.prototype, 'getUnreadCount')
            .mockResolvedValue({ data: { count: 3 } } as never);

        const res = await app.request(base, { method: 'GET', headers: viewOwnHeaders });

        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({ count: 3 });
        expect(getUnreadCount).toHaveBeenCalledWith(expect.anything(), {
            actorId: ACTOR_ID,
            actorSide: 'OWNER',
            allVerticals: true
        });
    });

    it('counts the whole platform for staff holding VIEW_ALL as well as VIEW_OWN (HOS-4518)', async () => {
        const getUnreadCount = vi
            .spyOn(ConversationService.prototype, 'getUnreadCount')
            .mockResolvedValue({ data: { count: 5 } } as never);

        const res = await app.request(base, {
            method: 'GET',
            headers: actorHeaders({
                role: 'ADMIN',
                permissions: ['access.panelAdmin', 'conversation.view.own', 'conversation.viewAll']
            })
        });

        expect(res.status).toBe(200);
        expect(getUnreadCount).toHaveBeenCalledWith(expect.anything(), {
            actorId: ACTOR_ID,
            actorSide: 'OWNER',
            allConversations: true
        });
    });

    it('answers 500, not a 4xx, when the count itself fails', async () => {
        vi.spyOn(ConversationService.prototype, 'getUnreadCount').mockResolvedValue({
            error: { code: 'INTERNAL_ERROR', message: 'db down' }
        } as never);

        const res = await app.request(base, { method: 'GET', headers: viewOwnHeaders });

        expect(res.status).toBe(500);
    });

    it('ignores an unknown query param and still answers 200 without misrouting to /:id', async () => {
        const getUnreadCount = vi
            .spyOn(ConversationService.prototype, 'getUnreadCount')
            .mockResolvedValue({ data: { count: 0 } } as never);

        const res = await app.request(`${base}?page=1`, {
            method: 'GET',
            headers: viewOwnHeaders
        });

        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({ count: 0 });
        expect(getUnreadCount).toHaveBeenCalledTimes(1);
    });

    it('returns 400 VALIDATION_ERROR when the service rejects the input', async () => {
        vi.spyOn(ConversationService.prototype, 'getUnreadCount').mockResolvedValue({
            error: { code: 'VALIDATION_ERROR', message: 'bad' }
        } as never);

        const res = await app.request(base, { method: 'GET', headers: viewOwnHeaders });

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    });
});
