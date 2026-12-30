/** Everything tied to the listings of a merge (HOS-55 U13.11), seeded and read table by table. */
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationExternalListings,
    accommodationExternalReputation,
    accommodationOccupancy,
    accommodations,
    type DrizzleClient,
    entitySlugHistory,
    entityViews,
    eq,
    features,
    fixRequests,
    inArray,
    listingLocationExceptionModel,
    listingPreviewLinks,
    locationExceptionRequests,
    ownerPromotions,
    posts,
    qrCodes,
    rAccommodationFeature,
    sql,
    touristPriceAlerts,
    userBookmarks
} from '@repo/db';
import { OccupancySourceEnum, SlugRedirectEntityTypeEnum, VerticalEnum } from '@repo/schemas';
import { CONVERSION_TABLE_MAP } from '../../../src/services/accommodation-conversion';
import { arrange, NOW } from './apply-conversion.helpers';
import {
    cleanGuests,
    seedConversation,
    seedGuest,
    seedReview,
    track
} from './conversion-guests.helpers';
import { getServiceTestDb } from './helpers';

type Row = Record<string, unknown>;

export const slugOf = (id: string) => `acc-${id.slice(0, 8)}`;
export const urlOf = (slug: string) => `https://hospeda.test/es/alojamientos/${slug}/?utm=qr`;
const { AIRBNB, MANUAL } = OccupancySourceEnum;

let featureIds: string[] = [];
let listingIds: string[] = [];

/** Every row of every table tied to these listings, by `table.column`, as PostgreSQL writes it. */
export async function readEverything(ids: readonly string[]): Promise<Record<string, Row[]>> {
    const db = getServiceTestDb();
    const read = async (table: string, column: string) => {
        const { rows } = await db.execute(sql`
            SELECT to_jsonb(t) AS row FROM ${sql.identifier(table)} t
            WHERE ${sql.identifier(column)}::text = ANY(${sql.param([...ids])}::text[])
            ORDER BY to_jsonb(t)::text`);
        return (rows as { row: Row }[]).map(({ row }) => row);
    };
    const all: Record<string, Row[]> = { accommodations: await read('accommodations', 'id') };
    for (const { table, columns } of CONVERSION_TABLE_MAP) {
        for (const column of columns) all[`${table}.${column}`] = await read(table, column);
    }
    return all;
}

/** The rows of one listing in one table. */
export async function rowsOf(table: string, listingId: string): Promise<Row[]> {
    const entry = CONVERSION_TABLE_MAP.find((candidate) => candidate.table === table);
    if (!entry) throw new Error(`${table} is not in the map`);
    const all = await readEverything([listingId]);
    return all[`${table}.${entry.columns[0]}`] ?? [];
}

/** Deletes what the tests committed, also where nothing cascades. */
export async function cleanRelated() {
    const db = getServiceTestDb();
    const ids = listingIds;
    if (ids.length > 0) {
        await db.transaction(async (tx) => {
            // The two tables of events only accept new rows.
            await tx.execute(sql`SET LOCAL session_replication_role = 'replica'`);
            for (const { table, columns } of CONVERSION_TABLE_MAP) {
                if (columns[0] !== 'entity_id') continue;
                await tx.execute(sql`
                    DELETE FROM ${sql.identifier(table)}
                    WHERE entity_id::text = ANY(${sql.param(ids)}::text[])`);
            }
            await tx.delete(posts).where(inArray(posts.relatedAccommodationId, ids));
        });
        const owners = await db
            .select({ id: accommodations.ownerId })
            .from(accommodations)
            .where(inArray(accommodations.id, ids));
        await db.delete(ownerPromotions).where(
            inArray(
                ownerPromotions.ownerId,
                owners.map(({ id }) => id)
            )
        );
    }
    await cleanGuests();
    if (featureIds.length > 0) await db.delete(features).where(inArray(features.id, featureIds));
    featureIds = [];
    listingIds = [];
}

/** So {@link cleanRelated} finds what hangs from these listings. */
export function trackRelated(ids: readonly string[]) {
    listingIds.push(...ids);
    track(ids);
}

export const seedFavorite = async (userId: string, entityId: string, day = 1) => {
    const [row] = await getServiceTestDb()
        .insert(userBookmarks)
        .values({
            userId,
            entityId,
            entityType: 'ACCOMMODATION',
            createdAt: new Date(Date.UTC(2026, 9, day))
        })
        .returning({ id: userBookmarks.id });
    return row?.id as string;
};

export const seedAlert = async (
    userId: string,
    accommodationId: string,
    values: Partial<typeof touristPriceAlerts.$inferInsert> = {}
) => {
    const [row] = await getServiceTestDb()
        .insert(touristPriceAlerts)
        .values({ userId, accommodationId, basePriceSnapshot: 77_700, ...values })
        .returning({ id: touristPriceAlerts.id });
    return row?.id as string;
};

export const seedQr = async (
    entityId: string,
    purpose: 'LISTING' | 'BROCHURE' | null,
    values: Partial<typeof qrCodes.$inferInsert> = {}
) => {
    const [row] = await getServiceTestDb()
        .insert(qrCodes)
        .values({
            slug: crypto.randomUUID().slice(0, 12),
            targetUrl: urlOf(slugOf(entityId)),
            label: 'Cartel',
            source: 'GENERATED',
            entityType: 'ACCOMMODATION',
            entityId,
            purpose,
            renderOptions: {} as never,
            ...values
        })
        .returning();
    if (!row) throw new Error('The code was not stored');
    return row;
};

export const seedReputation = async (accommodationId: string, platform: 'GOOGLE' | 'BOOKING') => {
    const db = getServiceTestDb();
    const [listing] = await db
        .insert(accommodationExternalListings)
        .values({ accommodationId, platform, url: `https://${platform}.test/${accommodationId}` })
        .returning({ id: accommodationExternalListings.id });
    const listingId = listing?.id as string;
    await db
        .insert(accommodationExternalReputation)
        .values({ accommodationId, platform, listingId, reviewsCount: 9 });
    return listingId;
};

export const seedPromotion = async (
    ownerId: string,
    entityId: string | null,
    values: Partial<typeof ownerPromotions.$inferInsert> = {}
) => {
    const [row] = await getServiceTestDb()
        .insert(ownerPromotions)
        .values({
            slug: `promo-${crypto.randomUUID()}`,
            ownerId,
            entityType: VerticalEnum.ACCOMMODATION,
            entityId,
            accommodationId: entityId,
            title: 'Promo',
            discountType: 'percentage',
            discountValue: 10,
            validFrom: NOW,
            ...values
        })
        .returning({ id: ownerPromotions.id });
    return row?.id as string;
};

/** What each cabin has, besides the photos every listing has. */
async function seedCabin(id: string, index: number, ownerId: string, everybody: string) {
    const db = getServiceTestDb();
    const guest = await seedGuest();
    await seedReview({ userId: guest, accommodationId: id });
    await seedConversation({ accommodationId: id, userId: guest }, [
        { from: 'GUEST', at: NOW, body: `hola ${index}` }
    ]);
    await db.insert(accommodationCalendarSync).values({
        accommodationId: id,
        provider: AIRBNB,
        feedDigest: crypto.randomUUID(),
        accessTokenCiphertext: `secret-${id}`,
        accessTokenIv: 'iv',
        accessTokenAuthTag: 'tag',
        createdById: ownerId
    });
    await db
        .insert(accommodationCalendarExport)
        .values({ accommodationId: id, ownerId, tokenDigest: `digest-${id}` });
    await db.insert(accommodationOccupancy).values({
        accommodationId: id,
        date: '2030-02-10',
        source: MANUAL,
        createdById: ownerId
    });
    for (const person of [guest, everybody]) {
        await seedFavorite(person, id, index + 1);
        await seedAlert(person, id);
    }
    await seedQr(id, 'LISTING');
    await db.insert(posts).values({
        slug: `post-${id}`,
        category: 'TOURISM',
        title: 'Nota',
        summary: 'Nota',
        content: 'Nota',
        authorId: ownerId,
        relatedAccommodationId: id
    } as typeof posts.$inferInsert);
    await seedPromotion(ownerId, id);
    await db.insert(listingPreviewLinks).values({
        entityType: VerticalEnum.ACCOMMODATION,
        entityId: id,
        tokenDigest: `preview-${id}`,
        expiresAt: new Date('2031-01-01')
    });
    await db.insert(fixRequests).values({
        entityType: VerticalEnum.ACCOMMODATION,
        entityId: id,
        reason: 'Foto borrosa',
        openedById: ownerId
    });
    await db.insert(locationExceptionRequests).values({
        entityType: VerticalEnum.ACCOMMODATION,
        entityId: id,
        locationKey: `key-${id}`,
        reason: 'Son dos cabañas'
    });
    await listingLocationExceptionModel.insertEvent({
        vertical: VerticalEnum.ACCOMMODATION,
        listingId: id,
        action: 'REQUESTED',
        actorId: ownerId,
        tx: db as unknown as DrizzleClient
    });
    await db.insert(entityViews).values({
        entityType: 'ACCOMMODATION',
        entityId: id,
        visitorHash: `visitor-${id}`
    } as typeof entityViews.$inferInsert);
    await db.insert(entitySlugHistory).values({
        entityType: SlugRedirectEntityTypeEnum.ACCOMMODATION,
        entityId: id,
        oldSlug: `old-${id.slice(0, 8)}`
    } as typeof entitySlugHistory.$inferInsert);
    await db
        .update(accommodations)
        .set({
            locationExceptionAt: NOW,
            locationExceptionBy: ownerId,
            locationExceptionReason: 'Son dos cabañas',
            locationExceptionKey: `key-${id}`
        })
        .where(eq(accommodations.id, id));
}

/**
 * Three cabins of one owner with everything a listing can have, whose merge is accepted. One person
 * saved the three and asked for an alert on each. The first origin has two features and the plan
 * adds one of them.
 */
export async function threeCabins() {
    const db = getServiceTestDb();
    const { ownerId } = await arrange();
    const everybody = await seedGuest();
    const rows = await db
        .insert(features)
        .values(
            [1, 2].map(() => ({
                category: 'ACCESS',
                slug: `x-${crypto.randomUUID().slice(0, 8)}`
            })) as never
        )
        .returning({ id: features.id });
    featureIds = rows.map(({ id }) => id);
    const [added, lost] = featureIds as [string, string];
    const merge = await arrange({
        kind: 'MERGE',
        origins: 2,
        ownerId,
        prepare: async (ids) => {
            trackRelated(ids);
            for (const [index, id] of ids.entries()) await seedCabin(id, index, ownerId, everybody);
            await seedReputation(ids[0] as string, 'GOOGLE');
            await seedReputation(ids[1] as string, 'GOOGLE');
            await seedReputation(ids[1] as string, 'BOOKING');
            await db.insert(rAccommodationFeature).values([
                { accommodationId: ids[1] as string, featureId: added },
                { accommodationId: ids[1] as string, featureId: lost }
            ]);
        },
        choose: (plan) => ({ ...plan, addedFeatureIds: [added] })
    });
    const ids = [merge.targetId, ...merge.sourceIds] as [string, string, string];
    return { ...merge, ids, everybody, added, lost };
}

/** A merge of listings that only have what the test gives them. */
export const mergeOf = (prepare: (ids: string[]) => Promise<void>, origins = 1) =>
    arrange({
        kind: 'MERGE',
        origins,
        prepare: async (ids) => {
            trackRelated(ids);
            await prepare([...ids]);
        }
    });
