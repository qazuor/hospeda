/**
 * Tests for GET /api/v1/protected/conversations/owner
 *
 * Verifies auth enforcement (401), permission checks (403), filter validation
 * (400), the empty-inbox short circuit and the paginated service response.
 */

import { getDb, MessageModel, readConversationListing } from '@repo/db';
import { ConversationService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../../src/app.js';
import type { AppOpenAPI } from '../../../../../src/types.js';
import {
    ACCOMMODATION_ID,
    ACTOR_ID,
    actorHeaders,
    defineModelMethod,
    makeConversation,
    UA_HEADERS
} from '../../conversation-route-fixtures.js';

describe('GET /api/v1/protected/conversations/owner', () => {
    let app: AppOpenAPI;
    const base = '/api/v1/protected/conversations/owner';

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

    const restores: Array<() => void> = [];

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
                name: 'countUnreadForOwnerByConversation',
                impl: async () => new Map()
            })
        );
    });

    afterEach(() => {
        vi.restoreAllMocks();
        for (const restore of restores.splice(0)) restore();
    });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const res = await get(base, UA_HEADERS);

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    });

    it('returns 403 FORBIDDEN when the actor lacks conversation view permission', async () => {
        const listForOwner = vi.spyOn(ConversationService.prototype, 'listForOwner');

        const res = await get(base, insufficientHeaders);

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(listForOwner).not.toHaveBeenCalled();
    });

    it('returns the paginated shape with the service page for an owner with listings', async () => {
        ownerHasAccommodation();
        const listForOwner = vi
            .spyOn(ConversationService.prototype, 'listForOwner')
            .mockResolvedValue({ data: { items: [], page: 1, pageSize: 20, total: 0 } } as never);

        const res = await get(base);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.items).toEqual([]);
        expect(body.data.pagination).toMatchObject({ page: 1, pageSize: 20, total: 0 });
        expect(listForOwner).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                userId: ACTOR_ID,
                listingScope: 'own',
                page: 1,
                pageSize: 20
            })
        );
    });

    it('forwards valid pagination query params to the service', async () => {
        ownerHasAccommodation();
        const listForOwner = vi
            .spyOn(ConversationService.prototype, 'listForOwner')
            .mockResolvedValue({ data: { items: [], page: 1, pageSize: 10, total: 0 } } as never);

        const res = await get(`${base}?page=1&pageSize=10`);

        expect(res.status).toBe(200);
        expect(listForOwner).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ page: 1, pageSize: 10 })
        );
    });

    it.each([
        'accommodationId',
        'venueId',
        'experienceId'
    ])('marks a deleted listing in the protected inbox (%s)', async (listingKey) => {
        const row = makeConversation({
            accommodationId: null,
            [listingKey]: ACCOMMODATION_ID,
            userId: null,
            anonymousName: 'Guest'
        });
        const list = vi.spyOn(ConversationService.prototype, 'listForOwner').mockResolvedValue({
            data: { items: [row], page: 1, pageSize: 20, total: 1 }
        } as never);
        vi.mocked(readConversationListing).mockResolvedValueOnce({
            name: 'Historic listing',
            deletedAt: new Date()
        } as never);

        const res = await get(base);

        const body = await res.json();
        expect(res.status, JSON.stringify(body)).toBe(200);
        expect(body.data.items).toMatchObject([
            { [listingKey]: ACCOMMODATION_ID, listingDeleted: true }
        ]);
        expect(list).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ listingScope: 'own' })
        );
        expect(list.mock.calls[0]?.[1]).not.toHaveProperty('excludePurged');
    });

    it('lists the conversation of a PURGED listing read-only, marked as deleted', async () => {
        const row = makeConversation({ userId: null, anonymousName: 'Guest' });
        vi.spyOn(ConversationService.prototype, 'listForOwner').mockResolvedValue({
            data: { items: [row], page: 1, pageSize: 20, total: 1 }
        } as never);
        vi.mocked(readConversationListing).mockResolvedValueOnce({
            name: 'Purged listing',
            deletedAt: null,
            publicationStatus: 'PURGED'
        } as never);

        const res = await get(base);

        const body = await res.json();
        expect(res.status, JSON.stringify(body)).toBe(200);
        expect(body.data.items).toMatchObject([{ listingDeleted: true }]);
    });

    it('returns 400 VALIDATION_ERROR for an unknown status filter', async () => {
        const listForOwner = vi.spyOn(ConversationService.prototype, 'listForOwner');

        const res = await get(`${base}?status=NOPE`);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(listForOwner).not.toHaveBeenCalled();
    });

    it('returns an empty page when the owner has no matching listings', async () => {
        const listForOwner = vi
            .spyOn(ConversationService.prototype, 'listForOwner')
            .mockResolvedValue({ data: { items: [], page: 1, pageSize: 20, total: 0 } });

        const res = await get(base);

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.items).toEqual([]);
        expect(body.data.pagination.total).toBe(0);
        expect(listForOwner).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({ listingScope: 'own' })
        );
    });

    it('returns 400 when the service rejects the listing', async () => {
        ownerHasAccommodation();
        vi.spyOn(ConversationService.prototype, 'listForOwner').mockResolvedValue({
            error: { code: 'VALIDATION_ERROR', message: 'bad' }
        } as never);

        const res = await get(base);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    });
});
