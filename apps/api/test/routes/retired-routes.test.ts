import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { beforeAll, describe, expect, it } from 'vitest';
import { initApp } from '../../src/app';
import { validateApiEnv } from '../../src/utils/env';

const AI_SOCIAL_PREFIX = '/api/v1/ai/social';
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
