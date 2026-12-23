/**
 * The rubro-change triggers of the redundant add-ons notice (HOS-3205): the owner PATCH of a
 * venue and of an experience, and the admin business-lines action. The services and the notice
 * are mocked; what is asserted is WHEN the notice is asked for, and for WHOM.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types';

const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const ADMIN_ID = '22222222-2222-4222-8222-222222222222';
const LISTING_ID = '33333333-3333-4333-8333-333333333333';

const { notify, updateOwnVenue, updateOwnExperience, updateVenue } = vi.hoisted(() => ({
    notify: vi.fn(),
    updateOwnVenue: vi.fn(),
    updateOwnExperience: vi.fn(),
    updateVenue: vi.fn()
}));

vi.mock('../../../src/services/billing-addon/redundant-addons-notice', () => ({
    notifyRedundantAddons: notify
}));
vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));
vi.mock('../../../src/middlewares/listing-access', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/middlewares/listing-access')>();
    return {
        ...actual,
        enforceListingAccess: vi.fn(async () => undefined),
        runListingContentCall: async ({ run }: { run: () => Promise<unknown> }) => run()
    };
});
vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        VenueService: vi.fn().mockImplementation(function () {
            return { updateOwn: updateOwnVenue, update: updateVenue };
        }),
        ExperienceService: vi.fn().mockImplementation(function () {
            return { updateOwn: updateOwnExperience };
        })
    };
});

const { protectedPatchVenueRoute } = await import('../../../src/routes/venue/protected/patch');
const { protectedPatchExperienceRoute } = await import(
    '../../../src/routes/experience/protected/patch'
);
const { adminChangeVenueBusinessLinesRoute } = await import(
    '../../../src/routes/venue/admin/changeBusinessLines'
);

function appFor(
    route: ReturnType<typeof import('../../../src/utils/create-app.js').createRouter>,
    actorId: string
) {
    const app = new Hono<AppBindings>();
    app.use((c, next) => {
        c.set('actor', {
            id: actorId,
            roles: [RoleEnum.HOST],
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.VENUE_EDIT_ALL]
        });
        return next();
    });
    app.route('/', route);
    return app;
}

const patch = (app: Hono<AppBindings>, body: Record<string, unknown>) =>
    app.request(`/${LISTING_ID}`, {
        method: 'PATCH',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body)
    });

afterEach(() => vi.clearAllMocks());

describe('redundant add-ons notice triggers (HOS-3205)', () => {
    it('venue PATCH that sends businessLines asks for the owner check', async () => {
        updateOwnVenue.mockResolvedValue({ data: { id: LISTING_ID } });
        // The partial row fails the route's response schema; only the trigger matters here.
        await patch(appFor(protectedPatchVenueRoute, OWNER_ID), { businessLines: ['food'] });
        expect(notify).toHaveBeenCalledWith({ userId: OWNER_ID, trigger: 'RUBRO_CHANGE' });
    });

    it('venue PATCH that leaves the rubro alone asks for nothing', async () => {
        updateOwnVenue.mockResolvedValue({ data: { id: LISTING_ID } });
        await patch(appFor(protectedPatchVenueRoute, OWNER_ID), { summary: 'Hola' });
        expect(notify).not.toHaveBeenCalled();
    });

    it('experience PATCH that sends businessLines asks for the owner check', async () => {
        updateOwnExperience.mockResolvedValue({ data: { id: LISTING_ID } });
        await patch(appFor(protectedPatchExperienceRoute, OWNER_ID), {
            businessLines: ['standard']
        });
        expect(notify).toHaveBeenCalledWith({ userId: OWNER_ID, trigger: 'RUBRO_CHANGE' });
    });

    it('a failed update asks for nothing', async () => {
        updateOwnVenue.mockResolvedValue({ error: { code: 'NOT_FOUND', message: 'nope' } });
        await patch(appFor(protectedPatchVenueRoute, OWNER_ID), { businessLines: ['food'] });
        expect(notify).not.toHaveBeenCalled();
    });

    it('the admin action checks the LISTING owner, never the admin who changed the lines', async () => {
        updateVenue.mockResolvedValue({ data: { id: LISTING_ID, ownerId: OWNER_ID } });
        const app = new Hono<AppBindings>();
        app.use((c, next) => {
            c.set('actor', {
                id: ADMIN_ID,
                roles: [RoleEnum.ADMIN],
                permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, PermissionEnum.VENUE_EDIT_ALL]
            });
            return next();
        });
        app.route('/', adminChangeVenueBusinessLinesRoute);
        await app.request(`/${LISTING_ID}/business-lines`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ businessLines: ['food'] })
        });
        expect(notify).toHaveBeenCalledWith({ userId: OWNER_ID, trigger: 'RUBRO_CHANGE' });
        expect(notify).not.toHaveBeenCalledWith(expect.objectContaining({ userId: ADMIN_ID }));
    });
});
