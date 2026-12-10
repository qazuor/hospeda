/**
 * Tests for GET /api/v1/protected/conversations/owner/unread-count
 *
 * Verifies auth enforcement (401), permission checks (403), the `{ count }`
 * response and that the literal path is not swallowed by `/:id`.
 */

import { getDb } from '@repo/db';
import { ConversationService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../../src/app.js';
import type { AppOpenAPI } from '../../../../../src/types.js';
import {
    ACCOMMODATION_ID,
    ACTOR_ID,
    actorHeaders,
    UA_HEADERS
} from '../../conversation-route-fixtures.js';

describe('GET /api/v1/protected/conversations/owner/unread-count', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/conversations/owner/unread-count';

    const ownerHeaders = actorHeaders({
        role: 'HOST',
        permissions: ['conversation.view.own', 'conversation.reply.own']
    });

    const insufficientHeaders = actorHeaders({
        role: 'HOST',
        permissions: ['accommodation.create']
    });

    /** Makes the owner's accommodation lookup return one listing. */
    const ownerHasAccommodation = () =>
        vi.mocked(getDb).mockReturnValueOnce({
            select: () => ({
                from: () => ({ where: async () => [{ id: ACCOMMODATION_ID }] })
            })
        } as never);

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

    it('returns 403 FORBIDDEN when the actor lacks conversation view permission', async () => {
        const getUnreadCount = vi.spyOn(ConversationService.prototype, 'getUnreadCount');

        const res = await app.request(base, { method: 'GET', headers: insufficientHeaders });

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(getUnreadCount).not.toHaveBeenCalled();
    });

    it('resolves before the /:id wildcard and scopes the OWNER-side count to the owner listings', async () => {
        ownerHasAccommodation();
        const getUnreadCount = vi
            .spyOn(ConversationService.prototype, 'getUnreadCount')
            .mockResolvedValue({ data: { count: 4 } } as never);

        const res = await app.request(base, { method: 'GET', headers: ownerHeaders });

        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({ count: 4 });
        expect(getUnreadCount).toHaveBeenCalledWith(expect.anything(), {
            actorId: ACTOR_ID,
            actorSide: 'OWNER',
            accommodationIds: [ACCOMMODATION_ID]
        });
    });

    it('ignores extra query params that might collide with the /:id route', async () => {
        vi.spyOn(ConversationService.prototype, 'getUnreadCount').mockResolvedValue({
            data: { count: 0 }
        } as never);

        const res = await app.request(`${base}?page=1`, { method: 'GET', headers: ownerHeaders });

        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({ count: 0 });
    });
});
