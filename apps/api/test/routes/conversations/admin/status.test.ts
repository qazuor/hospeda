/**
 * Tests for PATCH /api/v1/admin/conversations/:id/status
 *
 * Verifies auth enforcement (401), the conditional permission model (BLOCKED vs
 * non-BLOCKED targets), body validation (400) and the service hand-off.
 */

import { listOwnedConversationListingIds } from '@repo/db';
import { ConversationService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import {
    actorHeaders,
    CONVERSATION_ID,
    JSON_HEADERS,
    makeConversation,
    serviceError
} from '../conversation-route-fixtures.js';

describe('PATCH /api/v1/admin/conversations/:id/status', () => {
    let app: AppOpenAPI;
    const url = `/api/v1/admin/conversations/${CONVERSATION_ID}/status`;

    /** Actor with update-status (non-block) permissions */
    const updateStatusHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: [
            'access.panelAdmin',
            'conversation.updateStatus.own',
            'conversation.updateStatus.any'
        ],
        json: true
    });

    /** Actor with block permissions */
    const blockHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: [
            'access.panelAdmin',
            'conversation.block.own',
            'conversation.block.any',
            'conversation.updateStatus.own',
            'conversation.updateStatus.any'
        ],
        json: true
    });

    /** Actor with no relevant permissions */
    const insufficientHeaders = actorHeaders({
        role: 'HOST',
        permissions: ['access.panelAdmin', 'accommodation.create'],
        json: true
    });

    const patch = (headers: Record<string, string>, body: unknown) =>
        app.request(url, { method: 'PATCH', headers, body: JSON.stringify(body) });

    beforeAll(async () => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const res = await patch(JSON_HEADERS, { status: 'CLOSED' });

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    });

    it('returns 403 FORBIDDEN when actor lacks status-update permissions for CLOSED target', async () => {
        const updateStatus = vi.spyOn(ConversationService.prototype, 'updateStatus');

        const res = await patch(insufficientHeaders, { status: 'CLOSED' });

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(updateStatus).not.toHaveBeenCalled();
    });

    it('returns 403 FORBIDDEN when actor has update-status but NOT block permission for BLOCKED target', async () => {
        const updateStatus = vi.spyOn(ConversationService.prototype, 'updateStatus');

        const res = await patch(updateStatusHeaders, { status: 'BLOCKED', blockReason: 'Spam' });

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(updateStatus).not.toHaveBeenCalled();
    });

    it('closes the conversation and returns 200 for CLOSED target with update-status permission', async () => {
        const updateStatus = vi
            .spyOn(ConversationService.prototype, 'updateStatus')
            .mockResolvedValue({ data: makeConversation({ status: 'CLOSED' }) } as never);

        const res = await patch(updateStatusHeaders, { status: 'CLOSED' });

        expect(res.status).toBe(200);
        expect((await res.json()).data.status).toBe('CLOSED');
        expect(updateStatus).toHaveBeenCalledWith(
            expect.anything(),
            { conversationId: CONVERSATION_ID, status: 'CLOSED', blockReason: undefined },
            []
        );
    });

    it('blocks the conversation and returns 200 for BLOCKED target with block permission', async () => {
        const updateStatus = vi
            .spyOn(ConversationService.prototype, 'updateStatus')
            .mockResolvedValue({
                data: makeConversation({ status: 'BLOCKED', blockReason: 'Spam' })
            } as never);

        const res = await patch(blockHeaders, { status: 'BLOCKED', blockReason: 'Spam' });

        expect(res.status).toBe(200);
        expect((await res.json()).data.status).toBe('BLOCKED');
        expect(updateStatus).toHaveBeenCalledWith(
            expect.anything(),
            { conversationId: CONVERSATION_ID, status: 'BLOCKED', blockReason: 'Spam' },
            []
        );
    });

    it('returns 404 NOT_FOUND when the service cannot find the conversation', async () => {
        vi.spyOn(ConversationService.prototype, 'updateStatus').mockResolvedValue(
            serviceError('NOT_FOUND') as never
        );

        const res = await patch(updateStatusHeaders, { status: 'CLOSED' });

        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe('NOT_FOUND');
    });

    it('returns 400 VALIDATION_ERROR when request body is missing status field', async () => {
        const res = await patch(updateStatusHeaders, {});

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    });

    it('returns 400 VALIDATION_ERROR when status is an invalid enum value', async () => {
        const res = await patch(updateStatusHeaders, { status: 'INVALID_STATUS' });

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    });

    it('scopes an own-only actor to the listings of every vertical they own (HOS-2186)', async () => {
        // Arrange
        const ownOnlyHeaders = actorHeaders({
            role: 'HOST',
            permissions: ['access.panelAdmin', 'conversation.updateStatus.own'],
            json: true
        });
        vi.mocked(listOwnedConversationListingIds).mockResolvedValueOnce([
            'accommodation-1',
            'venue-1',
            'experience-1'
        ]);
        const updateStatus = vi
            .spyOn(ConversationService.prototype, 'updateStatus')
            .mockResolvedValue({ data: makeConversation({ status: 'CLOSED' }) } as never);

        // Act
        const res = await patch(ownOnlyHeaders, { status: 'CLOSED' });

        // Assert
        expect(res.status).toBe(200);
        expect(listOwnedConversationListingIds).toHaveBeenCalledWith({
            ownerId: expect.any(String)
        });
        expect(updateStatus).toHaveBeenCalledWith(
            expect.anything(),
            { conversationId: CONVERSATION_ID, status: 'CLOSED', blockReason: undefined },
            ['accommodation-1', 'venue-1', 'experience-1']
        );
    });
});
