/**
 * The photos of a merge, changed by somebody else while it runs (HOS-55 U13.12): the last photo of
 * a group it has just published, removed or archived by its owner, and a cover approved by an admin.
 * Two real connections; the locks decide who goes first.
 */
import {
    accommodationMedia,
    accommodationUnits,
    type DrizzleClient,
    decideListingPhoto,
    eq,
    lockListingCover
} from '@repo/db';
import type { ImageProvider } from '@repo/media/server';
import { PermissionEnum, ServiceErrorCode, VerticalEnum } from '@repo/schemas';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccommodationService } from '../../../src/services/accommodation/accommodation.service';
import { APPLY_CONVERSION_STEPS } from '../../../src/services/accommodation-conversion';
import type { Actor } from '../../../src/types';
import { createLoggerMock } from '../../utils/modelMockFactory';
import { publishFor, stepsWith, untilSomebodyWaits } from './conversion-guests.helpers';
import { newGate } from './conversion-guests-races.helpers';
import { cleanRelated, mergeOf, rowsOf } from './conversion-related.helpers';
import { closeServiceTestPool, getServiceTestDb } from './helpers';

const remove = vi.fn();
const listings = new AccommodationService({ logger: createLoggerMock() }, undefined, {
    delete: remove
} as unknown as ImageProvider);
const ownerOf = ({ ownerId }: { readonly ownerId: string }): Actor => ({
    id: ownerId,
    roles: [],
    permissions: [PermissionEnum.ACCOMMODATION_UPDATE_OWN]
});

beforeEach(() => {
    remove.mockReset().mockResolvedValue({ wasPresent: true });
});
afterEach(cleanRelated);
afterAll(closeServiceTestPool);

/** A merge whose origin has one photo, with a file of ours. It is the only one of its group. */
async function mergeWithPhoto() {
    const merge = await mergeOf(async ([, origin]) => {
        await getServiceTestDb()
            .update(accommodationMedia)
            .set({ publicId: `hospeda/test/${origin}` })
            .where(eq(accommodationMedia.accommodationId, origin as string));
    });
    const [photo] = await rowsOf('accommodation_media', merge.sourceId);
    const publish = async (tx: Pick<ReturnType<typeof getServiceTestDb>, 'update'>) => {
        await tx
            .update(accommodationUnits)
            .set({ status: 'PUBLISHED' })
            .where(eq(accommodationUnits.accommodationId, merge.targetId));
    };
    return { ...merge, photoId: photo?.id as string, publish };
}

const photoOf = async (listingId: string, photoId: string) =>
    (await rowsOf('accommodation_media', listingId)).find(({ id }) => id === photoId);

describe('the last photo of a group that a merge has just published', () => {
    it.each([
        'removeMedia',
        'archiveMedia'
    ] as const)('%s waits, and the group keeps it', async (operation) => {
        const merge = await mergeWithPhoto();
        const input = { accommodationId: merge.sourceId, mediaId: merge.photoId };
        let asked: Promise<{ readonly error?: { readonly code: string } }> | undefined;
        await merge.apply({
            steps: await publishFor(
                merge,
                stepsWith('finish', async ({ tx }) => {
                    await merge.publish(tx);
                    asked = listings[operation](ownerOf(merge), input as never);
                    asked.catch(() => undefined);
                    await untilSomebodyWaits();
                })
            )
        });

        // To archive it the listing it was in has to exist; to remove it, only the photo.
        expect((await asked)?.error?.code).toBe(
            operation === 'removeMedia'
                ? ServiceErrorCode.PUBLISHED_UNIT_REQUIREMENT
                : ServiceErrorCode.NOT_FOUND
        );
        expect(remove).not.toHaveBeenCalled();
        expect(await photoOf(merge.targetId, merge.photoId)).toMatchObject({
            state: 'visible',
            deleted_at: null
        });
    });

    it('a removal that goes first leaves the plan stale, and nothing is merged', async () => {
        const merge = await mergeWithPhoto();
        const steps = await publishFor(merge, APPLY_CONVERSION_STEPS);
        const deleting = newGate();
        remove.mockImplementationOnce(async () => {
            await deleting.pass();
            return { wasPresent: true };
        });
        const removing = listings.removeMedia(ownerOf(merge), {
            accommodationId: merge.sourceId,
            mediaId: merge.photoId
        } as never);
        await deleting.arrived;

        // The row is already committed while the storage answers, so the merge sees it.
        await expect(merge.apply({ steps }).finally(deleting.open)).rejects.toMatchObject({
            code: ServiceErrorCode.CONVERSION_STALE
        });

        expect((await removing).data).toEqual({ success: true });
        expect(await photoOf(merge.sourceId, merge.photoId)).toMatchObject({
            remote_deletion_pending_at: null
        });
        expect(await photoOf(merge.targetId, merge.photoId)).toBeUndefined();
    });
});

it('the last photo of a published group cannot be archived either', async () => {
    const merge = await mergeWithPhoto();
    await merge.apply({ steps: await publishFor(merge, APPLY_CONVERSION_STEPS) });
    await merge.publish(getServiceTestDb());
    const input = { accommodationId: merge.targetId, mediaId: merge.photoId };

    const { error } = await listings.archiveMedia(ownerOf(merge), input as never);

    expect(error?.code).toBe(ServiceErrorCode.PUBLISHED_UNIT_REQUIREMENT);
    expect(await photoOf(merge.targetId, merge.photoId)).toMatchObject({ state: 'visible' });
});

it('a cover approved meanwhile and the merge do not block each other', async () => {
    let listingId = '';
    // The merge takes the photos by id: this one comes after the cover it would replace.
    const proposalId = `ffffffff${crypto.randomUUID().slice(8)}`;
    const merge = await mergeOf(async ([target]) => {
        listingId = target as string;
        await getServiceTestDb().insert(accommodationMedia).values({
            id: proposalId,
            accommodationId: listingId,
            url: 'https://example.com/proposal.jpg',
            moderationState: 'PENDING',
            isCoverProposal: true,
            sortOrder: 9
        });
    });
    let applying: Promise<unknown> = Promise.resolve();

    const decided = await getServiceTestDb().transaction(async (raw) => {
        const client = raw as DrizzleClient;
        // What an approval holds between its two writes.
        await lockListingCover({ client, listingId });
        await client
            .update(accommodationMedia)
            .set({ reviewedAt: new Date() })
            .where(eq(accommodationMedia.id, proposalId));
        applying = merge.apply();
        applying.catch(() => undefined);
        await untilSomebodyWaits();
        return decideListingPhoto({
            client,
            vertical: VerticalEnum.ACCOMMODATION,
            mediaId: proposalId,
            reviewerId: merge.admin.id,
            reviewedAt: new Date(),
            decision: 'APPROVED',
            rejectionReason: null,
            allowSelfApproval: true
        });
    });

    expect(decided.kind).toBe('updated');
    // The cover the owner accepted is no longer there, so the plan is prepared again.
    await expect(applying).rejects.toMatchObject({ code: ServiceErrorCode.CONVERSION_STALE });
    expect(await photoOf(listingId, proposalId)).toMatchObject({
        is_featured: true,
        is_cover_proposal: false
    });
});
