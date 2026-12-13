/**
 * Cross-cutting integration tests for the lifecycle filter on admin list
 * endpoints across all SPEC-063 entities. The admin list routes take that filter
 * as `?status=` (from `AdminSearchBaseSchema`); a `?lifecycleState=` query param is
 * NOT part of their schema and is rejected with 400 as an unknown parameter.
 *
 * SPEC-063-gaps T-027 (GAP-029): closes AC-001-01 / AC-001-03 / AC-001-04 /
 * AC-003-02 — verifies that the admin list pipeline (HTTP query → Zod parse
 * → service call) actually carries the lifecycle `status` value through to
 * `adminList`, independent of any entity-specific status field
 * (e.g. `sponsorshipStatus`).
 *
 * Strategy: same mock-the-service pattern used by sibling
 * `admin-search-filters.test.ts` files. We do NOT touch the database — we
 * assert that the route layer parses `status=ARCHIVED` (etc.) and
 * forwards it to the service mock with the correct shape.
 */

import { LifecycleStatusEnum, PermissionEnum, RoleEnum } from '@repo/schemas';
import type { Mock } from 'vitest';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const accomMock: { adminList: Mock } = { adminList: vi.fn() };
const destMock: { adminList: Mock } = { adminList: vi.fn() };
const ownerMock: { adminList: Mock } = { adminList: vi.fn() };
const sponsorMock: { adminList: Mock } = { adminList: vi.fn() };

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        AccommodationReviewService: vi.fn().mockImplementation(function () {
            return {
                adminList: (...args: unknown[]) => accomMock.adminList(...args)
            };
        }),
        DestinationReviewService: vi.fn().mockImplementation(function () {
            return {
                adminList: (...args: unknown[]) => destMock.adminList(...args)
            };
        }),
        OwnerPromotionService: vi.fn().mockImplementation(function () {
            return {
                adminList: (...args: unknown[]) => ownerMock.adminList(...args)
            };
        }),
        SponsorshipService: vi.fn().mockImplementation(function () {
            return {
                adminList: (...args: unknown[]) => sponsorMock.adminList(...args)
            };
        }),
        ServiceError: class ServiceError extends Error {
            constructor(
                public readonly code: string,
                message: string
            ) {
                super(message);
            }
        }
    };
});

import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';

function makeHeaders(actor: {
    id: string;
    roles: readonly string[];
    permissions: string[];
}): Record<string, string> {
    return {
        'content-type': 'application/json',
        'user-agent': 'vitest',
        'x-mock-actor-id': actor.id,
        'x-mock-actor-role': actor.roles.join(','),
        'x-mock-actor-permissions': JSON.stringify(actor.permissions)
    };
}

type Case = {
    label: string;
    path: string;
    permissions: PermissionEnum[];
    serviceMock: { adminList: Mock };
};

const cases: ReadonlyArray<Case> = [
    {
        label: 'AC-001-03 AccommodationReview',
        path: '/api/v1/admin/accommodations/reviews',
        permissions: [
            PermissionEnum.ACCESS_API_PUBLIC,
            PermissionEnum.ACCESS_API_PRIVATE,
            PermissionEnum.ACCESS_API_ADMIN,
            PermissionEnum.ACCOMMODATION_REVIEW_VIEW
        ],
        serviceMock: accomMock
    },
    {
        label: 'AC-001-04 DestinationReview',
        path: '/api/v1/admin/destinations/reviews',
        permissions: [
            PermissionEnum.ACCESS_API_PUBLIC,
            PermissionEnum.ACCESS_API_PRIVATE,
            PermissionEnum.ACCESS_API_ADMIN,
            PermissionEnum.DESTINATION_REVIEW_VIEW
        ],
        serviceMock: destMock
    },
    {
        label: 'AC-001-01 OwnerPromotion',
        path: '/api/v1/admin/owner-promotions',
        permissions: [
            PermissionEnum.ACCESS_API_PUBLIC,
            PermissionEnum.ACCESS_API_PRIVATE,
            PermissionEnum.ACCESS_API_ADMIN,
            PermissionEnum.OWNER_PROMOTION_VIEW
        ],
        serviceMock: ownerMock
    },
    {
        label: 'AC-003-02 Sponsorship',
        path: '/api/v1/admin/sponsorships',
        permissions: [
            PermissionEnum.ACCESS_API_PUBLIC,
            PermissionEnum.ACCESS_API_PRIVATE,
            PermissionEnum.ACCESS_PANEL_ADMIN,
            PermissionEnum.ACCESS_API_ADMIN,
            PermissionEnum.SPONSORSHIP_VIEW,
            PermissionEnum.SPONSORSHIP_VIEW_ANY
        ],
        serviceMock: sponsorMock
    }
];

describe('T-027: lifecycle status filter on admin list endpoints', () => {
    let app: ReturnType<typeof initApp>;

    beforeAll(() => {
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    beforeEach(() => {
        for (const m of [accomMock, destMock, ownerMock, sponsorMock]) {
            m.adminList = vi.fn().mockResolvedValue({ data: { items: [], total: 0 } });
        }
    });

    describe.each(cases)('$label', ({ path, permissions, serviceMock }) => {
        const actor = {
            id: crypto.randomUUID(),
            roles: [RoleEnum.ADMIN],
            permissions
        };

        it('forwards ?status=ARCHIVED (the admin lifecycle filter) to the service adminList call', async () => {
            const res = await app.request(`${path}?status=${LifecycleStatusEnum.ARCHIVED}`, {
                headers: makeHeaders(actor)
            });

            expect(res.status).toBe(200);

            expect(serviceMock.adminList).toHaveBeenCalledOnce();
            const [, query] = serviceMock.adminList.mock.calls[0] as [
                unknown,
                Record<string, unknown>
            ];
            expect(query.status).toBe(LifecycleStatusEnum.ARCHIVED);
        });

        it('rejects an unknown status value with 400', async () => {
            const res = await app.request(`${path}?status=NOT_A_REAL_STATE`, {
                headers: makeHeaders(actor)
            });
            expect(res.status).toBe(400);
        });
    });
});
