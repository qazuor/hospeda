import { describe, expect, it, vi } from 'vitest';
import { stripWithSchema } from '../../src/utils/response-helpers';

// The global setup stubs `@repo/schemas`; this test is about the real shape.
const { EventProtectedSchema } =
    await vi.importActual<typeof import('@repo/schemas')>('@repo/schemas');

/**
 * The owner event list (`GET /protected/events`) sends rows through the
 * response schema. Its cards need the date and the city to survive that gate.
 */
describe('protected event list response shape', () => {
    it('keeps the date and the location city', () => {
        const item = {
            date: { start: '2027-02-01T00:00:00.000Z', precision: 'MONTH' },
            location: {
                id: '22222222-2222-4222-8222-222222222222',
                slug: 'plaza-ramirez',
                createdAt: new Date(),
                updatedAt: new Date(),
                destinationId: '11111111-1111-4111-8111-111111111111',
                cityDestination: {
                    id: '11111111-1111-4111-8111-111111111111',
                    slug: 'colon',
                    name: 'Colón',
                    path: '/ar/er/colon',
                    summary: 'Ciudad a orillas del río Uruguay.',
                    destinationType: 'CITY',
                    level: 4,
                    pathIds: ''
                }
            }
        };

        const result = stripWithSchema(item, EventProtectedSchema.partial()) as typeof item;

        expect(result.location.cityDestination.name).toBe('Colón');
        expect(result.date).toBeDefined();
    });
});
