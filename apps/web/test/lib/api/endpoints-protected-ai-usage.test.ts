import { beforeEach, describe, expect, it, vi } from 'vitest';
import { aiUsageApi } from '@/lib/api/endpoints-protected-ai-usage';

const { getProtected } = vi.hoisted(() => ({ getProtected: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { getProtected } }));

const VALID = {
    period: {
        startsAt: '2026-11-01T03:00:00.000Z',
        resetsAt: '2026-12-01T03:00:00.000Z',
        timeZone: 'America/Argentina/Buenos_Aires'
    },
    tourist: {
        chat: { kind: 'metered', used: 3, limit: 10, remaining: 7 },
        search: { kind: 'unlimited', used: 41 }
    }
};

describe('aiUsageApi.getMine', () => {
    beforeEach(() => vi.clearAllMocks());

    it('should call the endpoint with the scope and parse a valid response', async () => {
        // Arrange
        getProtected.mockResolvedValue({ ok: true, data: VALID });

        // Act
        const result = await aiUsageApi.getMine({ scope: 'tourist' });

        // Assert
        expect(getProtected).toHaveBeenCalledWith({
            path: '/api/v1/protected/users/me/ai-usage',
            params: { scope: 'tourist' },
            cookieHeader: undefined
        });
        expect(result).toEqual({ ok: true, data: VALID });
    });

    it('should reject a payload that does not match the schema', async () => {
        // Arrange
        getProtected.mockResolvedValue({ ok: true, data: { period: {} } });

        // Act
        const result = await aiUsageApi.getMine({ scope: 'owner' });

        // Assert
        expect(result.ok).toBe(false);
    });

    it('should pass API failures through untouched', async () => {
        // Arrange
        const failure = { ok: false, error: { status: 500, message: 'boom' } };
        getProtected.mockResolvedValue(failure);

        // Act
        const result = await aiUsageApi.getMine({ scope: 'tourist' });

        // Assert
        expect(result).toBe(failure);
    });
});
