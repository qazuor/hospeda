/**
 * GET /api/v1/protected/billing/addons/redundant (HOS-3205).
 *
 * Mocks the production ports: the route is a thin read over `findRedundantPacks`.
 * Covers the guest 401, the owner scoping (the ports are asked about the actor only,
 * so another owner's pack never reaches the response) and the payload shape.
 */
import { type PermissionEnum, RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const INSTANCE_ID = '22222222-2222-4222-8222-222222222222';

const { findRedundantPacks } = vi.hoisted(() => ({ findRedundantPacks: vi.fn() }));

vi.mock('../../../src/services/billing-addon/redundant-addons.service', () => ({
    findRedundantPacks
}));
vi.mock('../../../src/services/billing-addon/redundant-addons.ports', () => ({
    redundantAddonsPorts: {}
}));
vi.mock('../../../src/utils/logger.js', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));

const { protectedRedundantAddonsRoute } = await import(
    '../../../src/routes/billing-addon/redundant'
);

function appFor(actor: { id: string; roles: readonly RoleEnum[]; permissions: PermissionEnum[] }) {
    const app = new Hono<AppBindings>();
    app.use((c, next) => {
        c.set('actor', actor);
        return next();
    });
    app.route('/', protectedRedundantAddonsRoute);
    return app;
}

afterEach(() => vi.clearAllMocks());

describe('GET /redundant', () => {
    it('answers 401 to a guest and reads nothing', async () => {
        const app = appFor({
            id: '00000000-0000-4000-8000-000000000000',
            roles: [RoleEnum.GUEST],
            permissions: []
        });
        const response = await app.request('/redundant');
        expect(response.status).toBe(401);
        expect(findRedundantPacks).not.toHaveBeenCalled();
    });

    it('returns only what the actor owns, with the reason', async () => {
        findRedundantPacks.mockResolvedValue([
            {
                addonInstanceId: INSTANCE_ID,
                slug: 'venue-guest-list-100',
                name: 'Lista +100',
                targetName: 'La Barra',
                vertical: 'venue',
                reason: 'RUBRO_UNUSED'
            }
        ]);
        const app = appFor({ id: OWNER_ID, roles: [RoleEnum.HOST], permissions: [] });
        const response = await app.request('/redundant');
        expect(response.status).toBe(200);
        expect(findRedundantPacks).toHaveBeenCalledWith(
            expect.objectContaining({ userId: OWNER_ID })
        );
        const body = await response.json();
        expect(body.data.items).toEqual([
            {
                addonInstanceId: INSTANCE_ID,
                slug: 'venue-guest-list-100',
                name: 'Lista +100',
                targetName: 'La Barra',
                reason: 'RUBRO_UNUSED'
            }
        ]);
    });

    it('returns an empty list when every pack still helps', async () => {
        findRedundantPacks.mockResolvedValue([]);
        const app = appFor({ id: OWNER_ID, roles: [RoleEnum.HOST], permissions: [] });
        const body = await (await app.request('/redundant')).json();
        expect(body.data.items).toEqual([]);
    });
});
