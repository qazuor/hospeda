/** Fixtures of the conversion of a common listing on the production ports (HOS-4056). */
import {
    accommodationCalendarExport,
    accommodationCalendarSync,
    accommodationMedia,
    accommodationOccupancy,
    accommodations,
    accommodationUnits,
    asc,
    conversations,
    desc,
    domainEvent,
    eq,
    getDb,
    messages,
    sql
} from '@repo/db';
import {
    EntitlementKeyEnum,
    LimitKeyEnum,
    PermissionEnum,
    PublicationStatusEnum,
    RoleEnum
} from '@repo/schemas';
import {
    AccommodationConversionService,
    APPLY_CONVERSION_STEPS,
    applyConversion
} from '@repo/service-core';
import {
    generateCalendarExportToken,
    hashCalendarExportToken
} from '../../../src/services/calendar-export/calendar-export-token';
import { getConversionPorts } from '../../../src/utils/listing-publication/conversion-ports';
import {
    createListing,
    createOwner,
    createVerticalDestination
} from './publication-routes.helpers';
import { ownerWithPlan } from './unit-publication.helpers';

const { DRAFT } = PublicationStatusEnum;
export const NOW = new Date('2026-10-10T12:00:00.000Z');
export const FIRST_PUBLISHED = new Date('2026-03-01T10:00:00.000Z');
const service = new AccommodationConversionService({ flags: { evaluateFlag: async () => true } });

/** What must never be copied, wherever it is stored. */
export const PRIVATE = {
    guestEmail: 'maria.huesped@example.test',
    guestName: 'Maria Huesped',
    message: 'Hola, viajo con mi perro',
    pending: 'Mensaje sin verificar',
    eventTitle: 'Reserva de Juan Perez',
    note: 'Pago la mitad en efectivo',
    feedUrl: 'https://calendar.test/private-feed.ics',
    accessToken: 'access-token-ciphertext',
    refreshToken: 'refresh-token-ciphertext',
    account: 'owner@calendar.test'
} as const;

/** An owner whose plan covers so many units, and who may export calendars. */
export const ownerWithUnits = (units: number) =>
    ownerWithPlan(
        { [LimitKeyEnum.MAX_ACCOMMODATIONS]: 5, [LimitKeyEnum.MAX_COMPLEX_UNITS]: units },
        'COMPLEX',
        [EntitlementKeyEnum.CAN_SYNC_EXTERNAL_CALENDAR]
    );

/** A common listing with everything a unit needs, and a second photo for its group. */
export async function commonListing(
    ownerId: string,
    status: PublicationStatusEnum,
    firstPublished = FIRST_PUBLISHED
) {
    const db = getDb();
    const listingId = await createListing({
        ownerId,
        destinationId: await createVerticalDestination(),
        status
    });
    await db
        .update(accommodations)
        .set({ price: { price: 1500, currency: 'ARS' } })
        .where(eq(accommodations.id, listingId));
    await db.insert(accommodationMedia).values({
        accommodationId: listingId,
        url: 'https://example.test/bedroom.jpg',
        moderationState: 'APPROVED',
        state: 'visible',
        sortOrder: 1
    });
    if (status !== DRAFT) {
        await db.insert(domainEvent).values({
            eventType: 'listing.status_changed',
            entityType: 'accommodation',
            entityId: listingId,
            actorType: 'owner',
            actorId: ownerId,
            occurredAt: firstPublished,
            changes: [{ field: 'publicationStatus', old: 'DRAFT', new: 'PUBLISHED' }],
            correlationId: crypto.randomUUID()
        } as never);
    }
    return listingId;
}

/** A calendar with its credentials, an export link, two occupied days and an inquiry. */
export async function addPrivateRows(ownerId: string, accommodationId: string): Promise<string> {
    const db = getDb();
    const { token } = generateCalendarExportToken();
    await db.insert(accommodationCalendarSync).values({
        accommodationId,
        provider: 'AIRBNB',
        feedDigest: 'f'.repeat(64),
        externalCalendarId: PRIVATE.account,
        syncToken: PRIVATE.feedUrl,
        accessTokenCiphertext: PRIVATE.accessToken,
        accessTokenIv: 'iv',
        accessTokenAuthTag: 'tag',
        refreshTokenCiphertext: PRIVATE.refreshToken,
        createdById: ownerId
    } as never);
    await db.insert(accommodationCalendarExport).values({
        accommodationId,
        ownerId,
        tokenDigest: hashCalendarExportToken({ token }).digest
    });
    await db.insert(accommodationOccupancy).values([
        {
            accommodationId,
            date: '2026-11-01',
            source: 'MANUAL',
            createdById: ownerId,
            note: PRIVATE.note
        },
        {
            accommodationId,
            date: '2026-11-02',
            source: 'AIRBNB',
            createdById: ownerId,
            eventTitle: PRIVATE.eventTitle
        }
    ] as never);
    const [conversation] = await db
        .insert(conversations)
        .values({
            accommodationId,
            anonymousName: PRIVATE.guestName,
            anonymousEmail: PRIVATE.guestEmail,
            pendingMessage: PRIVATE.pending
        } as never)
        .returning({ id: conversations.id });
    await db.insert(messages).values({
        conversationId: conversation?.id,
        senderType: 'GUEST',
        body: PRIVATE.message
    } as never);
    return token;
}

/** The conversion of a listing, accepted by its owner. Its second photo goes to the group. */
export async function acceptedConversion(
    ownerId: string,
    targetId: string,
    /** What the admin completes of the group. */
    completed: { readonly capacity?: number } = {},
    /** The origins, for a merge. */
    sourceIds: readonly string[] = []
) {
    const { id: adminId } = await createOwner();
    const actor = {
        id: adminId,
        roles: [RoleEnum.ADMIN],
        permissions: [PermissionEnum.ACCOMMODATION_CONVERT]
    };
    const { conversion } = await service.requestConversion({
        actor,
        input: {
            kind: sourceIds.length > 0 ? 'MERGE' : 'CONVERT',
            targetId,
            sourceIds: [...sourceIds],
            targetFamily: 'COMPLEX'
        }
    });
    const conversionId = conversion.id;
    const plan = await service.propose({ actor, conversionId });
    const group = plan.groups.find(({ sourceListingId }) => sourceListingId === targetId);
    const photos = plan.photos.map((photo) =>
        // The ones of an origin are proposed in its group already.
        photo.photoId === plan.coverPhotoId || photo.destination === 'GROUP'
            ? photo
            : { destination: 'GROUP', photoId: photo.photoId, groupId: group?.id }
    );
    await service.savePlan({
        actor,
        conversionId,
        input: {
            plan: { ...plan, photos, groups: plan.groups.map((row) => ({ ...row, ...completed })) }
        }
    });
    const { planHash } = await service.send({ actor, conversionId });
    await service.accept({
        actor: { id: ownerId, roles: [RoleEnum.HOST], permissions: [] },
        conversionId,
        planHash: planHash ?? ''
    });
    return {
        adminId,
        conversionId,
        unitId: plan.units[0]?.id,
        unitOf: (listingId: string) =>
            plan.units.find(({ sourceListingId }) => sourceListingId === listingId)?.id ?? '',
        groupId: group?.id,
        /** What the owner is shown, with the caps the application reads. */
        preview: async (cap: number) =>
            (
                await new AccommodationConversionService({
                    readUnitLimit: async () => cap,
                    readPhotoCaps: () => getConversionPorts().readPhotoCaps({ listingId: targetId })
                }).preview({ actor, conversionId })
            ).preview,
        apply: (steps = APPLY_CONVERSION_STEPS) =>
            applyConversion({ actor, conversionId }, getConversionPorts(), steps)
    };
}

/** A digest of every row of every table, by table. */
export async function everything(): Promise<Record<string, string>> {
    const { rows } = await getDb().execute(sql`
        SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY 1`);
    const parts = (rows as { name: string }[]).map(
        ({ name }) => sql`SELECT ${name}::text AS name,
            coalesce(md5(string_agg(t::text, '|' ORDER BY t::text)), '-') AS digest
            FROM ${sql.identifier(name)} t`
    );
    const digests = await getDb().execute(sql.join(parts, sql` UNION ALL `));
    return Object.fromEntries(
        (digests.rows as { name: string; digest: string }[]).map((row) => [row.name, row.digest])
    );
}

export const listingRow = async (id: string) => {
    const [row] = await getDb().select().from(accommodations).where(eq(accommodations.id, id));
    if (!row) throw new Error('Listing not found');
    return row;
};
export const unitsOf = (id: string) =>
    getDb().select().from(accommodationUnits).where(eq(accommodationUnits.accommodationId, id));

/** What hangs from a listing and must stay in another one of the same owner. */
export const calendarOf = async (id: string) => ({
    connections: await getDb()
        .select()
        .from(accommodationCalendarSync)
        .where(eq(accommodationCalendarSync.accommodationId, id))
        .orderBy(asc(accommodationCalendarSync.id)),
    exports: await getDb()
        .select()
        .from(accommodationCalendarExport)
        .where(eq(accommodationCalendarExport.accommodationId, id))
        .orderBy(asc(accommodationCalendarExport.id)),
    days: await getDb()
        .select()
        .from(accommodationOccupancy)
        .where(eq(accommodationOccupancy.accommodationId, id))
        .orderBy(asc(accommodationOccupancy.date), asc(accommodationOccupancy.id)),
    photos: await getDb()
        .select()
        .from(accommodationMedia)
        .where(eq(accommodationMedia.accommodationId, id))
        .orderBy(
            // The cover first: a group numbers its own photos from zero too.
            desc(accommodationMedia.isFeatured),
            asc(accommodationMedia.sortOrder),
            asc(accommodationMedia.id)
        )
});
