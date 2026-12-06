/**
 * HOS-2002: the cache strategy against the PRODUCTION routers.
 *
 * The wildcard-stub guard proves the rule table, not that a real router sits under a
 * covered mount with the real method and path. Here the real comment-moderation and
 * publish-state routers are mounted (services stubbed) and a warmed public comment
 * thread / author list must be evicted by their successful writes.
 *
 * @module test/middlewares/public-cache-strategy.routers
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { Hono } from 'hono';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createMockEvent } from '../../../../packages/service-core/test/factories/eventFactory.js';
import { createMockPost } from '../../../../packages/service-core/test/factories/postFactory.js';
import { clearCache, createCacheMiddleware } from '../../src/middlewares/cache.js';
import { mountPublicCacheWriteRules } from '../../src/middlewares/public-cache-strategy.js';
import { adminCommentRoutes } from '../../src/routes/comment/index.js';
import { adminSetEventPublishStateRoute } from '../../src/routes/event/admin/publishState.js';
import { adminSetPostPublishStateRoute } from '../../src/routes/post/admin/publishState.js';
import type { AppBindings } from '../../src/types.js';

vi.mock('../../src/utils/env.js', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../src/utils/env.js')>();
    return {
        ...actual,
        env: { NODE_ENV: 'test' },
        getCacheConfig: () => ({
            enabled: true,
            maxAge: 60,
            staleWhileRevalidate: 30,
            staleIfError: 3600,
            etagEnabled: true,
            lastModifiedEnabled: true
        })
    };
});

vi.mock('../../src/middlewares/response-validator.js', () => ({
    responseValidatorMiddleware: async (_c: unknown, next: () => Promise<void>) => next(),
    createResponseValidatorMiddleware: () => async (_c: unknown, next: () => Promise<void>) =>
        next()
}));

const { moderate, postPublish, eventPublish } = vi.hoisted(() => ({
    moderate: vi.fn(),
    postPublish: vi.fn(),
    eventPublish: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        EntityCommentService: vi.fn().mockImplementation(function () {
            return { moderate };
        }),
        PostService: vi.fn().mockImplementation(function () {
            return { setPublishState: postPublish };
        }),
        EventService: vi.fn().mockImplementation(function () {
            return { setPublishState: eventPublish };
        })
    };
});

const ID = '44444444-4444-4444-8444-444444444444';
const ACTOR_ID = '11111111-1111-4111-8111-111111111111';
const HEADERS = { 'Content-Type': 'application/json', 'user-agent': 'vitest' };

function buildApp(): Hono<AppBindings> {
    const app = new Hono<AppBindings>();
    app.use('*', createCacheMiddleware());
    app.use('*', async (c, next) => {
        c.set('actor', {
            id: ACTOR_ID,
            roles: [RoleEnum.SUPER_ADMIN],
            permissions: [
                PermissionEnum.ACCESS_PANEL_ADMIN,
                PermissionEnum.POST_COMMENT_MODERATE,
                PermissionEnum.EVENT_COMMENT_MODERATE,
                PermissionEnum.POST_PUBLISH_TOGGLE,
                PermissionEnum.EVENT_PUBLISH_TOGGLE
            ]
        });
        await next();
    });
    app.get('/api/v1/public/*', (c) => c.json({ ok: true }));
    mountPublicCacheWriteRules({ app });
    app.route('/api/v1/admin/comments', adminCommentRoutes);
    app.route('/api/v1/admin/posts', adminSetPostPublishStateRoute);
    app.route('/api/v1/admin/events', adminSetEventPublishStateRoute);
    return app;
}

const COMMENT_ROW = {
    id: ID,
    createdAt: new Date(),
    updatedAt: new Date(),
    createdById: ACTOR_ID,
    updatedById: ACTOR_ID,
    deletedAt: null,
    deletedById: null,
    entityType: 'POST',
    entityId: ID,
    authorId: ACTOR_ID,
    content: 'comentario',
    moderationState: 'REJECTED'
};

const WRITES = [
    {
        name: 'PATCH /admin/comments/{id}/moderation',
        method: 'PATCH',
        url: `/api/v1/admin/comments/${ID}/moderation`,
        body: { moderationState: 'REJECTED' },
        stub: () => moderate,
        row: COMMENT_ROW,
        warm: ['/api/v1/public/posts/p1/comments', '/api/v1/public/events/e1/comments']
    },
    {
        name: 'POST /admin/posts/{id}/publish-state',
        method: 'POST',
        url: `/api/v1/admin/posts/${ID}/publish-state`,
        body: { visibility: 'PRIVATE' },
        stub: () => postPublish,
        row: createMockPost({ id: ID as never, summary: 'Resumen de prueba largo' }),
        warm: ['/api/v1/public/authors/a1', '/api/v1/public/posts/p1']
    },
    {
        name: 'POST /admin/events/{id}/publish-state',
        method: 'POST',
        url: `/api/v1/admin/events/${ID}/publish-state`,
        body: { visibility: 'PRIVATE' },
        stub: () => eventPublish,
        row: createMockEvent({ id: ID as never }),
        warm: ['/api/v1/public/authors/a1', '/api/v1/public/events/e1']
    }
] as const;

beforeEach(() => {
    clearCache();
    moderate.mockReset();
    postPublish.mockReset();
    eventPublish.mockReset();
});
afterEach(() => {
    clearCache();
    vi.restoreAllMocks();
});

describe.each(WRITES)('$name (production router)', (write) => {
    it('evicts the warmed public reads after a 2xx write', async () => {
        write.stub().mockResolvedValue({ data: write.row } as never);
        const app = buildApp();
        for (const path of write.warm) {
            await (await app.request(path)).text();
            expect((await app.request(path)).headers.get('x-cache')).toBe('HIT');
        }

        const res = await app.request(write.url, {
            method: write.method,
            headers: HEADERS,
            body: JSON.stringify(write.body)
        });
        expect(res.status, await res.clone().text()).toBeLessThan(300);

        for (const path of write.warm) {
            expect((await app.request(path)).headers.get('x-cache')).toBe('MISS');
        }
    });

    it('keeps them after a refused write', async () => {
        write.stub().mockResolvedValue({ error: { code: 'NOT_FOUND', message: 'nope' } } as never);
        const app = buildApp();
        await (await app.request(write.warm[0])).text();

        const res = await app.request(write.url, {
            method: write.method,
            headers: HEADERS,
            body: JSON.stringify(write.body)
        });
        expect(res.status).toBe(404);

        expect((await app.request(write.warm[0])).headers.get('x-cache')).toBe('HIT');
    });
});
