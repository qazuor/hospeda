/**
 * Tests for PATCH /api/v1/admin/conversations/:id/archive
 *
 * Verifies auth enforcement (401), permission checks (403), body validation (400),
 * the service hand-off and the 404 mapping for the admin archive toggle endpoint.
 */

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

describe('PATCH /api/v1/admin/conversations/:id/archive', () => {
    let app: AppOpenAPI;
    const url = `/api/v1/admin/conversations/${CONVERSATION_ID}/archive`;

    const updateStatusHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: [
            'access.panelAdmin',
            'conversation.updateStatus.own',
            'conversation.view.own'
        ],
        json: true
    });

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
        const res = await patch(JSON_HEADERS, { archived: true });

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    });

    it('returns 403 FORBIDDEN when actor lacks conversation update-status permission', async () => {
        const archive = vi.spyOn(ConversationService.prototype, 'archive');

        const res = await patch(insufficientHeaders, { archived: true });

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(archive).not.toHaveBeenCalled();
    });

    it('archives the OWNER side and returns 200 (archived = true)', async () => {
        const archive = vi
            .spyOn(ConversationService.prototype, 'archive')
            .mockResolvedValue({ data: makeConversation({ archivedByOwner: true }) } as never);

        const res = await patch(updateStatusHeaders, { archived: true });

        expect(res.status).toBe(200);
        expect((await res.json()).data.archivedByOwner).toBe(true);
        expect(archive).toHaveBeenCalledWith(expect.anything(), {
            conversationId: CONVERSATION_ID,
            side: 'OWNER',
            archived: true
        });
    });

    it('unarchives the OWNER side and returns 200 (archived = false)', async () => {
        const archive = vi
            .spyOn(ConversationService.prototype, 'archive')
            .mockResolvedValue({ data: makeConversation({ archivedByOwner: false }) } as never);

        const res = await patch(updateStatusHeaders, { archived: false });

        expect(res.status).toBe(200);
        expect(archive).toHaveBeenCalledWith(expect.anything(), {
            conversationId: CONVERSATION_ID,
            side: 'OWNER',
            archived: false
        });
    });

    it('returns 404 NOT_FOUND when the service cannot find the conversation', async () => {
        vi.spyOn(ConversationService.prototype, 'archive').mockResolvedValue(
            serviceError('NOT_FOUND') as never
        );

        const res = await patch(updateStatusHeaders, { archived: true });

        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe('NOT_FOUND');
    });

    it('returns 400 VALIDATION_ERROR when archived field is missing', async () => {
        const archive = vi.spyOn(ConversationService.prototype, 'archive');

        const res = await patch(updateStatusHeaders, {});

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(archive).not.toHaveBeenCalled();
    });

    it('returns 400 VALIDATION_ERROR when archived is not a boolean', async () => {
        const archive = vi.spyOn(ConversationService.prototype, 'archive');

        const res = await patch(updateStatusHeaders, { archived: 'yes' });

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(archive).not.toHaveBeenCalled();
    });
});
