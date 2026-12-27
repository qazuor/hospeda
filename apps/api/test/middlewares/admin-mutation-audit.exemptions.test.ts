/** HOS-3797 (AC-F7b-4.5): a read sent as POST leaves no row; what looks like one does. */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const register = vi.hoisted(() => ({ recordAdminMutation: vi.fn() }));
vi.mock('../../src/middlewares/admin-mutation-audit.store', () => register);

import { findAdminAuditExemption } from '../../src/middlewares/admin-mutation-audit.exemptions';
import { z } from '../../src/utils/zod';
import { buildAuditedApp, CLIENT_ID } from '../helpers/admin-mutation-audit-app';

const post = ({ mountAt, path }: { readonly mountAt: string; readonly path: string }) =>
    buildAuditedApp({
        mountAt,
        route: { method: 'post', path, requestParams: undefined, requestBody: z.object({}) }
    }).send({ method: 'POST', path: `${mountAt}${path.replace('{id}', CLIENT_ID)}`, body: {} });

describe('admin audit exemptions (HOS-3797)', () => {
    beforeEach(() => {
        register.recordAdminMutation.mockReset().mockResolvedValue({ id: crypto.randomUUID() });
    });

    it.each([
        ['/api/v1/admin/accommodations', '/batch'],
        ['/api/v1/admin/commercial-proposals', '/{id}/versions/{number}/email-preview'],
        ['/api/v1/admin/direct-emails', '/check-recipients'],
        ['/api/v1/admin/newsletter', '/schedules/{id}/simulate']
    ])('%s%s runs and leaves no row', async (mountAt, path) => {
        expect((await post({ mountAt, path })).status).toBe(201);
        expect(register.recordAdminMutation).not.toHaveBeenCalled();
    });

    it.each([
        ['/api/v1/admin/direct-emails', '/test-send'],
        ['/api/v1/admin/newsletter', '/schedules/{id}/simulate/test-send'],
        ['/api/v1/admin/content-moderation', '/terms/batch'],
        ['/api/v1/admin/ai', '/credentials/sync-models/preview'],
        ['/api/v1/admin/accommodations', '/batch/other']
    ])('%s%s is recorded', async (mountAt, path) => {
        expect((await post({ mountAt, path })).status).toBe(201);
        expect(register.recordAdminMutation).toHaveBeenCalledTimes(2);
    });

    it('exempts the POST and no other method of the same address', () => {
        const routePath = '/api/v1/admin/accommodations/batch';
        expect(findAdminAuditExemption({ method: 'POST', routePath })).toBeDefined();
        expect(findAdminAuditExemption({ method: 'DELETE', routePath })).toBeUndefined();
    });
});
