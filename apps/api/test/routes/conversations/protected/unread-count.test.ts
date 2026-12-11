/**
 * Tests for GET /api/v1/protected/conversations/unread-count
 *
 * Verifies auth enforcement (401), the `{ count }` response and that the literal
 * path is not swallowed by `/:id`.
 */

import { ConversationService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import { ACTOR_ID, actorHeaders, UA_HEADERS } from '../conversation-route-fixtures.js';

describe('GET /api/v1/protected/conversations/unread-count', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/conversations/unread-count';

    const mockHeaders = actorHeaders({
        role: 'USER',
        permissions: ['conversation.view.own', 'conversation.reply.own']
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

    it('resolves before the /:id wildcard and answers the GUEST-side count', async () => {
        const getUnreadCount = vi
            .spyOn(ConversationService.prototype, 'getUnreadCount')
            .mockResolvedValue({ data: { count: 2 } } as never);

        const res = await app.request(base, { method: 'GET', headers: mockHeaders });

        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({ count: 2 });
        expect(getUnreadCount).toHaveBeenCalledWith(expect.anything(), {
            actorId: ACTOR_ID,
            actorSide: 'GUEST'
        });
    });

    it('ignores extra query params that might conflict with the /:id route', async () => {
        vi.spyOn(ConversationService.prototype, 'getUnreadCount').mockResolvedValue({
            data: { count: 0 }
        } as never);

        const res = await app.request(`${base}?page=1`, { method: 'GET', headers: mockHeaders });

        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({ count: 0 });
    });

    it('returns 400 VALIDATION_ERROR when the service rejects the input', async () => {
        vi.spyOn(ConversationService.prototype, 'getUnreadCount').mockResolvedValue({
            error: { code: 'VALIDATION_ERROR', message: 'bad' }
        } as never);

        const res = await app.request(base, { method: 'GET', headers: mockHeaders });

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    });
});
