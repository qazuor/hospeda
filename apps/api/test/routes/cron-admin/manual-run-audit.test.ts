/** HOS-3797 (AC-F7b-8.3): a run started by hand says who started it and which job it was. */
import { PermissionEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ recordAdminMutation: vi.fn(), runCronJob: vi.fn() }));
vi.mock('../../../src/middlewares/admin-mutation-audit.store', () => ({
    recordAdminMutation: mocks.recordAdminMutation
}));
vi.mock('../../../src/cron/run-cron-job', () => ({ runCronJob: mocks.runCronJob }));

import { initApp } from '../../../src/app';
import { cronJobs } from '../../../src/cron/registry';
import { ACTOR_ID, actorHeaders } from '../conversations/conversation-route-fixtures';

const app = initApp();
const job = cronJobs.find((candidate) => candidate.enabled && !candidate.exclusive);

describe('POST /api/v1/admin/cron/{jobName} in the audit register (HOS-3797)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.recordAdminMutation.mockResolvedValue({ id: crypto.randomUUID() });
        mocks.runCronJob.mockResolvedValue({
            started: true,
            runId: crypto.randomUUID(),
            completion: Promise.resolve({
                success: true,
                message: 'ok',
                processed: 0,
                errors: 0,
                durationMs: 1
            })
        });
    });

    it('names the person and the job', async () => {
        const response = await app.request(`/api/v1/admin/cron/${job?.name}`, {
            method: 'POST',
            headers: actorHeaders({
                role: 'ADMIN',
                permissions: [
                    PermissionEnum.ACCESS_PANEL_ADMIN,
                    PermissionEnum.ACCESS_API_ADMIN,
                    PermissionEnum.SYSTEM_MAINTENANCE_MODE
                ]
            })
        });

        expect(response.status).toBeLessThan(300);
        expect(mocks.runCronJob).toHaveBeenCalledOnce();
        const run = { actorId: ACTOR_ID, entity: 'cron', action: 'run', targetId: job?.name };
        expect(mocks.recordAdminMutation.mock.calls).toMatchObject([
            [{ ...run, statusCode: null }],
            [{ ...run, statusCode: response.status }]
        ]);
    });
});
