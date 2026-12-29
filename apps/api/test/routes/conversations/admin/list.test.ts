/**
 * Tests for GET /api/v1/admin/conversations
 *
 * Verifies auth enforcement (401), permission checks (403), query validation
 * (400) and the paginated list response.
 */

import { PermissionEnum } from '@repo/schemas';
import { ConversationService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import { ACTOR_ID, actorHeaders, UA_HEADERS } from '../conversation-route-fixtures.js';

describe('GET /api/v1/admin/conversations', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/admin/conversations';

    const adminHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: [
            'access.panelAdmin',
            'conversation.view.own',
            'conversation.view.any',
            'conversation.viewAll'
        ]
    });

    const insufficientHeaders = actorHeaders({
        role: 'HOST',
        permissions: ['access.panelAdmin', 'accommodation.create']
    });

    const get = (path: string, headers: Record<string, string>) =>
        app.request(path, { method: 'GET', headers });

    const emptyPage = (page = 1, pageSize = 20) => ({
        data: { items: [], page, pageSize, total: 0 }
    });

    beforeAll(async () => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const res = await get(base, UA_HEADERS);

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    });

    it('returns 403 FORBIDDEN when actor lacks conversation view permissions', async () => {
        const listForOwner = vi.spyOn(ConversationService.prototype, 'listForOwner');

        const res = await get(base, insufficientHeaders);

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(listForOwner).not.toHaveBeenCalled();
    });

    it('returns 200 with the paginated shape when the service responds successfully', async () => {
        const listForOwner = vi
            .spyOn(ConversationService.prototype, 'listForOwner')
            .mockResolvedValue(emptyPage() as never);

        const res = await get(base, adminHeaders);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.items).toEqual([]);
        expect(body.data.pagination).toMatchObject({ page: 1, pageSize: 20, total: 0 });
        expect(listForOwner).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ userId: ACTOR_ID, page: 1, pageSize: 20 })
        );
    });

    it('accepts valid pagination query params and forwards them to the service', async () => {
        const listForOwner = vi
            .spyOn(ConversationService.prototype, 'listForOwner')
            .mockResolvedValue(emptyPage(2, 10) as never);

        const res = await get(`${base}?page=2&pageSize=10`, adminHeaders);

        expect(res.status).toBe(200);
        expect(listForOwner).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ page: 2, pageSize: 10 })
        );
    });

    it.each([
        [PermissionEnum.CONVERSATION_VIEW_ALL, 'all', true],
        [PermissionEnum.CONVERSATION_VIEW_OWN, 'own', false]
    ] as const)('keeps %s scope when filtering by guest ID', async (permission, listingScope, searchGuestEmails) => {
        const guestUserId = crypto.randomUUID();
        const listForOwner = vi
            .spyOn(ConversationService.prototype, 'listForOwner')
            .mockResolvedValue(emptyPage() as never);
        const res = await get(
            `${base}?guestUserId=${guestUserId}`,
            actorHeaders({
                role: 'HOST',
                permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, permission]
            })
        );
        expect(res.status).toBe(200);
        expect(listForOwner).toHaveBeenCalledWith(
            expect.objectContaining({ id: ACTOR_ID }),
            expect.objectContaining({
                userId: ACTOR_ID,
                listingScope,
                searchGuestEmails,
                guestUserId
            })
        );
    });

    it('returns 400 VALIDATION_ERROR when the page param is not a number', async () => {
        const listForOwner = vi.spyOn(ConversationService.prototype, 'listForOwner');

        const res = await get(`${base}?page=abc`, adminHeaders);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(listForOwner).not.toHaveBeenCalled();
    });

    it('returns 400 when the service rejects the listing', async () => {
        vi.spyOn(ConversationService.prototype, 'listForOwner').mockResolvedValue({
            error: { code: 'VALIDATION_ERROR', message: 'bad' }
        } as never);

        const res = await get(base, adminHeaders);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    });
});
