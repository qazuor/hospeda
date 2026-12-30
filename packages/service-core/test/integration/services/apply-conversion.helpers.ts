/** Fixtures of the application of a conversion (HOS-55 U13.8). Their rows are committed. */
import {
    accommodationConversions,
    accommodationMedia,
    accommodations,
    accommodationUnits,
    type DrizzleClient,
    destinations,
    eq,
    inArray,
    listingPublicationModel,
    users
} from '@repo/db';
import { type ConversionPlan, PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { type PublicationTransaction, trialMachineLockKey } from '@repo/verticals';
import { expect } from 'vitest';
import {
    APPLY_CONVERSION_STEPS,
    type ApplyConversionPorts,
    applyConversion,
    type ConversionPhotoCaps
} from '../../../src/services/accommodation-conversion';
import {
    mergeInput,
    newService,
    ownerActor,
    planFor,
    readConversion,
    seedDestination,
    seedListing,
    seedStaff,
    seedUser,
    staffActor,
    storedHash
} from './accommodation-conversion.helpers';
import { getServiceTestDb } from './helpers';

const { DRAFT } = PublicationStatusEnum;
export const NOW = new Date('2026-12-01T12:00:00.000Z');
export const service = newService();

const created = { owners: [] as string[], destinations: [] as string[], users: [] as string[] };

/** Deletes what the test committed: the application takes its own connection. */
export async function cleanConversions() {
    const db = getServiceTestDb();
    const { owners, destinations: places, users: people } = created;
    if (owners.length > 0) {
        await db
            .delete(accommodationConversions)
            .where(inArray(accommodationConversions.ownerId, owners));
        const own = db
            .select({ id: accommodations.id })
            .from(accommodations)
            .where(inArray(accommodations.ownerId, owners));
        await db.delete(accommodationMedia).where(inArray(accommodationMedia.accommodationId, own));
        await db.delete(accommodations).where(inArray(accommodations.ownerId, owners));
        await db.delete(destinations).where(inArray(destinations.id, places));
        await db.delete(users).where(inArray(users.id, people));
    }
    created.owners = [];
    created.destinations = [];
    created.users = [];
}

/** The lock the API takes, and a publication that only knows the cap: anything else fails. */
export function portsWith(
    cap: number,
    photoCaps: ConversionPhotoCaps = { gallery: 15, unitGroup: 5 }
): ApplyConversionPorts {
    const publication = new Proxy({} as PublicationTransaction, {
        get: (_target, method) => {
            if (method === 'readUnitLimit') return async () => cap;
            throw new Error(`Unexpected publication call: ${String(method)}`);
        }
    });
    return {
        clock: { now: () => NOW },
        readPhotoCaps: async () => photoCaps,
        runLocked: ({ ownerId }, work) =>
            getServiceTestDb().transaction(async (raw) => {
                const tx = raw as DrizzleClient;
                const lock = { userId: ownerId, vertical: VerticalEnum.ACCOMMODATION } as const;
                await listingPublicationModel.lock({ tx, key: trialMachineLockKey(lock).key });
                return work({ tx, publication });
            })
    };
}

export async function addPhotos(accommodationId: string, count: number, cover = true) {
    await getServiceTestDb()
        .insert(accommodationMedia)
        .values(
            Array.from({ length: count }, (_, sortOrder) => ({
                accommodationId,
                url: `https://example.com/${crypto.randomUUID()}.jpg`,
                moderationState: 'APPROVED' as const,
                isFeatured: cover && sortOrder === 0,
                sortOrder
            }))
        );
}

/** The steps of a merge. Without this filter it is refused until the last of them exists. */
export const MERGE_STEPS = APPLY_CONVERSION_STEPS.filter(({ name }) => name !== 'merge-support');

/** A conversion of listings of one owner, prepared and accepted. */
export async function arrange({
    status = DRAFT,
    kind = 'CONVERT',
    ownerId,
    origins = 1,
    prepare,
    choose = (plan) => plan
}: {
    readonly status?: PublicationStatusEnum;
    readonly kind?: 'CONVERT' | 'MERGE';
    /** An owner that exists already, who is not deleted. */
    readonly ownerId?: string;
    /** How many origins a merge has. */
    readonly origins?: number;
    /** Adds rows to the listings, the target first, before the plan is made. */
    readonly prepare?: (ids: readonly string[]) => Promise<void>;
    /** Changes the plan before it is saved. */
    readonly choose?: (plan: ConversionPlan) => ConversionPlan;
} = {}) {
    const db = getServiceTestDb();
    const owner = ownerId ?? crypto.randomUUID();
    const destinationId = crypto.randomUUID();
    if (!ownerId) {
        await seedUser(db, owner, 'Owner');
        created.users.push(owner);
    }
    created.owners.push(owner);
    await seedDestination(db, destinationId);
    created.destinations.push(destinationId);
    const place = { ownerId: owner, destinationId, publicationStatus: status };
    const targetId = await seedListing(db, place);
    await addPhotos(targetId, 2);
    const sourceIds: string[] = [];
    for (let index = 0; kind === 'MERGE' && index < origins; index++) {
        const sourceId = await seedListing(db, place);
        await addPhotos(sourceId, 1);
        sourceIds.push(sourceId);
    }
    await prepare?.([targetId, ...sourceIds]);
    const adminId = await seedStaff(db);
    created.users.push(adminId);
    const admin = staffActor(adminId);
    const { conversion } = await service.requestConversion({
        actor: admin,
        input: { ...mergeInput(targetId, sourceIds), kind }
    });
    const conversionId = conversion.id;
    await service.savePlan({
        actor: admin,
        conversionId,
        input: { plan: choose(await planFor(db, conversionId)) }
    });
    await service.send({ actor: admin, conversionId });
    await service.accept({
        actor: ownerActor(owner),
        conversionId,
        planHash: await storedHash(db, conversionId)
    });
    return {
        ownerId: owner,
        admin,
        conversionId,
        targetId,
        sourceId: sourceIds[0] ?? '',
        sourceIds,
        apply: ({
            cap = 5,
            steps = APPLY_CONVERSION_STEPS,
            actor = admin,
            photoCaps
        }: {
            readonly cap?: number;
            readonly steps?: typeof APPLY_CONVERSION_STEPS;
            readonly actor?: typeof admin;
            readonly photoCaps?: ConversionPhotoCaps;
        } = {}) => applyConversion({ actor, conversionId }, portsWith(cap, photoCaps), steps),
        read: async () => ({
            conversion: await readConversion(db, conversionId),
            listings: await db
                .select()
                .from(accommodations)
                .where(eq(accommodations.ownerId, owner))
                .orderBy(accommodations.id),
            units: await db
                .select()
                .from(accommodationUnits)
                .where(eq(accommodationUnits.accommodationId, targetId))
        })
    };
}

export const setListing = (id: string, values: Partial<typeof accommodations.$inferInsert>) =>
    getServiceTestDb().update(accommodations).set(values).where(eq(accommodations.id, id));

/** The application answers `expected`, and nothing it could touch changed. */
export async function expectRefused(
    world: Awaited<ReturnType<typeof arrange>>,
    expected: Record<string, unknown>,
    options?: Parameters<typeof world.apply>[0]
) {
    const before = await world.read();
    await expect(world.apply(options)).rejects.toMatchObject(expected);
    expect(await world.read()).toEqual(before);
}
