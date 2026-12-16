/**
 * HOS-3080 — `GET /api/v1/public/slug-redirects/resolve`.
 *
 * The REAL `SlugRedirectService.resolve` runs behind the real route: only its
 * two collaborators (the history lookup and the entity readers) are replaced
 * with an in-memory table, by subclassing the real service. That keeps the
 * resolver's rules — current owner wins, history names the entity, only a
 * public target — on the path these HTTP probes exercise, instead of a stub
 * answering whatever the test expects.
 *
 * `@repo/service-core` is un-mocked file-locally for the same reason the QR
 * resolver test does it: `test/setup.ts` replaces the whole package, and under
 * that mock every route error becomes a 500.
 */

import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/** In-memory world the doubles answer from. Hoisted for the vi.mock factory. */
const world = vi.hoisted(() => ({
    /** `${entityType}` → rows of that entity. */
    entities: new Map<string, Array<{ id: string; slug: string; public: boolean }>>(),
    /** `${entityType}:${oldSlug}` → entity id. */
    history: new Map<string, string>(),
    readerCalls: [] as Array<{ actorId: string; field: string; value: unknown }>
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    const { ServiceError } = actual;
    const reader = (entityType: string) => ({
        async getByField(actor: { id: string }, field: string, value: unknown) {
            world.readerCalls.push({ actorId: actor.id, field, value });
            const row = (world.entities.get(entityType) ?? []).find(
                (r) => (field === 'id' ? r.id : r.slug) === value
            );
            if (!row?.public) {
                return { error: new ServiceError('NOT_FOUND' as never, 'not found') };
            }
            return { data: { id: row.id, slug: row.slug } };
        }
    });
    class InMemorySlugRedirectService extends actual.SlugRedirectService {
        constructor(config: ConstructorParameters<typeof actual.SlugRedirectService>[0]) {
            super(config, {
                historyModel: {
                    async findEntityIdByOldSlug({ entityType, oldSlug }) {
                        return world.history.get(`${entityType}:${oldSlug}`) ?? null;
                    }
                },
                readers: {
                    accommodation: reader('accommodation'),
                    destination: reader('destination'),
                    event: reader('event'),
                    post: reader('post'),
                    venue: reader('venue'),
                    experience: reader('experience')
                }
            });
        }
    }
    return { ...actual, SlugRedirectService: InMemorySlugRedirectService };
});

import { RoleEnum, ServiceErrorCode } from '@repo/schemas';
import { Hono } from 'hono';
import type { AppBindings } from '../../../src/types';

const GUEST_ID = '00000000-0000-4000-8000-000000000000';
const SIGNED_IN = {
    id: '55555555-5555-4555-8555-555555555555',
    roles: [RoleEnum.ADMIN] as readonly RoleEnum[],
    permissions: []
};
const HOUSE_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_ID = '22222222-2222-4222-8222-222222222222';

async function buildApp(): Promise<Hono<AppBindings>> {
    const { publicResolveSlugRedirectRoute } = await import(
        '../../../src/routes/slug-redirect/public/resolve.js'
    );
    const app = new Hono<AppBindings>();
    app.use((c, next) => {
        // A privileged caller: the route must still read as a guest.
        c.set('actor', SIGNED_IN);
        return next();
    });
    app.route('/', publicResolveSlugRedirectRoute);
    return app;
}

async function probe(
    app: Hono<AppBindings>,
    query: Record<string, string>
): Promise<{ status: number; body: Record<string, unknown> }> {
    const res = await app.request(`/resolve?${new URLSearchParams(query).toString()}`, {
        headers: { 'user-agent': 'vitest' }
    });
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

beforeAll(async () => {
    await import('../../../src/routes/slug-redirect/public/resolve.js');
}, 120_000);

beforeEach(() => {
    world.entities.clear();
    world.history.clear();
    world.readerCalls.length = 0;
});

describe('GET /public/slug-redirects/resolve', () => {
    it('answers the current slug for a retired one', async () => {
        // Arrange
        world.entities.set('accommodation', [
            { id: HOUSE_ID, slug: 'house-casa-quinta-con-pileta', public: true }
        ]);
        world.history.set(
            'accommodation:house-hermosa-casa-quinta-con-pileta-y-extenso-par',
            HOUSE_ID
        );
        const app = await buildApp();

        // Act
        const res = await probe(app, {
            entityType: 'accommodation',
            slug: 'house-hermosa-casa-quinta-con-pileta-y-extenso-par'
        });

        // Assert
        expect(res.status).toBe(200);
        expect(res.body.data).toEqual({
            currentSlug: 'house-casa-quinta-con-pileta',
            entityId: HOUSE_ID
        });
        expect(world.readerCalls.every((call) => call.actorId === GUEST_ID)).toBe(true);
    });

    it('resolves a → b → c straight to c (regression: two renames in a row)', async () => {
        // Arrange
        world.entities.set('post', [{ id: HOUSE_ID, slug: 'c', public: true }]);
        world.history.set('post:a', HOUSE_ID);
        world.history.set('post:b', HOUSE_ID);
        const app = await buildApp();

        // Act
        const res = await probe(app, { entityType: 'post', slug: 'a' });

        // Assert
        expect(res.status).toBe(200);
        expect(res.body.data).toEqual({ currentSlug: 'c', entityId: HOUSE_ID });
    });

    it('answers 404 when the slug now belongs to another public entity (collision)', async () => {
        // Arrange
        world.entities.set('event', [
            { id: HOUSE_ID, slug: 'renamed', public: true },
            { id: OTHER_ID, slug: 'taken', public: true }
        ]);
        world.history.set('event:taken', HOUSE_ID);
        const app = await buildApp();

        // Act
        const res = await probe(app, { entityType: 'event', slug: 'taken' });

        // Assert
        expect(res.status).toBe(404);
        expect((res.body.error as { code?: string }).code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('answers 404 for a slug that was never retired', async () => {
        // Arrange
        const app = await buildApp();

        // Act
        const res = await probe(app, { entityType: 'venue', slug: 'nunca-existio' });

        // Assert
        expect(res.status).toBe(404);
        expect((res.body.error as { code?: string }).code).toBe(ServiceErrorCode.NOT_FOUND);
    });

    it('answers 404 when the renamed entity is no longer public', async () => {
        // Arrange
        world.entities.set('experience', [{ id: HOUSE_ID, slug: 'nuevo', public: false }]);
        world.history.set('experience:viejo', HOUSE_ID);
        const app = await buildApp();

        // Act
        const res = await probe(app, { entityType: 'experience', slug: 'viejo' });

        // Assert
        expect(res.status).toBe(404);
    });

    it.each([
        ['an unknown entity type', { entityType: 'partner', slug: 'x' }],
        ['a missing slug', { entityType: 'post' }]
    ])('answers 400 for %s', async (_label, query) => {
        // Arrange
        const app = await buildApp();

        // Act
        const res = await probe(app, query as Record<string, string>);

        // Assert
        expect(res.status).toBe(400);
    });
});
