/**
 * Tests for DELETE /api/v1/admin/conversations/:id
 *
 * Verifies auth enforcement (401), permission checks (403), the 204 No Content
 * response contract and the 404 mapping.
 */

import { ConversationService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import {
    actorHeaders,
    CONVERSATION_ID,
    serviceError,
    UA_HEADERS
} from '../conversation-route-fixtures.js';

describe('DELETE /api/v1/admin/conversations/:id', () => {
    let app: AppOpenAPI;
    const url = `/api/v1/admin/conversations/${CONVERSATION_ID}`;

    const deleteAnyHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.panelAdmin', 'conversation.delete.any', 'conversation.view.any']
    });

    const insufficientHeaders = actorHeaders({
        role: 'HOST',
        permissions: ['access.panelAdmin', 'accommodation.create']
    });

    /** Actor with view.any but NOT delete.any: must be denied. */
    const viewOnlyHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.panelAdmin', 'conversation.view.any']
    });

    const del = (headers: Record<string, string>) =>
        app.request(url, { method: 'DELETE', headers });

    beforeAll(async () => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const res = await del(UA_HEADERS);

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    });

    it('returns 403 FORBIDDEN when actor lacks delete-any permission', async () => {
        const softDelete = vi.spyOn(ConversationService.prototype, 'softDelete');

        const res = await del(insufficientHeaders);

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(softDelete).not.toHaveBeenCalled();
    });

    it('returns 403 FORBIDDEN when actor has view.any but NOT delete.any', async () => {
        const softDelete = vi.spyOn(ConversationService.prototype, 'softDelete');

        const res = await del(viewOnlyHeaders);

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(softDelete).not.toHaveBeenCalled();
    });

    it('returns 204 with an empty body when the service deletes the conversation', async () => {
        const softDelete = vi
            .spyOn(ConversationService.prototype, 'softDelete')
            .mockResolvedValue({ data: undefined } as never);

        const res = await del(deleteAnyHeaders);

        expect(res.status).toBe(204);
        expect(await res.text()).toBe('');
        expect(softDelete).toHaveBeenCalledWith(expect.anything(), {
            conversationId: CONVERSATION_ID
        });
    });

    it('returns 404 NOT_FOUND with the CONVERSATION_NOT_FOUND reason when the service cannot find it', async () => {
        vi.spyOn(ConversationService.prototype, 'softDelete').mockResolvedValue(
            serviceError('NOT_FOUND') as never
        );

        const res = await del(deleteAnyHeaders);

        expect(res.status).toBe(404);
        const body = await res.json();
        expect(body.error.code).toBe('NOT_FOUND');
        expect(body.error.reason).toBe('CONVERSATION_NOT_FOUND');
    });

    it('returns 409 when the conversation changed in the meantime, so it can be asked again', async () => {
        vi.spyOn(ConversationService.prototype, 'softDelete').mockResolvedValue(
            serviceError('STALE_VERSION') as never
        );

        const res = await del(deleteAnyHeaders);

        expect(res.status).toBe(409);
        expect((await res.json()).error.code).toBe('STALE_VERSION');
    });
});
