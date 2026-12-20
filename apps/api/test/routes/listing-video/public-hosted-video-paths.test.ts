/**
 * HOS-3066 AC-5: a venue or experience own MP4 reaches the public ONLY through the detail
 * reads (by id, by slug), and only while the owner holds the vertical key. No other public
 * path (lists, by destination, similar listings, translations) can carry it: they never call
 * the resolver, which is the only producer of `hostedVideo`.
 *
 * The resolver runs for real here; only its inputs (the key check, the stored row, the media
 * provider) are faked, so a route that skipped it or a resolver that skipped the key check
 * would both turn this red.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { InMemoryImageProvider } from '@repo/media/test-utils';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppBindings } from '../../../src/types.js';

const OWNER = '11111111-1111-4111-8111-111111111111';
const LISTING = '33333333-3333-4333-8333-333333333333';
const ROW = {
    id: '44444444-4444-4444-8444-444444444444',
    processingState: 'READY',
    moderationState: 'APPROVED',
    deletedAt: null,
    providerPublicId: 'hospeda/x/video/t1',
    durationMs: 12_000,
    width: 1280,
    height: 720
};

const mocks = vi.hoisted(() => ({
    eligible: true,
    getById: vi.fn(),
    getBySlug: vi.fn()
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    class Reader {
        getById = mocks.getById;
        getBySlug = mocks.getBySlug;
        model = {};
    }
    return {
        ...actual,
        getVenueMenu: vi.fn(async () => ({ data: { sections: [] }, error: null })),
        getVenueEvents: vi.fn(async () => ({ data: { events: [] }, error: null })),
        getVenueDailySpecials: vi.fn(async () => ({ data: { specials: [] }, error: null })),
        VenueService: Reader,
        ExperienceService: Reader
    };
});
vi.mock('@repo/db', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/db')>()),
    venueVideoAssetModel: { findPublicCandidate: async () => ROW },
    experienceVideoAssetModel: { findPublicCandidate: async () => ROW }
}));
vi.mock('../../../src/services/media', () => ({
    getMediaProvider: () => new InMemoryImageProvider()
}));
vi.mock('../../../src/utils/listing-access/listing-video-eligibility', () => ({
    canUploadListingVideo: async () => ({ eligible: mocks.eligible })
}));
vi.mock('../../../src/utils/public-listing-projector', () => ({
    projectPublicListings: async ({ listings }: { listings: unknown[] }) => listings,
    hasBirthdayPlanHalf: () => false
}));
vi.mock('../../../src/utils/listing-catalog-relations', () => ({
    fetchVenueAmenities: vi.fn(async () => []),
    fetchVenueFeatures: vi.fn(async () => []),
    fetchExperienceAmenities: vi.fn(async () => []),
    fetchExperienceFeatures: vi.fn(async () => [])
}));
vi.mock('../../../src/utils/actor', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/utils/actor')>()),
    getActorFromContext: () => ({ id: 'guest', roles: ['GUEST'], permissions: [] })
}));
vi.mock('../../../src/utils/route-factory', () => ({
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

const DETAIL_ROUTES = [
    [
        'venue getById',
        '../../../src/routes/venue/public/getById',
        'publicGetVenueByIdRoute',
        `/${LISTING}`
    ],
    [
        'venue getBySlug',
        '../../../src/routes/venue/public/getBySlug',
        'publicGetVenueBySlugRoute',
        '/slug/x'
    ],
    [
        'experience getById',
        '../../../src/routes/experience/public/getById',
        'publicGetExperienceByIdRoute',
        `/${LISTING}`
    ],
    [
        'experience getBySlug',
        '../../../src/routes/experience/public/getBySlug',
        'publicGetExperienceBySlugRoute',
        '/slug/x'
    ]
] as const;

async function read(modulePath: string, exportName: string, url: string) {
    const mod = (await import(modulePath)) as Record<string, Hono<AppBindings>>;
    const app = new Hono<AppBindings>();
    app.route('/', mod[exportName] as Hono<AppBindings>);
    const res = await app.request(url);
    expect(res.status).toBe(200);
    return (await res.json()).data as Record<string, unknown>;
}

beforeEach(() => {
    mocks.eligible = true;
    const listing = {
        id: LISTING,
        ownerId: OWNER,
        slug: 'x',
        name: 'X',
        description: 'Sin video en el texto',
        featuredByEntitlement: false,
        isFeatured: false
    };
    mocks.getById.mockResolvedValue({ data: listing, error: null });
    mocks.getBySlug.mockResolvedValue({ data: listing, error: null });
});

describe('public paths of the venue and experience hosted video (HOS-3066)', () => {
    it.each(
        DETAIL_ROUTES
    )('%s publishes the video while the owner holds the key', async (_n, path, name, url) => {
        const data = await read(path, name, url);
        expect(data.hostedVideo).toMatchObject({ id: ROW.id, durationSeconds: 12 });
        expect(data.description).toBe('Sin video en el texto');
    });

    it.each(
        DETAIL_ROUTES
    )('%s publishes NO video once the owner has no key (plan or add-on)', async (_n, path, name, url) => {
        mocks.eligible = false;
        const data = await read(path, name, url);
        expect(data).not.toHaveProperty('hostedVideo');
    });

    it('only the four detail routes produce a hosted video (lists, similar, translations never do)', () => {
        const root = join(__dirname, '../../../src/routes');
        const files: string[] = [];
        const walk = (dir: string) => {
            for (const entry of readdirSync(dir)) {
                const full = join(dir, entry);
                if (statSync(full).isDirectory()) walk(full);
                else if (full.endsWith('.ts')) files.push(full);
            }
        };
        walk(root);
        const producers = files
            .filter((file) =>
                readFileSync(file, 'utf8').includes('resolvePublicListingHostedVideo')
            )
            .map((file) => relative(root, file))
            .sort();
        expect(producers).toEqual([
            'experience/public/getById.ts',
            'experience/public/getBySlug.ts',
            'venue/public/getById.ts',
            'venue/public/getBySlug.ts'
        ]);
    });
});
