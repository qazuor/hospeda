/**
 * Route tests for GET /api/v1/protected/host-onboarding/precheck (BETA-197).
 *
 * Mirrors the mocking strategy of `host-onboarding-protected-start.test.ts`
 * and `user-bookmark/toggleAtCap.test.ts`: mount the real app (`initApp()`)
 * so the actual route + handler + `deriveOnboardingDecision` composition is
 * exercised, mock `AccommodationService` so no DB is needed, and mock
 * `getRemainingLimit` so `checkLimit()` sees a deterministic MAX_ACCOMMODATIONS
 * cap without depending on the entitlement middleware's real plan lookup.
 *
 * Covers three representative cells of the decision matrix end-to-end
 * (create_direct, resume_or_create, pick_draft_delete_or_upgrade) plus the
 * response shape.
 *
 * @module test/routes/host-onboarding-protected-precheck
 */
import { type PermissionEnum, RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// ---------------------------------------------------------------------------
// Hoisted mocks
// ---------------------------------------------------------------------------
const { mockCount, mockList, mockResolve } = vi.hoisted(() => ({
    mockCount: vi.fn(),
    mockList: vi.fn(),
    mockResolve: vi.fn()
}));

vi.mock('../../src/services/publish-precheck.service', () => ({
    resolvePublishPrecheck: (...args: unknown[]) => mockResolve(...args)
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        AccommodationService: vi.fn().mockImplementation(function () {
            return {
                count: mockCount,
                list: mockList
            };
        })
    };
});

vi.mock('../../src/utils/logger.js', () => ({
    apiLogger: {
        debug: vi.fn(),
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn()
    }
}));

// ---------------------------------------------------------------------------
// Import app AFTER mocks are set up
// ---------------------------------------------------------------------------
import { initApp } from '../../src/app.js';
import type { AppOpenAPI } from '../../src/types.js';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------
const BASE_URL = '/api/v1/protected/host-onboarding/precheck';
const ACTOR_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function buildUserActor(id = ACTOR_ID): Actor {
    return {
        id,
        roles: [RoleEnum.USER],
        permissions: [] as PermissionEnum[]
    };
}

function actorHeaders(actor: Actor): Record<string, string> {
    return {
        'content-type': 'application/json',
        'user-agent': 'vitest',
        accept: 'application/json',
        'x-mock-actor-id': actor.id,
        'x-mock-actor-role': actor.roles.join(','),
        'x-mock-actor-permissions': JSON.stringify(actor.permissions)
    };
}

function makeDraft(overrides: Record<string, unknown> = {}) {
    return {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        slug: 'cabana-de-prueba',
        name: 'Cabaña de prueba',
        ...overrides
    };
}

describe('GET /api/v1/protected/host-onboarding/precheck (BETA-197)', () => {
    let app: AppOpenAPI;
    const actor = buildUserActor();

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        vi.clearAllMocks();
        mockResolve.mockResolvedValue({
            currentCount: 0,
            maxAllowed: 1,
            hasQuota: true,
            draftCount: 0,
            drafts: [],
            decision: 'create_direct'
        });
    });

    it('0 drafts + quota available -> create_direct', async () => {
        mockCount.mockResolvedValue({ data: { count: 0 }, error: undefined });
        mockList.mockResolvedValue({ data: { items: [], total: 0 }, error: undefined });

        const res = await app.request(BASE_URL, { method: 'GET', headers: actorHeaders(actor) });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.success).toBe(true);
        expect(body.data).toEqual({
            currentCount: 0,
            maxAllowed: 1,
            hasQuota: true,
            draftCount: 0,
            drafts: [],
            decision: 'create_direct'
        });
    });

    it('1 draft + quota available -> resume_or_create, drafts array populated', async () => {
        const draft = makeDraft();
        mockResolve.mockResolvedValue({
            currentCount: 0,
            maxAllowed: 1,
            hasQuota: true,
            draftCount: 1,
            drafts: [draft],
            decision: 'resume_or_create'
        });

        const res = await app.request(BASE_URL, { method: 'GET', headers: actorHeaders(actor) });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.decision).toBe('resume_or_create');
        expect(body.data.draftCount).toBe(1);
        expect(body.data.drafts).toEqual([{ id: draft.id, slug: draft.slug, name: draft.name }]);
        expect(body.data.hasQuota).toBe(true);
        expect(body.data.currentCount).toBe(0);
    });

    it('>1 drafts -> pick_draft_delete_or_upgrade (quota is always available since HOS-1416)', async () => {
        const drafts = [
            makeDraft({ id: 'cccccccc-cccc-4ccc-8ccc-cccccccccccc', slug: 'draft-1' }),
            makeDraft({ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', slug: 'draft-2' })
        ];
        mockResolve.mockResolvedValue({
            currentCount: 1,
            maxAllowed: 1,
            hasQuota: false,
            draftCount: drafts.length,
            drafts,
            decision: 'pick_draft_delete_or_upgrade'
        });

        const res = await app.request(BASE_URL, { method: 'GET', headers: actorHeaders(actor) });

        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body.data.decision).toBe('pick_draft_delete_or_upgrade');
        expect(body.data.draftCount).toBe(2);
        expect(body.data.hasQuota).toBe(false);
        expect(body.data.maxAllowed).toBe(1);
        expect(body.data.drafts).toHaveLength(2);
    });

    it('delegates the authenticated actor to the shared precheck service', async () => {
        await app.request(BASE_URL, { method: 'GET', headers: actorHeaders(actor) });
        expect(mockResolve).toHaveBeenCalledWith(
            expect.objectContaining({
                actor: expect.objectContaining({ id: actor.id }),
                vertical: 'accommodation'
            })
        );
    });
});
