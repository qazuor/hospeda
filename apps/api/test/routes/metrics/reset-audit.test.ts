/** HOS-3790 (AC-F7b-4.6): resetting the metrics leaves who did it. */
import { PermissionEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const register = vi.hoisted(() => ({ recordAdminMutation: vi.fn() }));
vi.mock('../../../src/middlewares/admin-mutation-audit.store', () => register);

import { initApp } from '../../../src/app';
import { ACTOR_ID, actorHeaders } from '../conversations/conversation-route-fixtures';

const app = initApp();
const reset = (permissions: readonly string[]) =>
    app.request('/api/v1/admin/metrics/reset', {
        method: 'POST',
        headers: actorHeaders({ role: 'ADMIN', permissions })
    });
const PANEL = [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.ACCESS_API_ADMIN];

describe('POST /api/v1/admin/metrics/reset (HOS-3790)', () => {
    beforeEach(() => {
        register.recordAdminMutation.mockReset().mockResolvedValue({ id: crypto.randomUUID() });
    });

    it('records the person, the intent and the result', async () => {
        const response = await reset([...PANEL, PermissionEnum.METRICS_RESET]);

        expect(response.status).toBe(200);
        const change = { actorId: ACTOR_ID, entity: 'metrics', action: 'reset', targetId: null };
        expect(register.recordAdminMutation.mock.calls).toMatchObject([
            [{ ...change, statusCode: null }],
            [{ ...change, statusCode: 200, intentId: expect.any(String) }]
        ]);
    });

    it('runs after the permission gate', async () => {
        expect((await reset(PANEL)).status).toBe(403);
        expect(register.recordAdminMutation).not.toHaveBeenCalled();
    });
});
