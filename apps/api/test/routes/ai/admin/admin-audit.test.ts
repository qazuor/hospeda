/**
 * HOS-3790 (AC-F7b-4.6): the hand-mounted AI routes leave their row, with field names only
 * and after the permission gate. An invalid body is enough: it is recorded with its 400 and
 * no provider is called.
 */
import { PermissionEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const register = vi.hoisted(() => ({ recordAdminMutation: vi.fn() }));
vi.mock('../../../../src/middlewares/admin-mutation-audit.store', () => register);
const createConfiguredAiService = vi.hoisted(() => vi.fn());
vi.mock('../../../../src/services/ai-service.factory.js', () => ({ createConfiguredAiService }));

import { initApp } from '../../../../src/app';
import { ACTOR_ID, actorHeaders } from '../../conversations/conversation-route-fixtures';

const app = initApp();
const send = (
    method: string,
    path: string,
    body: unknown,
    permissions = Object.values(PermissionEnum)
) =>
    app.request(`/api/v1/admin/ai${path}`, {
        method,
        headers: actorHeaders({ role: 'ADMIN', permissions, json: true }),
        body: JSON.stringify(body)
    });

describe('admin AI routes reach the audit register (HOS-3790)', () => {
    beforeEach(() => {
        register.recordAdminMutation.mockReset().mockResolvedValue({ id: crypto.randomUUID() });
    });

    it.each([
        ['POST', '/translate', 'translate', 'entityType'],
        ['POST', '/translate/batch', 'translate-batch', 'entityType'],
        ['PUT', '/translate/override', 'translate-override', 'entityType'],
        ['POST', '/post-generate', 'post-generate', 'topic']
    ])('%s %s is recorded as %s', async (method, path, action, field) => {
        const response = await send(method, path, { [field]: { secret: 'ana@example.com' } });

        expect(response.status).toBe(400);
        const change = {
            actorId: ACTOR_ID,
            entity: 'ai',
            action,
            changedFields: [field],
            routePath: `/api/v1/admin/ai${path}`
        };
        expect(register.recordAdminMutation.mock.calls).toMatchObject([
            [{ ...change, statusCode: null }],
            [{ ...change, statusCode: 400 }]
        ]);
        expect(JSON.stringify(register.recordAdminMutation.mock.calls)).not.toContain('ana@');
        expect(createConfiguredAiService).not.toHaveBeenCalled();
    });

    it.each([
        ['POST', '/translate'],
        ['POST', '/translate/batch'],
        ['PUT', '/translate/override'],
        ['POST', '/post-generate']
    ])('%s %s without the permission is a 403 with no row', async (method, path) => {
        const panelOnly = [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.ACCESS_API_ADMIN];
        expect((await send(method, path, {}, panelOnly)).status).toBe(403);
        expect((await send(method, path, {}, [])).status).toBe(403);
        expect(register.recordAdminMutation).not.toHaveBeenCalled();
    });
});
