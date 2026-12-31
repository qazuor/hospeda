/**
 * What the public and the protected flag reads answer (HOS-3686). The real
 * service runs over a fake model, through the real app and its envelope.
 */
import { RoleEnum } from '@repo/schemas';
import { clearFeatureFlagCache } from '@repo/service-core';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app.js';
import type { AppOpenAPI } from '../../../src/types.js';

const { findAllForEvaluation } = vi.hoisted(() => ({ findAllForEvaluation: vi.fn() }));

vi.mock('@repo/service-core', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@repo/service-core')>();
    return {
        ...actual,
        FeatureFlagService: vi.fn().mockImplementation(function () {
            return new actual.FeatureFlagService({ findAllForEvaluation } as never);
        })
    };
});

vi.mock('../../../src/utils/logger', () => ({
    apiLogger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }
}));

const USER_ID = '22222222-2222-4222-8222-222222222222';
const OTHER_USER_ID = '33333333-3333-4333-8333-333333333333';
const PUBLIC_ME = '/api/v1/public/flags/me';
const PROTECTED_ME = '/api/v1/protected/feature-flags/me';

const row = (key: string, overrides: Record<string, unknown> = {}) => ({
    key,
    enabled: false,
    isActive: true,
    forceOnUserIds: [],
    forceOffUserIds: [],
    enabledForRoles: [],
    ...overrides
});

const ROWS = [
    row('on', { enabled: true }),
    row('off'),
    row('cut', { enabled: true, isActive: false, forceOnUserIds: [USER_ID] }),
    row('for-user', { forceOnUserIds: [USER_ID] }),
    row('for-role', { enabledForRoles: [RoleEnum.EDITOR] })
];

/** What nobody in particular gets; `feedback-widget` comes from the registry. */
const ANONYMOUS = {
    'feedback-widget': true,
    'accommodation-families': false,
    on: true,
    off: false,
    cut: false,
    'for-user': false,
    'for-role': false
};

describe('feature flag reads (AC-F3-6.2)', () => {
    let app: AppOpenAPI;
    const get = (path: string, headers: Record<string, string> = {}) =>
        app.request(path, {
            headers: { 'user-agent': 'vitest', accept: 'application/json', ...headers }
        });
    const as = (id: string, role: RoleEnum) => ({
        'x-mock-actor-id': id,
        'x-mock-actor-role': role,
        'x-mock-actor-permissions': '[]'
    });

    beforeAll(() => {
        app = initApp();
    });

    beforeEach(() => {
        clearFeatureFlagCache();
        findAllForEvaluation.mockReset().mockResolvedValue(ROWS);
    });

    it.each([
        '/api/v1/public/flags',
        PUBLIC_ME
    ])('%s answers every flag without user context', async (path) => {
        const res = await get(path);

        expect(res.status).toBe(200);
        expect((await res.json()).data).toStrictEqual(ANONYMOUS);
    });

    it('the protected read applies what was forced for the user and their role', async () => {
        const mine = await get(PROTECTED_ME, as(USER_ID, RoleEnum.EDITOR));
        const theirs = await get(PROTECTED_ME, as(OTHER_USER_ID, RoleEnum.HOST));

        expect(mine.status).toBe(200);
        expect((await mine.json()).data).toStrictEqual({
            ...ANONYMOUS,
            'for-user': true,
            'for-role': true
        });
        expect((await theirs.json()).data).toStrictEqual(ANONYMOUS);
    });

    it('never exposes the user list nor the roles', async () => {
        const body = await (await get(PROTECTED_ME, as(OTHER_USER_ID, RoleEnum.HOST))).text();

        expect(body).not.toContain(USER_ID);
        expect(body).not.toContain(RoleEnum.EDITOR);
    });

    it('both /me answers forbid storing them', async () => {
        for (const res of [
            await get(PUBLIC_ME),
            await get(PROTECTED_ME, as(USER_ID, RoleEnum.HOST))
        ]) {
            expect(res.headers.get('Cache-Control')).toContain('no-store');
        }
    });

    it('answers the registry defaults when the database is down', async () => {
        findAllForEvaluation.mockRejectedValue(new Error('connection refused'));

        const res = await get(PUBLIC_ME);

        expect(res.status).toBe(200);
        expect((await res.json()).data).toStrictEqual({
            'feedback-widget': true,
            'accommodation-families': false
        });
    });

    it('the protected read still asks for a session', async () => {
        expect((await get(PROTECTED_ME)).status).toBe(401);
    });
});
