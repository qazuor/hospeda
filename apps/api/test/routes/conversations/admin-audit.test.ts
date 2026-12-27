/**
 * HOS-3790 (AC-F7b-4.6): the admin conversation routes do not use the factory, and their
 * changes still reach the audit register, without the text of the message.
 */
import { ConversationService, MessageService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const register = vi.hoisted(() => ({ recordAdminMutation: vi.fn() }));
vi.mock('../../../src/middlewares/admin-mutation-audit.store', () => register);

import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';
import {
    ACTOR_ID,
    actorHeaders,
    CONVERSATION_ID,
    makeConversation,
    makeMessage,
    serviceError
} from './conversation-route-fixtures.js';

const TEXT = 'Llamame al 3442 555555 o a ana@example.com';
const INTENT_ID = '55555555-5555-4555-8555-555555555555';
const rows = () => register.recordAdminMutation.mock.calls.map(([record]) => record);

describe('admin conversations reach the audit register (HOS-3790)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });
    beforeEach(() => {
        register.recordAdminMutation.mockReset().mockResolvedValue({ id: INTENT_ID });
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    const PERMISSIONS = [
        'conversation.view.own',
        'conversation.reply.own',
        'conversation.updateStatus.own',
        'conversation.block.own',
        'conversation.delete.any'
    ];
    const send = (
        method: string,
        suffix: string,
        body?: unknown,
        permissions: readonly string[] = PERMISSIONS
    ) =>
        app.request(`/api/v1/admin/conversations/${CONVERSATION_ID}${suffix}`, {
            method,
            headers: actorHeaders({
                role: 'ADMIN',
                // Every route asks for panel access first (HOS-4499).
                permissions: ['access.panelAdmin', ...permissions],
                json: body !== undefined
            }),
            ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });

    it.each([
        ['POST', '/messages', { body: TEXT }, 'messages', '/:id/messages'],
        ['PATCH', '/status', { status: 'BLOCKED', blockReason: TEXT }, 'status', '/:id/status'],
        ['PATCH', '/archive', { archived: true }, 'archive', '/:id/archive'],
        ['DELETE', '', undefined, 'delete', '/:id']
    ])('%s %s leaves its two rows and no text', async (method, suffix, body, action, pattern) => {
        const data = { data: makeConversation() } as never;
        vi.spyOn(MessageService.prototype, 'createMessage').mockResolvedValue({
            data: makeMessage()
        } as never);
        vi.spyOn(ConversationService.prototype, 'updateStatus').mockResolvedValue(data);
        vi.spyOn(ConversationService.prototype, 'archive').mockResolvedValue(data);
        vi.spyOn(ConversationService.prototype, 'softDelete').mockResolvedValue({
            data: { count: 1 }
        } as never);

        const response = await send(method, suffix, body);

        expect(response.status).toBeLessThan(300);
        expect(rows()).toHaveLength(2);
        for (const row of rows()) {
            expect(row).toMatchObject({
                actorId: ACTOR_ID,
                entity: 'conversations',
                action,
                targetId: CONVERSATION_ID,
                changedFields: Object.keys(body ?? {}),
                routePath: `/api/v1/admin/conversations${pattern}`
            });
        }
        expect(rows()).toMatchObject([
            { statusCode: null },
            { statusCode: response.status, intentId: INTENT_ID }
        ]);
        expect(JSON.stringify(rows())).not.toContain('ana@example.com');
    });

    it.each([
        ['POST', '/messages', { body: TEXT }, 'conversation reply permission required'],
        ['PATCH', '/status', { status: 'CLOSED' }, 'conversation update-status permission'],
        ['PATCH', '/status', { status: 'BLOCKED', blockReason: TEXT }, 'block permission required'],
        ['PATCH', '/status', { nothing: 1 }, 'conversation update-status permission'],
        ['PATCH', '/archive', { archived: true }, 'CONVERSATION_UPDATE_STATUS_OWN required'],
        ['DELETE', '', undefined, 'CONVERSATION_DELETE_ANY required']
    ])('%s %s without the permission is a 403 with no row', async (method, suffix, body, text) => {
        const response = await send(method, suffix, body, ['conversation.view.own']);

        expect(response.status).toBe(403);
        const { error } = await response.json();
        expect(error).toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining(text) });
        expect(rows()).toEqual([]);
    });

    it.each([
        ['block', 'CLOSED', 'conversation.block', 'conversation update-status permission'],
        ['update-status', 'BLOCKED', 'conversation.updateStatus', 'block permission required']
    ])('who may only %s gets a 403 with no row for %s', async (_only, status, family, text) => {
        const response = await send('PATCH', '/status', { status, blockReason: TEXT }, [
            `${family}.own`,
            `${family}.any`
        ]);

        expect(response.status).toBe(403);
        const { error } = await response.json();
        expect(error).toMatchObject({ code: 'FORBIDDEN', message: expect.stringContaining(text) });
        expect(rows()).toEqual([]);
    });

    it.each([
        'conversation.block.own',
        'conversation.block.any',
        'conversation.updateStatus.own',
        'conversation.updateStatus.any'
    ])('an invalid status is a recorded 400 for who holds %s', async (permission) => {
        const response = await send('PATCH', '/status', { status: 'NOPE' }, [permission]);

        expect(response.status).toBe(400);
        expect(rows()).toMatchObject([
            { statusCode: null, changedFields: ['status'] },
            { statusCode: 400 }
        ]);
    });

    it('records a change the service refused, with its code', async () => {
        vi.spyOn(ConversationService.prototype, 'archive').mockResolvedValue(
            serviceError('NOT_FOUND') as never
        );

        expect((await send('PATCH', '/archive', { archived: true })).status).toBe(404);
        expect(rows().at(-1)).toMatchObject({ action: 'archive', statusCode: 404 });
    });

    it('does not touch the conversation when it cannot be recorded', async () => {
        const archive = vi.spyOn(ConversationService.prototype, 'archive');
        register.recordAdminMutation.mockRejectedValue(new Error('down'));

        expect((await send('PATCH', '/archive', { archived: true })).status).toBe(503);
        expect(archive).not.toHaveBeenCalled();
    });

    it('records neither a read nor a request without a session', async () => {
        vi.spyOn(ConversationService.prototype, 'getUnreadCount').mockResolvedValue({
            data: { count: 0 }
        } as never);
        await send('GET', '');
        const anonymous = await app.request(`/api/v1/admin/conversations/${CONVERSATION_ID}`, {
            method: 'DELETE',
            headers: { 'user-agent': 'vitest' }
        });

        expect(anonymous.status).toBe(401);
        expect(rows()).toEqual([]);
    });
});
