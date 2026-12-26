/**
 * HOS-4137 (AC-F2-1.4): the transport of the moderation conflict of accommodation reviews.
 *
 * The real app, the real route and the real `AccommodationReviewService` run; only the
 * model's conditional write is faked. So what is asserted is the JSON the panel reads,
 * with debug errors off, and the order of the refusals:
 * 401 → 403 → 400 → 404 → 409 (`apps/api/docs/error-contract.md`).
 */
import { ModerationStatusEnum, PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ applyModeration: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        AccommodationReviewService: class extends actual.AccommodationReviewService {
            constructor(
                config: ConstructorParameters<typeof actual.AccommodationReviewService>[0]
            ) {
                super(config);
                Object.assign(this, { model: { applyModeration: mocks.applyModeration } });
            }
        }
    };
});

import { initApp } from '../../../src/app';
import { env, validateApiEnv } from '../../../src/utils/env';

const REVIEW_ID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const MODERATOR_ID = '11111111-1111-4111-8111-111111111111';

const ADMIN_PERMISSIONS = [
    PermissionEnum.ACCESS_API_PUBLIC,
    PermissionEnum.ACCESS_API_PRIVATE,
    PermissionEnum.ACCESS_PANEL_ADMIN,
    PermissionEnum.ACCESS_API_ADMIN,
    PermissionEnum.MANAGE_CONTENT,
    PermissionEnum.ACCOMMODATION_VIEW_ALL,
    PermissionEnum.ACCOMMODATION_REVIEW_VIEW
];
const MODERATOR_PERMISSIONS = [...ADMIN_PERMISSIONS, PermissionEnum.ACCOMMODATION_REVIEW_MODERATE];

const VALID_BODY = {
    decision: ModerationStatusEnum.APPROVED,
    expectedState: ModerationStatusEnum.PENDING
};

describe('POST /admin/accommodations/reviews/:id/moderate: conflict (HOS-4137)', () => {
    let app: ReturnType<typeof initApp>;

    beforeAll(() => {
        validateApiEnv();
        vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
        app = initApp();
    });

    beforeEach(() => {
        mocks.applyModeration.mockReset();
    });

    async function moderate(input: {
        readonly permissions?: readonly PermissionEnum[];
        readonly id?: string;
        readonly body: Record<string, unknown>;
    }): Promise<{ readonly status: number; readonly error: Record<string, unknown> }> {
        const res = await app.request(
            `/api/v1/admin/accommodations/reviews/${input.id ?? REVIEW_ID}/moderate`,
            {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    'user-agent': 'vitest',
                    ...(input.permissions
                        ? {
                              'x-mock-actor-id': MODERATOR_ID,
                              'x-mock-actor-role': RoleEnum.ADMIN,
                              'x-mock-actor-permissions': JSON.stringify(input.permissions)
                          }
                        : {})
                },
                body: JSON.stringify(input.body)
            }
        );
        const json = (await res.json()) as { readonly error?: Record<string, unknown> };
        return { status: res.status, error: json.error ?? {} };
    }

    it('answers the exact public error body with debug errors off', async () => {
        expect(env.HOSPEDA_API_DEBUG_ERRORS).not.toBe(true);
        mocks.applyModeration.mockResolvedValue({
            row: { id: REVIEW_ID, moderationState: ModerationStatusEnum.REJECTED },
            changed: false
        });

        const { status, error } = await moderate({
            permissions: MODERATOR_PERMISSIONS,
            body: VALID_BODY
        });

        expect(status).toBe(409);
        expect(error).toEqual({
            code: 'ALREADY_EXISTS',
            message: 'Moderation already resolved',
            reason: 'MODERATION_ALREADY_RESOLVED',
            details: { currentState: ModerationStatusEnum.REJECTED }
        });
        expect(mocks.applyModeration).toHaveBeenCalledWith({
            id: REVIEW_ID,
            decision: ModerationStatusEnum.APPROVED,
            moderatedById: MODERATOR_ID,
            reason: undefined,
            expectedState: ModerationStatusEnum.PENDING
        });
    });

    it('401 wins over a missing permission and a malformed body', async () => {
        const { status, error } = await moderate({ body: { decision: 'NOPE' } });

        expect(status).toBe(401);
        expect(error.code).toBe('UNAUTHORIZED');
        expect(mocks.applyModeration).not.toHaveBeenCalled();
    });

    it('403 wins over a malformed body', async () => {
        const { status, error } = await moderate({
            permissions: ADMIN_PERMISSIONS,
            body: { decision: 'NOPE' }
        });

        expect(status).toBe(403);
        expect(error.code).toBe('FORBIDDEN');
        expect(mocks.applyModeration).not.toHaveBeenCalled();
    });

    it('400 wins over a missing review, for an unknown expectedState too', async () => {
        mocks.applyModeration.mockResolvedValue(null);

        const { status, error } = await moderate({
            permissions: MODERATOR_PERMISSIONS,
            body: { ...VALID_BODY, expectedState: 'NOPE' }
        });

        expect(status).toBe(400);
        expect(error.code).toBe('VALIDATION_ERROR');
        expect(mocks.applyModeration).not.toHaveBeenCalled();
    });

    it('404 for a review that does not exist, even with expectedState', async () => {
        mocks.applyModeration.mockResolvedValue(null);

        const { status, error } = await moderate({
            permissions: MODERATOR_PERMISSIONS,
            body: VALID_BODY
        });

        expect(status).toBe(404);
        expect(error.code).toBe('NOT_FOUND');
    });
});
