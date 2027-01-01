/**
 * GET /admin/accommodations/family-availability (HOS-4048): whether the form of the panel can offer
 * a complex or hotel for the chosen owner. It asks about that owner, never about who is signed in,
 * and for the same permissions as the creation.
 */
import { PermissionEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const TEAM = '22222222-2222-4222-8222-222222222222';
const OWNER = '11111111-1111-4111-8111-111111111111';

const canUse = vi.hoisted(() => vi.fn());
vi.mock('@repo/service-core', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    canUseAccommodationFamilies: canUse
}));

const { createErrorHandler } = await import('../../../../src/middlewares/response.js');
const { createGuestActor } = await import('../../../../src/utils/actor.js');
const { adminAccommodationRoutes } = await import(
    '../../../../src/routes/accommodation/admin/index.js'
);

const { ACCESS_PANEL_ADMIN, ACCOMMODATION_CREATE, ACCOMMODATION_VIEW_ALL } = PermissionEnum;

async function ask({
    query = `?ownerId=${OWNER}`,
    permissions = [ACCOMMODATION_CREATE],
    actor
}: {
    readonly query?: string;
    readonly permissions?: readonly PermissionEnum[];
    readonly actor?: object;
} = {}) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use((ctx, next) => {
        ctx.set(
            'actor',
            (actor ?? {
                id: TEAM,
                roles: [],
                emailVerified: true,
                permissions: [ACCESS_PANEL_ADMIN, ...permissions]
            }) as never
        );
        return next();
    });
    app.route('/', adminAccommodationRoutes);
    const response = await app.request(`/family-availability${query}`, {
        headers: { 'user-agent': 'vitest' }
    });
    const { data, error } = (await response.json()) as {
        data?: unknown;
        error?: { code: string };
    };
    return { status: response.status, data, code: error?.code };
}

beforeEach(() => {
    canUse.mockReset();
    canUse.mockResolvedValue(true);
});

describe('whether an owner can have a complex or hotel', () => {
    it.each([true, false])('answers %s as the switch of that owner says', async (isAvailable) => {
        canUse.mockResolvedValue(isAvailable);

        expect(await ask()).toMatchObject({ status: 200, data: { isAvailable } });
        expect(canUse).toHaveBeenCalledExactlyOnceWith({ userId: OWNER });
    });

    it('refuses whoever cannot create, before looking at the request', async () => {
        const permissions = [ACCOMMODATION_VIEW_ALL];

        expect(await ask({ permissions })).toMatchObject({ status: 403, code: 'FORBIDDEN' });
        expect(await ask({ permissions, query: '' })).toMatchObject({ status: 403 });
        expect(await ask({ actor: createGuestActor() })).toMatchObject({ status: 401 });
        expect(canUse).not.toHaveBeenCalled();
    });

    it.each(['', '?ownerId=juan'])('answers 400 to "%s"', async (query) => {
        expect(await ask({ query })).toMatchObject({ status: 400, code: 'VALIDATION_ERROR' });
        expect(canUse).not.toHaveBeenCalled();
    });
});
