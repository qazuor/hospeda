/**
 * HOS-55 U13.7 — what stops a conversion, against PostgreSQL: the sending and the application are
 * refused with its error and nothing changes. Each test is rolled back.
 */
import {
    accommodationMedia,
    accommodations,
    addonInstances,
    addonProducts,
    addons,
    addonVersions,
    type DrizzleClient,
    eq
} from '@repo/db';
import { type ConversionPlan, PriceCurrencyEnum, ServiceErrorCode } from '@repo/schemas';
import { afterAll, describe, expect, it } from 'vitest';
import { AccommodationConversionService } from '../../../src/services/accommodation-conversion';
import { assertStoredPlanCanAdvance } from '../../../src/services/accommodation-conversion/conversion-planning';
import {
    flagsOn,
    mergeInput,
    ownerActor,
    planFor,
    readConversion,
    seedListings,
    seedStaff,
    staffActor
} from './accommodation-conversion.helpers';
import { closeServiceTestPool, withServiceTestTransaction } from './helpers';

const service = new AccommodationConversionService({
    flags: flagsOn,
    readUnitLimit: async () => 10,
    readPhotoCaps: async () => ({ gallery: 15, unitGroup: 5 })
});

/** Two published listings with photos, in a conversion an admin is preparing. */
async function arrange(tx: DrizzleClient) {
    const { ownerId, destinationId, listingIds } = await seedListings(tx, 2);
    const [targetId, sourceId] = listingIds as [string, string];
    for (const [accommodationId, count] of [
        [targetId, 2],
        [sourceId, 1]
    ] as const) {
        for (let sortOrder = 0; sortOrder < count; sortOrder++) {
            await tx.insert(accommodationMedia).values({
                accommodationId,
                url: `https://example.com/${crypto.randomUUID()}.jpg`,
                moderationState: 'APPROVED',
                isFeatured: sortOrder === 0,
                sortOrder
            });
        }
    }
    const adminId = await seedStaff(tx);
    const { conversion } = await service.requestConversion(
        { actor: staffActor(adminId), input: mergeInput(targetId, [sourceId]) },
        tx
    );
    const actor = staffActor(adminId);
    const conversionId = conversion.id;
    const plan = await planFor(tx, conversionId);
    return {
        ownerId,
        destinationId,
        targetId,
        sourceId,
        conversionId,
        plan,
        save: (next: ConversionPlan = plan) =>
            service.savePlan({ actor, conversionId, input: { plan: next } }, tx),
        send: () => service.send({ actor, conversionId }, tx),
        /** What the application has to call before it writes. */
        apply: async () =>
            assertStoredPlanCanAdvance({
                conversion: await readConversion(tx, conversionId),
                tx
            }),
        preview: () => service.preview({ actor, conversionId }, tx)
    };
}

const listingRows = (tx: DrizzleClient, ownerId: string) =>
    tx
        .select()
        .from(accommodations)
        .where(eq(accommodations.ownerId, ownerId))
        .orderBy(accommodations.id);

const setAddress = (tx: DrizzleClient, id: string, address: Record<string, string>) =>
    tx
        .update(accommodations)
        .set({
            location: {
                state: 'Entre Rios',
                country: 'Argentina',
                coordinates: { lat: '-32.48', long: '-58.23' },
                ...address
            } as never
        })
        .where(eq(accommodations.id, id));

/** Sending and applying answer the error, and neither the conversion nor a listing changes. */
async function expectBlocked(
    tx: DrizzleClient,
    world: Awaited<ReturnType<typeof arrange>>,
    expected: Record<string, unknown>
) {
    const before = {
        conversion: await readConversion(tx, world.conversionId),
        listings: await listingRows(tx, world.ownerId)
    };
    await expect(world.send()).rejects.toMatchObject(expected);
    await expect(world.apply()).rejects.toMatchObject(expected);
    expect(await readConversion(tx, world.conversionId)).toEqual(before.conversion);
    expect(await listingRows(tx, world.ownerId)).toEqual(before.listings);
}

/** An add-on of a listing, in a status and with the scope asked for. */
async function addAddon(
    tx: DrizzleClient,
    {
        ownerId,
        targetId,
        status
    }: {
        ownerId: string;
        targetId: string;
        status: 'ACTIVE' | 'PENDING_AUTHORIZATION' | 'EXPIRED';
    }
) {
    const [addon] = await tx
        .insert(addons)
        .values({ slug: `boost-${crypto.randomUUID().slice(0, 8)}`, name: 'Boost' })
        .returning();
    const [version] = await tx
        .insert(addonVersions)
        .values({
            addonId: addon!.id,
            validity: 'FIXED_DAYS',
            validityDays: 30,
            scopeType: 'LISTING'
        })
        .returning();
    const [product] = await tx
        .insert(addonProducts)
        .values({
            versionId: version!.id,
            addonId: addon!.id,
            price: 100,
            currency: 'ARS',
            chargeKind: 'UNA_VEZ',
            compatibleVerticals: ['accommodation']
        })
        .returning();
    await tx.insert(addonInstances).values({
        productId: product!.id,
        addonVersionId: version!.id,
        ownerId,
        targetId,
        status
    });
}

afterAll(async () => {
    await closeServiceTestPool();
});

describe('impediments of a conversion', () => {
    it('blocks two addresses (AC-18.16)', () =>
        withServiceTestTransaction(async (tx) => {
            const world = await arrange(tx);
            await setAddress(tx, world.sourceId, { street: 'Urquiza', number: '1' });
            await world.save();

            await expectBlocked(tx, world, {
                code: ServiceErrorCode.CONVERSION_ADDRESS_MISMATCH,
                details: { listingIds: [world.sourceId] }
            });
            expect((await world.preview()).preview.impediments).toEqual([
                expect.objectContaining({ code: 'CONVERSION_ADDRESS_MISMATCH' })
            ]);
        }));

    it('lets a verified address unlock without writing on the listing (AC-18.17)', () =>
        withServiceTestTransaction(async (tx) => {
            const world = await arrange(tx);
            await setAddress(tx, world.sourceId, { street: 'San Martin', number: 's/n' });
            await world.save();
            await expectBlocked(tx, world, {
                code: ServiceErrorCode.CONVERSION_ADDRESS_MISMATCH
            });
            const before = await listingRows(tx, world.ownerId);
            const correction = {
                listingId: world.sourceId,
                street: 'San Martin',
                number: '100',
                destinationId: world.destinationId,
                reason: 'Seen on site'
            };

            await world.save({ ...world.plan, verifiedAddresses: [correction] });
            await expect(world.send()).resolves.toMatchObject({ status: 'SENT' });
            await expect(world.apply()).resolves.toBeDefined();

            const owner = await service.preview(
                { actor: ownerActor(world.ownerId), conversionId: world.conversionId },
                tx
            );
            expect(owner.preview.notices).toContainEqual({
                code: 'ADDRESS_CORRECTED',
                ...correction
            });
            expect(await listingRows(tx, world.ownerId)).toEqual(before);
        }));

    it('needs a corrected price for two currencies (AC-18.18)', () =>
        withServiceTestTransaction(async (tx) => {
            const world = await arrange(tx);
            await tx
                .update(accommodations)
                .set({ price: { price: 50, currency: PriceCurrencyEnum.USD } })
                .where(eq(accommodations.id, world.sourceId));
            await world.save(await planFor(tx, world.conversionId));
            await expectBlocked(tx, world, {
                code: ServiceErrorCode.CONVERSION_CURRENCY_MISMATCH
            });

            await world.save({
                ...(await planFor(tx, world.conversionId)),
                priceCorrections: [
                    {
                        listingId: world.sourceId,
                        priceMinor: 5_000_000,
                        currency: PriceCurrencyEnum.ARS,
                        reason: 'Asked the owner'
                    }
                ]
            });
            await expect(world.send()).resolves.toMatchObject({ status: 'SENT' });
        }));

    it.each([
        'ACTIVE',
        'PENDING_AUTHORIZATION'
    ] as const)('blocks a %s add-on bought after the plan was saved (AC-18.13)', (status) =>
        withServiceTestTransaction(async (tx) => {
            const world = await arrange(tx);
            await world.save();
            await addAddon(tx, { ...world, targetId: world.sourceId, status });

            await expectBlocked(tx, world, {
                code: ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                details: { reason: 'PAID_ADDON', listingIds: [world.sourceId] }
            });
            const { preview } = await world.preview();
            expect(preview.impediments.map(({ code }) => code)).toEqual(['PAID_ADDON']);
        }));

    it.each([
        ['DELETED', { deletedAt: new Date() }],
        ['MODERATED', { publicationStatus: 'MODERATED' }],
        ['ARCHIVED', { publicationStatus: 'ARCHIVED' }]
    ] as const)('blocks a listing %s after the plan was saved', (reason, state) =>
        withServiceTestTransaction(async (tx) => {
            const world = await arrange(tx);
            await world.save();
            await tx
                .update(accommodations)
                .set(state as never)
                .where(eq(accommodations.id, world.sourceId));

            await expectBlocked(tx, world, {
                code: ServiceErrorCode.CONVERSION_SOURCES_INVALID,
                details: { reason, listingIds: [world.sourceId] }
            });
            const { preview } = await world.preview();
            expect(preview.impediments.map(({ code }) => code)).toContain(reason);
        }));

    it('does not block with an expired add-on, one of the target', () =>
        withServiceTestTransaction(async (tx) => {
            const world = await arrange(tx);
            await world.save();
            const { ownerId, sourceId, targetId } = world;
            await addAddon(tx, { ownerId, targetId: sourceId, status: 'EXPIRED' });
            await addAddon(tx, { ownerId, targetId, status: 'ACTIVE' });

            await expect(world.send()).resolves.toMatchObject({ status: 'SENT' });
        }));
});
