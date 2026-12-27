/**
 * HOS-3876: the list read a city that is not on the row, and sorting by it (or by
 * department or country) answered 400.
 */
import { describe, expect, it, vi } from 'vitest';
import { createEventLocationsColumns } from '@/features/event-locations/config/event-locations.columns';
import { EventLocationListItemClientSchema } from '@/features/event-locations/schemas/event-locations.schemas';

vi.mock('@/lib/api/client', () => ({ fetchApi: vi.fn() }));

const columns = createEventLocationsColumns((key: string) => key);

describe('event locations columns', () => {
    it('reads the city of the destination and has no column without data', () => {
        const ids = columns.map(({ id }) => id);

        expect(columns.find(({ id }) => id === 'city')).toMatchObject({
            accessorKey: 'cityDestination.name',
            enableSorting: false
        });
        for (const id of ['department', 'country', 'neighborhood']) {
            expect(ids).not.toContain(id);
        }
    });

    // `admin-roundtrip.test.ts` in apps/api sorts the real list by these same ids.
    it('sorts only by columns of the table', () => {
        expect(columns.filter(({ enableSorting }) => enableSorting).map(({ id }) => id)).toEqual([
            'placeName',
            'lifecycleState',
            'createdAt'
        ]);
    });

    it('keeps the city when the list response is parsed', () => {
        const destinationId = '22222222-2222-4222-8222-222222222222';

        const row = EventLocationListItemClientSchema.parse({
            id: '11111111-1111-4111-8111-111111111111',
            placeName: 'Teatro',
            destinationId,
            createdAt: '2026-01-01T00:00:00.000Z',
            updatedAt: '2026-01-01T00:00:00.000Z',
            cityDestination: {
                id: destinationId,
                slug: 'colon',
                name: 'Colón',
                summary: 'Termas, playas y palmares a orillas del río Uruguay.',
                destinationType: 'CITY',
                level: 4,
                path: '/argentina/litoral/entre-rios/colon',
                pathIds: ''
            }
        });

        expect(row.cityDestination?.name).toBe('Colón');
    });
});
