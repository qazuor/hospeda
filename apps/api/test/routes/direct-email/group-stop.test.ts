/**
 * HOS-3831 (AC-F7b-16.9): stopping a direct email to a group. The REAL admin gate, the REAL
 * audit middleware and the REAL service run; the database and the audit table are fake. The SQL
 * is proved in `packages/service-core/test/integration/services/direct-email-group-stop.test.ts`.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { DirectEmailGroupService } from '@repo/service-core';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    askedForService: vi.fn(),
    stop: vi.fn(),
    findGroupProgress: vi.fn(),
    record: vi.fn()
}));

vi.mock('../../../src/middlewares/admin-mutation-audit.store', () => ({
    recordAdminMutation: mocks.record
}));
vi.mock('../../../src/routes/direct-email/_singletons', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/routes/direct-email/_singletons')>()),
    getDirectEmailGroupService: () => {
        mocks.askedForService();
        return new DirectEmailGroupService(
            {},
            {
                audienceService: { resolveAudience: vi.fn() },
                resolveFromEmail: () => 'from@example.com',
                messageModel: {} as never,
                recipientModel: { findGroupProgress: mocks.findGroupProgress } as never,
                groupSendModel: { stop: mocks.stop } as never
            }
        );
    }
}));

import { createErrorHandler } from '../../../src/middlewares/response';
import { directEmailAdminRoutes } from '../../../src/routes/direct-email';
import type { AppBindings } from '../../../src/types';

const ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const URL = `/api/v1/admin/direct-emails/${ID}/stop`;

/** State of the only message: `null` for one sent to typed addresses. */
let groupStatus: string | null;

function post(input: { readonly url?: string; readonly permission?: PermissionEnum } = {}) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use('*', async (c, next) => {
        c.set('actor', {
            id: ACTOR_ID,
            roles: [RoleEnum.ADMIN],
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                input.permission ?? PermissionEnum.DIRECT_EMAIL_SEND
            ],
            emailVerified: true
        });
        await next();
    });
    app.route('/api/v1/admin/direct-emails', directEmailAdminRoutes);
    return app.request(input.url ?? URL, { method: 'POST' });
}

beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset();
    groupStatus = 'queued';
    mocks.record.mockResolvedValue({ id: 'intent-1' });
    mocks.stop.mockImplementation(async () => {
        if (groupStatus !== 'queued' && groupStatus !== 'sending') return false;
        groupStatus = 'stopped';
        return true;
    });
    mocks.findGroupProgress.mockImplementation(async () => groupStatus && { groupStatus });
});

describe('POST /{id}/stop', () => {
    it.each(['queued', 'sending'])('stops a send that is %s', async (status) => {
        groupStatus = status;

        const res = await post();

        expect(res.status).toBe(200);
        expect((await res.json()).data).toEqual({ groupStatus: 'stopped' });
        expect(mocks.stop).toHaveBeenCalledWith(
            expect.objectContaining({ messageId: ID, reason: 'operator' })
        );
    });

    it('answers 409 the second time', async () => {
        await post();

        const res = await post();

        expect(res.status).toBe(409);
        expect((await res.json()).error).toMatchObject({
            code: 'ALREADY_EXISTS',
            reason: 'DIRECT_EMAIL_GROUP_ALREADY_OVER'
        });
    });

    it('answers 409 for a send that already finished', async () => {
        groupStatus = 'done';
        expect((await post()).status).toBe(409);
    });

    it('answers 404 for an email sent to typed addresses', async () => {
        groupStatus = null;

        const res = await post();

        expect(res.status).toBe(404);
        expect((await res.json()).error).toMatchObject({
            code: 'NOT_FOUND',
            reason: 'DIRECT_EMAIL_NOT_FOUND'
        });
    });

    it('answers 403 without DIRECT_EMAIL_SEND, at the gate', async () => {
        expect((await post({ permission: PermissionEnum.DIRECT_EMAIL_VIEW })).status).toBe(403);
        expect(mocks.askedForService).not.toHaveBeenCalled();
        expect(mocks.record).not.toHaveBeenCalled();
    });

    it('answers 400 for an id that is not a UUID', async () => {
        expect((await post({ url: URL.replace(ID, 'nope') })).status).toBe(400);
        expect(mocks.askedForService).not.toHaveBeenCalled();
    });

    it('records who tried it and how it ended, also when it is refused', async () => {
        await post();
        await post();

        const row = {
            actorId: ACTOR_ID,
            entity: 'direct-emails',
            action: 'stop',
            targetId: ID,
            changedFields: [],
            method: 'POST'
        };
        const results = mocks.record.mock.calls.map(([record]) => record);
        expect(results).toEqual([
            expect.objectContaining({ ...row, statusCode: null }),
            expect.objectContaining({ ...row, statusCode: 200, intentId: 'intent-1' }),
            expect.objectContaining({ ...row, statusCode: null }),
            expect.objectContaining({ ...row, statusCode: 409, intentId: 'intent-1' })
        ]);
    });
});
