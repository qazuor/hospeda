import { beforeEach, describe, expect, it, vi } from 'vitest';
import { pendingItemsApi } from '@/lib/api/endpoints-protected';

const { getProtected } = vi.hoisted(() => ({ getProtected: vi.fn() }));
vi.mock('@/lib/api/client', () => ({ apiClient: { getProtected } }));

describe('pendingItemsApi.get', () => {
    beforeEach(() => vi.clearAllMocks());

    it('calls GET /api/v1/protected/users/me/pending and returns the result untouched', async () => {
        // Arrange
        const payload = { ok: true, data: { total: 0, items: [], partial: false } };
        getProtected.mockResolvedValue(payload);

        // Act
        const result = await pendingItemsApi.get();

        // Assert
        expect(getProtected).toHaveBeenCalledWith({ path: '/api/v1/protected/users/me/pending' });
        expect(result).toBe(payload);
    });
});
