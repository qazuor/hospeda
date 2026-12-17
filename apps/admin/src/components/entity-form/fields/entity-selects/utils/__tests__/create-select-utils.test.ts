/**
 * HOS-3140: a stored relation outside the first `/options` page rendered as a
 * ticked but blank row, because `loadByIds` reads the batch / getById
 * endpoints, which return the ENTITY (no `label`), and the mapper read `label`.
 */

import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));
vi.mock('@/utils/logger', () => ({ adminLogger: { error: vi.fn() } }));

import { fetchApi } from '@/lib/api/client';
import { loadEventsByIds } from '../event-api.utils';
import { loadEventLocationsByIds } from '../event-location-api.utils';

const mockFetch = vi.mocked(fetchApi);
const EVENT_ID = '00000000-0000-4000-8000-000000002028';

describe('createOptionsSelectUtils — loadByIds label (HOS-3140)', () => {
    beforeEach(() => {
        mockFetch.mockReset();
    });

    it('labels a batch-loaded event with its name', async () => {
        // Arrange: shape of POST /api/v1/admin/events/batch with fields filtering.
        mockFetch.mockResolvedValue({
            data: { data: [{ id: EVENT_ID, name: 'Fiesta 2028', summary: 'Resumen' }] },
            status: 200
        } as never);

        // Act
        const options = await loadEventsByIds([EVENT_ID]);

        // Assert
        expect(options).toEqual([
            { value: EVENT_ID, label: 'Fiesta 2028', description: undefined }
        ]);
    });

    it('labels a getById-loaded event location with placeName, then slug', async () => {
        // Arrange: GET /api/v1/admin/event-locations/:id returns the entity.
        mockFetch
            .mockResolvedValueOnce({
                data: { data: { id: 'loc-1', slug: 'palacio', placeName: 'Palacio San José' } },
                status: 200
            } as never)
            .mockResolvedValueOnce({
                data: { data: { id: 'loc-2', slug: 'sin-nombre', placeName: null } },
                status: 200
            } as never);

        // Act
        const options = await loadEventLocationsByIds(['loc-1', 'loc-2']);

        // Assert
        expect(options.map(({ value, label }) => ({ value, label }))).toEqual([
            { value: 'loc-1', label: 'Palacio San José' },
            { value: 'loc-2', label: 'sin-nombre' }
        ]);
    });
});
