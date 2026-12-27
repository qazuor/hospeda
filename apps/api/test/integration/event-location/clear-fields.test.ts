import { randomUUID } from 'node:crypto';
import { destinations, eq, eventLocations, getDb } from '@repo/db';
import { PermissionEnum, RoleEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { initApp } from '../../../src/app';
import { clearCache } from '../../../src/middlewares/cache';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import {
    ADMIN_GATE_PERMISSIONS,
    buildMockActorHeaders,
    createMockActorUser
} from '../helpers/mock-actor';

// The mock-actor headers are only honoured when CI is unset.
delete process.env.CI;

/**
 * PATCH /api/v1/admin/event-locations/:id clearing a postal field with `null` (HOS-4493).
 * The field used to be silently dropped and the API answered 200 keeping the old value.
 */
describe('PATCH /admin/event-locations/:id clearing fields', () => {
    let app: ReturnType<typeof initApp>;
    const base = '/api/v1/admin/event-locations';
    const editor: readonly PermissionEnum[] = [
        ...ADMIN_GATE_PERMISSIONS,
        PermissionEnum.EVENT_LOCATION_UPDATE,
        PermissionEnum.EVENT_LOCATION_VIEW
    ];
    let actorId: string;
    let rowId: string;

    beforeAll(async () => {
        await testDb.setup();
        await testDb.clean();
        clearCache();
        validateApiEnv();
        process.env.HOSPEDA_ALLOW_MOCK_ACTOR = 'true';
        app = initApp();
    });

    beforeEach(async () => {
        actorId = (await createMockActorUser({ label: 'event-location-clear' })).id;
        rowId = await seedRow();
    });

    afterEach(async () => {
        clearCache();
    });

    afterAll(async () => {
        await testDb.clean();
        await testDb.teardown();
    });

    const seedDestination = async (): Promise<string> => {
        const suffix = randomUUID().slice(0, 8);
        const rows = await getDb()
            .insert(destinations)
            .values({
                slug: `dest-${suffix}`,
                name: `Destination ${suffix}`,
                summary: 'Destination seeded for event location admin tests.',
                description: 'Destination seeded for event location admin tests.',
                destinationType: 'CITY',
                path: `/dest-${suffix}`,
                pathIds: '',
                level: 4,
                location: {
                    country: 'AR',
                    state: 'ER',
                    coordinates: { lat: '-32.48', long: '-58.23' }
                }
            })
            .returning({ id: destinations.id });
        const id = rows[0]?.id;
        if (!id) throw new Error('seedDestination: destination insert failed');
        return id;
    };

    const seedRow = async (): Promise<string> => {
        const suffix = randomUUID().slice(0, 8);
        const destinationId = await seedDestination();
        const rows = await getDb()
            .insert(eventLocations)
            .values({
                slug: `location-${suffix}`,
                destinationId,
                street: 'Main St',
                number: '123',
                floor: '2',
                apartment: 'B',
                placeName: `Venue ${suffix}`,
                coordinates: { lat: '-32.48', long: '-58.23' }
            })
            .returning({ id: eventLocations.id });
        const id = rows[0]?.id;
        if (!id) throw new Error('seed event location: insert failed');
        return id;
    };

    const patch = (id: string, body: Record<string, unknown>) =>
        app.request(`${base}/${id}`, {
            method: 'PATCH',
            headers: buildMockActorHeaders({ actorId, permissions: editor, role: RoleEnum.ADMIN }),
            body: JSON.stringify(body)
        });

    const readRow = async (id: string) => {
        const [row] = await getDb()
            .select({
                street: eventLocations.street,
                number: eventLocations.number,
                floor: eventLocations.floor,
                apartment: eventLocations.apartment,
                placeName: eventLocations.placeName,
                coordinates: eventLocations.coordinates
            })
            .from(eventLocations)
            .where(eq(eventLocations.id, id));
        return row;
    };

    const get = async (id: string) => {
        const res = await app.request(`${base}/${id}`, {
            headers: buildMockActorHeaders({ actorId, permissions: editor, role: RoleEnum.ADMIN })
        });
        expect(res.status).toBe(200);
        const body = await res.json();
        return body.data as Record<string, unknown>;
    };

    it('clears every postal field sent as null and the GET no longer carries the datum', async () => {
        const res = await patch(rowId, {
            street: null,
            number: null,
            floor: null,
            apartment: null,
            placeName: null,
            coordinates: null
        });
        expect(res.status).toBe(200);
        const data = (await res.json()).data as Record<string, unknown>;
        expect(data.street).toBeNull();
        expect(data.number).toBeNull();
        expect(data.floor).toBeNull();
        expect(data.apartment).toBeNull();
        expect(data.placeName).toBeNull();
        expect(data.coordinates).toBeNull();

        const fetched = await get(rowId);
        expect(fetched.street).toBeNull();
        expect(fetched.coordinates).toBeNull();
        const row = await readRow(rowId);
        expect(row?.street).toBeNull();
        expect(row?.placeName).toBeNull();
    });

    it('keeps a field the payload does not carry', async () => {
        const res = await patch(rowId, { placeName: null });
        expect(res.status).toBe(200);
        const row = await readRow(rowId);
        expect(row?.street).toBe('Main St');
        expect(row?.number).toBe('123');
        expect(row?.placeName).toBeNull();
    });
});
