/**
 * HOS-55 U3.8 (HOS-4470): the three doors that create an accommodation, through the real service,
 * flag and database. With the function off nobody creates a complex or hotel and the creations of
 * today go on the same, hotel classes included.
 */
import { accommodations, accommodationUnits, eq, featureFlags, getDb } from '@repo/db';
import { ACCOMMODATION_FAMILIES_FLAG_KEY, PermissionEnum } from '@repo/schemas';
import { clearFeatureFlagCache } from '@repo/service-core';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { initApp } from '../../../src/app';
import { clearCache } from '../../../src/middlewares/cache';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { buildMockActorHeaders, createMockActorUser } from '../helpers/mock-actor';
import {
    type SeededOwnedAccommodation,
    seedOwnedAccommodation
} from '../helpers/seed-owned-accommodation';

// The mock-actor headers are only honoured when CI is unset.
vi.stubEnv('CI', undefined);
vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');

const DRAFT = { name: 'Cabañas del río', summary: 'Seis cabañas frente al río', type: 'CABIN' };
const FULL = {
    ...DRAFT,
    description: 'Seis cabañas con parrilla, pileta y bajada propia al río.',
    address: 'Costanera 123',
    latitude: -32.48,
    longitude: -58.23
};
const SINGLE_FIELDS = { maxGuests: 4, bedrooms: 2, bathrooms: 1, basePrice: 120 };
const COMPLEX = { family: 'COMPLEX', unitNoun: 'CABIN', plannedUnitCount: 6 };
const DOORS = [
    ['/host-onboarding/start', DRAFT, {}],
    ['/accommodations/draft', DRAFT, {}],
    ['/accommodations', FULL, SINGLE_FIELDS]
] as const;

let app: ReturnType<typeof initApp>;
let host: SeededOwnedAccommodation;

/** Leaves the flag row off for everybody but the given accounts. */
async function turnOnFor(userIds: readonly string[]): Promise<void> {
    await getDb().delete(featureFlags).where(eq(featureFlags.key, ACCOMMODATION_FAMILIES_FLAG_KEY));
    await getDb()
        .insert(featureFlags)
        .values({
            key: ACCOMMODATION_FAMILIES_FLAG_KEY,
            description: 'Complexes and hotels',
            forceOnUserIds: [...userIds]
        });
    clearFeatureFlagCache();
}

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
beforeEach(async () => {
    await testDb.clean();
    clearCache();
    host = await seedOwnedAccommodation();
    await turnOnFor([]);
});
afterAll(async () => {
    clearFeatureFlagCache();
    await testDb.teardown();
    vi.unstubAllEnvs();
});

async function post(path: string, body: Record<string, unknown>) {
    const res = await app.request(`/api/v1/protected${path}`, {
        method: 'POST',
        headers: buildMockActorHeaders({
            actorId: host.ownerId,
            permissions: [PermissionEnum.ACCOMMODATION_CREATE]
        }),
        body: JSON.stringify({
            destinationId: host.destinationId,
            ownerId: host.ownerId,
            ...body
        })
    });
    const json = (await res.json()) as {
        data?: { id?: string; accommodationId?: string };
        error?: { code: string; details?: unknown };
    };
    return {
        status: res.status,
        error: json.error,
        id: json.data?.accommodationId ?? json.data?.id
    };
}

const readRow = async (id: string | undefined) =>
    (
        await getDb()
            .select()
            .from(accommodations)
            .where(eq(accommodations.id, id as string))
    )[0];

describe.each(DOORS)('POST /protected%s', (path, base, singleFields) => {
    it('AC-22.1: answers FAMILY_NOT_AVAILABLE with the function off or on for another account', async () => {
        const off = await post(path, { ...base, ...COMPLEX });
        await turnOnFor([(await createMockActorUser({ label: 'family-other' })).id]);
        const forAnother = await post(path, { ...base, ...COMPLEX });

        for (const { status, error } of [off, forAnother]) {
            expect(status).toBe(422);
            expect(error?.code).toBe('FAMILY_NOT_AVAILABLE');
        }
    });

    it('AC-22.2: creates the draft, without units, for the account that has the function', async () => {
        await turnOnFor([host.ownerId]);

        const { status, id } = await post(path, { ...base, ...COMPLEX });

        expect(status).toBe(201);
        const row = await readRow(id);
        expect(row).toMatchObject({ ...COMPLEX, publicationStatus: 'DRAFT', price: null });
        for (const key of ['capacity', 'bedrooms', 'bathrooms']) {
            expect(row?.extraInfo ?? {}).not.toHaveProperty(key);
        }
        expect(
            await getDb()
                .select()
                .from(accommodationUnits)
                .where(eq(accommodationUnits.accommodationId, id as string))
        ).toEqual([]);
    });

    it('answers 422 with the allowed classes when the class does not fit', async () => {
        await turnOnFor([host.ownerId]);

        const { status, error } = await post(path, { ...base, ...COMPLEX, type: 'CAMPING' });

        expect(status).toBe(422);
        expect(error).toMatchObject({
            code: 'TYPE_NOT_ALLOWED_FOR_FAMILY',
            details: { allowed: ['CABIN', 'APARTMENT', 'HOUSE'] }
        });
    });

    it('regression: a common listing without family is created, hotel class included', async () => {
        for (const type of ['CABIN', 'HOTEL']) {
            const { status, id } = await post(path, { ...base, ...singleFields, type });

            expect(status).toBe(201);
            expect(await readRow(id)).toMatchObject({
                type,
                family: 'SINGLE',
                unitNoun: null,
                plannedUnitCount: null
            });
        }
    });

    it('AC-1.4: with the function on, a common listing cannot be a hotel and the rest goes on', async () => {
        await turnOnFor([host.ownerId]);

        const hotel = await post(path, { ...base, ...singleFields, type: 'HOTEL' });
        const cabin = await post(path, { ...base, ...singleFields });

        expect([hotel.status, hotel.error?.code]).toEqual([422, 'TYPE_NOT_ALLOWED_FOR_FAMILY']);
        expect(cabin.status).toBe(201);
    });
});
