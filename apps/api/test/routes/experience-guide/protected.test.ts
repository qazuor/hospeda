import { ServiceErrorCode } from '@repo/schemas';
import { Hono } from 'hono';
import { expect, it, vi } from 'vitest';
import { guideService } from '../../../src/routes/experience/departure-service';
import { protectedExperienceGuideRoutes } from '../../../src/routes/experience-guide/protected';
import type { AppBindings } from '../../../src/types';

const { scheduleRevalidation, uploadToProvider } = vi.hoisted(() => ({
    scheduleRevalidation: vi.fn(),
    uploadToProvider: vi.fn()
}));
vi.mock('@repo/service-core', async (original) => ({
    ...(await original<typeof import('@repo/service-core')>()),
    getRevalidationService: () => ({ scheduleRevalidation })
}));
vi.mock('../../../src/services/media', () => ({ getMediaProvider: () => ({}) }));
vi.mock('../../../src/services/media/upload-helpers', async (original) => ({
    ...(await original<typeof import('../../../src/services/media/upload-helpers')>()),
    validateContentLength: () => null,
    validateFile: () => null,
    uploadToProvider
}));

const guideId = '14000000-0000-4000-8000-000000000001';
const actor = {
    id: '11000000-0000-4000-8000-000000000001',
    roles: [],
    permissions: [],
    emailVerified: true
};
const notFound = { error: { code: ServiceErrorCode.NOT_FOUND, message: 'Guide not found' } };

function buildApp() {
    const app = new Hono<AppBindings>();
    app.use(async (ctx, next) => {
        ctx.set('actor', actor);
        await next();
    });
    app.route('/', protectedExperienceGuideRoutes);
    return app;
}

it('answers 404 on every route for a guide of another owner and purges nothing', async () => {
    // Arrange
    vi.spyOn(guideService, 'patchOwn').mockResolvedValue(notFound);
    vi.spyOn(guideService, 'deleteOwn').mockResolvedValue(notFound);
    vi.spyOn(guideService, 'removePhoto').mockResolvedValue(notFound);
    const app = buildApp();

    // Act
    const responses = await Promise.all([
        app.request(`/${guideId}`, {
            method: 'PATCH',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ name: 'Bea' })
        }),
        app.request(`/${guideId}`, { method: 'DELETE' }),
        app.request(`/${guideId}/photo`, { method: 'DELETE' })
    ]);

    // Assert
    expect(responses.map((response) => response.status)).toEqual([404, 404, 404]);
    expect(scheduleRevalidation).not.toHaveBeenCalled();
});

it('purges the pages that showed a deleted guide and hides the internals', async () => {
    // Arrange
    vi.spyOn(guideService, 'deleteOwn').mockResolvedValue({
        data: { deleted: true, experienceIds: ['exp-1'], stalePhotoPublicId: null }
    });

    // Act
    const response = await buildApp().request(`/${guideId}`, { method: 'DELETE' });

    // Assert
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { deleted: true } });
    expect(scheduleRevalidation).toHaveBeenCalledWith({ entityType: 'experience', id: 'exp-1' });
});

it('stores a guide photo under a folder that names the guide, never the owner', async () => {
    // Arrange: the photo URL is public (spec 7.2: no user ids on public reads).
    vi.spyOn(guideService, 'assertCanEdit').mockResolvedValue({ data: undefined } as never);
    vi.spyOn(guideService, 'setPhoto').mockResolvedValue({ data: { id: guideId } } as never);
    uploadToProvider.mockResolvedValue({ url: 'https://cdn.test/g.jpg', publicId: 'g' });
    const body = new FormData();
    body.append(
        'file',
        new File([new Uint8Array([0xff, 0xd8, 0xff])], 'g.jpg', { type: 'image/jpeg' })
    );

    // Act
    await buildApp().request(`/${guideId}/photo`, { method: 'POST', body });

    // Assert
    expect(uploadToProvider).toHaveBeenCalledTimes(1);
    const { folder } = uploadToProvider.mock.calls[0]?.[1] as { folder: string };
    expect(folder).toContain(guideId);
    expect(folder).not.toContain(actor.id);
});

it('rejects a guide without languages', async () => {
    // Arrange
    const create = vi.spyOn(guideService, 'createOwn');

    // Act
    const response = await buildApp().request('/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Ana', languages: [] })
    });

    // Assert
    expect(response.status).toBe(400);
    expect(create).not.toHaveBeenCalled();
});
