import { accommodationMedia, accommodations, decideListingPhoto, eq, getDb, sql } from '@repo/db';
import { PublicationStatusEnum, VerticalEnum } from '@repo/schemas';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { testDb } from '../../e2e/setup/test-database';
import {
    createListing,
    createOwner,
    createVerticalDestination
} from '../listing-publication/publication-routes.helpers';

beforeAll(() => testDb.setup());
afterAll(() => testDb.teardown());

it('allows just one decision across two PostgreSQL connections', async () => {
    const { id: reviewerId } = await createOwner();
    const listingId = await createListing({
        ownerId: reviewerId,
        destinationId: await createVerticalDestination(),
        status: PublicationStatusEnum.DRAFT
    });
    const [photo] = await getDb()
        .insert(accommodationMedia)
        .values({
            accommodationId: listingId,
            url: 'https://example.test/race.jpg',
            sortOrder: 0,
            moderationState: 'PENDING'
        })
        .returning();
    if (!photo) throw new Error('Missing photo fixture');
    const input = {
        mediaId: photo.id,
        vertical: VerticalEnum.ACCOMMODATION,
        reviewerId,
        reviewedAt: new Date('2026-12-20T12:00:00Z'),
        allowSelfApproval: false
    } as const;
    const pids: number[] = [];
    let release = () => {};
    const ready = new Promise<void>((resolve) => {
        release = resolve;
    });
    const decide = (decision: 'APPROVED' | 'REJECTED') =>
        getDb().transaction(async (client) => {
            const { rows } = await client.execute<{ pid: number }>(
                sql`SELECT pg_backend_pid() AS pid`
            );
            pids.push(rows[0]?.pid ?? 0);
            if (pids.length === 2) release();
            await ready;
            return decideListingPhoto({
                ...input,
                decision,
                client,
                rejectionReason: decision === 'REJECTED' ? 'Test reason' : null
            });
        });
    const results = await Promise.all([decide('APPROVED'), decide('REJECTED')]);
    expect(new Set(pids).size).toBe(2);
    const [saved] = await getDb()
        .select()
        .from(accommodationMedia)
        .where(eq(accommodationMedia.id, photo.id));
    expect(results.map(({ kind }) => kind).sort()).toEqual(['conflict', 'updated']);
    expect(results.find(({ kind }) => kind === 'conflict')).toMatchObject({
        currentState: saved?.moderationState
    });
    expect(saved).toMatchObject({ reviewedById: reviewerId, reviewedAt: input.reviewedAt });
    expect(saved?.rejectionReason).toBe(
        saved?.moderationState === 'REJECTED' ? 'Test reason' : null
    );
    await getDb()
        .update(accommodations)
        .set({ deletedAt: new Date() })
        .where(eq(accommodations.id, listingId));
    expect(
        await decideListingPhoto({ ...input, decision: 'APPROVED', rejectionReason: null })
    ).toEqual({ kind: 'missing' });
});

it('does not decide an unavailable photo, including photos on a purged listing', async () => {
    const { id: reviewerId } = await createOwner();
    const listingId = await createListing({
        ownerId: reviewerId,
        destinationId: await createVerticalDestination(),
        status: PublicationStatusEnum.DRAFT
    });
    const [archived, deleting, removed, live] = await getDb()
        .insert(accommodationMedia)
        .values(
            [
                { state: 'archived' as const },
                { remoteDeletionPendingAt: new Date() },
                { deletedAt: new Date() },
                {}
            ].map((fields, sortOrder) => ({
                ...fields,
                accommodationId: listingId,
                sortOrder,
                url: `https://example.test/unavailable-${sortOrder}.jpg`,
                moderationState: 'PENDING' as const
            }))
        )
        .returning();
    if (!archived || !deleting || !removed || !live) throw new Error('Missing photo fixtures');
    const decide = (
        mediaId: string,
        vertical: Parameters<typeof decideListingPhoto>[0]['vertical'] = VerticalEnum.ACCOMMODATION
    ) =>
        decideListingPhoto({
            mediaId,
            vertical,
            reviewerId,
            reviewedAt: new Date(),
            decision: 'APPROVED',
            rejectionReason: null,
            allowSelfApproval: false
        });
    for (const row of [archived, deleting, removed])
        expect(await decide(row.id)).toEqual({ kind: 'missing' });
    expect(await decide(live.id, VerticalEnum.VENUE)).toEqual({ kind: 'missing' });
    await getDb()
        .update(accommodations)
        .set({ publicationStatus: PublicationStatusEnum.PURGED })
        .where(eq(accommodations.id, listingId));
    expect(await decide(live.id)).toEqual({ kind: 'missing' });
});
