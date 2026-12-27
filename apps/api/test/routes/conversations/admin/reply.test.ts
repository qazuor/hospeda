/**
 * Tests for POST /api/v1/admin/conversations/:id/messages
 *
 * Verifies auth enforcement (401), permission checks (403), body validation
 * (400) and the 201 / 422 response contract.
 */

import { MessageService } from '@repo/service-core';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import {
    ACTOR_ID,
    actorHeaders,
    CONVERSATION_ID,
    JSON_HEADERS,
    makeMessage,
    serviceError
} from '../conversation-route-fixtures.js';

describe('POST /api/v1/admin/conversations/:id/messages', () => {
    let app: AppOpenAPI;
    const url = `/api/v1/admin/conversations/${CONVERSATION_ID}/messages`;

    const replyAnyHeaders = actorHeaders({
        role: 'ADMIN',
        permissions: ['access.panelAdmin', 'conversation.reply.any', 'conversation.view.any'],
        json: true
    });

    const replyOwnHeaders = actorHeaders({
        role: 'HOST',
        permissions: ['access.panelAdmin', 'conversation.reply.own', 'conversation.view.own'],
        json: true
    });

    const insufficientHeaders = actorHeaders({
        role: 'HOST',
        permissions: ['access.panelAdmin', 'accommodation.create'],
        json: true
    });

    const validBody = { body: 'Hello, how can I help you?' };

    const post = (headers: Record<string, string>, body: unknown) =>
        app.request(url, { method: 'POST', headers, body: JSON.stringify(body) });

    beforeAll(async () => {
        app = initApp();
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('returns 401 UNAUTHORIZED when no auth headers are provided', async () => {
        const res = await post(JSON_HEADERS, validBody);

        expect(res.status).toBe(401);
        expect((await res.json()).error.code).toBe('UNAUTHORIZED');
    });

    it('returns 403 FORBIDDEN when actor lacks reply permissions', async () => {
        const createMessage = vi.spyOn(MessageService.prototype, 'createMessage');

        const res = await post(insufficientHeaders, validBody);

        expect(res.status).toBe(403);
        expect((await res.json()).error.code).toBe('FORBIDDEN');
        expect(createMessage).not.toHaveBeenCalled();
    });

    it.each([
        ['reply.any', replyAnyHeaders],
        ['reply.own', replyOwnHeaders]
    ])('creates an OWNER message and returns 201 with %s permission', async (_name, headers) => {
        const createMessage = vi
            .spyOn(MessageService.prototype, 'createMessage')
            .mockResolvedValue({ data: makeMessage({ body: validBody.body }) } as never);

        const res = await post(headers, validBody);

        expect(res.status).toBe(201);
        expect((await res.json()).data.body).toBe(validBody.body);
        expect(createMessage).toHaveBeenCalledWith(expect.anything(), {
            conversationId: CONVERSATION_ID,
            senderType: 'OWNER',
            body: validBody.body,
            userId: ACTOR_ID
        });
    });

    it('returns 422 VALIDATION_ERROR when the service rejects the message', async () => {
        vi.spyOn(MessageService.prototype, 'createMessage').mockResolvedValue(
            serviceError('VALIDATION_ERROR') as never
        );

        const res = await post(replyAnyHeaders, validBody);

        expect(res.status).toBe(422);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
    });

    it('returns 400 carrying the service error code when the service fails for another reason', async () => {
        vi.spyOn(MessageService.prototype, 'createMessage').mockResolvedValue(
            serviceError('NOT_FOUND') as never
        );

        const res = await post(replyAnyHeaders, validBody);

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('NOT_FOUND');
    });

    it('returns 400 VALIDATION_ERROR when body is missing the message body field', async () => {
        const createMessage = vi.spyOn(MessageService.prototype, 'createMessage');

        const res = await post(replyAnyHeaders, {});

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(createMessage).not.toHaveBeenCalled();
    });

    it('returns 400 VALIDATION_ERROR when body field is an empty string', async () => {
        const createMessage = vi.spyOn(MessageService.prototype, 'createMessage');

        const res = await post(replyAnyHeaders, { body: '' });

        expect(res.status).toBe(400);
        expect((await res.json()).error.code).toBe('VALIDATION_ERROR');
        expect(createMessage).not.toHaveBeenCalled();
    });
});
