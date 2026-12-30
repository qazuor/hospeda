/**
 * HOS-4536: the list factory validates each ROW against `responseSchema`. Both
 * moderation lists declared the whole page there, so the first row answered 500.
 * The rows go through the real factory; only the authorization tier is skipped.
 */
const { adminList } = vi.hoisted(() => ({ adminList: vi.fn() }));

vi.mock('../../../src/utils/route-factory', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/utils/route-factory')>();
    return { ...actual, createAdminListRoute: actual.createListRoute };
});

vi.mock('../../../src/utils/actor', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/utils/actor')>()),
    getActorFromContext: vi.fn(() => ({ id: 'admin', roles: [], permissions: [] }))
}));

vi.mock('@repo/service-core', async (importOriginal) => {
    const Service = vi.fn(function () {
        return { adminList };
    });
    return {
        ...(await importOriginal<typeof import('@repo/service-core')>()),
        ContentModerationTermService: Service,
        ContentModerationThresholdService: Service
    };
});

import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { adminListTermsRoute } from '../../../src/routes/content-moderation/admin/terms/list';
import { adminListThresholdsRoute } from '../../../src/routes/content-moderation/admin/thresholds/list';
import { createListRoute } from '../../../src/utils/route-factory';

const AUDIT = {
    id: '00000000-0000-4000-8000-0000000000a1',
    createdAt: new Date('2026-12-30T12:00:00.000Z'),
    updatedAt: new Date('2026-12-30T12:00:00.000Z'),
    deletedAt: null,
    createdById: null,
    updatedById: null
};

const LISTS = [
    {
        name: 'thresholds',
        route: adminListThresholdsRoute,
        row: { ...AUDIT, context: 'review', pending: 0.5, reject: 0.85 }
    },
    {
        name: 'terms',
        route: adminListTermsRoute,
        row: {
            ...AUDIT,
            term: 'spamword',
            kind: 'word',
            category: 'spam',
            severity: 1,
            enabled: true
        }
    }
] as const;

describe('content moderation lists', () => {
    beforeEach(() => adminList.mockReset());

    it.each(LISTS)('answers the stored $name', async ({ route, row }) => {
        adminList.mockResolvedValue({ data: { items: [row], total: 1 } });

        const response = await route.request('/');

        expect(response.status).toBe(200);
        const body = (await response.json()) as {
            data: { items: { id: string }[]; pagination: { total: number } };
        };
        expect(body.data.items.map((item) => item.id)).toEqual([row.id]);
        expect(body.data.pagination.total).toBe(1);
    });

    it('refuses to build a list route that declares the page instead of the row', () => {
        expect(() =>
            createListRoute({
                method: 'get',
                path: '/',
                summary: 'x',
                description: 'x',
                tags: ['x'],
                responseSchema: z.object({ items: z.array(z.string()), pagination: z.object({}) }),
                handler: async () => ({ items: [], pagination: {} })
            })
        ).toThrow(/one row/);
    });
});
