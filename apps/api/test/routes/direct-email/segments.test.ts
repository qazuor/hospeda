/**
 * Route tests of the direct email groups (HOS-3820): the REAL admin gate and the REAL service
 * run; only its database reads are fake.
 */
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { DirectEmailAudienceService } from '@repo/service-core';
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getMessageById: vi.fn(),
    askedForService: vi.fn(),
    findUserIds: vi.fn(),
    findCandidates: vi.fn(),
    findBouncedFingerprints: vi.fn(),
    findNames: vi.fn()
}));

vi.mock('../../../src/routes/direct-email/_singletons', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../src/routes/direct-email/_singletons')>()),
    getDirectEmailMessageService: () => ({ getById: mocks.getMessageById }),
    getDirectEmailAudienceService: () => {
        mocks.askedForService();
        return new DirectEmailAudienceService(
            {},
            {
                fingerprintAddress: ({ address }) => address,
                segmentModel: { findUserIds: mocks.findUserIds } as never,
                audienceModel: {
                    findCandidates: mocks.findCandidates,
                    findBouncedFingerprints: mocks.findBouncedFingerprints,
                    findNames: mocks.findNames
                } as never
            }
        );
    }
}));

import { createErrorHandler } from '../../../src/middlewares/response';
import { directEmailAdminRoutes } from '../../../src/routes/direct-email';
import type { AppBindings } from '../../../src/types';

const BASE = '/api/v1/admin/direct-emails/segments';

function buildApp(...permissions: PermissionEnum[]) {
    const app = new Hono<AppBindings>();
    app.onError(createErrorHandler());
    app.use('*', async (c, next) => {
        c.set('actor', {
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            roles: [RoleEnum.ADMIN],
            permissions: [PermissionEnum.ACCESS_PANEL_ADMIN, ...permissions],
            emailVerified: true
        });
        await next();
    });
    app.route('/api/v1/admin/direct-emails', directEmailAdminRoutes);
    return app;
}

beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset();
    const ids = Array.from({ length: 12 }, (_, i) => `user-${i}`);
    mocks.findUserIds.mockResolvedValue(ids);
    mocks.findCandidates.mockResolvedValue(
        ids.map((userId, i) => ({
            userId,
            email: `${userId}@example.com`,
            deleted: false,
            banned: i === 0,
            internal: false,
            verified: true,
            optedOut: false,
            bounced: false,
            recentlyMailed: false
        }))
    );
    mocks.findBouncedFingerprints.mockResolvedValue(new Set());
    mocks.findNames.mockResolvedValue(new Map());
});

describe('admin direct email groups', () => {
    it.each([
        BASE,
        `${BASE}/venue_published/audience`
    ])('GET %s answers 403 without DIRECT_EMAIL_VIEW, at the gate of the route', async (url) => {
        const app = buildApp(
            PermissionEnum.DIRECT_EMAIL_SEND,
            PermissionEnum.DIRECT_EMAIL_TEMPLATE_WRITE
        );

        expect((await app.request(url)).status).toBe(403);
        expect(mocks.askedForService).not.toHaveBeenCalled();
    });

    it('lists the groups; the path is not read as a message id', async () => {
        const res = await buildApp(PermissionEnum.DIRECT_EMAIL_VIEW).request(BASE);

        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const { data } = await res.json();
        expect(data.segments).toHaveLength(10);
        expect(data.segments[0]).toEqual({
            key: 'accommodation_never_published',
            name: expect.any(String),
            description: expect.any(String),
            category: 'listing'
        });
        expect(mocks.getMessageById).not.toHaveBeenCalled();
    });

    it('previews a group: count, sample and exclusions, never the whole list', async () => {
        const res = await buildApp(PermissionEnum.DIRECT_EMAIL_VIEW).request(
            `${BASE}/venue_published/audience`
        );

        expect(res.status).toBe(200);
        expect(res.headers.get('cache-control')).toBe('no-store');
        const text = await res.text();
        const { data } = JSON.parse(text);
        expect(Object.keys(data).sort()).toEqual([
            'audienceRevision',
            'excluded',
            'recipientCount',
            'sample'
        ]);
        expect(data.recipientCount).toBe(11);
        expect(data.excluded.banned).toBe(1);
        expect(data.sample).toHaveLength(10);
        expect(text.match(/@example\.com/g)).toHaveLength(10);
        expect(mocks.findUserIds).toHaveBeenCalledWith(
            expect.objectContaining({ segment: 'venue_published' })
        );
    });

    it('answers 404 for an unknown group', async () => {
        const res = await buildApp(PermissionEnum.DIRECT_EMAIL_VIEW).request(
            `${BASE}/everybody/audience`
        );

        expect(res.status).toBe(404);
        expect((await res.json()).error.reason).toBe('DIRECT_EMAIL_SEGMENT_NOT_FOUND');
        expect(mocks.findUserIds).not.toHaveBeenCalled();
    });
});
