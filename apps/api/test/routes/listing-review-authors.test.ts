/**
 * @file listing-review-authors.test.ts
 * @description The public venue and experience review lists name their authors
 * with the same rule the accommodation list uses (they used to send either raw
 * profile fields the page did not read, or nothing, so every review showed as
 * anonymous), and expose nothing else about them.
 */
import { beforeAll, describe, expect, it, vi } from 'vitest';

const { userRows, review } = vi.hoisted(() => ({
    userRows: vi.fn(),
    review: {
        id: 'aaaaaaaa-0000-4000-8000-000000000157',
        userId: 'eeeeeeee-0000-4000-8000-000000000157',
        content: 'Muy buena atencion y comida',
        rating: null,
        averageRating: 4,
        overallRating: 4,
        createdAt: new Date('2026-10-01T00:00:00Z'),
        updatedAt: new Date('2026-10-01T00:00:00Z')
    }
}));

vi.mock('@repo/db', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
        ...actual,
        users: { id: 'users.id' },
        getDb: () => ({ select: () => ({ from: () => ({ where: userRows }) }) })
    };
});

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    const replies = vi.fn().mockImplementation(function () {
        return { getPublicRepliesByReviewIds: async () => new Map() };
    });
    return {
        ...actual,
        VenueReviewReplyService: replies,
        ExperienceReviewReplyService: replies,
        VenueReviewService: vi.fn().mockImplementation(function () {
            return {
                listByVenue: async () => ({
                    data: {
                        reviews: [{ ...review, venueId: 'bbbbbbbb-0000-4000-8000-000000000157' }],
                        total: 1
                    }
                })
            };
        }),
        ExperienceReviewService: vi.fn().mockImplementation(function () {
            return {
                listByExperience: async () => ({
                    data: {
                        reviews: [
                            { ...review, experienceId: 'bbbbbbbb-0000-4000-8000-000000000174' }
                        ],
                        total: 1
                    }
                })
            };
        })
    };
});

import { initApp } from '../../src/app';
import type { AppOpenAPI } from '../../src/types';
import { validateApiEnv } from '../../src/utils/env';

let app: AppOpenAPI;

beforeAll(async () => {
    validateApiEnv();
    app = await initApp();
});

describe.each([
    ['venues', 'bbbbbbbb-0000-4000-8000-000000000157'],
    ['experiences', 'bbbbbbbb-0000-4000-8000-000000000174']
])('GET /public/%s/:id/reviews: author', (collection, id) => {
    it('returns the public name and avatar, and nothing else about the user', async () => {
        userRows.mockResolvedValue([
            {
                id: review.userId,
                displayName: null,
                firstName: 'Ana',
                lastName: 'Perez',
                image: '',
                profile: { avatar: '/images/ana.webp' }
            }
        ]);

        const res = await app.request(`/api/v1/public/${collection}/${id}/reviews`, {
            headers: { 'user-agent': 'vitest' }
        });

        expect(res.status).toBe(200);
        const body = (await res.json()) as { data: { items: Array<{ user: unknown }> } };
        expect(body.data.items[0]?.user).toEqual({ name: 'Ana P.', image: '/images/ana.webp' });
    });
});
