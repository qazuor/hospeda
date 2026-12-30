import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../../src/middlewares/response';
import { adminOutgoingMailRoutes } from '../../../src/routes/outgoing-mail/admin';
import { injectClock } from '../../../src/utils/clock';
import { createRouter } from '../../../src/utils/create-app';

const mocks = vi.hoisted(() => ({ resend: vi.fn(), record: vi.fn() }));
vi.mock('@repo/service-core', async (original) => ({
    ...(await original<typeof import('@repo/service-core')>()),
    resendOutgoingMail: mocks.resend
}));
vi.mock('../../../src/middlewares/admin-mutation-audit.store', () => ({
    recordAdminMutation: mocks.record
}));

const actorId = crypto.randomUUID();
const originalId = `outbox:${crypto.randomUUID()}`;
const newId = `outbox:${crypto.randomUUID()}`;
const requestId = crypto.randomUUID();
const path = `/api/v1/admin/outgoing-mail/${originalId}/resend`;

beforeEach(() => {
    vi.resetAllMocks();
    mocks.record.mockResolvedValue({ id: crypto.randomUUID() });
    injectClock({ clock: { now: () => new Date('2026-12-01T12:00:00Z') } });
});

function post({
    allowed = true,
    body = { requestId }
}: {
    allowed?: boolean;
    body?: unknown;
} = {}) {
    const app = createRouter();
    app.onError(createErrorHandler());
    app.use('*', async (ctx, next) => {
        ctx.set('actor', {
            id: actorId,
            roles: [RoleEnum.ADMIN],
            permissions: [
                PermissionEnum.ACCESS_API_ADMIN,
                ...(allowed ? [PermissionEnum.DIRECT_EMAIL_SEND] : [])
            ]
        });
        await next();
    });
    app.route('/api/v1/admin/outgoing-mail', adminOutgoingMailRoutes);
    return app.request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
    });
}

it('checks permission before body shape and does not call the service for either refusal', async () => {
    expect((await post({ allowed: false, body: {} })).status).toBe(403);
    expect((await post({ body: {} })).status).toBe(400);
    expect(mocks.resend).not.toHaveBeenCalled();
});

it.each([
    ['missing', 404, 'NOT_FOUND', undefined],
    ['not-resendable', 422, 'VALIDATION_ERROR', 'MAIL_NOT_RESENDABLE'],
    ['bounced', 409, 'ALREADY_EXISTS', 'MAIL_ADDRESS_BOUNCED'],
    ['closed', 409, 'ALREADY_EXISTS', 'MAIL_ACCOUNT_CLOSED'],
    ['queued', 409, 'ALREADY_EXISTS', 'MAIL_STILL_QUEUED']
] as const)('reports the %s contract', async (kind, status, code, reason) => {
    mocks.resend.mockResolvedValue({ kind });
    const response = await post();
    expect(response.status).toBe(status);
    const { error } = await response.json();
    expect(error.code).toBe(code);
    expect(error.reason).toBe(reason);
});

it.each([
    false,
    true
])('returns the queued ID and audits the acting operator (retry: %s)', async (alreadyQueued) => {
    mocks.resend.mockResolvedValue({ kind: 'success', id: newId, alreadyQueued });
    const response = await post();
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({ id: newId, alreadyQueued });
    expect(mocks.resend).toHaveBeenCalledWith(
        expect.objectContaining({
            id: originalId,
            requestId,
            actor: expect.objectContaining({ id: actorId })
        })
    );
    expect(mocks.record).toHaveBeenLastCalledWith(
        expect.objectContaining({
            actorId,
            action: 'resend',
            entity: 'outgoing-mail',
            targetId: originalId,
            statusCode: 200,
            changedFields: alreadyQueued ? [] : expect.arrayContaining(['resentFromId'])
        })
    );
});
