/**
 * HOS-3217 F2 (T-15): admin routes of the personal access links over HTTP.
 *
 * The routes and `PublicStatsAccessLinkService` are real; the model is an
 * in-memory stand-in so create, list and revoke exercise the real hashing,
 * state derivation and permission gate.
 */

import { createHash } from 'node:crypto';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../src/middlewares/response';
import { createRouter } from '../../src/utils/create-app';

type Row = Record<string, unknown> & { id: string; tokenHash: string; revokedAt: Date | null };

const { rows, modelMock } = vi.hoisted(() => {
    const rows: Row[] = [];
    const modelMock = {
        insertLink: vi.fn(async ({ values }: { values: Record<string, unknown> }) => {
            const row = {
                id: crypto.randomUUID(),
                revokedAt: null,
                revokedBy: null,
                firstOpenedAt: null,
                lastOpenedAt: null,
                openCount: 0,
                ...values
            } as unknown as Row;
            rows.push(row);
            return row;
        }),
        listWithCreator: vi.fn(async () => rows.map((r) => ({ ...r, createdByName: 'Ana' }))),
        findByIdWithCreator: vi.fn(async ({ id }: { id: string }) => {
            const r = rows.find((x) => x.id === id);
            return r ? { ...r, createdByName: 'Ana' } : undefined;
        }),
        revoke: vi.fn(async ({ id, now }: { id: string; now: Date }) => {
            const r = rows.find((x) => x.id === id);
            if (r && r.revokedAt === null) r.revokedAt = now;
            return r;
        })
    };
    return { rows, modelMock };
});

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        PublicStatsAccessLinkService: vi.fn().mockImplementation(function (config: unknown) {
            return new actual.PublicStatsAccessLinkService(
                config as ConstructorParameters<typeof actual.PublicStatsAccessLinkService>[0],
                { links: modelMock } as never
            );
        })
    };
});
vi.mock('../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const mockActor = {
    id: ADMIN_ID,
    roles: [RoleEnum.SUPER_ADMIN],
    permissions: [] as string[],
    emailVerified: true,
    _isSystemActor: false
};
vi.mock('../../src/utils/actor.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/utils/actor.js')>();
    return { ...actual, getActorFromContext: () => mockActor };
});

const BASE = '/api/v1/admin/public-stats';

async function request(path: string, init?: RequestInit): Promise<Response> {
    const { adminPublicStatsRoutes } = await import('../../src/routes/public-stats/admin/index.js');
    const app = createRouter();
    app.onError(createErrorHandler());
    app.route(BASE, adminPublicStatsRoutes);
    return app.request(`${BASE}${path}`, {
        ...init,
        headers: { 'content-type': 'application/json', 'user-agent': 'vitest' }
    });
}

const create = (body: unknown) => request('/links', { method: 'POST', body: JSON.stringify(body) });
const dataOf = async (r: Response) => ((await r.json()) as { data: Record<string, unknown> }).data;

beforeEach(() => {
    rows.length = 0;
    for (const m of Object.values(modelMock)) m.mockClear();
    mockActor.permissions = [
        PermissionEnum.ACCESS_PANEL_ADMIN,
        PermissionEnum.ANALYTICS_TRACKING_MODE_MANAGE
    ];
});

describe('POST /links (AC-23)', () => {
    it('shows the token once, stores only its hash and hint, and forbids caching', async () => {
        const response = await create({ label: 'Hotel Sol', expiresInDays: 90 });
        const data = await dataOf(response);

        expect(response.status).toBe(201);
        expect(response.headers.get('Cache-Control')).toBe('private, no-store');
        const token = data.token as string;
        expect(token).toMatch(/^hst_[A-Za-z0-9_-]{43}$/);
        const stored = rows[0] as Row;
        expect(stored.tokenHash).toBe(createHash('sha256').update(token).digest('hex'));
        expect(stored.tokenHint).toBe(token.slice(-4));
        expect(JSON.stringify(stored)).not.toContain(token);
        expect(data.status).toBe('active');
    });

    it('defaults to 30 days and refuses an unsupported expiry or a blank label with 400', async () => {
        const ok = await dataOf(await create({ label: 'X' }));
        const days =
            (Date.parse(ok.expiresAt as string) - Date.parse(ok.createdAt as string)) / 86_400_000;
        expect(Math.round(days)).toBe(30);
        expect((await create({ label: 'X', expiresInDays: 45 })).status).toBe(400);
        expect((await create({ label: '  ' })).status).toBe(400);
    });

    it('answers 403 without the permission, even with only the recorder permission', async () => {
        mockActor.permissions = [
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ANALYTICS_SESSION_RECORDING_MANAGE
        ];
        expect((await create({ label: 'X' })).status).toBe(403);
        expect(modelMock.insertLink).not.toHaveBeenCalled();
    });
});

describe('GET /links (AC-30)', () => {
    it('lists label, hint, creator, state, expiry and openings, never the token', async () => {
        const created = await dataOf(await create({ label: 'Hotel Sol' }));
        const response = await request('/links');
        const list = await dataOf(response);
        const text = JSON.stringify(list);

        expect(response.status).toBe(200);
        expect(text).not.toContain(created.token as string);
        expect((list.items as Record<string, unknown>[])[0]).toMatchObject({
            label: 'Hotel Sol',
            tokenHint: (created.token as string).slice(-4),
            createdByName: 'Ana',
            status: 'active',
            firstOpenedAt: null,
            lastOpenedAt: null,
            openCount: 0
        });
    });

    it('answers 403 without the permission', async () => {
        mockActor.permissions = [PermissionEnum.ACCESS_PANEL_ADMIN];
        expect((await request('/links')).status).toBe(403);
    });
});

describe('POST /links/{id}/revoke (AC-26)', () => {
    it('revokes at once, idempotently, and the list then says revoked', async () => {
        const created = await dataOf(await create({ label: 'Hotel Sol' }));
        const first = await request(`/links/${created.id}/revoke`, { method: 'POST' });
        expect(first.status).toBe(200);
        expect((await dataOf(first)).status).toBe('revoked');
        const second = await request(`/links/${created.id}/revoke`, { method: 'POST' });
        expect((await dataOf(second)).status).toBe('revoked');
        const list = await dataOf(await request('/links'));
        expect((list.items as Record<string, unknown>[])[0]?.status).toBe('revoked');
    });

    it('answers 404 for an id that does not exist and 400 for a malformed one', async () => {
        const missing = await request(`/links/${crypto.randomUUID()}/revoke`, { method: 'POST' });
        expect(missing.status).toBe(404);
        expect((await request('/links/not-a-uuid/revoke', { method: 'POST' })).status).toBe(400);
    });

    it('answers 403 without the permission and revokes nothing', async () => {
        const created = await dataOf(await create({ label: 'Hotel Sol' }));
        mockActor.permissions = [PermissionEnum.ACCESS_PANEL_ADMIN];
        const response = await request(`/links/${created.id}/revoke`, { method: 'POST' });
        expect(response.status).toBe(403);
        expect(modelMock.revoke).not.toHaveBeenCalled();
    });
});
