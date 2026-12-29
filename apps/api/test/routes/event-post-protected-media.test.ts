/**
 * Route tests for the protected event and post media endpoints (HOS-390),
 * table-driven over both entities. HOS-2807 T-6.5 merged the twins
 * `event-protected-media.test.ts` and `post-protected-media.test.ts`, which
 * differed only in the entity; every row runs the union of their assertions.
 *
 * The five handlers are thin: they resolve the actor, forward to the service
 * helper and map the error envelope. So the interesting risk is not the handler
 * bodies but ROUTING RESOLUTION. Three of the paths overlap:
 *
 *   PATCH /{id}/media/reorder
 *   PUT   /{id}/media/{mediaId}/featured
 *   DELETE/{id}/media/{mediaId}
 *
 * What these tests actually prove, measured by mutation, not assumed:
 *
 *  - Each path reaches the helper it names, with the right ids extracted, and
 *    does NOT fall through to the delete handler. Deleting the reorder
 *    registration turns the reorder case red.
 *  - They do NOT pin the REGISTRATION ORDER, despite the "must be registered
 *    before" comments in `index.ts`. Registering the DELETE route first leaves
 *    every test green: Hono's router resolves a static segment (`reorder`,
 *    `featured`) ahead of a param segment (`{mediaId}`) regardless of insertion
 *    order. The ordering convention is kept because the rest of the codebase
 *    follows it and it costs nothing, but it is belt-and-braces: do not rely on
 *    this file to catch a reordering.
 *
 * The service layer is mocked: its behaviour is covered by
 * `packages/service-core/test/services/{event,post}/{event,post}.media.test.ts`.
 *
 * @module test/routes/event-post-protected-media
 */

import { ModerationStatusEnum, PermissionEnum, ServiceErrorCode } from '@repo/schemas';
import type { Mock } from 'vitest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoist mocks: one set of helpers per entity, so a row proves it reached ITS helper.
// ---------------------------------------------------------------------------

const mocks = vi.hoisted(() => {
    const helperSet = () => ({
        get: vi.fn(),
        add: vi.fn(),
        remove: vi.fn(),
        reorder: vi.fn(),
        setFeatured: vi.fn()
    });
    return { event: helperSet(), post: helperSet() };
});

vi.mock('@repo/service-core', async () => {
    const actual = await vi.importActual<typeof import('@repo/service-core')>('@repo/service-core');
    return {
        ...actual,
        getEventMedia: mocks.event.get,
        addEventMedia: mocks.event.add,
        removeEventMedia: mocks.event.remove,
        reorderEventMedia: mocks.event.reorder,
        setFeaturedEventMedia: mocks.event.setFeatured,
        getPostMedia: mocks.post.get,
        addPostMedia: mocks.post.add,
        removePostMedia: mocks.post.remove,
        reorderPostMedia: mocks.post.reorder,
        setFeaturedPostMedia: mocks.post.setFeatured
    };
});

// ---------------------------------------------------------------------------
// Import app AFTER mocks are set up
// ---------------------------------------------------------------------------
import { initApp } from '../../src/app.js';
import type { AppOpenAPI } from '../../src/types.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** The five service helpers one entity's routes forward to. */
interface MediaHelperMocks {
    readonly get: Mock;
    readonly add: Mock;
    readonly remove: Mock;
    readonly reorder: Mock;
    readonly setFeatured: Mock;
}

/** One entity whose protected media routes this table exercises. */
interface MediaRow {
    readonly entity: 'event' | 'post';
    /** URL segment under `/api/v1/protected/`. */
    readonly segment: string;
    /** Name of the parent-id key the route hands the helper. */
    readonly idKey: 'eventId' | 'postId';
    readonly permission: PermissionEnum;
    readonly helpers: MediaHelperMocks;
}

const ROWS: readonly MediaRow[] = [
    {
        entity: 'event',
        segment: 'events',
        idKey: 'eventId',
        permission: PermissionEnum.EVENT_UPDATE_OWN,
        helpers: mocks.event
    },
    {
        entity: 'post',
        segment: 'posts',
        idKey: 'postId',
        permission: PermissionEnum.POST_UPDATE_OWN,
        helpers: mocks.post
    }
];

const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const PARENT_ID = '00000000-0000-4000-8000-000000000001';
const MEDIA_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER_MEDIA_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const NOW = new Date('2026-01-15T12:00:00.000Z');
const MEDIA_URL = 'https://res.cloudinary.com/demo/image/upload/sample.jpg';

/**
 * The `x-mock-actor-*` triplet is this suite's actor convention (mirrors
 * `venue/admin/media.test.ts`). Do NOT mock `utils/actor.js` instead: the
 * auth middleware chain reads through it too, and stubbing it makes every
 * request 500 before routing.
 *
 * `user-agent` is separately mandatory (`API_VALIDATION_REQUIRED_HEADERS`
 * defaults to it); omitting it short-circuits every request with a 400.
 */
const buildAuth = ({ permission }: { readonly permission: PermissionEnum }) => ({
    'Content-Type': 'application/json',
    'user-agent': 'vitest',
    'x-mock-actor-id': ACTOR_ID,
    'x-mock-actor-role': 'USER',
    'x-mock-actor-permissions': JSON.stringify([permission])
});

const buildMediaRow = ({ idKey }: { readonly idKey: MediaRow['idKey'] }) => ({
    id: MEDIA_ID,
    [idKey]: PARENT_ID,
    url: MEDIA_URL,
    publicId: 'hospeda/dev/sample',
    caption: 'Vista al río',
    alt: 'Foto',
    description: undefined,
    attribution: null,
    moderationState: ModerationStatusEnum.PENDING,
    state: 'visible' as const,
    isFeatured: false,
    sortOrder: 0,
    archivedAt: null,
    createdAt: NOW,
    updatedAt: NOW,
    deletedAt: null
});

describe('protected event and post media routes (HOS-390)', () => {
    let app: AppOpenAPI;

    beforeAll(() => {
        app = initApp();
    });

    describe.each(ROWS)('$entity', (row) => {
        const { segment, idKey, helpers } = row;
        const BASE = `/api/v1/protected/${segment}/${PARENT_ID}/media`;
        const AUTH = buildAuth({ permission: row.permission });
        const MEDIA_ROW = buildMediaRow({ idKey });

        beforeEach(() => {
            vi.clearAllMocks();

            helpers.get.mockResolvedValue({ data: { media: [MEDIA_ROW] }, error: undefined });
            helpers.add.mockResolvedValue({ data: { media: MEDIA_ROW }, error: undefined });
            helpers.remove.mockResolvedValue({ data: { success: true }, error: undefined });
            helpers.reorder.mockResolvedValue({ data: { media: [MEDIA_ROW] }, error: undefined });
            helpers.setFeatured.mockResolvedValue({
                data: { media: { ...MEDIA_ROW, isFeatured: true } },
                error: undefined
            });
        });

        // ── Routing resolution ────────────────────────────────────────────────────

        describe('routing resolution', () => {
            it('PATCH /{id}/media/reorder reaches the reorder helper, not the delete one', async () => {
                const res = await app.request(`${BASE}/reorder`, {
                    method: 'PATCH',
                    headers: AUTH,
                    body: JSON.stringify({ orderedIds: [MEDIA_ID, OTHER_MEDIA_ID] })
                });

                expect(res.status).toBe(200);
                expect(helpers.reorder).toHaveBeenCalledTimes(1);
                expect(helpers.remove).not.toHaveBeenCalled();
                // The literal "reorder" must never have been read as a mediaId.
                // (Hono gets this right by itself; see the module note.)
                expect(helpers.reorder.mock.calls[0]?.[2]).toEqual({
                    [idKey]: PARENT_ID,
                    orderedIds: [MEDIA_ID, OTHER_MEDIA_ID]
                });
            });

            it('PUT /{id}/media/{mediaId}/featured reaches the set-featured helper', async () => {
                const res = await app.request(`${BASE}/${MEDIA_ID}/featured`, {
                    method: 'PUT',
                    headers: AUTH
                });

                expect(res.status).toBe(200);
                expect(helpers.setFeatured).toHaveBeenCalledTimes(1);
                expect(helpers.remove).not.toHaveBeenCalled();
                expect(helpers.setFeatured.mock.calls[0]?.[2]).toEqual({
                    [idKey]: PARENT_ID,
                    mediaId: MEDIA_ID
                });
            });

            it('DELETE /{id}/media/{mediaId} reaches the remove helper with both ids', async () => {
                const res = await app.request(`${BASE}/${MEDIA_ID}`, {
                    method: 'DELETE',
                    headers: AUTH
                });

                expect(res.status).toBe(200);
                expect(helpers.remove).toHaveBeenCalledTimes(1);
                expect(helpers.remove.mock.calls[0]?.[2]).toEqual({
                    [idKey]: PARENT_ID,
                    mediaId: MEDIA_ID
                });
            });

            it('GET /{id}/media forwards the optional state filter', async () => {
                const res = await app.request(`${BASE}?state=archived`, {
                    method: 'GET',
                    headers: AUTH
                });

                expect(res.status).toBe(200);
                expect(helpers.get.mock.calls[0]?.[2]).toEqual({
                    [idKey]: PARENT_ID,
                    state: 'archived'
                });
            });

            it('GET /{id}/media leaves state undefined when not supplied', async () => {
                await app.request(BASE, { method: 'GET', headers: AUTH });

                expect(helpers.get.mock.calls[0]?.[2]).toEqual({
                    [idKey]: PARENT_ID,
                    state: undefined
                });
            });

            it('POST /{id}/media forwards the body as the media payload', async () => {
                const body = { url: MEDIA_URL, caption: 'Una leyenda' };
                const res = await app.request(BASE, {
                    method: 'POST',
                    headers: AUTH,
                    body: JSON.stringify(body)
                });

                expect(res.status).toBe(201);
                expect(helpers.add.mock.calls[0]?.[2]).toEqual({
                    [idKey]: PARENT_ID,
                    media: expect.objectContaining({ url: MEDIA_URL, caption: 'Una leyenda' })
                });
            });
        });

        // ── Error mapping ─────────────────────────────────────────────────────────

        describe('error mapping', () => {
            it('maps a service FORBIDDEN onto a 4xx rather than a 200', async () => {
                helpers.add.mockResolvedValue({
                    data: undefined,
                    error: { code: ServiceErrorCode.FORBIDDEN, message: 'Forbidden: cannot update' }
                });

                const res = await app.request(BASE, {
                    method: 'POST',
                    headers: AUTH,
                    body: JSON.stringify({ url: MEDIA_URL })
                });

                expect(res.status).toBeGreaterThanOrEqual(400);
                expect(res.status).toBeLessThan(500);
            });

            it('answers 404 when the service hides a gallery from a non-author', async () => {
                helpers.get.mockResolvedValue({
                    data: undefined,
                    error: { code: ServiceErrorCode.NOT_FOUND, message: 'Not found' }
                });

                const res = await app.request(BASE, { method: 'GET', headers: AUTH });

                expect(res.status).toBe(404);
            });

            it('maps a service NOT_FOUND onto a 4xx', async () => {
                helpers.remove.mockResolvedValue({
                    data: undefined,
                    error: { code: ServiceErrorCode.NOT_FOUND, message: 'Not found' }
                });

                const res = await app.request(`${BASE}/${MEDIA_ID}`, {
                    method: 'DELETE',
                    headers: AUTH
                });

                expect(res.status).toBeGreaterThanOrEqual(400);
                expect(res.status).toBeLessThan(500);
            });
        });

        // ── Input validation ──────────────────────────────────────────────────────

        describe('input validation', () => {
            it('rejects a non-UUID parent id before reaching the service', async () => {
                const res = await app.request(`/api/v1/protected/${segment}/not-a-uuid/media`, {
                    method: 'GET',
                    headers: AUTH
                });

                expect(res.status).toBeGreaterThanOrEqual(400);
                expect(helpers.get).not.toHaveBeenCalled();
            });

            it('rejects an add payload whose url is not a URL', async () => {
                const res = await app.request(BASE, {
                    method: 'POST',
                    headers: AUTH,
                    body: JSON.stringify({ url: 'not-a-url' })
                });

                expect(res.status).toBeGreaterThanOrEqual(400);
                expect(helpers.add).not.toHaveBeenCalled();
            });
        });
    });
});
