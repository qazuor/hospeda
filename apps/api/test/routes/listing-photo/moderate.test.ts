import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { expect, it, vi } from 'vitest';
import { createErrorHandler } from '../../../src/middlewares/response';
import { adminListingPhotoRoutes } from '../../../src/routes/listing-photo/admin';
import { createGuestActor } from '../../../src/utils/actor';
import { injectClock } from '../../../src/utils/clock';
import { createRouter } from '../../../src/utils/create-app';

const { decide, revalidate } = vi.hoisted(() => ({ decide: vi.fn(), revalidate: vi.fn() }));
vi.mock('@repo/db', async (original) => ({
    ...(await original<typeof import('@repo/db')>()),
    decideListingPhoto: decide
}));
vi.mock('../../../src/utils/listing-publication/ports', () => ({
    getListingPublicationPorts: () => ({ afterCommit: { revalidate } })
}));

it('authorizes before body validation and revalidates only the returned listing', async () => {
    injectClock({ clock: { now: () => new Date('2026-12-20T12:00:00Z') } });
    const app = createRouter();
    app.onError(createErrorHandler());
    const actorId = crypto.randomUUID(),
        listingId = crypto.randomUUID(),
        id = crypto.randomUUID();
    app.use('*', async (ctx, next) => {
        const mode = ctx.req.header('mode');
        ctx.set(
            'actor',
            mode
                ? {
                      id: actorId,
                      roles: [RoleEnum.ADMIN],
                      permissions:
                          mode === 'allowed'
                              ? [PermissionEnum.ACCESS_API_ADMIN, PermissionEnum.LISTING_MODERATE]
                              : [PermissionEnum.ACCESS_API_ADMIN]
                  }
                : createGuestActor()
        );
        await next();
    });
    app.route('/api/v1/admin/listing-photos', adminListingPhotoRoutes);
    const send = (mode: string, decision: string) =>
        app.request(`/api/v1/admin/listing-photos/accommodation/${id}/moderation`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json', mode },
            body: JSON.stringify({ decision })
        });
    expect((await send('', 'REJECTED')).status).toBe(401);
    expect((await send('denied', 'REJECTED')).status).toBe(403);
    expect((await send('allowed', 'REJECTED')).status).toBe(400);
    expect(decide).not.toHaveBeenCalled();
    decide.mockResolvedValueOnce({ kind: 'selfApproval' });
    const refused = await send('allowed', 'APPROVED');
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({
        error: { reason: 'MEDIA_UPLOADER_CANNOT_APPROVE' }
    });
    expect(revalidate).not.toHaveBeenCalled();
    const reviewedAt = new Date('2026-12-20T12:00:00Z');
    const row = {
        id,
        listingId,
        reviewedById: actorId,
        moderationState: 'APPROVED',
        vertical: 'accommodation',
        reviewedAt,
        rejectionReason: null
    };
    decide.mockResolvedValueOnce({ kind: 'updated', row });
    const accepted = await send('allowed', 'APPROVED');
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({
        data: { ...row, reviewedAt: reviewedAt.toISOString() }
    });
    expect(decide).toHaveBeenLastCalledWith(expect.objectContaining({ allowSelfApproval: false }));
    expect(revalidate).toHaveBeenCalledExactlyOnceWith({
        vertical: 'accommodation',
        listingIds: [listingId]
    });
});
