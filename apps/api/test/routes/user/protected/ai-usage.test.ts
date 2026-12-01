import { UNLIMITED_LIMIT_VALUE, VerticalEnum } from '@repo/schemas';
import { rehydrateEffectiveSet } from '@repo/verticals';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../../src/app.js';
import type { AppOpenAPI } from '../../../../src/types.js';
import { getListingAccessPorts } from '../../../../src/utils/listing-access/ports.js';

const countState = vi.hoisted(() => ({ fn: vi.fn() }));

vi.mock('@repo/ai-core', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@repo/ai-core')>()),
    getMonthlyCallCount: (...args: unknown[]) => countState.fn(...args)
}));
vi.mock('../../../../src/utils/listing-access/ports.js', () => ({
    getListingAccessPorts: vi.fn()
}));

const USER_ID = '00000000-0000-4000-8000-000000000099';
const base = '/api/v1/protected/users/me/ai-usage';
const effectiveSet = vi.fn();
const snapshot = (vertical: VerticalEnum, entries: { key: string; value: number }[]) =>
    rehydrateEffectiveSet({
        version: 1,
        userId: USER_ID,
        vertical,
        hasLiveNonTrialTitle: false,
        inheritsTouristVip: false,
        entries: entries.map(({ key, value }) => ({ key, value, strategy: 'MAX' as const }))
    });
const headers = (role = 'USER') => ({
    authorization: 'Bearer mock-token',
    'user-agent': 'vitest',
    'x-mock-actor-id': USER_ID,
    'x-mock-actor-role': role,
    'x-mock-actor-permissions': '[]'
});

describe('GET /api/v1/protected/users/me/ai-usage (HOS-2674)', () => {
    let app: AppOpenAPI;
    beforeAll(() => {
        app = initApp();
    });
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(getListingAccessPorts).mockReturnValue({ effectiveSet } as never);
        effectiveSet.mockImplementation(async ({ vertical }: { vertical: VerticalEnum }) =>
            snapshot(vertical, [
                { key: 'ai_chat', value: 1 },
                { key: 'max_ai_chat_consumer_per_month', value: 10 },
                { key: 'max_ai_search_per_month', value: UNLIMITED_LIMIT_VALUE },
                { key: 'max_ai_chat_per_month', value: 50 }
            ])
        );
        countState.fn.mockImplementation(async (input: { features: readonly string[] }) =>
            input.features.includes('search') ? 41 : 3
        );
    });

    it('scope=tourist returns the period and both balances, never cached', async () => {
        // Act
        const response = await app.request(`${base}?scope=tourist`, { headers: headers() });

        // Assert
        expect(response.status).toBe(200);
        expect(response.headers.get('cache-control')).toBe('private, no-store');
        const data = ((await response.json()) as { data: Record<string, unknown> }).data;
        expect(data).toMatchObject({
            period: { timeZone: 'America/Argentina/Buenos_Aires' },
            tourist: {
                chat: { kind: 'metered', used: 3, limit: 10, remaining: 7 },
                search: { kind: 'unlimited', used: 41 }
            }
        });
        const period = data.period as { startsAt: string; resetsAt: string };
        expect(new Date(period.resetsAt).getTime()).toBeGreaterThan(
            new Date(period.startsAt).getTime()
        );
        expect(data).not.toHaveProperty('owner');
    });

    it('scope=owner returns only the entitled verticals', async () => {
        // Arrange: only accommodation holds ai_chat.
        effectiveSet.mockImplementation(async ({ vertical }: { vertical: VerticalEnum }) =>
            vertical === VerticalEnum.ACCOMMODATION
                ? snapshot(vertical, [
                      { key: 'ai_chat', value: 1 },
                      { key: 'max_ai_chat_per_month', value: 50 }
                  ])
                : snapshot(vertical, [])
        );
        countState.fn.mockResolvedValue(12);

        // Act
        const response = await app.request(`${base}?scope=owner`, { headers: headers() });

        // Assert
        expect(response.status).toBe(200);
        const data = ((await response.json()) as { data: { owner: unknown[] } }).data;
        expect(data.owner).toEqual([
            {
                vertical: 'accommodation',
                limitKey: 'max_ai_chat_per_month',
                balance: { kind: 'metered', used: 12, limit: 50, remaining: 38 }
            }
        ]);
    });

    it('reads the session user only, ignoring a userId query parameter', async () => {
        await app.request(`${base}?scope=tourist&userId=22222222-2222-4222-8222-222222222222`, {
            headers: headers()
        });

        expect(effectiveSet).toHaveBeenCalledWith({
            userId: USER_ID,
            vertical: VerticalEnum.TOURIST
        });
    });

    it.each(['', 'admin'])('answers 400 VALIDATION_ERROR for scope "%s"', async (scope) => {
        const response = await app.request(`${base}${scope ? `?scope=${scope}` : ''}`, {
            headers: headers()
        });

        expect(response.status).toBe(400);
        expect(((await response.json()) as { error: { code: string } }).error.code).toBe(
            'VALIDATION_ERROR'
        );
        expect(effectiveSet).not.toHaveBeenCalled();
    });

    it('answers 401 without a session', async () => {
        const response = await app.request(`${base}?scope=tourist`, {
            headers: { 'user-agent': 'vitest' }
        });

        expect(response.status).toBe(401);
    });

    it('answers 401 for the guest actor', async () => {
        const response = await app.request(`${base}?scope=tourist`, {
            headers: {
                ...headers('GUEST'),
                'x-mock-actor-id': '00000000-0000-4000-8000-000000000000'
            }
        });

        expect(response.status).toBe(401);
    });

    it('answers 500 without echoing the message when the effective-set port throws', async () => {
        effectiveSet.mockRejectedValue(new Error('secret-internal-detail'));

        const response = await app.request(`${base}?scope=tourist`, { headers: headers() });

        expect(response.status).toBe(500);
        expect(await response.text()).not.toContain('secret-internal-detail');
    });
});
