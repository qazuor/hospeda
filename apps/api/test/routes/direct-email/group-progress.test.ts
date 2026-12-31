/**
 * HOS-3835 (AC-F7b-16.8): the progress of a direct email to a group. The REAL admin gate, the
 * REAL service and the REAL response schemas run; only the database reads are fake. The SQL is
 * proved in `packages/db/test/integration/direct-email-group-progress.integration.test.ts`.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { DirectEmailGroupService } from '@repo/service-core';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getMessageById: vi.fn(),
    askedForService: vi.fn(),
    findGroupProgress: vi.fn(),
    findGroupPage: vi.fn()
}));

vi.mock('../../../src/routes/direct-email/_singletons', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/routes/direct-email/_singletons')>()),
    getDirectEmailMessageService: () => ({ getById: mocks.getMessageById }),
    getDirectEmailGroupService: () => {
        mocks.askedForService();
        return new DirectEmailGroupService(
            {},
            {
                audienceService: { resolveAudience: vi.fn() },
                resolveFromEmail: () => 'from@example.com',
                messageModel: {} as never,
                groupSendModel: {} as never,
                recipientModel: {
                    findGroupProgress: mocks.findGroupProgress,
                    findGroupPage: mocks.findGroupPage
                } as never
            }
        );
    }
}));

import { createErrorHandler } from '../../../src/middlewares/response';
import { directEmailAdminRoutes } from '../../../src/routes/direct-email';
import type { AppBindings } from '../../../src/types';

const ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const BASE = `/api/v1/admin/direct-emails/${ID}`;
const BOTH = [`${BASE}/progress`, `${BASE}/recipients`];
const TOKEN = 'secret-opt-out-token';
const SENT_AT = '2026-12-20T12:00:00.000Z';

const PROGRESS = {
    groupStatus: 'stopped',
    stopReason: 'provider_errors',
    segment: 'venue_published',
    total: 37,
    counts: {
        pending: 0,
        sending: 0,
        uncertain: 2,
        sent: 9,
        delivered: 6,
        opened: 4,
        bounced: 1,
        failed: 8,
        suppressed: 2,
        not_sent: 5
    },
    finishedAt: new Date(SENT_AT)
};

const person = (email: string) => ({
    id: ID,
    messageId: ID,
    email,
    status: 'uncertain',
    providerMessageId: null,
    errorMessage: null,
    sentAt: new Date(SENT_AT),
    deliveredAt: null,
    openedAt: null,
    bouncedAt: null
});

function request(url: string, permission = PermissionEnum.DIRECT_EMAIL_VIEW) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use('*', async (c, next) => {
        c.set('actor', {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, permission],
            emailVerified: true
        });
        await next();
    });
    app.route('/api/v1/admin/direct-emails', directEmailAdminRoutes);
    return app.request(url);
}

beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset();
    mocks.findGroupProgress.mockResolvedValue(PROGRESS);
    mocks.findGroupPage.mockResolvedValue({ items: [person('ana@example.com')], total: 37 });
});

describe('both routes', () => {
    it.each(BOTH)('GET %s answers 403 without DIRECT_EMAIL_VIEW, at the gate', async (url) => {
        expect((await request(url, PermissionEnum.DIRECT_EMAIL_SEND)).status).toBe(403);
        expect(mocks.askedForService).not.toHaveBeenCalled();
    });

    it.each(BOTH)('GET %s answers 404 for an email sent to typed addresses', async (url) => {
        mocks.findGroupProgress.mockResolvedValue(null);
        mocks.findGroupPage.mockResolvedValue(null);

        const res = await request(url);

        expect(res.status).toBe(404);
        expect((await res.json()).error).toMatchObject({
            code: 'NOT_FOUND',
            reason: 'DIRECT_EMAIL_NOT_FOUND'
        });
    });

    it.each(BOTH)('GET %s is not read as the detail, and no cache stores it', async (url) => {
        const res = await request(url);
        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        expect(mocks.getMessageById).not.toHaveBeenCalled();
    });

    it.each(BOTH)('GET %s answers 400 for an id that is not a UUID', async (url) => {
        expect((await request(url.replace(ID, 'nope'))).status).toBe(400);
        expect(mocks.askedForService).not.toHaveBeenCalled();
    });
});

describe('GET /{id}/progress', () => {
    it('answers the state and counts that add up to the audience', async () => {
        const { data } = await (await request(`${BASE}/progress`)).json();

        expect(data).toEqual({ ...PROGRESS, finishedAt: SENT_AT });
        const counts: number[] = Object.values(data.counts);
        expect(counts.reduce((sum, n) => sum + n, 0)).toBe(data.total);
        expect(data.counts.uncertain).toBe(2);
        expect(mocks.findGroupProgress).toHaveBeenCalledWith(
            expect.objectContaining({ messageId: ID })
        );
    });
});

describe('GET /{id}/recipients', () => {
    it('pages and filters', async () => {
        const res = await request(`${BASE}/recipients?status=uncertain&page=2&pageSize=10`);

        const { data } = await res.json();
        expect(data.items).toEqual([{ ...person('ana@example.com'), sentAt: SENT_AT }]);
        expect(data.pagination).toEqual({
            page: 2,
            pageSize: 10,
            total: 37,
            totalPages: 4,
            hasNextPage: true,
            hasPreviousPage: true
        });
        expect(mocks.findGroupPage).toHaveBeenCalledWith({
            messageId: ID,
            page: 2,
            pageSize: 10,
            status: 'uncertain',
            tx: undefined
        });
    });

    it('never answers the opt-out token, even if a read brought it', async () => {
        mocks.findGroupPage.mockResolvedValue({
            items: [{ ...person('ana@example.com'), optOutToken: TOKEN, opt_out_token: TOKEN }],
            total: 1
        });

        const text = await (await request(`${BASE}/recipients`)).text();

        expect(text).toContain('ana@example.com');
        expect(text).not.toContain(TOKEN);
        expect(text).not.toMatch(/opt_?out/i);
    });

    it.each([
        'status=everything',
        'pageSize=101',
        'page=0',
        'limit=5'
    ])('answers 400 for ?%s', async (query) => {
        expect((await request(`${BASE}/recipients?${query}`)).status).toBe(400);
        expect(mocks.findGroupPage).not.toHaveBeenCalled();
    });
});
