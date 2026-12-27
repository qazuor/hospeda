/**
 * Access rule of `/api/v1/admin/conversations` (HOS-4499).
 *
 * Every listing owner holds the `conversation.*.own` permissions, and these
 * handlers call the services with a system actor. So holding them must not be
 * enough: without panel access the router answers 403 before any handler runs.
 */

import { ConversationService, MessageService } from '@repo/service-core';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import { actorHeaders, CONVERSATION_ID } from '../conversation-route-fixtures.js';

const BASE = '/api/v1/admin/conversations';

const OWN_PERMISSIONS = [
    'conversation.view.own',
    'conversation.reply.own',
    'conversation.updateStatus.own',
    'conversation.block.own',
    // No owner holds it: it makes the DELETE case prove the panel gate, not the handler's own check.
    'conversation.delete.any'
];

const ROUTES: ReadonlyArray<readonly [string, string, Record<string, unknown> | undefined]> = [
    ['GET', `${BASE}/unread-count`, undefined],
    ['GET', BASE, undefined],
    ['GET', `${BASE}/${CONVERSATION_ID}`, undefined],
    ['POST', `${BASE}/${CONVERSATION_ID}/messages`, { body: 'Hola' }],
    ['PATCH', `${BASE}/${CONVERSATION_ID}/status`, { status: 'CLOSED' }],
    ['PATCH', `${BASE}/${CONVERSATION_ID}/archive`, { archived: true }],
    ['DELETE', `${BASE}/${CONVERSATION_ID}`, undefined]
];

describe('panel access of /api/v1/admin/conversations', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    const failure = { error: { code: 'NOT_FOUND', message: 'stub' } } as never;
    let calls: Array<ReturnType<typeof vi.spyOn>>;

    beforeEach(() => {
        calls = [
            vi.spyOn(ConversationService.prototype, 'getUnreadCount').mockResolvedValue(failure),
            vi.spyOn(ConversationService.prototype, 'listForOwner').mockResolvedValue(failure),
            vi.spyOn(ConversationService.prototype, 'getThread').mockResolvedValue(failure),
            vi.spyOn(ConversationService.prototype, 'updateStatus').mockResolvedValue(failure),
            vi.spyOn(ConversationService.prototype, 'archive').mockResolvedValue(failure),
            vi.spyOn(ConversationService.prototype, 'softDelete').mockResolvedValue(failure),
            vi.spyOn(MessageService.prototype, 'createMessage').mockResolvedValue(failure)
        ];
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    const send = (
        method: string,
        path: string,
        headers: Record<string, string>,
        body: Record<string, unknown> | undefined
    ) =>
        app.request(path, {
            method,
            headers: { ...headers, 'content-type': 'application/json' },
            ...(body ? { body: JSON.stringify(body) } : {})
        });

    it.each(ROUTES)('refuses a listing owner on %s %s', async (method, path, body) => {
        const headers = actorHeaders({ role: 'HOST', permissions: OWN_PERMISSIONS });

        const res = await send(method, path, headers, body);

        expect(res.status).toBe(403);
        for (const call of calls) expect(call).not.toHaveBeenCalled();
    });

    it('lets an operator with panel access reach the thread', async () => {
        const headers = actorHeaders({
            role: 'ADMIN',
            permissions: ['access.panelAdmin', 'conversation.view.any']
        });

        const res = await send('GET', `${BASE}/${CONVERSATION_ID}`, headers, undefined);

        expect(res.status).toBe(404);
        expect(ConversationService.prototype.getThread).toHaveBeenCalledOnce();
    });
});
