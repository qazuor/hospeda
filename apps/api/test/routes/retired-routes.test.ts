import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../src/app';
import { validateApiEnv } from '../../src/utils/env';

const AI_SOCIAL_PREFIX = '/api/v1/ai/social';
const ADMIN_SOCIAL_PREFIX = '/api/v1/admin/social';
const headers = {
    'x-mock-actor-id': '00000000-0000-4000-8000-0000000000aa',
    'x-mock-actor-role': RoleEnum.SUPER_ADMIN,
    'x-mock-actor-permissions': JSON.stringify(Object.values(PermissionEnum)),
    'user-agent': 'retired-route-test'
};

let app: ReturnType<typeof initApp>;

beforeAll(() => {
    validateApiEnv();
    app = initApp();
});

describe('retired AI social API routes', () => {
    it.each([
        ['GET', '/catalog'],
        ['POST', '/drafts'],
        ['GET', '/public-data'],
        ['GET', '/unregistered/nested']
    ])('returns 404 for %s %s', async (method, path) => {
        const response = await app.request(`${AI_SOCIAL_PREFIX}${path}`, { method, headers });

        expect(response.status).toBe(404);
    });

    it('does not mount any handlers or middleware under the retired prefix', () => {
        expect(
            app.routes.filter(
                ({ path }) => path === AI_SOCIAL_PREFIX || path.startsWith(`${AI_SOCIAL_PREFIX}/`)
            )
        ).toEqual([]);
    });

    it('still serves the liveness probe', async () => {
        const response = await app.request('/health', { headers });

        expect(response.status).toBe(200);
    });
});

describe('retired admin social API routes', () => {
    it.each([
        ['GET', '/posts'],
        ['GET', '/posts/00000000-0000-4000-8000-000000000001'],
        ['POST', '/posts/00000000-0000-4000-8000-000000000001/approve'],
        ['GET', '/hashtags'],
        ['GET', '/hashtag-sets'],
        ['GET', '/footers'],
        ['GET', '/campaigns'],
        ['GET', '/batches'],
        ['GET', '/audiences'],
        ['GET', '/platform-formats'],
        ['GET', '/settings'],
        ['GET', '/credentials'],
        ['GET', '/dashboard'],
        ['GET', '/publish-logs'],
        ['GET', '/audit-log'],
        ['GET', '/gpt-action-schema'],
        ['GET', '/make-webhook-schema'],
        ['GET', '/unregistered/nested']
    ])('returns 404 for %s %s, even to a SUPER_ADMIN', async (method, path) => {
        const response = await app.request(`${ADMIN_SOCIAL_PREFIX}${path}`, { method, headers });

        expect(response.status).toBe(404);
    });

    it('does not mount any handlers or middleware under the retired prefix', () => {
        expect(app.routes.filter(({ path }) => path.startsWith(ADMIN_SOCIAL_PREFIX))).toEqual([]);
    });

    it('still serves a neighbouring admin route to the same actor', async () => {
        const response = await app.request('/api/v1/admin/feature-flags', { headers });

        expect(response.status).not.toBe(404);
    });
});
