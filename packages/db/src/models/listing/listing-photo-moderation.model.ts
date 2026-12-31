import { PublicationStatusEnum } from '@repo/schemas';
import { sql } from 'drizzle-orm';
import { getDb } from '../../client.ts';
import type { DrizzleClient } from '../../types.ts';
import { TABLES } from './listing-moderation.model.ts';
import type { ListingVertical } from './listing-publication.model.ts';

/** Photo table and foreign key to the listing of each kind of listing. */
const PHOTO_TABLES: Readonly<
    Record<ListingVertical, { readonly table: string; readonly listingKey: string }>
> = {
    accommodation: { table: 'accommodation_media', listingKey: 'accommodation_id' },
    venue: { table: 'venue_media', listingKey: 'venue_id' },
    experience: { table: 'experience_media', listingKey: 'experience_id' }
};

function eligiblePhoto({ pending }: { readonly pending: boolean }) {
    return sql`m.deleted_at IS NULL AND m.state = 'visible'
        AND m.remote_deletion_pending_at IS NULL AND l.deleted_at IS NULL
        AND l.publication_status <> ${PublicationStatusEnum.PURGED}
        ${pending ? sql`AND m.moderation_state = 'PENDING'` : sql``}`;
}

/** Serializes replacements and moderation for one listing until transaction end. */
export async function lockListingCover(input: {
    readonly client: DrizzleClient;
    readonly listingId: string;
}): Promise<void> {
    await input.client.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`listing-cover:${input.listingId}`}, 0))`
    );
}

/** Records a decision once; a read only classifies an unsuccessful write. */
export async function decideListingPhoto(input: {
    readonly client?: DrizzleClient;
    readonly vertical: ListingVertical;
    readonly mediaId: string;
    readonly reviewerId: string;
    readonly reviewedAt: Date;
    readonly decision: 'APPROVED' | 'REJECTED';
    readonly rejectionReason: string | null;
    readonly allowSelfApproval: boolean;
}) {
    return input.client
        ? recordListingPhotoDecision({ ...input, client: input.client })
        : getDb().transaction((client) => recordListingPhotoDecision({ ...input, client }));
}

async function recordListingPhotoDecision(
    input: Parameters<typeof decideListingPhoto>[0] & { readonly client: DrizzleClient }
) {
    const { vertical, mediaId, reviewerId, reviewedAt, decision } = input;
    const { client } = input;
    const { table, listingKey } = PHOTO_TABLES[vertical];
    const media = sql.identifier(table);
    const listing = sql.identifier(TABLES[vertical]);
    const scope = sql`l.id = m.${sql.identifier(listingKey)} AND m.id = ${mediaId}`;
    const owner = await client.execute<{ listingId: string }>(sql`
        SELECT l.id AS "listingId" FROM ${media} m JOIN ${listing} l ON ${scope}
        WHERE ${eligiblePhoto({ pending: false })}
    `);
    const listingId = owner.rows[0]?.listingId;
    if (!listingId) return { kind: 'missing' } as const;
    await lockListingCover({ client, listingId });
    const uploaderGuard =
        decision === 'APPROVED' && !input.allowSelfApproval
            ? sql`AND (m.uploaded_by_id IS NULL OR m.uploaded_by_id <> ${reviewerId})`
            : sql``;
    const rejectionReason = decision === 'REJECTED' ? input.rejectionReason : null;
    const updated = await client.execute<{ listingId: string; isCoverProposal: boolean }>(sql`
        UPDATE ${media} m SET moderation_state = ${decision}, reviewed_by_id = ${reviewerId},
            reviewed_at = ${reviewedAt}, rejection_reason = ${rejectionReason}
        FROM ${listing} l WHERE ${scope} AND ${eligiblePhoto({ pending: true })} ${uploaderGuard}
        RETURNING l.id AS "listingId", m.is_cover_proposal AS "isCoverProposal"
    `);
    const row = updated.rows[0];
    if (row) {
        if (row.isCoverProposal && decision === 'APPROVED') {
            await client.execute(sql`
                UPDATE ${media} SET is_featured = false, deleted_at = ${reviewedAt},
                    updated_at = ${reviewedAt}
                WHERE ${sql.identifier(listingKey)} = ${listingId}
                    AND is_featured AND deleted_at IS NULL AND id <> ${mediaId}
            `);
            await client.execute(sql`
                UPDATE ${media} SET is_featured = true, is_cover_proposal = false
                WHERE id = ${mediaId}
            `);
        }
        return {
            kind: 'updated',
            row: {
                listingId,
                id: mediaId,
                vertical,
                moderationState: decision,
                reviewedById: reviewerId,
                reviewedAt,
                rejectionReason
            }
        } as const;
    }
    const classified = await client.execute<{
        currentState: string;
        uploaderId: string | null;
    }>(sql`
        SELECT m.moderation_state AS "currentState", m.uploaded_by_id AS "uploaderId"
        FROM ${media} m JOIN ${listing} l ON ${scope} WHERE ${eligiblePhoto({ pending: false })}
    `);
    const current = classified.rows[0];
    if (!current) return { kind: 'missing' } as const;
    if (current.currentState !== 'PENDING')
        return { kind: 'conflict', currentState: current.currentState } as const;
    if (decision === 'APPROVED' && !input.allowSelfApproval && current.uploaderId === reviewerId) {
        return { kind: 'selfApproval' } as const;
    }
    return { kind: 'missing' } as const;
}

/** A person named in the photo queue. The name is null when the account has none. */
export interface PhotoQueuePerson {
    readonly id: string;
    readonly displayName: string | null;
}

/** One photo that waits for a decision, with its listing, owner and uploader. */
export interface PendingListingPhotoRow {
    readonly id: string;
    readonly vertical: ListingVertical;
    readonly url: string;
    readonly caption: string | null;
    readonly alt: string | null;
    readonly isCoverProposal: boolean;
    readonly createdAt: Date;
    /** Null for a photo older than the uploader column, or whose account is gone. */
    readonly uploadedBy: PhotoQueuePerson | null;
    readonly listing: { readonly id: string; readonly name: string; readonly slug: string };
    readonly owner: PhotoQueuePerson;
}

function pendingPhotoRows({ verticals }: { readonly verticals: readonly ListingVertical[] }) {
    return sql.join(
        verticals.map((vertical) => {
            const { table, listingKey } = PHOTO_TABLES[vertical];
            return sql`SELECT m.id, ${vertical}::text AS vertical, m.url, m.caption, m.alt, m.created_at,
            m.uploaded_by_id, m.is_cover_proposal, l.id AS listing_id, l.name AS listing_name, l.slug AS listing_slug,
            l.owner_id
            FROM ${sql.identifier(table)} m
            JOIN ${sql.identifier(TABLES[vertical])} l ON l.id = m.${sql.identifier(listingKey)}
            WHERE ${eligiblePhoto({ pending: true })}`;
        }),
        sql` UNION ALL `
    );
}

async function readPhotoStats({
    client,
    rows
}: {
    readonly client: DrizzleClient;
    readonly rows: ReturnType<typeof pendingPhotoRows>;
}) {
    const result = await client.execute<{ count: number; oldestAt: Date | string | null }>(sql`
        SELECT COUNT(*)::int AS count, MIN(created_at) AS "oldestAt" FROM (${rows}) photos`);
    const row = result.rows[0];
    return { count: row?.count ?? 0, oldestAt: row?.oldestAt ? new Date(row.oldestAt) : null };
}

/** Counts the same pending photos as the review queue, including proposed covers. */
export async function readPendingListingPhotoStats(input: {
    readonly verticals: readonly ListingVertical[];
}) {
    if (input.verticals.length === 0) return { count: 0, oldestAt: null };
    return readPhotoStats({ client: getDb(), rows: pendingPhotoRows(input) });
}

interface RawPendingListingPhotoRow {
    readonly id: string;
    readonly vertical: ListingVertical;
    readonly url: string;
    readonly caption: string | null;
    readonly alt: string | null;
    readonly isCoverProposal: boolean;
    readonly created_at: Date | string;
    readonly uploaderId: string | null;
    readonly uploaderName: string | null;
    readonly listingId: string;
    readonly listingName: string;
    readonly listingSlug: string;
    readonly ownerId: string;
    readonly ownerName: string | null;
}

/**
 * Lists the photos that wait for approval across the requested kinds of listing,
 * oldest first (HOS-4146).
 *
 * A photo waits when it is `PENDING`, visible, not deleted and not already queued
 * for remote deletion, and its listing is neither deleted nor purged. The listing,
 * its owner and the uploader come from joins, so a page costs two queries whatever
 * its size.
 *
 * @param input - Verticals to read, 1-based page and page size, optional client.
 * @returns The page of photos and the total across every requested vertical.
 */
export async function listPendingListingPhotos(input: {
    readonly client?: DrizzleClient;
    readonly verticals: readonly ListingVertical[];
    readonly page: number;
    readonly pageSize: number;
}): Promise<{ readonly items: readonly PendingListingPhotoRow[]; readonly total: number }> {
    const client = input.client ?? getDb();
    if (input.verticals.length === 0) return { items: [], total: 0 };

    const union = pendingPhotoRows(input);
    const stats = await readPhotoStats({ client, rows: union });
    const listResult = await client.execute(sql`
        SELECT p.id::text AS id, p.vertical, p.url, p.caption, p.alt, p.created_at,
            p.is_cover_proposal AS "isCoverProposal",
            uploader.id::text AS "uploaderId", uploader.display_name AS "uploaderName",
            p.listing_id::text AS "listingId", p.listing_name AS "listingName",
            p.listing_slug AS "listingSlug",
            p.owner_id::text AS "ownerId", owner.display_name AS "ownerName"
        FROM (${union}) p
        LEFT JOIN users owner ON owner.id = p.owner_id
        LEFT JOIN users uploader ON uploader.id = p.uploaded_by_id
        ORDER BY p.created_at ASC, p.id ASC
        LIMIT ${input.pageSize} OFFSET ${(input.page - 1) * input.pageSize}`);
    // DRIZZLE-LIMITATION: Raw SQL results are exposed as unknown and need a row-shape assertion.
    const rows = listResult.rows as unknown as RawPendingListingPhotoRow[];
    return {
        total: stats.count,
        items: rows.map((row) => ({
            id: row.id,
            vertical: row.vertical,
            url: row.url,
            caption: row.caption,
            alt: row.alt,
            isCoverProposal: row.isCoverProposal,
            createdAt: new Date(row.created_at),
            uploadedBy: row.uploaderId
                ? { id: row.uploaderId, displayName: row.uploaderName }
                : null,
            listing: { id: row.listingId, name: row.listingName, slug: row.listingSlug },
            owner: { id: row.ownerId, displayName: row.ownerName }
        }))
    };
}
