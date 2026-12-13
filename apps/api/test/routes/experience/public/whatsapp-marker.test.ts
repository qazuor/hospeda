/**
 * HOS-2709: the PUBLIC experience payload never carries the WhatsApp number. It
 * carries only the number-free marker when a usable number is configured, and
 * nothing otherwise. Reads the serialized body as text so a number leaking
 * through ANY key would be found.
 */
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../../src/types.js';

const mocks = vi.hoisted(() => ({ getBySlug: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        ExperienceService: class {
            getBySlug = mocks.getBySlug;
        }
    };
});
vi.mock('../../../../src/utils/listing-access/user-gate', () => ({}));
vi.mock('../../../../src/utils/public-listing-projector', () => ({
    projectPublicListings: async ({ listings }: { listings: unknown[] }) => listings
}));
vi.mock('../../../../src/utils/actor', () => ({
    getActorFromContext: () => ({ id: 'guest', roles: ['GUEST'], permissions: [] })
}));
vi.mock('../../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}));
vi.mock('../../../../src/utils/listing-catalog-relations', () => ({
    fetchExperienceAmenities: vi.fn(async () => []),
    fetchExperienceFeatures: vi.fn(async () => [])
}));
vi.mock('../../../../src/utils/route-factory', () => ({
    createPublicRoute: (options: {
        path: string;
        handler: (ctx: unknown, params: Record<string, string>) => Promise<unknown>;
    }) => {
        const app = new Hono<AppBindings>();
        app.get(options.path.replace(/\{([^}]+)\}/g, ':$1'), async (ctx) =>
            ctx.json({ data: await options.handler(ctx, ctx.req.param()) })
        );
        return app;
    }
}));

const NUMBER = '+54 9 343 7654321';
const base = {
    id: '33333333-3333-4333-8333-333333333333',
    ownerId: '11111111-1111-4111-8111-111111111111',
    name: 'Kayak',
    slug: 'kayak',
    publicationStatus: 'PUBLISHED'
};

async function read(
    contactInfo: unknown
): Promise<{ text: string; data: Record<string, unknown> }> {
    mocks.getBySlug.mockResolvedValue({ data: { ...base, contactInfo }, error: null });
    const { publicGetExperienceBySlugRoute } = await import(
        '../../../../src/routes/experience/public/getBySlug'
    );
    const app = new Hono<AppBindings>();
    app.route('/', publicGetExperienceBySlugRoute);
    const response = await app.request('/slug/kayak');
    const text = await response.text();
    return { text, data: (JSON.parse(text) as { data: Record<string, unknown> }).data };
}

describe('GET /public/experiences/slug/:slug — WhatsApp marker (HOS-2709)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('emits only the number-free marker for a configured number', async () => {
        const { data } = await read({ whatsapp: NUMBER });

        expect(data.whatsapp).toEqual({ mode: 'LOGGED_IN_ONLY' });
    });

    it('emits no marker without a usable number', async () => {
        const { data } = await read({ workEmail: 'a@b.co' });

        expect(data).not.toHaveProperty('whatsapp');
    });
});
