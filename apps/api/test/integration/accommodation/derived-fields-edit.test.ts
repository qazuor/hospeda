/**
 * HOS-55 U3.10: the owner and the staff edit a complex or hotel, and the owner reads it back,
 * through the real routes and database.
 */
import { accommodations, eq, getDb } from '@repo/db';
import { PermissionEnum, PublicationStatusEnum, RoleEnum } from '@repo/schemas';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
    vi.stubEnv('HOSPEDA_ALLOW_MOCK_ACTOR', 'true');
});
/** The real listing facts, with an owner whose plan lets them edit. */
vi.mock('../../../src/utils/listing-access/ports', async (importOriginal) => {
    const actual = await importOriginal<typeof import('../../../src/utils/listing-access/ports')>();
    const { rehydrateEffectiveSet } = await import('@repo/verticals');
    return {
        ...actual,
        getListingAccessPorts: () => ({
            ...actual.getListingAccessPorts(),
            billing: { coverage: async () => ({ covered: true, sources: [{ type: 'BASE' }] }) },
            effectiveSet: async ({ userId, vertical }: { userId: string; vertical: never }) =>
                rehydrateEffectiveSet({
                    version: 1,
                    userId,
                    vertical,
                    hasLiveNonTrialTitle: true,
                    inheritsTouristVip: false,
                    entries: [{ key: 'edit_accommodation_info', value: 1, strategy: 'MAX' }]
                })
        })
    };
});

import { initApp } from '../../../src/app';
import { validateApiEnv } from '../../../src/utils/env';
import { testDb } from '../../e2e/setup/test-database';
import { addArea, addGroup, addPhoto, addUnits } from '../helpers/public-units';
import {
    actorHeaders,
    createListing,
    createOwner,
    createVerticalDestination
} from '../listing-publication/publication-routes.helpers';

const { PUBLISHED } = PublicationStatusEnum;
const DESCRIPTION = 'A new description, long enough to be the one of a real listing.';
/** What the units of the complex give: no bathroom of their own, and a price with cents. */
const DERIVED = {
    price: { price: 50_000.5, currency: 'USD' },
    extraInfo: { capacity: 4, bedrooms: 1, bathrooms: 0, beds: 3 }
};

type Json = Record<string, unknown>;
type Actor = Parameters<typeof actorHeaders>[0];

let app: ReturnType<typeof initApp>;
let ownerId: string;
let adminId: string;
let id: string;

beforeAll(async () => {
    await testDb.setup();
    validateApiEnv();
    app = initApp();
});
beforeEach(async () => {
    await testDb.clean();
    ownerId = (await createOwner()).id;
    adminId = (await createOwner()).id;
    id = await createListing({
        ownerId,
        destinationId: await createVerticalDestination(),
        status: PUBLISHED
    });
});
afterEach(async () => {
    vi.restoreAllMocks();
    await testDb.clean();
});
afterAll(async () => {
    vi.unstubAllEnvs();
    await testDb.teardown();
});

async function send(tier: 'protected' | 'admin', method: string, body: Json) {
    const headers =
        tier === 'protected'
            ? actorHeaders({ id: ownerId })
            : {
                  ...actorHeaders({
                      id: adminId,
                      role: RoleEnum.ADMIN,
                      permissions: [
                          PermissionEnum.ACCESS_PANEL_ADMIN,
                          PermissionEnum.ACCOMMODATION_UPDATE_ANY,
                          PermissionEnum.LISTING_FOREIGN_CONTENT_EDIT
                      ]
                  }),
                  'x-action-reason': 'La dueña pidió por teléfono que le editemos la ficha'
              };
    const response = await app.request(`/api/v1/${tier}/accommodations/${id}`, {
        method,
        headers,
        body: JSON.stringify(body)
    });
    const { data, error } = (await response.json()) as { data?: Json; error?: Json };
    return { status: response.status, data, error };
}

async function get(path = '', actor: Actor = { id: ownerId }) {
    const response = await app.request(`/api/v1/protected/accommodations/${id}${path}`, {
        headers: actorHeaders(actor)
    });
    const { data, error } = (await response.json()) as { data: Json; error?: Json };
    return { status: response.status, data, error };
}

async function row() {
    const [listing] = await getDb().select().from(accommodations).where(eq(accommodations.id, id));
    if (!listing) throw new Error('No listing');
    return listing;
}

const turnInto = (family: 'COMPLEX' | 'HOTEL') =>
    getDb()
        .update(accommodations)
        .set({
            family,
            unitNoun: family === 'HOTEL' ? 'ROOM' : 'CABIN',
            ...DERIVED
        } as Partial<typeof accommodations.$inferInsert>)
        .where(eq(accommodations.id, id));

/** The same values in the shape of each route. */
const FLAT = { maxGuests: 4, bedrooms: 1, bathrooms: 0, basePrice: 50_000.5, currency: 'USD' };
const ROUTES = [
    ['protected', 'PATCH', FLAT, { basePrice: 50_001 }],
    ['protected', 'PUT', FLAT, { basePrice: 50_001 }],
    ['admin', 'PATCH', DERIVED, { price: { price: 50_001, currency: 'USD' } }],
    ['admin', 'PUT', DERIVED, { price: { price: 50_001, currency: 'USD' } }]
] as const;

describe('editing a complex or hotel', () => {
    it.each(
        ROUTES
    )('AC-20.2: %s %s with its own values saves the rest', async (tier, method, same) => {
        await turnInto('COMPLEX');

        const { status } = await send(tier, method, { ...same, description: DESCRIPTION });

        expect(status).toBe(200);
        expect(await row()).toMatchObject({ description: DESCRIPTION, ...DERIVED });
    });

    it.each(
        ROUTES
    )('AC-20.1: %s %s with another price is a 422 and saves nothing', async (tier, method, _same, other) => {
        await turnInto('HOTEL');
        const before = await row();

        const { status, error } = await send(tier, method, {
            ...other,
            description: DESCRIPTION
        });

        expect(status).toBe(422);
        expect(error).toMatchObject({
            code: 'DERIVED_FROM_UNITS',
            reason: 'DERIVED_FROM_UNITS',
            details: {
                fields: ['price'],
                editPath: `/mi-cuenta/propiedades/${id}/editar/unidades`
            }
        });
        expect(await row()).toEqual(before);
    });

    it.each([
        ['PATCH', 'maxGuests', 9, 'capacity'],
        ['PUT', 'maxGuests', 9, 'capacity'],
        ['PATCH', 'bedrooms', 5, 'bedrooms'],
        ['PUT', 'bedrooms', 5, 'bedrooms'],
        ['PATCH', 'bathrooms', 3, 'bathrooms'],
        ['PUT', 'bathrooms', 3, 'bathrooms']
    ] as const)('AC-20.1: the owner %s of another %s is a 422', async (method, key, value, field) => {
        await turnInto('COMPLEX');
        const before = await row();

        const { status, error } = await send('protected', method, { ...FLAT, [key]: value });

        expect(status).toBe(422);
        expect(error?.details).toMatchObject({ fields: [`extraInfo.${field}`] });
        expect(await row()).toEqual(before);
    });

    it('AC-20.1: the staff cannot change the beds either', async () => {
        await turnInto('COMPLEX');

        const { status, error } = await send('admin', 'PATCH', { extraInfo: { beds: 9 } });

        expect(status).toBe(422);
        expect(error?.details).toMatchObject({ fields: ['extraInfo.beds'] });
    });

    it('a price without currency does not fail in a complex that charges in dollars', async () => {
        await turnInto('COMPLEX');

        const { status } = await send('protected', 'PATCH', { basePrice: 50_000.5 });

        expect(status).toBe(200);
        expect((await row()).price).toEqual(DERIVED.price);
    });

    it('changes only the shortest stay', async () => {
        await turnInto('COMPLEX');

        const { status } = await send('protected', 'PATCH', { policies: { minNights: 3 } });

        expect(status).toBe(200);
        expect((await row()).policies).toMatchObject({ minNights: 3, paymentMethods: ['cash'] });
    });
});

describe('editing a common listing', () => {
    it('saves its price and capacity as always', async () => {
        const { status } = await send('protected', 'PATCH', {
            basePrice: 60_000,
            maxGuests: 7,
            bathrooms: 2
        });

        expect(status).toBe(200);
        expect(await row()).toMatchObject({
            price: { price: 60_000, currency: 'ARS' },
            extraInfo: { capacity: 7, bedrooms: 2, bathrooms: 2 }
        });
    });

    it.each([
        'PATCH',
        'PUT'
    ])('%s with no bathroom or with cents is still a 400', async (method) => {
        const before = await row();

        const { status, error } = await send('protected', method, {
            description: DESCRIPTION,
            bathrooms: 0,
            basePrice: 10.5
        });

        expect(status).toBe(400);
        expect(error?.code).toBe('VALIDATION_ERROR');
        expect((error?.details as { field: string }[]).map(({ field }) => field).sort()).toEqual([
            'basePrice',
            'bathrooms'
        ]);
        expect(await row()).toEqual(before);
    });

    it('the staff keep saving both, as before', async () => {
        const { status } = await send('admin', 'PATCH', {
            price: { price: 10.5, currency: 'ARS' },
            extraInfo: { bathrooms: 0 }
        });

        expect(status).toBe(200);
        expect(await row()).toMatchObject({
            price: { price: 10.5 },
            extraInfo: { capacity: 4, bathrooms: 0 }
        });
    });
});

describe('the own detail', () => {
    /** The statements the read sends that name the tables of the units. */
    async function unitStatements() {
        const spy = vi.spyOn(Client.prototype, 'query');
        const answer = await get();
        const sent = spy.mock.calls.map(([query]) => {
            const text = (query as { text?: string } | string | undefined) ?? '';
            return typeof text === 'string' ? text : (text.text ?? '');
        });
        spy.mockRestore();
        expect(sent.length).toBeGreaterThan(0);
        return {
            answer,
            statements: sent.filter((text) =>
                /accommodation_unit|accommodation_common_area/.test(text)
            )
        };
    }

    it('brings the groups, drafts and stored units included, and the areas', async () => {
        await turnInto('COMPLEX');
        const groupId = await addGroup(id, {
            name: 'Cabaña del río',
            capacity: 4,
            bedrooms: 1,
            bathrooms: 0
        });
        const [published] = await addUnits(id, groupId, 1, { name: 'Uno', sortOrder: 0 });
        const [draft] = await addUnits(id, groupId, 1, {
            name: 'Dos',
            sortOrder: 1,
            status: 'DRAFT'
        });
        const [stored] = await addUnits(id, groupId, 1, {
            name: 'Tres',
            sortOrder: 2,
            status: 'STORED',
            storedAt: new Date()
        });
        const areaId = await addArea(id);
        await addPhoto(id, 'pool', { commonAreaId: areaId });

        const { answer, statements } = await unitStatements();

        expect(answer.status).toBe(200);
        expect(statements.length).toBeGreaterThan(0);
        expect(answer.data).toMatchObject({
            family: 'COMPLEX',
            unitNoun: 'CABIN',
            unitGroups: [
                {
                    id: groupId,
                    name: 'Cabaña del río',
                    price: 50_000.5,
                    bathrooms: 0,
                    amenityIds: [],
                    units: [
                        { id: published, name: 'Uno', status: 'PUBLISHED' },
                        { id: draft, name: 'Dos', status: 'DRAFT' },
                        { id: stored, name: 'Tres', status: 'STORED' }
                    ]
                }
            ],
            commonAreas: [{ id: areaId, kind: 'POOL', name: 'Pileta' }]
        });
        const [area] = answer.data.commonAreas as { mediaIds: string[] }[];
        expect(area?.mediaIds).toHaveLength(1);
    });

    it('answers the same groups and areas as their own routes', async () => {
        await turnInto('HOTEL');
        await addUnits(id, await addGroup(id), 2);
        await addArea(id);

        const { data } = await get();

        // Only the list tells the cover and what each group still needs.
        const { groups } = (await get('/units')).data as {
            groups: readonly ({ coverUrl: unknown; missing: unknown } & Record<string, unknown>)[];
        };
        expect(data.unitGroups).toEqual(
            groups.map(({ coverUrl: _coverUrl, missing: _missing, ...group }) => group)
        );
        expect(data.commonAreas).toEqual((await get('/common-areas')).data.commonAreas);
    });

    it('is a 404 for another owner, who never makes it read the units', async () => {
        await turnInto('COMPLEX');
        await addUnits(id, await addGroup(id), 1);
        const stranger = (await createOwner()).id;
        const spy = vi.spyOn(Client.prototype, 'query');

        const { status, error } = await get('', { id: stranger });

        expect(status).toBe(404);
        expect(error?.code).toBe('NOT_FOUND');
        const sent = JSON.stringify(spy.mock.calls.map(([query]) => query as unknown as string));
        expect(sent).toContain('accommodations');
        expect(sent).not.toMatch(/accommodation_unit|accommodation_common_area/);
    });

    it('of a common listing makes no new query', async () => {
        const { answer, statements } = await unitStatements();

        expect(statements).toEqual([]);
        expect(answer.data).toMatchObject({
            family: 'SINGLE',
            unitNoun: null,
            unitGroups: [],
            commonAreas: [],
            extraInfo: { capacity: 4, bedrooms: 2, bathrooms: 1 }
        });
    });
});

describe('the sections of the editor', () => {
    const states = async () => {
        const { data } = await get('/sections');
        return Object.entries(data.sections as Record<string, { state: string }>).map(
            ([section, { state }]) => [section, state]
        );
    };

    it('a complex has its units and areas, and a common listing the sections of always', async () => {
        const common = await states();
        await turnInto('COMPLEX');
        const complex = await states();

        expect(common.slice(-2)).toEqual([
            ['units', 'absent'],
            ['commonAreas', 'absent']
        ]);
        expect(complex.slice(-2)).toEqual([
            ['units', 'available'],
            ['commonAreas', 'available']
        ]);
        expect(complex.slice(0, -2)).toEqual(common.slice(0, -2));
        expect(common).toHaveLength(13);
    });
});
