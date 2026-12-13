/**
 * HOS-2939 admin queue of WhatsApp link review requests: AC-12, AC-14, AC-15,
 * AC-16, AC-17 (view). The model and `resolveLinkReview` are spies, so what is
 * under test is the route contract: the permission gate runs before anything is
 * read, the reason is validated before anything changes, and the service
 * outcomes map to 404 / 409 with the right codes. `resolveLinkReview` has its
 * own suite (AC-13, AC-18 to AC-22).
 *
 * @module test/routes/whatsapp-assistant/link-reviews
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { anonymousHeaders } from './harness';

const { listMock, detailMock, resolveMock, supersedeMock } = vi.hoisted(() => ({
    supersedeMock: vi.fn(),
    listMock: vi.fn(),
    detailMock: vi.fn(),
    resolveMock: vi.fn()
}));

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    whatsappLinkReviewRequestModel: {
        list: listMock,
        findDetail: detailMock,
        supersedeStale: supersedeMock
    }
}));
vi.mock('../../../src/whatsapp/linking/link-review-resolve', () => ({
    resolveLinkReview: resolveMock
}));

const { initApp } = await import('../../../src/app.js');

const BASE = '/api/v1/admin/whatsapp-assistant/link-reviews';
const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const REQ_ID = '22222222-2222-4222-8222-222222222222';
const LINK_ID = '33333333-3333-4333-8333-333333333333';
const OLD_USER = '44444444-4444-4444-8444-444444444444';
const REASON = 'Checked the account with the owner by phone';

function adminHeaders(permissions: readonly PermissionEnum[]): Record<string, string> {
    return {
        'user-agent': 'vitest',
        accept: 'application/json',
        'content-type': 'application/json',
        'x-mock-actor-id': ADMIN_ID,
        'x-mock-actor-role': RoleEnum.ADMIN,
        'x-mock-actor-permissions': JSON.stringify(permissions)
    };
}

const REVIEWER = adminHeaders([
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.WHATSAPP_LINK_REVIEW_MANAGE
]);
const NOT_REVIEWER = adminHeaders([
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.AI_SETTINGS_MANAGE
]);

const requestRow = (overrides: Record<string, unknown> = {}) => ({
    id: REQ_ID,
    phoneE164: '+5493442123456',
    status: 'PENDING',
    requestedAt: new Date('2026-12-08T10:00:00Z'),
    requestedInboundId: null,
    requesterUserId: null,
    targetLinkId: LINK_ID,
    resolvedAt: null,
    resolvedBy: null,
    resolutionReason: null,
    requesterNotifiedAt: null,
    createdAt: new Date('2026-12-08T10:00:00Z'),
    updatedAt: new Date('2026-12-08T10:00:00Z'),
    ...overrides
});

const account = {
    id: OLD_USER,
    email: 'old@example.test',
    displayName: 'Old',
    lifecycleState: 'ACTIVE',
    deletedAt: null
};

const post = (
    app: ReturnType<typeof initApp>,
    action: string,
    headers: Record<string, string>,
    body: unknown
) =>
    app.request(`${BASE}/${REQ_ID}/${action}`, {
        method: 'POST',
        headers,
        body: JSON.stringify(body)
    });

describe('admin WhatsApp link reviews', () => {
    const app = initApp();

    beforeEach(() => {
        listMock.mockReset();
        supersedeMock.mockReset();
        supersedeMock.mockResolvedValue(0);
        detailMock.mockReset();
        resolveMock.mockReset();
        listMock.mockResolvedValue({
            items: [
                { request: requestRow(), activeLinkLinkedAt: new Date('2026-11-01T00:00:00Z') }
            ],
            total: 1
        });
        detailMock.mockResolvedValue({
            request: requestRow(),
            activeLink: { id: LINK_ID, linkedAt: new Date('2026-11-01T00:00:00Z') },
            activeLinkAccount: account,
            requesterAccount: null
        });
        resolveMock.mockResolvedValue({ status: 'resolved', id: REQ_ID, outcome: 'REVOKED' });
    });

    describe('AC-12: permission gate before any read', () => {
        it.each([
            ['GET', BASE],
            ['GET', `${BASE}/${REQ_ID}`],
            ['POST', `${BASE}/${REQ_ID}/revoke`],
            ['POST', `${BASE}/${REQ_ID}/reject`]
        ])('%s %s answers 401 without a session and 403 without the permission', async (method, url) => {
            const init = (headers: Record<string, string>) => ({
                method,
                headers,
                ...(method === 'POST' ? { body: JSON.stringify({ reason: REASON }) } : {})
            });
            expect(
                (
                    await app.request(
                        url,
                        init({ ...anonymousHeaders(), 'content-type': 'application/json' })
                    )
                ).status
            ).toBe(401);
            expect((await app.request(url, init(NOT_REVIEWER))).status).toBe(403);
            expect(listMock).not.toHaveBeenCalled();
            expect(supersedeMock).not.toHaveBeenCalled();
            expect(detailMock).not.toHaveBeenCalled();
            expect(resolveMock).not.toHaveBeenCalled();
        });

        it('403 comes before 400: a forbidden actor with an empty reason learns nothing', async () => {
            const res = await post(app, 'revoke', NOT_REVIEWER, { reason: '' });
            expect(res.status).toBe(403);
        });
    });

    it('lists PENDING by default, with the notice flag', async () => {
        const res = await app.request(BASE, { headers: REVIEWER });
        expect(res.status).toBe(200);
        const body = (await res.json()) as {
            data: {
                items: Array<{ status: string; whatsappNoticePending: boolean }>;
                total: number;
            };
        };
        expect(listMock).toHaveBeenCalledWith({ status: 'PENDING', page: 1, pageSize: 20 });
        // Spec 6.3: stale PENDING rows are persisted SUPERSEDED BEFORE the filter runs.
        expect(supersedeMock).toHaveBeenCalledWith({ now: expect.any(Date) });
        expect(supersedeMock.mock.invocationCallOrder[0]).toBeLessThan(
            listMock.mock.invocationCallOrder[0] ?? 0
        );
        expect(body.data.total).toBe(1);
        expect(body.data.items[0]).toMatchObject({
            status: 'PENDING',
            whatsappNoticePending: false
        });
    });

    it('AC-17: a PENDING request whose number has no active link is shown SUPERSEDED and not resolvable', async () => {
        detailMock.mockResolvedValue({
            request: requestRow(),
            activeLink: null,
            activeLinkAccount: null,
            requesterAccount: null
        });
        const res = await app.request(`${BASE}/${REQ_ID}`, { headers: REVIEWER });
        const body = (await res.json()) as { data: { status: string; canResolve: boolean } };
        expect(body.data).toMatchObject({ status: 'SUPERSEDED', canResolve: false });
    });

    it('the detail shows the account holding the number and a pending WhatsApp notice', async () => {
        detailMock.mockResolvedValue({
            request: requestRow({
                status: 'REVOKED',
                resolvedAt: new Date(),
                resolvedBy: ADMIN_ID,
                resolutionReason: REASON
            }),
            activeLink: null,
            activeLinkAccount: null,
            requesterAccount: account
        });
        const res = await app.request(`${BASE}/${REQ_ID}`, { headers: REVIEWER });
        const body = (await res.json()) as { data: Record<string, unknown> };
        expect(body.data).toMatchObject({
            status: 'REVOKED',
            whatsappNoticePending: true,
            canResolve: false,
            requesterAccount: { id: OLD_USER, deleted: false }
        });
    });

    it('the detail sweeps only its own request before reading it', async () => {
        await app.request(`${BASE}/${REQ_ID}`, { headers: REVIEWER });
        expect(supersedeMock).toHaveBeenCalledWith({ now: expect.any(Date), id: REQ_ID });
    });

    it('AC-16: an unknown id answers 404 NOT_FOUND', async () => {
        detailMock.mockResolvedValue(null);
        const res = await app.request(`${BASE}/${REQ_ID}`, { headers: REVIEWER });
        expect(res.status).toBe(404);
        resolveMock.mockResolvedValue({ status: 'not_found' });
        const resolveRes = await post(app, 'revoke', REVIEWER, { reason: REASON });
        expect(resolveRes.status).toBe(404);
        expect(((await resolveRes.json()) as { error: { code: string } }).error.code).toBe(
            'NOT_FOUND'
        );
    });

    it.each([
        ['missing', {}],
        ['empty', { reason: '' }],
        ['too short', { reason: 'short' }],
        ['only spaces', { reason: '            ' }],
        ['too long', { reason: 'x'.repeat(501) }]
    ])('AC-14: a %s reason answers 400 and changes nothing', async (_name, body) => {
        for (const action of ['revoke', 'reject']) {
            const res = await post(app, action, REVIEWER, body);
            expect(res.status).toBe(400);
        }
        expect(resolveMock).not.toHaveBeenCalled();
    });

    it.each([
        'revoke',
        'reject'
    ] as const)('%s passes the action, the admin and the trimmed reason', async (action) => {
        resolveMock.mockResolvedValue({
            status: 'resolved',
            id: REQ_ID,
            outcome: action === 'revoke' ? 'REVOKED' : 'REJECTED'
        });
        const res = await post(app, action, REVIEWER, { reason: `  ${REASON}  ` });
        expect(res.status).toBe(200);
        expect(resolveMock).toHaveBeenCalledWith(
            expect.objectContaining({
                requestId: REQ_ID,
                action,
                actorId: ADMIN_ID,
                reason: REASON
            })
        );
        const body = (await res.json()) as { data: { status: string } };
        expect(body.data.status).toBe(action === 'revoke' ? 'REVOKED' : 'REJECTED');
    });

    it('AC-15: an already resolved request answers 409 LINK_REVIEW_NOT_PENDING', async () => {
        resolveMock.mockResolvedValue({ status: 'not_pending', current: 'REJECTED' });
        const res = await post(app, 'revoke', REVIEWER, { reason: REASON });
        expect(res.status).toBe(409);
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe(
            'LINK_REVIEW_NOT_PENDING'
        );
    });
});
