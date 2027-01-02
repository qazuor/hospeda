/**
 * HOS-55 U11.1: what the AI chat knows of a complex, over the real chain: the listing service, the
 * public unit projection and the database.
 */
import {
    accommodationOccupancy,
    accommodations,
    accommodationUnitGroups,
    eq,
    getDb
} from '@repo/db';
import { PublicationStatusEnum, RoleEnum } from '@repo/schemas';
import type { Actor } from '@repo/service-core';
import { Client } from 'pg';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { assembleAccommodationContext } from '../../../src/services/accommodation-ai-context.js';
import { apiLogger } from '../../../src/utils/logger.js';
import { testDb } from '../../e2e/setup/test-database';
import {
    addArea,
    addGroup,
    addGroupAmenity,
    addUnits,
    seedComplex,
    UNIT_NAME_MARK
} from '../helpers/public-units';
import {
    type SeededPublicAccommodation,
    seedPublicAccommodation
} from '../helpers/seed-public-accommodation';

const TOURIST: Actor = { id: crypto.randomUUID(), roles: [RoleEnum.USER], permissions: [] };
const NOTE = 'NOTA-INTERNA Juana Pérez paga en mano';
const EVENT_TITLE = 'RESERVA-IMPORTADA Juana Pérez';
/** What the listing row keeps as its "from" price and largest capacity. */
const DERIVED = {
    price: { price: 33333, currency: 'ARS' },
    extraInfo: { capacity: 77, minNights: 1, bedrooms: 66, bathrooms: 55 }
} as Partial<typeof accommodations.$inferInsert>;

let common: SeededPublicAccommodation;

beforeAll(async () => {
    await testDb.setup();
});
beforeEach(async () => {
    await testDb.clean();
    common = await seedPublicAccommodation({ name: 'Common listing' });
    await getDb().update(accommodations).set(DERIVED).where(eq(accommodations.id, common.id));
});
afterEach(async () => {
    vi.restoreAllMocks();
    await testDb.clean();
});
afterAll(async () => {
    await testDb.teardown();
});

async function contextOf(accommodationId: string, actor = TOURIST): Promise<string> {
    const { systemMessage } = await assembleAccommodationContext({
        actor,
        accommodationId,
        resolvedPrompt: 'PROMPT',
        locale: 'es'
    });
    return systemMessage;
}

/** How many statements one context sends for the units and for photos. */
async function countStatements(accommodationId: string) {
    const spy = vi.spyOn(Client.prototype, 'query');
    await contextOf(accommodationId);
    const statements = spy.mock.calls.map(([query]) => {
        const text = (query as { text?: string } | string | undefined) ?? '';
        return typeof text === 'string' ? text : (text.text ?? '');
    });
    spy.mockRestore();
    const count = (from: RegExp) => statements.filter((text) => from.test(text)).length;
    return {
        units: count(/from\s+"accommodation_(unit_group|common_area)"/i),
        photos: count(/from\s+"accommodation_media"/i)
    };
}

async function seedListing(status = PublicationStatusEnum.PUBLISHED) {
    const listing = await seedComplex(common, status);
    await getDb().update(accommodations).set(DERIVED).where(eq(accommodations.id, listing.id));
    return listing;
}

describe('AI chat context of a complex (HOS-55)', () => {
    it('AC-12.1: has the price, count and capacity of each group and the common areas', async () => {
        const { id } = await seedListing();
        const small = await addGroup(id, { name: 'Chica', priceMinor: 5_000_000, capacity: 4 });
        const large = await addGroup(id, { name: 'Grande', priceMinor: 9_000_000, capacity: 6 });
        await addUnits(id, small, 3);
        await addUnits(id, large, 2);
        await addGroupAmenity(small);
        await addArea(id, { name: 'Pileta cubierta', schedule: 'de 9 a 21', isPaidExtra: true });

        const context = await contextOf(id);

        expect(context).toMatch(/Chica.*\n.*3 cabañas.*Hasta 4 personas.*50\.000 ARS por noche/);
        expect(context).toMatch(/Grande.*\n.*2 cabañas.*Hasta 6 personas.*90\.000 ARS por noche/);
        expect(context).toContain('Comodidades propias:');
        expect(context).toMatch(/Pileta cubierta.*Con costo.*de 9 a 21/);
        expect(context).not.toMatch(/Precio base|### Capacidad|33\.333|\b(77|66|55)\b/);
    });

    it('AC-12.4: does not know stored, draft or out-of-service units', async () => {
        const { id } = await seedListing();
        const mixed = await addGroup(id, { name: 'Mixta' });
        await addUnits(id, mixed, 2);
        await addUnits(id, mixed, 5, { status: 'DRAFT' });
        await addUnits(id, mixed, 7, { status: 'STORED', storedAt: new Date() });
        await addUnits(id, mixed, 9, { outOfService: true });
        for (const [name, values] of [
            ['SoloBorrador', { status: 'DRAFT' }],
            ['SoloGuardada', { status: 'STORED', storedAt: new Date() }],
            ['SoloEnArreglo', { outOfService: true }]
        ] as const) {
            await addUnits(id, await addGroup(id, { name }), 1, values);
        }

        const context = await contextOf(id);

        expect(context).toContain('Cantidad: 2 cabañas');
        expect(context).not.toMatch(/Solo(Borrador|Guardada|EnArreglo)/);
    });

    it('AC-12.4: not even to the owner of a listing in draft', async () => {
        const { id, ownerId } = await seedListing(PublicationStatusEnum.DRAFT);
        const group = await addGroup(id, {
            name: 'EnBorrador',
            capacity: 4,
            bedrooms: 1,
            bathrooms: 1
        });
        await addUnits(id, group, 1, { status: 'DRAFT' });

        const context = await contextOf(id, { ...TOURIST, id: ownerId });

        expect(context).toContain('no tiene unidades publicadas');
        expect(context).not.toMatch(/EnBorrador|33\.333/);
    });

    it('AC-12.5: has no unit name, calendar note, imported title or guest, nor do the logs', async () => {
        const { id, ownerId } = await seedListing();
        const [unitId] = await addUnits(id, await addGroup(id), 1);
        await getDb()
            .insert(accommodationOccupancy)
            .values([
                {
                    accommodationId: id,
                    unitId,
                    date: '2030-01-10',
                    source: 'MANUAL',
                    note: NOTE,
                    createdById: ownerId
                },
                {
                    accommodationId: id,
                    unitId,
                    date: '2030-01-11',
                    source: 'AIRBNB',
                    externalEventId: 'ev-1',
                    eventTitle: EVENT_TITLE,
                    createdById: ownerId
                }
            ]);
        const logs = (['warn', 'info', 'error', 'debug'] as const).map((level) =>
            vi.spyOn(apiLogger, level)
        );

        const context = await contextOf(id);

        const said = `${context}${JSON.stringify(logs.map(({ mock }) => mock.calls))}`;
        expect(context).toContain('Cantidad: 1 cabaña');
        for (const secret of [UNIT_NAME_MARK, 'NOTA-INTERNA', 'RESERVA-IMPORTADA', 'Juana']) {
            expect(said).not.toContain(secret);
        }
    });

    it('asks the same two queries for one group and for five, and none for a common listing', async () => {
        const { id } = await seedListing();
        await addUnits(id, await addGroup(id), 1);
        const one = await countStatements(id);
        for (let index = 0; index < 4; index++) await addUnits(id, await addGroup(id), 1);
        // Units a listing kept after it went back to the common family.
        await getDb().insert(accommodationUnitGroups).values({
            accommodationId: common.id,
            name: 'Resto'
        });

        // The listing service reads the general gallery of any listing; the units add no photos.
        expect(one).toEqual({ units: 2, photos: 1 });
        expect(await countStatements(id)).toEqual(one);
        expect(await countStatements(common.id)).toEqual({ units: 0, photos: 1 });
        const context = await contextOf(common.id);
        expect(context).toContain('**Precio base**');
        expect(context).not.toContain('Resto');
    });
});
