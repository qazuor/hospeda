/**
 * HOS-3829 (AC-F7b-16.3, 16.4, 16.6): confirming a direct email to a group. The REAL admin gate,
 * audit middleware, service and error formatter run; the database, the audit table and the mailer
 * are fake. The rows are proved in `test/integration/direct-email/group-send.test.ts`.
 */
import { DIRECT_EMAIL_GROUP_MAX_RECIPIENTS, PermissionEnum, RoleEnum } from '@repo/schemas';
import { DirectEmailGroupService } from '@repo/service-core';
import { ServiceError } from '@repo/service-core/types';
import { Hono } from 'hono';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    askedForService: vi.fn(),
    findSendIdentity: vi.fn(),
    createGroupSend: vi.fn(),
    resolveAudience: vi.fn(),
    record: vi.fn(),
    mail: vi.fn()
}));

vi.mock('../../../src/middlewares/admin-mutation-audit.store', () => ({
    recordAdminMutation: mocks.record
}));
vi.mock('../../../src/services/direct-email/direct-email-mailer', () => ({
    createDirectEmailMailer: () => ({ send: mocks.mail, renderHtml: vi.fn() })
}));
vi.mock('../../../src/routes/direct-email/_singletons', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/routes/direct-email/_singletons')>()),
    getDirectEmailGroupService: () => {
        mocks.askedForService();
        return new DirectEmailGroupService(
            {},
            {
                audienceService: { resolveAudience: mocks.resolveAudience },
                resolveFromEmail: () => 'from@example.com',
                messageModel: {
                    findSendIdentity: mocks.findSendIdentity,
                    createGroupSend: mocks.createGroupSend
                } as never,
                recipientModel: {} as never,
                groupSendModel: {} as never
            }
        );
    }
}));

import { createErrorHandler } from '../../../src/middlewares/response';
import { directEmailAdminRoutes } from '../../../src/routes/direct-email';
import type { AppBindings } from '../../../src/types';
import { env, validateApiEnv } from '../../../src/utils/env';
import { apiLogger } from '../../../src/utils/logger';
import { handleRouteError } from '../../../src/utils/response-helpers';

const URL = '/api/v1/admin/direct-emails/group';
const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MESSAGE_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const REVISION = 'a'.repeat(64);
const OTHER_REVISION = 'b'.repeat(64);
const EXCLUDED = {
    deleted: 0,
    banned: 0,
    internal: 1,
    unverified: 0,
    opted_out: 2,
    bounced: 0,
    recently_mailed: 0,
    duplicate_address: 0
};
const BODY = {
    segment: 'venue_published',
    subject: 'Asunto privado',
    bodyJson: {
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Texto privado' }] }]
    },
    expectedCount: 2,
    audienceRevision: REVISION,
    idempotencyKey: '33333333-3333-4333-8333-333333333333'
};
const PRIVATE = ['Asunto privado', 'Texto privado', '@people.test', 'admin@example.com'];

/** The people the group has right now. */
const audience = (people: number, revision = REVISION) => ({
    recipients: Array.from({ length: people }, (_, i) => ({
        userId: `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`,
        email: `p${i}@people.test`
    })),
    excluded: EXCLUDED,
    revision
});
const stored = (overrides: Record<string, unknown> = {}) => ({
    id: MESSAGE_ID,
    sentBy: ACTOR_ID,
    subject: BODY.subject,
    bodyJson: BODY.bodyJson,
    segmentKey: BODY.segment,
    audienceTotal: 2,
    ...overrides
});

async function post(
    input: {
        readonly body?: Record<string, unknown>;
        readonly permissions?: readonly PermissionEnum[];
    } = {}
) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use('*', async (c, next) => {
        c.set('actor', {
            id: ACTOR_ID,
            email: 'admin@example.com',
            name: 'Laura',
            roles: [RoleEnum.ADMIN],
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                ...(input.permissions ?? [PermissionEnum.DIRECT_EMAIL_SEND])
            ],
            emailVerified: true
        } as never);
        await next();
    });
    app.route('/api/v1/admin/direct-emails', directEmailAdminRoutes);
    const res = await app.request(URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(input.body ?? BODY)
    });
    return { status: res.status, json: await res.json() };
}

beforeAll(() => {
    validateApiEnv();
});
beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset();
    mocks.record.mockResolvedValue({ id: 'intent-1' });
    mocks.findSendIdentity.mockResolvedValue(null);
    mocks.createGroupSend.mockResolvedValue({ id: MESSAGE_ID });
    mocks.resolveAudience.mockResolvedValue(audience(2));
});
afterEach(() => {
    vi.restoreAllMocks();
});

describe('POST /group', () => {
    it('answers 201 with the id and the total, and leaves the sending to the cron', async () => {
        const { status, json } = await post();

        expect(status).toBe(201);
        expect(json.data).toEqual({ messageId: MESSAGE_ID, total: 2 });
        expect(mocks.createGroupSend).toHaveBeenCalledTimes(1);
        expect(mocks.mail).not.toHaveBeenCalled();
    });

    it('answers 200 with the stored send when the key repeats, and creates nothing', async () => {
        mocks.findSendIdentity.mockResolvedValue(stored());
        // The first request is already going out: the group is not the same any more.
        mocks.resolveAudience.mockResolvedValue(audience(0));

        const { status, json } = await post();

        expect(status).toBe(200);
        expect(json.data).toEqual({ messageId: MESSAGE_ID, total: 2 });
        expect(mocks.createGroupSend).not.toHaveBeenCalled();
    });

    it('answers 403 without DIRECT_EMAIL_SEND, at the gate', async () => {
        const { status } = await post({ permissions: [PermissionEnum.DIRECT_EMAIL_VIEW] });

        expect(status).toBe(403);
        expect(mocks.askedForService).not.toHaveBeenCalled();
        expect(mocks.record).not.toHaveBeenCalled();
    });

    it.each([
        ['a group outside the catalogue', { segment: 'everybody' }],
        ['no count', { expectedCount: undefined }],
        ['typed addresses', { recipients: ['a@people.test'] }],
        ['an empty body', { bodyJson: { type: 'doc', content: [] } }]
    ])('answers 400 for %s', async (_case, overrides) => {
        const { status, json } = await post({ body: { ...BODY, ...overrides } });

        expect(status).toBe(400);
        expect(json.error.code).toBe('VALIDATION_ERROR');
        expect(mocks.askedForService).not.toHaveBeenCalled();
    });

    it('allows as many requests per minute as the send to typed addresses', async () => {
        const previous = env.HOSPEDA_TESTING_RATE_LIMIT;
        Object.assign(env, { HOSPEDA_TESTING_RATE_LIMIT: true });
        // One fixed window: the clock must not cross into the next one half way.
        vi.useFakeTimers({ toFake: ['Date'], now: new Date('2031-01-01T00:00:10.000Z') });
        try {
            const statuses: number[] = [];
            for (let i = 0; i < 11; i += 1) statuses.push((await post()).status);
            expect(statuses).toEqual([...Array(10).fill(201), 429]);
        } finally {
            vi.useRealTimers();
            Object.assign(env, { HOSPEDA_TESTING_RATE_LIMIT: previous });
        }
    });
});

describe('POST /group: refusals, with debug errors off', () => {
    beforeEach(() => {
        expect(env.HOSPEDA_API_DEBUG_ERRORS).not.toBe(true);
    });

    it.each([
        ['more people', audience(3, OTHER_REVISION), 3],
        ['other people, as many as before', audience(2, OTHER_REVISION), 2]
    ])('answers 409 with the new numbers and nobody in them: %s', async (_case, now, count) => {
        mocks.resolveAudience.mockResolvedValue(now);

        const { status, json } = await post();

        expect(status).toBe(409);
        expect(json.error).toEqual({
            code: 'ALREADY_EXISTS',
            message: expect.any(String),
            reason: 'DIRECT_EMAIL_AUDIENCE_CHANGED',
            details: {
                recipientCount: count,
                excluded: EXCLUDED,
                audienceRevision: OTHER_REVISION
            }
        });
        expect(JSON.stringify(json)).not.toContain('@');
        expect(mocks.createGroupSend).not.toHaveBeenCalled();
        expect(mocks.mail).not.toHaveBeenCalled();
    });

    it.each([
        ['with people in them', { sample: [{ name: 'Ana', email: 'ana@people.test' }] }, true],
        ['of another shape', { recipientCount: 'ana@people.test' }, false]
    ])('publishes only the fields of the schema from details %s', async (_case, extra, valid) => {
        const numbers = { recipientCount: 3, excluded: EXCLUDED, audienceRevision: REVISION };
        vi.spyOn(DirectEmailGroupService.prototype, 'enqueue').mockResolvedValue({
            error: new ServiceError(
                'ALREADY_EXISTS' as never,
                'Changed',
                { ...numbers, ...extra },
                'DIRECT_EMAIL_AUDIENCE_CHANGED'
            )
        } as never);

        const { status, json } = await post();

        expect(status).toBe(409);
        expect(json.error.reason).toBe('DIRECT_EMAIL_AUDIENCE_CHANGED');
        expect(json.error.details).toEqual(valid ? numbers : undefined);
    });

    it.each([
        ['an empty group', 0, 'DIRECT_EMAIL_GROUP_EMPTY'],
        [
            'a group over the limit',
            DIRECT_EMAIL_GROUP_MAX_RECIPIENTS + 1,
            'DIRECT_EMAIL_GROUP_TOO_LARGE'
        ]
    ])('answers 422 for %s, without details', async (_case, people, reason) => {
        mocks.resolveAudience.mockResolvedValue(audience(people));

        const { status, json } = await post();

        expect(status).toBe(422);
        expect(json.error).toEqual({
            code: 'VALIDATION_ERROR',
            message: expect.any(String),
            reason
        });
        expect(mocks.createGroupSend).not.toHaveBeenCalled();
    });

    it('answers 409 while another group send goes out', async () => {
        mocks.createGroupSend.mockRejectedValue(
            new Error('failed', {
                cause: { code: '23505', constraint: 'direct_email_message_active_group_uidx' }
            })
        );

        const { status, json } = await post();

        expect(status).toBe(409);
        expect(json.error).toEqual({
            code: 'ALREADY_EXISTS',
            message: expect.any(String),
            reason: 'DIRECT_EMAIL_GROUP_IN_PROGRESS'
        });
    });

    it('answers 409 to a key that created another send', async () => {
        mocks.findSendIdentity.mockResolvedValue(stored({ subject: 'Otro' }));

        const { status, json } = await post();

        expect(status).toBe(409);
        expect(json.error.reason).toBe('DIRECT_EMAIL_IDEMPOTENCY_KEY_CONFLICT');
        expect(mocks.createGroupSend).not.toHaveBeenCalled();
    });

    it.each([
        ['another code with that reason', 'VALIDATION_ERROR', 'DIRECT_EMAIL_AUDIENCE_CHANGED', 400],
        ['that code with another reason', 'ALREADY_EXISTS', 'DIRECT_EMAIL_GROUP_IN_PROGRESS', 409],
        ['that code without a reason', 'ALREADY_EXISTS', undefined, 409],
        ['an ordinary bad request', 'VALIDATION_ERROR', undefined, 400]
    ])('keeps the details of %s private', async (_case, code, reason, status) => {
        const app = new Hono();
        app.get('/', (c) =>
            handleRouteError(
                new ServiceError(code as never, 'x', { secret: 'x@people.test' }, reason),
                c
            )
        );

        const res = await app.request('/');

        expect(res.status).toBe(status);
        expect((await res.json()).error).not.toHaveProperty('details');
    });
});

describe('POST /group: what stays written', () => {
    it('records who tried it and how it ended, with the names of the fields only', async () => {
        await post();
        mocks.resolveAudience.mockResolvedValue(audience(3, OTHER_REVISION));
        await post();

        const row = {
            actorId: ACTOR_ID,
            entity: 'direct-emails',
            action: 'send-group',
            targetId: null,
            changedFields: Object.keys(BODY),
            method: 'POST',
            routePath: URL
        };
        expect(mocks.record.mock.calls.map(([record]) => record)).toEqual([
            { ...row, statusCode: null },
            { ...row, statusCode: 201, intentId: 'intent-1' },
            { ...row, statusCode: null },
            { ...row, statusCode: 409, intentId: 'intent-1' }
        ]);
        for (const value of PRIVATE) {
            expect(JSON.stringify(mocks.record.mock.calls)).not.toContain(value);
        }
    });

    it('logs no subject, body or address, accepted or refused', async () => {
        const spies = (['debug', 'info', 'warn', 'error'] as const).map((level) =>
            vi.spyOn(apiLogger, level).mockImplementation(() => undefined as never)
        );

        await post();
        mocks.resolveAudience.mockResolvedValue(audience(3, OTHER_REVISION));
        await post();
        await post({ body: { ...BODY, expectedCount: 'x' } });

        const logged = JSON.stringify(spies.map((spy) => spy.mock.calls));
        expect(logged).toContain('ALREADY_EXISTS');
        for (const value of PRIVATE) expect(logged).not.toContain(value);
    });
});
